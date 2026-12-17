<script setup>
const {
  getPurchases,
  getSuppliers,
  createPurchase,
  updatePurchase,
  deletePurchase,
  downloadPurchaseInvoice,
  registerSupplierPayment,
  createSupplier,
} = useAccounting();
const {
  createProduct,
  getCategories,
  generateSku,
  createCategory,
  getProducts: getProductsForBarcode,
} = useProducts();
const uiStore = useUiStore();
const authStore = useAuthStore();
const productsStore = useProductsStore();

definePageMeta({
  layout: "admin",
  middleware: "permission",
  permission: "purchases.manage",
});

const activeTab = ref("list");
const loading = ref(false);
const purchases = ref([]);
const suppliers = ref([]);
const showProductPicker = ref(false);
const selectedItems = reactive({});
const selectedItemsCount = computed(
  () => Object.values(selectedItems).filter(Boolean).length,
);
const isAllItemsSelected = computed(
  () =>
    form.value.items.length > 0 &&
    form.value.items.every((_, index) => selectedItems[index]),
);
const toggleSelectAllItems = () => {
  const nextValue = !isAllItemsSelected.value;
  form.value.items.forEach((_, index) => {
    selectedItems[index] = nextValue;
  });
};
const toPrintItem = (item) => ({
  id: item.product_id,
  name: item.name,
  sku: item.sku || "",
  unit: item.unit || "",
  price: Number(item.sale_price || 0),
  sale_price: 0,
  qty: item.quantity,
});

// Печать открывается модалкой поверх текущей страницы, а не переходом —
// приём товара ещё не сохранён, и уход со страницы сбросил бы черновик.
const showPrintModal = ref(false);
const printModalItems = ref([]);

const openPrintModalForItem = (item) => {
  printModalItems.value = [toPrintItem(item)];
  showPrintModal.value = true;
};

const openPrintModalBulk = () => {
  printModalItems.value = form.value.items
    .filter((i, index) => selectedItems[index])
    .map(toPrintItem);
  showPrintModal.value = true;
};

const barcodeBuffer = ref("");
const lastBarcodeKeyTime = ref(0);
const isBarcodeLookup = ref(false);

// Повторный скан того же товара: фокус после первого скана стоит в поле
// "Кол-во", и общий handleGlobalKeydown его не трогает (это input). Поэтому
// серию символов ловим прямо в поле — см. handleQtyKeydown.
// base — количество до начала серии, typed — всё, что пришло в поле,
// allFast — все символы серии шли быстрее человека (сканер).
const qtySession = { index: null, base: null, typed: "", allFast: true, lastTime: 0 };

const today = new Date().toLocaleDateString("en-CA");
const filters = ref({
  date_from: today,
  date_to: today,
  supplier_id: "",
  status: "",
  search: "",
  page: 1,
  per_page: 15,
});

const purchaseData = ref({
  data: [],
  current_page: 1,
  last_page: 1,
  total: 0,
});

let debounceTimer = null;
watch(
  () => filters.value.search,
  () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      filters.value.page = 1;
      loadData();
    }, 500);
  },
);

const form = ref({
  supplier_id: "",
  paid_amount: 0,
  payment_method: "cash",
  items: [],
});
const editingPurchaseId = ref(null);

// Черновик накладной сохраняется в localStorage, чтобы случайное обновление
// страницы (F5) не стирало уже подобранные товары и поставщика
const PURCHASE_DRAFT_KEY = "purchase_draft_v1";

const saveDraftToStorage = () => {
  if (!import.meta.client || editingPurchaseId.value) return;
  if (!form.value.supplier_id && form.value.items.length === 0) {
    localStorage.removeItem(PURCHASE_DRAFT_KEY);
    return;
  }
  localStorage.setItem(PURCHASE_DRAFT_KEY, JSON.stringify(form.value));
};

const clearDraftFromStorage = () => {
  if (!import.meta.client) return;
  localStorage.removeItem(PURCHASE_DRAFT_KEY);
};

const restoreDraftFromStorage = () => {
  if (!import.meta.client) return;
  try {
    const raw = localStorage.getItem(PURCHASE_DRAFT_KEY);
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (draft && (draft.items?.length || draft.supplier_id)) {
      form.value = { supplier_id: "", paid_amount: 0, payment_method: "cash", items: [], ...draft };
      activeTab.value = "create";
      uiStore.success("Восстановлен несохранённый черновик приёма товара");
    }
  } catch (e) {
    console.error("Failed to restore purchase draft", e);
  }
};

let draftSaveTimer = null;
watch(
  form,
  () => {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(saveDraftToStorage, 300);
  },
  { deep: true },
);

// Защита от случайного обновления/закрытия страницы, пока приём не
// подтверждён: браузер спросит подтверждение, а при переходе внутри
// приложения — покажем свой диалог
const hasUnsavedChanges = computed(
  () =>
    activeTab.value === "create" &&
    (form.value.items.length > 0 || !!form.value.supplier_id),
);

const handleBeforeUnload = (e) => {
  if (!hasUnsavedChanges.value) return;
  e.preventDefault();
  e.returnValue = "";
};

const isPurchasesModalOpen = () =>
  showProductPicker.value ||
  showAddProductModal.value ||
  showAddSupplierModal.value ||
  showAddCategoryModal.value ||
  showPaymentModal.value ||
  showPrintModal.value;

// Insert — быстрый вызов "Вставить товар" без мыши, как на кассе.
// Сканер штрих-кода шлёт символы очень быстро и завершает Enter — ловим
// их, пока фокус не в поле ввода и открыта вкладка приёма, и сразу
// добавляем товар в накладную по артикулу (SKU).
const handleGlobalKeydown = (e) => {
  if (e.key === "Insert") {
    if (activeTab.value !== "create" || showProductPicker.value) return;
    e.preventDefault();
    showProductPicker.value = true;
    return;
  }

  if (
    activeTab.value !== "create" ||
    isPurchasesModalOpen() ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)
  ) {
    return;
  }

  const now = Date.now();
  if (now - lastBarcodeKeyTime.value > 150) {
    barcodeBuffer.value = "";
  }
  lastBarcodeKeyTime.value = now;

  if (e.key === "Enter") {
    if (barcodeBuffer.value.length > 2) {
      e.preventDefault();
      addItemByBarcode(barcodeBuffer.value);
    }
    barcodeBuffer.value = "";
  } else if (e.key.length === 1) {
    barcodeBuffer.value += e.key;
  }
};

onBeforeRouteLeave(async () => {
  if (!hasUnsavedChanges.value) return true;
  return await uiStore.showConfirm(
    "Покинуть страницу?",
    "В текущем приёме есть несохранённые товары. Уйти без оприходования?",
  );
});

const confirmDiscardDraft = async (message) => {
  if (form.value.items.length === 0 && !form.value.supplier_id) return true;
  return await uiStore.showConfirm("Очистить текущий приём?", message);
};

const clearItems = async () => {
  if (form.value.items.length === 0) return;
  const proceed = await confirmDiscardDraft(
    "Все добавленные товары будут удалены из текущего приёма.",
  );
  if (proceed) {
    form.value.items = [];
    Object.keys(selectedItems).forEach((key) => delete selectedItems[key]);
  }
};

const showPaymentModal = ref(false);
const selectedPurchaseForPayment = ref(null);
const paymentForm = ref({
  amount: 0,
  payment_method: "cash",
});

const openPaymentModal = (purchase) => {
  selectedPurchaseForPayment.value = purchase;
  paymentForm.value.amount = purchaseDebt(purchase);
  showPaymentModal.value = true;
};

const handleRegisterPayment = async () => {
  if (!selectedPurchaseForPayment.value || paymentForm.value.amount <= 0) {
    uiStore.error("Введите корректную сумму");
    return;
  }
  if (isSubmitting.value) return;
  isSubmitting.value = true;
  try {
    await registerSupplierPayment(
      selectedPurchaseForPayment.value.id,
      paymentForm.value,
    );
    uiStore.success("Оплата успешно зарегистрирована");
    showPaymentModal.value = false;
    await loadData();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось сохранить оплату"));
  } finally {
    isSubmitting.value = false;
  }
};

const showAddSupplierModal = ref(false);
const showAddProductModal = ref(false);
const showAddCategoryModal = ref(false);
const newSupplierForm = ref({ name: "", phone: "", email: "", address: "" });
const newCategoryForm = ref({ name: "", description: "" });
const supplierSearch = ref("");

const categories = ref([]);
const newProductForm = ref({
  name: "",
  sku: "",
  purchase_price: "",
  price: "",
  category_id: "",
  is_active: true,
  in_stock: true,
  unit: "шт",
  package_unit: null,
  package_size: null,
  package_price: null,
  package_purchase_price: null,
});
const quickSellByPackage = ref(false);
const QUICK_UNIT_OPTIONS = ["шт", "уп", "кг", "г", "л", "м", "м²", "м³", "пара", "компл", "рулон", "мешок", "бухта"];
watch(quickSellByPackage, (enabled) => {
  if (!enabled) {
    newProductForm.value.package_unit = null;
    newProductForm.value.package_size = null;
    newProductForm.value.package_price = null;
    newProductForm.value.package_purchase_price = null;
  } else {
    if (!newProductForm.value.package_unit) newProductForm.value.package_unit = "рулон";
    if (!newProductForm.value.package_size) newProductForm.value.package_size = 1;
  }
});
const productErrors = ref({});
const isProductSaving = ref(false);

const filteredSuppliers = computed(() => {
  if (!supplierSearch.value) return suppliers.value;
  const q = normalizeSearchText(supplierSearch.value);
  const direct = suppliers.value.filter((s) => normalizeSearchText(s.name).includes(q));
  return direct.length ? direct : fuzzyFilter(suppliers.value, q);
});

const handleQuickAddSupplier = async () => {
  if (!newSupplierForm.value.name) {
    uiStore.error("Имя поставщика обязательно");
    return;
  }
  try {
    const res = await createSupplier(newSupplierForm.value);
    const newSup = res.data || res;
    await loadData();
    form.value.supplier_id = newSup.id;
    showAddSupplierModal.value = false;
    newSupplierForm.value = { name: "", phone: "", email: "", address: "" };
    uiStore.success("Поставщик добавлен и выбран");
  } catch (error) {
    uiStore.error("Ошибка при добавлении поставщика");
  }
};

const handleQuickAddProduct = async () => {
  productErrors.value = {};
  isProductSaving.value = true;
  try {
    const res = await createProduct(newProductForm.value);
    uiStore.success("Товар успешно создан!");
    addItem(res.data || res);
    showAddProductModal.value = false;

    newProductForm.value = {
      name: "",
      sku: "",
      purchase_price: "",
      price: "",
      category_id: "",
      is_active: true,
      in_stock: true,
      unit: "шт",
      package_unit: null,
      package_size: null,
      package_price: null,
      package_purchase_price: null,
    };
    quickSellByPackage.value = false;
  } catch (error) {
    if (error.data?.errors) {
      productErrors.value = error.data.errors;
    } else {
      uiStore.error("Ошибка при создании товара");
    }
  } finally {
    isProductSaving.value = false;
  }
};

const handleQuickAddCategory = async () => {
  if (!newCategoryForm.value.name) {
    uiStore.error("Название категории обязательно");
    return;
  }
  try {
    const res = await createCategory(newCategoryForm.value);
    const newCat = res.data || res;

    const cats = await getCategories();
    categories.value = Array.isArray(cats) ? cats : cats.data || [];

    newProductForm.value.category_id = newCat.id;

    showAddCategoryModal.value = false;
    newCategoryForm.value = { name: "", description: "" };
    uiStore.success("Категория добавлена");
  } catch (error) {
    console.error(error);
    uiStore.error("Ошибка при создании категории");
  }
};

// Открывается из модалки выбора товара — закрываем её на время создания
// нового товара, чтобы модалки не накладывались друг на друга
const openAddProductModal = async () => {
  showProductPicker.value = false;
  if (categories.value.length === 0) {
    const res = await getCategories();
    categories.value = Array.isArray(res) ? res : res.data || [];
  }

  // Артикул пустой по умолчанию — обычно его сканируют штрих-кодом
  showAddProductModal.value = true;
};

const handleGenerateSku = async () => {
  try {
    const res = await generateSku();
    newProductForm.value.sku = res.sku;
  } catch (e) {
    uiStore.error("Ошибка при генерации SKU");
  }
};

// Сканер штрих-кода в конце ввода отправляет Enter — по умолчанию это
// сабмитило бы форму создания товара. Вместо этого просто переводим
// фокус на следующее поле, как Tab
const focusNextField = (e) => {
  e.preventDefault();
  const form = e.target.closest("form");
  if (!form) return;
  const focusable = Array.from(
    form.querySelectorAll("input, select, textarea"),
  ).filter((el) => !el.disabled && el.offsetParent !== null);
  const idx = focusable.indexOf(e.target);
  const next = focusable[idx + 1];
  if (next) {
    next.focus();
    if (typeof next.select === "function") next.select();
  }
};

const loadData = async () => {
  loading.value = true;
  try {
    const params = {
      ...filters.value,
      supplier_id: filters.value.supplier_id || undefined,
      status: filters.value.status || undefined,
      date_from: filters.value.date_from || undefined,
      date_to: filters.value.date_to || undefined,
      search: filters.value.search || undefined,
    };

    const [pResponse, sResponse] = await Promise.allSettled([
      getPurchases(params),
      getSuppliers(),
    ]);

    if (pResponse.status === "fulfilled") {
      const data = pResponse.value;
      if (data && data.data && Array.isArray(data.data)) {
        purchaseData.value = data;
        purchases.value = data.data;
      } else {
        purchases.value = Array.isArray(data) ? data : [];
        purchaseData.value = {
          data: purchases.value,
          current_page: 1,
          last_page: 1,
          total: purchases.value.length,
        };
      }
    }

    if (sResponse.status === "fulfilled") {
      const data = sResponse.value;
      suppliers.value = Array.isArray(data) ? data : data?.data || [];
    }
  } catch (error) {
    console.error("Error loading data:", error);
    uiStore.error("Ошибка при загрузке данных");
  } finally {
    loading.value = false;
  }
};

const changePage = (page) => {
  if (page < 1 || page > purchaseData.value.last_page) return;
  filters.value.page = page;
  loadData();
  window.scrollTo({ top: 0, behavior: "smooth" });
};

// Ссылки на инпуты "Кол-во" по индексу строки — чтобы после добавления
// товара сразу поставить туда фокус (быстро набрать количество).
// Индекс, а не product_id: один и тот же товар может быть в приёме
// несколькими строками (разные партии/цены), тогда product_id не уникален.
const qtyInputRefs = {};
const setQtyInputRef = (index, el) => {
  if (el) qtyInputRefs[index] = el;
  else delete qtyInputRefs[index];
};

const focusQuantityInput = async (index) => {
  await nextTick();
  const el = qtyInputRefs[index];
  if (el) {
    el.focus();
    el.select();
  }
};

// Символы не перехватываем: они попадают в поле как обычно, а решение
// "скан или количество" принимаем по Enter по накопленной серии:
// - длинная серия (>= 8 символов — длина EAN-8/EAN-13, такое количество
//   не вводят) — это штрих-код, даже если сканер шлёт символы медленно;
// - короткая серия, все символы которой шли быстрее человека — тоже скан.
// В обоих случаях поле возвращается к значению до серии и товар
// добавляется в накладную (как при сканировании вне поля).
// Раньше порог 40 мс сбрасывал буфер на каждом символе медленного
// сканера, и по Enter код терялся, а в поле "Кол-во" оставался штрих-код.
const QTY_SCAN_MAX_GAP_MS = 40;
const BARCODE_MIN_LENGTH = 8;

const resetQtySession = () => {
  qtySession.index = null;
  qtySession.base = null;
  qtySession.typed = "";
  qtySession.allFast = true;
  qtySession.lastTime = 0;
};

const handleQtyKeydown = (e, index) => {
  if (e.key === "Enter") {
    const { base, typed, allFast } = qtySession;
    const item = form.value.items[index];
    resetQtySession();

    const isScan =
      typed.length >= BARCODE_MIN_LENGTH || (typed.length > 2 && allFast);
    if (isScan && item && base !== null) {
      e.preventDefault();
      item.quantity = base;
      addItemByBarcode(typed);
    }
    return;
  }

  if (e.key === "Backspace" || e.key === "Delete") {
    // Ручная правка — это не скан
    resetQtySession();
    qtySession.allFast = false;
    return;
  }

  if (e.key.length !== 1) return;

  const now = Date.now();
  if (qtySession.base === null || qtySession.index !== index) {
    // Первый символ серии: значение в модели ещё не изменено, запоминаем его
    qtySession.index = index;
    qtySession.base = form.value.items[index].quantity;
    qtySession.typed = "";
    qtySession.allFast = true;
  } else if (now - qtySession.lastTime > QTY_SCAN_MAX_GAP_MS) {
    qtySession.allFast = false;
  }
  qtySession.lastTime = now;
  qtySession.typed += e.key;
};

// Камера телефона: сканируем подряд. Поле количества не фокусируем, иначе после
// каждого скана выезжает клавиатура и закрывает камеру.
const cameraScanRef = ref(null);
const cameraStatus = ref("");

const handleCameraScan = (code) => {
  if (isPurchasesModalOpen()) return;
  cameraStatus.value = "";
  addItemByBarcode(code, { fromCamera: true });
};

const addItem = (product, { focus = true } = {}) => {
  const existingIndex = form.value.items.findIndex(
    (i) => i.product_id === product.id,
  );
  if (existingIndex !== -1) {
    form.value.items[existingIndex].quantity++;
    if (focus) focusQuantityInput(existingIndex);
  } else {
    const isPackage = !!product.package_unit;
    const unitBuyPrice = parseFloat(product.purchase_price || product.price || 0);
    const unitSalePrice = parseFloat(product.price || 0);
    // Если закупочная цена упаковки не задана на товаре — берём разумную
    // стартовую оценку (цена за базовую единицу × размер упаковки), её
    // всегда можно поправить вручную прямо в строке приёма.
    const packageBuyPrice = parseFloat(
      product.package_purchase_price || unitBuyPrice * (product.package_size || 1) || 0,
    );
    const packageSalePrice = parseFloat(product.package_price || 0);

    form.value.items.push({
      product_id: product.id,
      name: product.name,
      sku: product.sku || "",
      quantity: 1,
      buy_price: isPackage ? packageBuyPrice : unitBuyPrice,
      sale_price: isPackage ? packageSalePrice : unitSalePrice,
      // Цена со скидки из карточки — только подсказка: в закупке её не меняем
      promo_price: parseFloat(product.sale_price || 0) || null,
      // "Карманы" для обеих цен — переключение шт/уп не теряет введённое
      // вручную значение (см. toggleItemPackageMode).
      unit_buy_price: unitBuyPrice,
      unit_sale_price: unitSalePrice,
      package_buy_price: packageBuyPrice,
      package_sale_price: packageSalePrice,
      notes: "",
      unit: product.unit || "шт",
      package_unit: product.package_unit || null,
      package_size: product.package_size || null,
      // Если у товара настроена упаковка — по умолчанию приходуем ею
      // (так же, как на кассе): безопаснее для типового случая "пришла коробка".
      is_package: isPackage,
    });
    if (focus) focusQuantityInput(form.value.items.length - 1);
  }
};

// Переключение шт/уп на строке приёма: сохраняет текущий ввод в "карман"
// того режима, из которого уходим, и подставляет запомненное значение
// для режима, в который переходим — переключение туда-обратно не теряет
// вручную введённые цены.
const toggleItemPackageMode = (item, wantPackage) => {
  if (item.is_package === wantPackage) return;
  if (item.is_package) {
    item.package_buy_price = item.buy_price;
    item.package_sale_price = item.sale_price;
  } else {
    item.unit_buy_price = item.buy_price;
    item.unit_sale_price = item.sale_price;
  }
  item.is_package = wantPackage;
  item.buy_price = wantPackage ? item.package_buy_price : item.unit_buy_price;
  item.sale_price = wantPackage ? item.package_sale_price : item.unit_sale_price;
};

const removeItem = (index) => {
  form.value.items.splice(index, 1);
  // selectedItems привязан по индексу строки — после удаления индексы
  // сдвигаются, поэтому сбрасываем отметки, чтобы «выбранность» не
  // перескочила на другой товар.
  Object.keys(selectedItems).forEach((key) => delete selectedItems[key]);
};

const addItemByBarcode = async (code, { fromCamera = false } = {}) => {
  if (isBarcodeLookup.value) return;
  isBarcodeLookup.value = true;
  try {
    const res = await getProductsForBarcode(
      { search: code, search_strict: true, per_page: 5 },
      { noCache: true },
    );
    const results = Array.isArray(res) ? res : res?.data || [];
    const match =
      results.find((p) => String(p.sku).trim() === code) ||
      (results.length === 1 ? results[0] : null);

    if (!match) {
      uiStore.info(`Товар со штрих-кодом «${code}» не найден — создайте новый`);
      cameraScanRef.value?.close();
      await openAddProductModal();
      newProductForm.value.sku = code;
      return;
    }
    addItem(match, { focus: !fromCamera });
    if (fromCamera) {
      const row = form.value.items.find((i) => i.product_id === match.id);
      cameraStatus.value = `${match.name} — ${row?.quantity}`;
    }
  } catch (e) {
    uiStore.error("Не удалось найти товар по штрих-коду");
  } finally {
    isBarcodeLookup.value = false;
  }
};

const totalAmount = computed(() => {
  return form.value.items.reduce(
    (sum, item) => sum + item.quantity * item.buy_price,
    0,
  );
});

// Проверка цен в строке приёма: продажа ниже закупки (убыток с каждой единицы),
// нулевые или пустые цены. Пустая строка — всё в порядке.
const itemPriceProblem = (item) => {
  const buy = Number(item.buy_price) || 0;
  const sale = Number(item.sale_price) || 0;
  if (buy <= 0) return "Не указана цена закупки";
  if (sale <= 0) return "Не указана цена продажи";
  if (sale < buy) {
    const loss = Math.round((buy - sale) * 100) / 100;
    return `Продажа ниже закупки на ${loss.toLocaleString("ru-RU")} сом — убыток`;
  }
  return "";
};

// Новая цена продажи оказалась не выше цены со скидкой — сервер снял скидку
const warnPromoReset = (saved) => {
  const names = saved?.promo_reset;
  if (Array.isArray(names) && names.length) {
    uiStore.error(`Цена со скидкой снята (новая цена не выше неё): ${names.join(", ")}`);
  }
};

const handleSubmit = async () => {
  if (!form.value.supplier_id || form.value.items.length === 0) {
    uiStore.error("Заполните все поля и добавьте хотя бы один товар");
    return;
  }
  // Двойной клик создавал две закупки — двойной остаток и долг поставщику
  if (isSubmitting.value) return;

  const problems = form.value.items.filter((i) => itemPriceProblem(i));
  if (problems.length) {
    const names = problems
      .slice(0, 3)
      .map((i) => i.name)
      .join(", ");
    const more = problems.length > 3 ? ` и ещё ${problems.length - 3}` : "";
    const okPrices = await uiStore.showConfirm(
      "Проверьте цены",
      `Подозрительные цены (продажа ниже закупки или не заполнена): ${names}${more}. Всё равно продолжить?`,
    );
    if (!okPrices) return;
  }

  // Подтверждение, как у возврата поставщику: окно выбора товара закрывается
  // само, и случайный второй клик на этом месте проводил приём
  const positions = form.value.items.length;
  const ok = await uiStore.showConfirm(
    editingPurchaseId.value ? "Обновить оприходование?" : "Оприходовать поставку?",
    `Позиций: ${positions}, сумма: ${formatPrice(totalAmount.value)}. Остатки и долг поставщику будут изменены.`,
  );
  if (!ok) return;

  isSubmitting.value = true;

  try {
    if (editingPurchaseId.value) {
      const saved = await updatePurchase(editingPurchaseId.value, form.value);
      uiStore.success("Запись о закупке успешно обновлена!");
      warnPromoReset(saved);
    } else {
      const saved = await createPurchase(form.value);
      uiStore.success("Поставка успешно оприходована!");
      warnPromoReset(saved);
    }
    clearDraftFromStorage();
    cancelEdit();
    loadData();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Ошибка при сохранении: сервер не отвечает"));
  } finally {
    isSubmitting.value = false;
  }
};

const isSubmitting = ref(false);

const handleEdit = (purchase) => {
  editingPurchaseId.value = purchase.id;
  form.value = {
    supplier_id: purchase.supplier_id,
    paid_amount: purchase.paid_amount,
    items: purchase.items.map((item) => {
      const product = item.product || {};
      const isPackage = !!item.is_package;
      // Товар мог храниться в приёме в режиме "уп." или "шт." — восстанавливаем
      // обе цены-"кармана", чтобы переключатель мешок/кг работал сразу же,
      // как и при добавлении нового товара (см. addItem).
      const unitBuyPrice = parseFloat(
        !isPackage
          ? item.buy_price
          : product.purchase_price || product.price || 0,
      );
      const packageBuyPrice = parseFloat(
        isPackage
          ? item.buy_price
          : product.package_purchase_price || unitBuyPrice * (product.package_size || 1) || 0,
      );
      // PurchaseItem не хранит цену продажи отдельно от товара — берём
      // текущие цены товара для обоих "карманов", как и раньше делал sale_price.
      const unitSalePrice = parseFloat(product.price || 0);
      const packageSalePrice = parseFloat(product.package_price || 0);

      return {
        product_id: item.product_id,
        name: product.name || "Товар",
        sku: product.sku || "",
        // С сервера числа приходят строками ("24.000", "250.00") — в полях
        // это давало "24,000" и "250,00"; приводим к числам
        quantity: Number(item.quantity) || 0,
        buy_price: Number(item.buy_price) || 0,
        sale_price: isPackage ? packageSalePrice : unitSalePrice,
        promo_price: parseFloat(product.sale_price || 0) || null,
        unit_buy_price: unitBuyPrice,
        unit_sale_price: unitSalePrice,
        package_buy_price: packageBuyPrice,
        package_sale_price: packageSalePrice,
        unit: product.unit || "шт",
        package_unit: product.package_unit || null,
        package_size: product.package_size || null,
        is_package: isPackage,
      };
    }),
  };
  Object.keys(selectedItems).forEach((key) => delete selectedItems[key]);
  activeTab.value = "create";
};

const cancelEdit = () => {
  editingPurchaseId.value = null;
  form.value = { supplier_id: "", paid_amount: 0, payment_method: "cash", items: [] };
  Object.keys(selectedItems).forEach((key) => delete selectedItems[key]);
  activeTab.value = "list";
};

const handleDelete = async (id) => {
  const confirmed = await uiStore.showConfirm(
    "Удаление закупки",
    "Вы уверены? Это действие может повлиять на остатки товаров.",
  );
  if (!confirmed) return;

  try {
    await deletePurchase(id);
    uiStore.success("Запись удалена");
    loadData();
  } catch (error) {
    uiStore.error(error?.data?.message || "Ошибка при удалении");
  }
};

const formatPrice = (price) => {
  return (parseFloat(price) || 0).toLocaleString("ru-RU") + " сом";
};

// Возвращённое поставщику оплачивать не нужно
const purchaseDebt = (p) =>
  Math.round(
    Math.max(
      0,
      (parseFloat(p.total_amount) || 0) -
        (parseFloat(p.paid_amount) || 0) -
        (parseFloat(p.returned_amount) || 0),
    ) * 100,
  ) / 100;
const isPurchaseUnpaid = (p) => purchaseDebt(p) > 0.009;

const goToSupplierReturn = (purchase) => {
  navigateTo({
    path: "/admin/supplier-returns",
    query: { purchase_id: purchase.id, supplier_id: purchase.supplier_id },
  });
};

onMounted(async () => {
  await loadData();
  restoreDraftFromStorage();
  if (import.meta.client) {
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("keydown", handleGlobalKeydown);
  }
});

onUnmounted(() => {
  if (import.meta.client) {
    window.removeEventListener("beforeunload", handleBeforeUnload);
    window.removeEventListener("keydown", handleGlobalKeydown);
  }
});
</script>

<template>
  <div
    class="adm-page purchases-page p-3 p-md-4"
    :class="{ 'purchases-fill': activeTab === 'create' }"
  >
    <div class="adm-head header-card glass-header text-white rounded-4 shadow-sm p-3">
      <div class="adm-head-title">
        <h1 class="h4 mb-0">Склад: приём и закупки</h1>
        <p class="mb-0 text-white-50 small">Входящие поставки товаров</p>
      </div>
      <div class="tab-switcher p-1 rounded-pill bg-white bg-opacity-10 border border-white border-opacity-10 d-flex">
        <button class="btn-tab" :class="{ active: activeTab === 'list' }" @click="activeTab = 'list'">
          <i class="bi bi-clock-history me-1"></i>История
        </button>
        <button class="btn-tab" :class="{ active: activeTab === 'create' }" @click="activeTab = 'create'">
          <i class="bi bi-plus-circle-fill me-1"></i>{{ editingPurchaseId ? "Правка приёма" : "Новый приём" }}
        </button>
      </div>
    </div>

    <div v-if="activeTab === 'list'" class="animate-fade-in">
      <div class="card border-0 shadow-sm rounded-4 p-3 mb-3 bg-white">
        <div class="adm-filters">
          <div>
            <label class="form-label">С даты</label>
            <input v-model="filters.date_from" type="date" class="form-control rounded-3" @change="loadData" />
          </div>
          <div>
            <label class="form-label">По дату</label>
            <input v-model="filters.date_to" type="date" class="form-control rounded-3" @change="loadData" />
          </div>
          <div>
            <label class="form-label">Поставщик</label>
            <select v-model="filters.supplier_id" class="form-select rounded-3" @change="loadData">
              <option value="">Все</option>
              <option v-for="s in suppliers" :key="s.id" :value="s.id">{{ s.name }}</option>
            </select>
          </div>
          <div>
            <label class="form-label">Статус</label>
            <select v-model="filters.status" class="form-select rounded-3" @change="loadData">
              <option value="">Все</option>
              <option value="completed">✅ Выполнено</option>
              <option value="pending">⏳ Ожидает</option>
              <option value="cancelled">❌ Отменено</option>
            </select>
          </div>
          <div class="adm-filter-full">
            <label class="form-label">Поиск</label>
            <div class="d-flex gap-2">
              <input v-model="filters.search" type="text" placeholder="№ или поставщик…" class="form-control rounded-3" />
              <button class="adm-ico primary flex-shrink-0" style="width: 38px; height: 38px;" title="Обновить" @click="loadData">
                <i class="bi bi-arrow-clockwise" :class="{ spin: loading }"></i>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="card border-0 shadow-sm rounded-4 overflow-hidden">
        <div v-if="loading && purchases.length === 0" class="adm-empty">
          <div class="spinner-border text-primary"></div>
        </div>
        <div v-else-if="purchases.length === 0" class="adm-empty">
          <i class="bi bi-truck fs-1 d-block mb-2 opacity-50"></i>
          Приёмов не найдено
        </div>
        <template v-else>
          <!-- Телефон -->
          <div class="adm-mlist d-md-none" :class="{ 'opacity-50': loading }">
            <div v-for="p in purchases" :key="p.id" class="adm-mcard">
              <div class="adm-mline">
                <span class="adm-mtitle">#{{ p.purchase_number || p.id }} · {{ p.supplier?.name || "Прямая поставка" }}</span>
                <span class="adm-mval">{{ formatPrice(p.total_amount) }}</span>
              </div>
              <div class="adm-mline">
                <span class="adm-msub">
                  {{ new Date(p.created_at).toLocaleDateString("ru-RU") }} · {{ p.items?.length || 0 }} поз. ·
                  <span :class="isPurchaseUnpaid(p) ? 'text-danger' : 'text-success'">
                    оплачено {{ formatPrice(p.paid_amount) }}
                  </span>
                </span>
              </div>
              <div class="adm-mline justify-content-end">
                <div class="adm-mactions">
                  <button class="adm-ico danger" title="Накладная PDF" @click="downloadPurchaseInvoice(p.id)">
                    <i class="bi bi-file-earmark-pdf"></i>
                  </button>
                  <button v-if="isPurchaseUnpaid(p)" class="adm-ico success" title="Внести оплату" @click="openPaymentModal(p)">
                    <i class="bi bi-cash-coin"></i>
                  </button>
                  <button class="adm-ico primary" title="Правка" @click="handleEdit(p)">
                    <i class="bi bi-pencil"></i>
                  </button>
                  <button
                    v-if="authStore.hasPermission('supplier_returns.manage')"
                    class="adm-ico warning"
                    title="Вернуть поставщику"
                    @click="goToSupplierReturn(p)"
                  >
                    <i class="bi bi-arrow-return-left"></i>
                  </button>
                  <button v-if="authStore.hasPermission('purchases.delete')" class="adm-ico danger" title="Удалить" @click="handleDelete(p.id)">
                    <i class="bi bi-trash"></i>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Планшет и десктоп -->
          <div class="adm-table-wrap d-none d-md-block" style="max-height: calc(100vh - 380px); min-height: 240px;" :class="{ 'opacity-50': loading }">
            <table class="adm-table">
              <thead>
                <tr>
                  <th>№ ПНК</th>
                  <th>Дата</th>
                  <th>Поставщик</th>
                  <th class="text-center">Позиций</th>
                  <th class="text-end">Сумма</th>
                  <th class="text-end">Оплачено</th>
                  <th class="text-end">Долг</th>
                  <th class="text-end">Действия</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="p in purchases" :key="p.id">
                  <td class="adm-nowrap fw-bold">#{{ p.purchase_number || p.id }}</td>
                  <td class="adm-nowrap text-muted">{{ new Date(p.created_at).toLocaleDateString("ru-RU") }}</td>
                  <td class="adm-clip fw-semibold" :title="p.supplier?.name">{{ p.supplier?.name || "Прямая поставка" }}</td>
                  <td class="text-center adm-nowrap">
                    <span class="badge bg-light text-primary border rounded-pill">{{ p.items?.length || 0 }}</span>
                  </td>
                  <td class="text-end adm-nowrap fw-bold">{{ formatPrice(p.total_amount) }}</td>
                  <td class="text-end adm-nowrap text-success">{{ formatPrice(p.paid_amount) }}</td>
                  <td class="text-end adm-nowrap" :class="isPurchaseUnpaid(p) ? 'text-danger fw-bold' : 'text-muted'">
                    {{ isPurchaseUnpaid(p) ? formatPrice(purchaseDebt(p)) : "—" }}
                  </td>
                  <td class="text-end adm-nowrap">
                    <div class="d-inline-flex gap-1">
                      <button class="adm-ico danger" title="Накладная PDF" @click="downloadPurchaseInvoice(p.id)">
                        <i class="bi bi-file-earmark-pdf"></i>
                      </button>
                      <button v-if="isPurchaseUnpaid(p)" class="adm-ico success" title="Внести оплату" @click="openPaymentModal(p)">
                        <i class="bi bi-cash-coin"></i>
                      </button>
                      <button class="adm-ico primary" title="Правка" @click="handleEdit(p)">
                        <i class="bi bi-pencil"></i>
                      </button>
                      <button
                        v-if="authStore.hasPermission('supplier_returns.manage')"
                        class="adm-ico warning"
                        title="Вернуть поставщику"
                        @click="goToSupplierReturn(p)"
                      >
                        <i class="bi bi-arrow-return-left"></i>
                      </button>
                      <button v-if="authStore.hasPermission('purchases.delete')" class="adm-ico danger" title="Удалить" @click="handleDelete(p.id)">
                        <i class="bi bi-trash"></i>
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>

      <div v-if="purchaseData.last_page > 1" class="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-3 px-1">
        <div class="small fw-bold text-muted">
          Всего записей: <span class="text-dark">{{ purchaseData.total }}</span>
        </div>
        <div class="d-flex align-items-center gap-2">
          <button aria-label="Предыдущая страница" class="btn btn-sm btn-light rounded-pill px-3" :disabled="filters.page <= 1" @click="changePage(filters.page - 1)">
            <i class="bi bi-chevron-left"></i>
          </button>
          <span class="small fw-bold">{{ filters.page }} / {{ purchaseData.last_page }}</span>
          <button class="btn btn-sm btn-light rounded-pill px-3" :disabled="filters.page >= purchaseData.last_page" @click="changePage(filters.page + 1)">
            <i class="bi bi-chevron-right"></i>
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="activeTab === 'create'"
      class="row g-4 animate-slide-up h-view-content"
    >
      <div class="col-12">
        <div
          class="card border-0 shadow-sm rounded-4 overflow-hidden h-100 d-flex flex-column"
        >
          <div
            class="p-3 border-bottom bg-white d-flex flex-wrap justify-content-between align-items-center gap-2"
          >
            <h5 class="fw-bold mb-0 me-auto">
              {{
                editingPurchaseId
                  ? "Редактирование приёма"
                  : "Формирование приёма"
              }}
            </h5>
            <div class="d-flex flex-wrap gap-2 receipt-actions">
              <button
                v-if="selectedItemsCount > 0"
                class="btn btn-sm btn-dark rounded-pill px-3"
                @click="openPrintModalBulk"
              >
                <i class="bi bi-tags me-1"></i>Печать этикеток ({{ selectedItemsCount }})
              </button>
              <button
                class="btn btn-sm btn-primary rounded-pill px-3"
                @click="showProductPicker = true"
              >
                <i class="bi bi-plus-lg me-1"></i>Вставить товар
              </button>
              <CommonBarcodeCameraButton
                ref="cameraScanRef"
                class="btn btn-sm btn-outline-primary rounded-pill px-3"
                label="Камера"
                continuous
                :status="cameraStatus"
                @scan="handleCameraScan"
              />
              <button
                v-if="editingPurchaseId"
                class="btn btn-sm btn-outline-secondary rounded-pill"
                @click="cancelEdit"
              >
                Отмена
              </button>
              <button
                class="btn btn-sm btn-outline-danger border-0 rounded-pill"
                @click="clearItems"
              >
                Очистить
              </button>
            </div>
          </div>

          <div class="p-3 bg-light-subtle border-bottom">
            <div class="row g-2 g-md-3">
              <div class="col-md-7">
                <div
                  class="d-flex justify-content-between align-items-center mb-1"
                >
                  <label class="form-label fw-bold small text-secondary mb-0"
                    >Поставщик</label
                  >
                  <button
                    class="btn btn-link btn-sm p-0 text-decoration-none"
                    @click="showAddSupplierModal = true"
                  >
                    <i class="bi bi-plus-circle me-1"></i>Новый
                  </button>
                </div>
                <div class="position-relative">
                  <select
                    v-model="form.supplier_id"
                    class="form-select border-0 bg-white rounded-3 shadow-sm px-3 py-2"
                  >
                    <option value="">Выберите из списка...</option>
                    <option
                      v-for="s in filteredSuppliers"
                      :key="s.id"
                      :value="s.id"
                    >
                      {{ s.name }}
                    </option>
                  </select>
                </div>
              </div>
              <div class="col-md-5">
                <label class="form-label fw-bold small text-secondary"
                  >Сумма оплаты (аванс)</label
                >
                <div
                  class="input-group shadow-sm rounded-3 overflow-hidden border-0"
                >
                  <input
                    v-model.number="form.paid_amount"
                    type="number"
                    class="form-control border-0 bg-white py-2"
                    placeholder="0.00"
                  />
                  <span class="input-group-text border-0 bg-white text-muted"
                    >сом</span
                  >
                  <select
                    v-model="form.payment_method"
                    class="form-select border-0 bg-white py-2"
                    style="max-width: 165px"
                    aria-label="Способ оплаты"
                  >
                    <option value="cash">Наличные</option>
                    <option value="bank_transfer">Безналичные</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div class="receipt-builder p-0 flex-grow-1 overflow-auto">
            <table class="table mb-0 align-middle receipt-table">
              <thead class="bg-light sticky-top" style="z-index: 5">
                <tr
                  style="
                    font-size: 0.75rem;
                    color: #64748b;
                    text-transform: uppercase;
                  "
                >
                  <th width="36" class="text-center">
                    <input
                      type="checkbox"
                      class="form-check-input"
                      :checked="isAllItemsSelected"
                      @change="toggleSelectAllItems"
                    />
                  </th>
                  <th width="120">Штрих-код</th>
                  <th class="ps-4">Наименование</th>
                  <th width="90" class="text-center">Кол-во</th>
                  <th width="140">Цена зак.</th>
                  <th width="140">Цена продажи</th>
                  <th width="140" class="text-end">Итого</th>
                  <th width="60"></th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(item, index) in form.items"
                  :key="item.product_id + '-' + index"
                  class="receipt-item-row"
                >
                  <td class="text-center rc-chk">
                    <input
                      type="checkbox"
                      class="form-check-input"
                      v-model="selectedItems[index]"
                    />
                  </td>
                  <td class="text-muted small font-monospace rc-sku">
                    {{ item.sku || "—" }}
                  </td>
                  <td class="ps-4 rc-name">
                    <div class="fw-bold text-dark small">{{ item.name }}</div>
                    <div
                      v-if="item.product_id"
                      class="text-primary font-monospace"
                      style="font-size: 0.7rem"
                      title="Артикул для кассы (F2)"
                    >
                      Арт. {{ item.product_id }}
                    </div>
                    <div
                      v-if="item.package_unit"
                      class="btn-group btn-group-sm mt-1"
                      role="group"
                    >
                      <button
                        type="button"
                        class="btn py-0 px-2"
                        style="font-size: 0.75rem"
                        :class="item.is_package ? 'btn-primary' : 'btn-outline-secondary'"
                        @click="toggleItemPackageMode(item, true)"
                      >
                        {{ item.package_unit }}
                      </button>
                      <button
                        type="button"
                        class="btn py-0 px-2"
                        style="font-size: 0.75rem"
                        :class="!item.is_package ? 'btn-primary' : 'btn-outline-secondary'"
                        @click="toggleItemPackageMode(item, false)"
                      >
                        {{ item.unit }}
                      </button>
                    </div>
                    <div v-if="itemPriceProblem(item)" class="rc-warn">
                      <i class="bi bi-exclamation-triangle-fill me-1"></i>{{ itemPriceProblem(item) }}
                    </div>
                  </td>
                  <td class="rc-qty" data-label="Кол-во">
                    <input
                      :ref="(el) => setQtyInputRef(index, el)"
                      v-model.number="item.quantity"
                      type="number"
                      class="form-control form-control-sm border-0 bg-light rounded-pill text-center font-monospace"
                      min="1"
                      step="any"
                      inputmode="decimal"
                      @keydown="(e) => handleQtyKeydown(e, index)"
                      @keyup.enter="$event.target.blur()"
                    />
                    <div
                      v-if="item.package_unit && item.is_package"
                      class="text-muted text-center mt-1"
                      style="font-size: 0.75rem"
                    >
                      = {{ (item.quantity * item.package_size).toLocaleString("ru-RU") }} {{ item.unit }}
                    </div>
                  </td>
                  <td class="rc-buy" data-label="Закуп">
                    <div class="input-group input-group-sm">
                      <input
                        v-model.number="item.buy_price"
                        type="number"
                        inputmode="decimal"
                        class="form-control border-0 bg-light rounded-start-pill ps-3"
                        :class="{ 'price-bad': !(item.buy_price > 0) }"
                        step="0.01"
                        @keyup.enter="$event.target.blur()"
                      />
                      <span
                        class="input-group-text border-0 bg-light rounded-end-pill pe-2 text-muted"
                        style="font-size: 0.75rem"
                        >сом</span
                      >
                    </div>
                  </td>
                  <td class="rc-sale" data-label="Продажа">
                    <div class="input-group input-group-sm">
                      <input
                        v-model.number="item.sale_price"
                        type="number"
                        inputmode="decimal"
                        class="form-control border-0 bg-light rounded-start-pill ps-3"
                        :class="{ 'price-bad': !(item.sale_price > 0) || item.sale_price < item.buy_price }"
                        step="0.01"
                        @keyup.enter="$event.target.blur()"
                      />
                      <span
                        class="input-group-text border-0 bg-light rounded-end-pill pe-2 text-muted"
                        style="font-size: 0.75rem"
                        >сом</span
                      >
                    </div>
                    <div
                      v-if="item.promo_price && !item.is_package"
                      class="text-center mt-1"
                      :class="item.sale_price > item.promo_price ? 'text-success' : 'text-danger'"
                      style="font-size: 0.7rem"
                    >
                      {{
                        item.sale_price > item.promo_price
                          ? `сейчас акция: ${item.promo_price}`
                          : `акция ${item.promo_price} будет снята`
                      }}
                    </div>
                  </td>
                  <td class="text-end fw-bold text-dark small rc-total">
                    {{
                      formatPrice(item.quantity * item.buy_price).replace(
                        " сом",
                        "",
                      )
                    }}
                  </td>
                  <td class="text-center rc-act">
                    <div class="d-flex align-items-center justify-content-center gap-1">
                      <button
                        class="btn btn-sm btn-link text-secondary p-1 btn-print-label"
                        title="Печать этикетки"
                        @click="openPrintModalForItem(item)"
                      >
                        <i class="bi bi-tag"></i>
                      </button>
                      <button aria-label="Убрать"
                        class="btn btn-sm btn-link text-danger p-1"
                        @click="removeItem(index)"
                      >
                        <i class="bi bi-x-circle"></i>
                      </button>
                    </div>
                  </td>
                </tr>
                <tr v-if="form.items.length === 0">
                  <td
                    colspan="8"
                    class="text-center py-5 text-muted small opacity-75"
                  >
                    <i class="bi bi-cart-plus d-block fs-1 mb-2"></i>
                    Нажмите «Вставить товар», чтобы добавить позиции
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="mt-auto p-3 border-top bg-white shadow-lg receipt-footer">
            <div class="row g-2 align-items-center">
              <div class="col-12 col-sm">
                <div class="text-muted small fw-bold">ОБЩИЙ ИТОГ ПРИЁМА:</div>
                <h2 class="fw-bold text-primary mb-0 receipt-total">
                  {{ formatPrice(totalAmount) }}
                </h2>
              </div>
              <div class="col-12 col-sm-auto">
                <button
                  class="btn btn-receive-large shadow-lg"
                  :class="{ 'btn-warning': editingPurchaseId }"
                  :disabled="form.items.length === 0 || !form.supplier_id || isSubmitting"
                  @click="handleSubmit"
                >
                  <i class="bi bi-check2-circle-fill me-2"></i>
                  {{
                    editingPurchaseId
                      ? "Обновить оприходование"
                      : "Подтвердить и оприходовать"
                  }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <UiBaseModal
      :show="showAddSupplierModal"
      title="Быстрое добавление поставщика"
      @close="showAddSupplierModal = false"
      @submit="handleQuickAddSupplier"
    >
      <div class="p-1">
        <div class="mb-3">
          <label class="form-label fw-bold small">Наименование *</label>
          <input
            v-model="newSupplierForm.name"
            type="text"
            class="form-control rounded-3"
            placeholder="ООО 'Поставка Плюс'"
            required
          />
        </div>
        <div class="row g-3 mb-3">
          <div class="col-md-6">
            <label class="form-label fw-bold small">Телефон</label>
            <input
              v-model="newSupplierForm.phone"
              type="text"
              class="form-control rounded-3"
              placeholder="+996..."
            />
          </div>
          <div class="col-md-6">
            <label class="form-label fw-bold small">Email</label>
            <input
              v-model="newSupplierForm.email"
              type="email"
              class="form-control rounded-3"
              placeholder="info@example.com"
            />
          </div>
        </div>
        <div class="mb-0">
          <label class="form-label fw-bold small">Адрес</label>
          <textarea
            v-model="newSupplierForm.address"
            class="form-control rounded-3"
            rows="3"
            placeholder="Город, улица, дом..."
          ></textarea>
        </div>
      </div>

      <template #footer>
        <div class="d-flex justify-content-end gap-2 w-100">
          <button
            type="button"
            class="btn btn-light px-4 rounded-pill"
            @click="showAddSupplierModal = false"
          >
            Отмена
          </button>
          <button
            type="submit"
            class="btn btn-primary px-4 rounded-pill fw-bold shadow-sm"
          >
            Создать и выбрать
          </button>
        </div>
      </template>
    </UiBaseModal>

    <UiBaseModal
      :show="showAddProductModal"
      title="Создание нового товара"
      @close="showAddProductModal = false; showProductPicker = true"
      @submit="handleQuickAddProduct"
    >
      <div class="p-1">
        <div class="mb-3">
          <label class="form-label fw-bold small">Артикул (SKU) *</label>
          <div class="input-group">
            <input
              v-model="newProductForm.sku"
              type="text"
              class="form-control rounded-start-3"
              :class="{ 'is-invalid': productErrors.sku }"
              placeholder="Отсканируйте штрих-код или введите вручную"
              required
              @keydown.enter="focusNextField"
            />
            <CommonBarcodeCameraButton
              class="btn btn-outline-primary"
              @scan="(code) => (newProductForm.sku = code)"
            />
            <button
              type="button"
              class="btn btn-outline-secondary rounded-end-3"
              @click="handleGenerateSku"
              title="Сгенерировать новый SKU"
            >
              <i class="bi bi-magic"></i>
            </button>
            <div v-if="productErrors.sku" class="invalid-feedback">
              {{ productErrors.sku[0] }}
            </div>
          </div>
        </div>

        <div class="mb-3">
          <label class="form-label fw-bold small">Название товара *</label>
          <input
            v-model="newProductForm.name"
            type="text"
            class="form-control rounded-3"
            :class="{ 'is-invalid': productErrors.name }"
            placeholder="Напр: Молоток отбойный"
            required
            @keydown.enter="focusNextField"
          />
          <div v-if="productErrors.name" class="invalid-feedback">
            {{ productErrors.name[0] }}
          </div>
        </div>

        <div class="mb-3">
          <label class="form-label fw-bold small">Категория *</label>
          <div class="input-group">
            <select
              v-model="newProductForm.category_id"
              class="form-select rounded-start-3"
              :class="{ 'is-invalid': productErrors.category_id }"
              required
              @keydown.enter="focusNextField"
            >
              <option value="">Выберите категорию</option>
              <option v-for="cat in categories" :key="cat.id" :value="cat.id">
                {{ cat.name }}
              </option>
            </select>
            <button
              type="button"
              class="btn btn-outline-secondary rounded-end-3"
              @click="showAddCategoryModal = true"
              title="Добавить категорию"
            >
              <i class="bi bi-plus-lg"></i>
            </button>
            <div v-if="productErrors.category_id" class="invalid-feedback">
              {{ productErrors.category_id[0] }}
            </div>
          </div>
        </div>

        <div class="row g-3 mb-0">
          <div class="col-md-4">
            <label class="form-label fw-bold small">Закупочная цена</label>
            <div class="input-group">
              <input
                v-model.number="newProductForm.purchase_price"
                type="number"
                class="form-control rounded-start-3"
                placeholder="0.00"
                @keydown.enter="focusNextField"
              />
              <span class="input-group-text rounded-end-3 bg-light text-muted"
                >сом</span
              >
            </div>
            <div
              v-if="productErrors.purchase_price"
              class="text-danger small mt-1"
            >
              {{ productErrors.purchase_price[0] }}
            </div>
          </div>
          <div class="col-md-4">
            <label class="form-label fw-bold small">Цена продажи *</label>
            <div class="input-group shadow-none">
              <input
                v-model.number="newProductForm.price"
                type="number"
                class="form-control rounded-start-3"
                :class="{ 'is-invalid': productErrors.price }"
                placeholder="0.00"
                required
                @keydown.enter.prevent
              />
              <span class="input-group-text rounded-end-3 bg-light text-muted"
                >сом</span
              >
              <div v-if="productErrors.price" class="invalid-feedback d-block">
                {{ productErrors.price[0] }}
              </div>
            </div>
          </div>
          <div class="col-md-4">
            <label class="form-label fw-bold small">Ед. измерения</label>
            <select v-model="newProductForm.unit" class="form-select rounded-3">
              <option v-for="u in QUICK_UNIT_OPTIONS" :key="u" :value="u">{{ u }}</option>
            </select>
          </div>
        </div>

        <div class="mt-3">
          <div class="form-check mb-2">
            <input
              id="quickSellByPackage"
              v-model="quickSellByPackage"
              type="checkbox"
              class="form-check-input"
            />
            <label class="form-check-label small" for="quickSellByPackage">
              Продаётся упаковкой (рулон, мешок, бухта — вместе с продажей вразвес)
            </label>
          </div>
          <div v-if="quickSellByPackage" class="row g-3">
            <div class="col-md-6">
              <label class="form-label fw-bold small">Единица упаковки</label>
              <select v-model="newProductForm.package_unit" class="form-select">
                <option v-for="u in QUICK_UNIT_OPTIONS" :key="u" :value="u">{{ u }}</option>
              </select>
            </div>
            <div class="col-md-6">
              <label class="form-label fw-bold small">Размер упаковки</label>
              <input
                v-model.number="newProductForm.package_size"
                type="number"
                step="0.001"
                min="0.001"
                class="form-control"
                placeholder="Напр. 40"
              />
            </div>
            <div class="col-md-6">
              <label class="form-label fw-bold small">Закупочная цена за упаковку</label>
              <div class="input-group">
                <input
                  v-model.number="newProductForm.package_purchase_price"
                  type="number"
                  step="0.01"
                  min="0"
                  class="form-control"
                  placeholder="0.00"
                />
                <span class="input-group-text bg-light text-muted">сом</span>
              </div>
            </div>
            <div class="col-md-6">
              <label class="form-label fw-bold small">Цена продажи за упаковку</label>
              <div class="input-group">
                <input
                  v-model.number="newProductForm.package_price"
                  type="number"
                  step="0.01"
                  min="0"
                  class="form-control"
                  placeholder="0.00"
                />
                <span class="input-group-text bg-light text-muted">сом</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="d-flex justify-content-end gap-2 w-100">
          <button
            type="button"
            class="btn btn-light px-4 rounded-pill"
            @click="showAddProductModal = false; showProductPicker = true"
          >
            Отмена
          </button>
          <button
            type="submit"
            class="btn btn-primary px-4 rounded-pill fw-bold shadow-sm"
            :disabled="isProductSaving"
          >
            <span
              v-if="isProductSaving"
              class="spinner-border spinner-border-sm me-2"
            ></span>
            Создать товар
          </button>
        </div>
      </template>
    </UiBaseModal>

    <UiBaseModal
      :show="showAddCategoryModal"
      title="Создание новой категории"
      @close="showAddCategoryModal = false"
      @submit="handleQuickAddCategory"
    >
      <div class="p-1">
        <div class="mb-3">
          <label class="form-label fw-bold small">Название категории *</label>
          <input
            v-model="newCategoryForm.name"
            type="text"
            class="form-control rounded-3"
            placeholder="Например: Электроинструмент"
            required
          />
        </div>
        <div class="mb-0">
          <label class="form-label fw-bold small">Описание</label>
          <textarea
            v-model="newCategoryForm.description"
            class="form-control rounded-3"
            rows="3"
            placeholder="Описание категории..."
          ></textarea>
        </div>
      </div>

      <template #footer>
        <div class="d-flex justify-content-end gap-2 w-100">
          <button
            type="button"
            class="btn btn-light px-4 rounded-pill"
            @click="showAddCategoryModal = false"
          >
            Отмена
          </button>
          <button
            type="submit"
            class="btn btn-primary px-4 rounded-pill fw-bold shadow-sm"
          >
            Создать
          </button>
        </div>
      </template>
    </UiBaseModal>

    <UiBaseModal
      :show="showPaymentModal"
      title="Регистрация оплаты поставщику"
      @close="showPaymentModal = false"
    >
      <div class="p-1">
        <div class="p-3 bg-light rounded-4 mb-4">
          <div class="d-flex justify-content-between mb-2">
            <span class="text-muted small">Поставщик:</span>
            <span class="fw-bold small">{{
              selectedPurchaseForPayment?.supplier?.name || "Прямая поставка"
            }}</span>
          </div>
          <div class="d-flex justify-content-between mb-2">
            <span class="text-muted small">Общая сумма:</span>
            <span class="fw-bold small">{{
              formatPrice(selectedPurchaseForPayment?.total_amount)
            }}</span>
          </div>
          <div
            v-if="parseFloat(selectedPurchaseForPayment?.returned_amount) > 0"
            class="d-flex justify-content-between mb-2"
          >
            <span class="text-muted small">Возвращено поставщику:</span>
            <span class="fw-bold small">{{
              formatPrice(selectedPurchaseForPayment.returned_amount)
            }}</span>
          </div>
          <div class="d-flex justify-content-between">
            <span class="text-muted small">Остаток долга:</span>
            <span class="fw-bold text-danger">{{
              formatPrice(
                selectedPurchaseForPayment
                  ? purchaseDebt(selectedPurchaseForPayment)
                  : 0,
              )
            }}</span>
          </div>
        </div>

        <div class="mb-4">
          <label class="form-label fw-bold small text-secondary"
            >Сумма платежа</label
          >
          <div
            class="input-group input-group-lg shadow-sm rounded-3 overflow-hidden"
          >
            <input
              v-model.number="paymentForm.amount"
              type="number"
              class="form-control border-0 bg-light text-center fw-bold"
              placeholder="0.00"
            />
            <span class="input-group-text border-0 bg-light text-muted"
              >сом</span
            >
          </div>
        </div>

        <div class="mb-0">
          <label class="form-label fw-bold small text-secondary"
            >Способ оплаты</label
          >
          <div class="d-flex gap-2">
            <button
              v-for="m in ['cash', 'bank_transfer']"
              :key="m"
              type="button"
              class="btn flex-grow-1 py-3 border rounded-4 transition-all"
              :class="
                paymentForm.payment_method === m
                  ? 'btn-primary border-primary'
                  : 'btn-outline-light text-dark'
              "
              @click="paymentForm.payment_method = m"
            >
              <div class="small fw-bold">
                {{ m === "cash" ? "Наличные" : "Безналичные" }}
              </div>
            </button>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="d-flex justify-content-end gap-2 w-100">
          <button
            type="button"
            class="btn btn-light px-4 rounded-pill"
            @click="showPaymentModal = false"
          >
            Отмена
          </button>
          <button
            class="btn btn-success px-4 rounded-pill fw-bold shadow-sm"
            :disabled="isSubmitting"
            @click="handleRegisterPayment"
          >
            <i class="bi bi-check2-circle me-2"></i>Зарегистрировать оплату
          </button>
        </div>
      </template>
    </UiBaseModal>

    <AdminProductPickerModal
      :show="showProductPicker"
      :items="form.items"
      @close="showProductPicker = false"
      @select="addItem"
      @create-product="openAddProductModal"
    />

    <AdminPrintLabelsModal
      v-model:show="showPrintModal"
      :items="printModalItems"
    />
  </div>
</template>

<style scoped>
.header-card {
  background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
  border: 1px solid rgba(255, 255, 255, 0.05);
}

/* Убираем стрелки увеличения/уменьшения у числовых полей */
.purchases-page input[type="number"]::-webkit-outer-spin-button,
.purchases-page input[type="number"]::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.purchases-page input[type="number"] {
  -moz-appearance: textfield;
}

/* Фиксированная высота карточки приёма с внутренним скроллом — только
   на xl+. На меньших экранах раскладка обычная, без обрезки. */
@media (min-width: 1200px) {
  .h-view-content {
    height: calc(100vh - 180px);
    min-height: 500px;
    overflow: hidden;
  }

  .h-view-content > div {
    height: 100%;
    display: flex !important;
    flex-direction: column;
  }

  .h-view-content .card {
    display: flex !important;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  /* Вкладка приёма: страница ровно по высоте окна, карточка занимает всё
     оставшееся место под шапкой — без обрезки низа и пустой полосы под ней. */
  .purchases-fill {
    height: 100%;
    min-height: 0 !important;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .purchases-fill .h-view-content {
    flex: 1 1 0;
    height: auto;
    min-height: 0;
    margin-top: 0;
  }

  .purchases-fill .h-view-content > .col-12 {
    margin-top: 0;
  }
}

.receipt-builder {
  flex: 1;
  overflow-y: auto !important;
  overflow-x: hidden;
  scrollbar-width: thin;
}

.receipt-builder::-webkit-scrollbar {
  width: 6px;
}
.receipt-builder::-webkit-scrollbar-thumb {
  background-color: #e2e8f0;
  border-radius: 10px;
}

.tab-switcher {
  gap: 4px;
}

.btn-tab {
  background: transparent;
  border: none;
  font-size: 0.875rem;
  font-weight: 700;
  padding: 0.6rem 1.2rem;
  border-radius: 50px;
  color: rgba(255, 255, 255, 0.6);
  transition: 0.3s; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}

.btn-tab.active {
  background: white;
  color: #0f172a;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}

.btn-tab:not(.active):hover {
  background: rgba(255, 255, 255, 0.05);
  color: white;
}

thead th {
  background: #f8fafc;
  color: #64748b;
  font-size: 0.75rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  padding: 1rem;
}

.purchase-row:hover {
  background-color: #f1f5f9;
}

.supplier-blob {
  width: 8px;
  height: 8px;
  background: #38bdf8;
  border-radius: 50%;
}

.status-badge.received {
  background: rgba(34, 197, 94, 0.1);
  color: #16a34a;
  padding: 0.5rem 1rem;
  border-radius: 50px;
  font-weight: 700;
  font-size: 0.75rem;
}

.pagination-premium {
  display: flex;
  list-style: none;
  gap: 6px;
  padding: 0;
}
.pagination-premium li button {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  background: white;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: 0.2s; transition-property: background-color, border-color, box-shadow, color, opacity, transform;
  font-size: 0.875rem;
}
.pagination-premium li.active button {
  background: #38bdf8;
  color: white;
  border-color: #38bdf8;
  box-shadow: 0 4px 12px rgba(56, 189, 248, 0.25);
}
.pagination-premium li.disabled button {
  opacity: 0.5;
  cursor: not-allowed;
}

.receipt-item-row:hover {
  background-color: #f8fafc;
}
.btn-print-label {
  opacity: 0;
  transition: opacity 0.15s;
}
.receipt-item-row:hover .btn-print-label {
  opacity: 1;
}

.btn-receive-large {
  background: #38bdf8;
  color: #0f172a;
  border: none;
  padding: 1rem 2rem;
  border-radius: 50px;
  font-weight: 800;
  transition: 0.3s; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}

.btn-receive-large:hover:not(:disabled) {
  background: #7dd3fc;
  transform: translateY(-3px);
  box-shadow: 0 10px 25px rgba(56, 189, 248, 0.4);
}

.btn-receive-large:disabled {
  background: #e2e8f0;
  color: #94a3b8;
}

.animate-fade-in {
  animation: fadeIn 0.4s ease-out;
}
.animate-slide-up {
  animation: slideUp 0.4s ease-out;
}

@keyframes fadeIn {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@keyframes slideUp {
  from {
    transform: translateY(20px);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}

/* На сенсорных экранах нет hover — кнопка этикетки видна всегда */
@media (hover: none) {
  .btn-print-label {
    opacity: 1;
  }
}

/* Подозрительные цены: продажа ниже закупки, пустые значения */
.rc-warn {
  margin-top: 4px;
  font-size: 0.75rem;
  font-weight: 600;
  color: #dc2626;
}
.price-bad {
  background: #fef2f2 !important;
  box-shadow: inset 0 0 0 1.5px #f87171;
  color: #b91c1c;
}

@media (max-width: 767.98px) {
  .purchases-page .tab-switcher {
    width: 100%;
  }
  .purchases-page .tab-switcher .btn-tab {
    flex: 1 1 0;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding-left: 0.5rem;
    padding-right: 0.5rem;
  }
  .receipt-actions {
    width: 100%;
  }
  .receipt-actions .btn {
    flex: 1 1 auto;
  }

  /* Строка приёма — карточка:
     [✓] Название                    [🏷][✕]
         артикул                     итого
         Кол-во | Закуп | Продажа            */
  .receipt-table thead {
    display: none;
  }
  .receipt-table tbody tr.receipt-item-row {
    display: grid;
    /* три одинаковые колонки под Кол-во / Закуп / Продажа */
    grid-template-columns: 28px repeat(3, minmax(0, 1fr));
    grid-template-areas:
      "chk name name act"
      "chk sku sku total"
      "chk qty buy sale";
    gap: 6px 8px;
    align-items: start;
    padding: 12px;
    border-bottom: 1px solid #e2e8f0;
  }
  .receipt-table .rc-act > div { justify-content: flex-end !important; }
  .receipt-table .rc-total { text-align: right; white-space: nowrap; }
  .receipt-table .rc-sku { word-break: break-all; }
  /* одинаковые поля: одна высота, шрифт 16px (иначе телефон зумит страницу) */
  .receipt-table .rc-qty .form-control,
  .receipt-table .rc-buy .form-control,
  .receipt-table .rc-sale .form-control {
    height: 42px;
    font-size: 1rem;
    text-align: center;
    border-radius: 12px !important;
    padding: 0 0.25rem !important;
  }
  .receipt-table .rc-qty .form-control { font-family: inherit; }
  .receipt-table .rc-buy .input-group,
  .receipt-table .rc-sale .input-group { flex-wrap: nowrap; }
  .receipt-table tbody tr.receipt-item-row > td {
    display: block;
    padding: 0 !important;
    border: 0;
    min-width: 0;
  }
  .receipt-table .rc-chk { grid-area: chk; padding-top: 2px !important; }
  .receipt-table .rc-name { grid-area: name; }
  .receipt-table .rc-sku { grid-area: sku; align-self: center; }
  .receipt-table .rc-total { grid-area: total; align-self: center; }
  .receipt-table .rc-act { grid-area: act; }
  .receipt-table .rc-qty { grid-area: qty; }
  .receipt-table .rc-buy { grid-area: buy; }
  .receipt-table .rc-sale { grid-area: sale; }
  .receipt-table .rc-qty::before,
  .receipt-table .rc-buy::before,
  .receipt-table .rc-sale::before {
    content: attr(data-label);
    display: block;
    font-size: 0.75rem;
    font-weight: 700;
    color: #94a3b8;
    text-transform: uppercase;
    margin-bottom: 2px;
  }
  .receipt-table .rc-buy .input-group-text,
  .receipt-table .rc-sale .input-group-text {
    display: none;
  }
  .receipt-footer .btn-receive-large {
    width: 100%;
    padding: 0.85rem 1rem;
  }
  .receipt-total {
    font-size: 1.5rem;
  }
}
</style>
