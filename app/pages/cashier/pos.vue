<script setup>
definePageMeta({
  layout: false,
  middleware: "cashier",
});

const authStore = useAuthStore();
const ui = useUiStore();
const { printReceipt, initPrinter, isConnected } = usePrinter();
const { settings, fetchPublicSettings } = useSettings();
const { deviceType, setDeviceType } = useDeviceMode();
const { isServerReachable, checkNow: checkServerNow } = useServerConnection();

// Ключ идемпотентности продажи — один на один и тот же чек. Если ответ на
// «Оплатить» потерялся (обрыв связи), повтор с тем же содержимым идёт с тем
// же ключом, и сервер вернёт уже проведённую продажу вместо второй.
// Изменили чек — это уже другая продажа, ключ новый.
let pendingSale = null; // { key, payload }
const isCheckingServer = ref(false);

const recheckServer = async () => {
  isCheckingServer.value = true;
  try {
    await checkServerNow();
  } finally {
    isCheckingServer.value = false;
  }
};

const vkbdActive = ref(null);
const showDeviceModal = ref(false);
const showCancelModal = ref(false);
const cancelIdentifier = ref("");
const cancelInputEl = ref(null);

const cart = ref([]);
const searchQuery = ref("");
const searchResults = ref([]);
const isSearching = ref(false);
const selectedUser = ref(null);
const users = ref([]);
const isUserSearching = ref(false);
const userSearchQuery = ref("");
const cachedProducts = ref([]);
const isInitialLoading = ref(true);
const hotProducts = ref([]);
const activeGroup = ref(null);
const hotProductIndex = ref(-1);
const hotGroupIndex = ref(-1);
const searchResultsEl = ref(null);
const hotPanelEl = ref(null);

const barcodeBuffer = ref("");
const lastKeyTime = ref(0);

const hotGroups = computed(() =>
  orderHotGroups(
    hotProducts.value.map((p) => p.hot_group),
    settings.value?.pos_hot_groups,
  ),
);

const filteredHotProducts = computed(() => {
  if (!activeGroup.value) return [];
  return hotProducts.value.filter((p) => p.hot_group === activeGroup.value);
});

const toggleGroup = (group) => {
  if (activeGroup.value === group) {
    activeGroup.value = null;
    hotProductIndex.value = -1;
  } else {
    activeGroup.value = group;
    hotProductIndex.value = 0;
    document.activeElement?.blur();
  }
};

const cashAmount = ref(0);
const qrAmount = ref(0);
// Кассир вручную разбил оплату (наличные/QR) — дальнейшие пересчёты
// суммы (правка цены/кол-ва товара, купон) не должны стирать этот ввод.
const paymentTouched = ref(false);
const isDebt = ref(false);
const dueDate = ref("");
const activeField = ref("cash");
const isFocused = ref(false);
const isSearchFocused = ref(false);
const isSubmitting = ref(false);
const savedChangeAmount = ref(0);
const activeCartIndex = ref(-1);
const searchResultIndex = ref(-1);
const numpadBuffer = ref("");
let lastPlusTime = 0;

const couponCode = ref("");
const isCouponValidating = ref(false);
const appliedCoupon = ref(null);
// Ручная скидка кассира в сомах (право pos.discount / pos.discount_unlimited)
const manualDiscount = ref(0);

const scrollActiveIntoView = async (containerRef, selector, index) => {
  if (index < 0) return;
  await nextTick();
  const container = containerRef.value;
  const el = container?.querySelectorAll(selector)?.[index];
  el?.scrollIntoView({ block: "nearest" });
};

watch(searchResultIndex, (idx) => {
  scrollActiveIntoView(searchResultsEl, ":scope > div", idx);
});

watch(hotProductIndex, (idx) => {
  scrollActiveIntoView(hotPanelEl, ".hot-item-row", idx);
});

// Смена: панель в шапке, автооткрытие перед первой оплатой (usePosShift)
const shiftBar = ref(null);
const {
  modalOpen: shiftModalOpen,
  isShiftClosedError,
  forget: forgetShift,
} = usePosShift();

const handleGlobalKeyDown = async (e) => {
  const key = e.key;

  // Окно смены (сумма, X/Z-отчёт) обрабатывает клавиши само
  if (shiftModalOpen.value) return;

  // Вопрос о печати чека: Enter — печатать, Esc — не печатать
  if (printAsk.value) {
    e.preventDefault();
    if (e.repeat) return;
    if (key === "Escape") answerPrint(false);
    else if (key === "Enter" && Date.now() - lastCharAt > 300) answerPrint(true);
    else if (key.length === 1) lastCharAt = Date.now();
    return;
  }

  // Модалка отмены товара перехватывает клавиатуру целиком, чтобы
  // сканер штрихкода не срабатывал как обычное добавление в чек.
  if (showCancelModal.value) {
    if (key === "Escape") {
      e.preventDefault();
      closeCancelModal();
    }
    return;
  }

  // Пока ждём оплату по QR — касса заблокирована: чек уже создан на сервере.
  // Клавиши как на главном экране: F5 — наличные, F6 — QR
  if (qrSale.value) {
    if (key === "F5" || key === "F6" || key === "Escape") {
      // И без действия: F5 перезагрузил бы страницу и закрыл окно ожидания
      e.preventDefault();
      if (e.repeat) return;
      if (ui.confirm.isOpen) {
        // Esc в вопросе «Отменить продажу?» — не отменять
        if (key === "Escape") ui.handleConfirm(false);
        return;
      }
      if (qrBusy.value) return;
      if (key === "Escape") {
        if (qrCashMode.value) closeQrCash();
        else cancelQrSale();
      } else if (!qrCashMode.value) {
        if (key === "F5") openQrCash();
        else renewQr();
      }
    }
    return;
  }

  // Окно «В долг» обрабатывает клавиши само (Esc, Enter, стрелки)
  if (showDebtModal.value) {
    return;
  }

  // Список отложенных чеков и окно подтверждения: Enter и сканер не должны
  // проводить продажу или добавлять товар под открытым окном
  if (showHeldModal.value || ui.confirm.isOpen) {
    return;
  }

  // F7: в чеке есть товар — отложить, чек пуст — открыть список
  if (key === "F7") {
    e.preventDefault();
    if (e.repeat) return;
    if (cart.value.length > 0) holdCurrentReceipt();
    else openHeldModal();
    return;
  }

  if (key === "F8") {
    e.preventDefault();
    openDebtModal();
    return;
  }

  if (key === "-" && !["INPUT", "TEXTAREA"].includes(e.target.tagName)) {
    e.preventDefault();
    openCancelModal();
    return;
  }

  if (!["INPUT", "TEXTAREA"].includes(e.target.tagName)) {
    const currentTime = Date.now();
    if (currentTime - lastKeyTime.value > 150) {
      barcodeBuffer.value = "";
    }
    lastKeyTime.value = currentTime;

    if (key === "Enter") {
      if (barcodeBuffer.value.length > 2) {
        e.preventDefault();
        await processBarcode(barcodeBuffer.value);
        barcodeBuffer.value = "";
        return;
      }
      barcodeBuffer.value = "";
    } else if (key.length === 1) {
      barcodeBuffer.value += key;
    }
  }

  if (e.ctrlKey && (key === "ArrowUp" || key === "ArrowDown")) {
    e.preventDefault();
    if (hotGroups.value.length === 0) return;

    let currentIndex = hotGroups.value.indexOf(activeGroup.value);
    const delta = key === "ArrowUp" ? -1 : 1;
    let nextIndex;

    if (currentIndex === -1) {
      nextIndex = delta === 1 ? 0 : hotGroups.value.length - 1;
    } else {
      nextIndex = currentIndex + delta;
      if (nextIndex < 0) nextIndex = hotGroups.value.length - 1;
      if (nextIndex >= hotGroups.value.length) nextIndex = 0;
    }

    activeGroup.value = hotGroups.value[nextIndex];
    hotGroupIndex.value = nextIndex;
    hotProductIndex.value = 0;
    document.activeElement?.blur();
    return;
  }

  const isInsideSearch = document.activeElement?.closest(".search-section");
  const currentResults = searchResults.value;

  if (isInsideSearch && currentResults.length > 0) {
    if (!e.ctrlKey && (key === "ArrowUp" || key === "ArrowDown")) {
      e.preventDefault();
      const delta = key === "ArrowUp" ? -1 : 1;
      let nextIndex = searchResultIndex.value + delta;
      if (nextIndex < 0) nextIndex = currentResults.length - 1;
      if (nextIndex >= currentResults.length) nextIndex = 0;
      searchResultIndex.value = nextIndex;
      return;
    }
    if (key === "Enter") {
      if (searchResultIndex.value !== -1) {
        e.preventDefault();
        addToCart(currentResults[searchResultIndex.value]);
        searchResults.value = [];
        searchQuery.value = "";
        searchResultIndex.value = -1;
        isSearchFocused.value = false;
        document.activeElement?.blur();
        return;
      }
    }
  }

  const isInsideInput = ["INPUT", "TEXTAREA"].includes(
    document.activeElement?.tagName,
  );
  if (activeGroup.value && !isInsideInput) {
    if (key === "ArrowUp" || key === "ArrowDown") {
      e.preventDefault();
      const delta = key === "ArrowUp" ? -1 : 1;
      let nextIndex = hotProductIndex.value + delta;
      if (nextIndex < 0) nextIndex = filteredHotProducts.value.length - 1;
      if (nextIndex >= filteredHotProducts.value.length) nextIndex = 0;
      hotProductIndex.value = nextIndex;
      return;
    }
    if (key === "Enter") {
      if (hotProductIndex.value !== -1) {
        e.preventDefault();
        addToCart(filteredHotProducts.value[hotProductIndex.value]);
        return;
      }
    }
  }

  if (isFocused.value) {
    if (/^[0-9.]$/.test(key)) {
      e.preventDefault();
      appendNumber(key);
      return;
    }
    if (key === "Backspace") {
      e.preventDefault();
      handleBackspace();
      return;
    }
  }

  if (key === "F1") {
    e.preventDefault();
    document.querySelector(".search-section input")?.focus();
    activeGroup.value = null;
    return;
  }

  if (key === "F3") {
    e.preventDefault();
    if (hotGroups.value.length > 0) {
      if (activeGroup.value) {
        activeGroup.value = null;
        hotGroupIndex.value = -1;
      } else {
        hotGroupIndex.value = 0;
        activeGroup.value = hotGroups.value[0];
        hotProductIndex.value = 0;
        document.activeElement?.blur();
      }
    }
    return;
  }

  if (key === "F2") {
    e.preventDefault();
    // F2 — поле «Артикул», Shift+F2 — поиск покупателя (раньше был F2).
    document
      .querySelector(e.shiftKey ? ".customer-search-input" : ".article-input")
      ?.focus();
    return;
  }

  if (key === "F4") {
    e.preventDefault();
    document.getElementById("coupon-input")?.focus();
    return;
  }

  if (key === "F5") {
    e.preventDefault();
    activeField.value = "cash";
    isFocused.value = true;
    numpadBuffer.value = "";
    document.querySelector(".cash-input-field")?.focus();
    return;
  }
  if (key === "F6") {
    e.preventDefault();
    activeField.value = "qr";
    isFocused.value = true;
    numpadBuffer.value = "";
    document.querySelector(".qr-input-field")?.focus();
    return;
  }

  if (!e.ctrlKey && (key === "ArrowUp" || key === "ArrowDown")) {
    if (["INPUT", "TEXTAREA"].includes(e.target.tagName)) return;

    if (activeGroup.value) return;

    if (cart.value.length === 0) return;
    e.preventDefault();
    if (activeCartIndex.value === -1) {
      activeCartIndex.value = 0;
      activeField.value = "quantity";
    } else {
      const delta = key === "ArrowUp" ? -1 : 1;
      let nextIndex = activeCartIndex.value + delta;
      if (nextIndex < 0) nextIndex = cart.value.length - 1;
      if (nextIndex >= cart.value.length) nextIndex = 0;
      activeCartIndex.value = nextIndex;
    }
    isFocused.value = true;
    numpadBuffer.value = "";
    return;
  }

  if (key === "ArrowLeft" || key === "ArrowRight") {
    if (["INPUT", "TEXTAREA"].includes(e.target.tagName)) return;
    if (activeCartIndex.value === -1) return;
    e.preventDefault();
    if (activeField.value === "quantity") {
      if (canChangePrice.value) activeField.value = "price";
    } else if (activeField.value === "price") {
      activeField.value = "quantity";
    }
    numpadBuffer.value = "";
    return;
  }

  if (key === "F9") {
    e.preventDefault();
    setQuickAmount("full");
    return;
  }
  if (key === "F10") {
    e.preventDefault();
    finalizeSale();
    return;
  }

  if (key === "*") {
    e.preventDefault();
    if (cart.value.length > 0) {
      activeCartIndex.value = cart.value.length - 1;
      activeField.value = "quantity";
      isFocused.value = true;
      numpadBuffer.value = "";
    }
    return;
  }

  if (key === "+") {
    e.preventDefault();
    const now = Date.now();
    if (now - lastPlusTime < 300) {
      activeField.value = "qr";
      isFocused.value = true;
      numpadBuffer.value = "";
      document.querySelector(".qr-input-field")?.focus();
      lastPlusTime = 0;
    } else {
      activeField.value = "cash";
      isFocused.value = true;
      numpadBuffer.value = "";
      document.querySelector(".cash-input-field")?.focus();
      lastPlusTime = now;
    }
    return;
  }

  if (key === "Enter") {
    if (isFocused.value) {
      e.preventDefault();
      isFocused.value = false;
      numpadBuffer.value = "";

      if (document.activeElement?.tagName === "INPUT") {
        document.activeElement.blur();
      }
      return;
    }
    // Enter пробивает чек только если кассир сам ввёл сумму (наличные или QR).
    // Пустой Enter не проводит продажу: иначе чек уходил без подтверждения суммы.
    // Достаточность суммы проверяет finalizeSale.
    const inTextField = document.activeElement?.closest(
      ".search-section, .article-section, .customer-search-input, #coupon-input",
    );
    const amountEntered =
      paymentTouched.value ||
      (parseFloat(cashAmount.value) || 0) > 0 ||
      (parseFloat(qrAmount.value) || 0) > 0;
    if (cart.value.length > 0 && !inTextField && amountEntered) {
      e.preventDefault();
      finalizeSale();
    }
  }

  if (key === "Escape") {
    isFocused.value = false;
    activeGroup.value = null;
    activeCartIndex.value = -1;
    hotProductIndex.value = -1;
    searchResults.value = [];
    searchResultIndex.value = -1;
    isSearchFocused.value = false;
    document.activeElement?.blur();
  }
};

// Касса печатает только чеки СВОИХ продаж (после createPosSale, см. ниже).
// Автопечать входящих онлайн-заказов (NewOrderPlaced) — только на
// странице /admin/orders, здесь её быть не должно.
onMounted(async () => {
  window.addEventListener("keydown", handleGlobalKeyDown);
  loadAllProducts();
  fetchHotProducts();
  fetchPublicSettings();

  if (import.meta.client) {
    loadHeldReceipts();
    try {
      const savedCart = localStorage.getItem("pos_cart");
      if (savedCart) {
        cart.value = JSON.parse(savedCart);
      }
    } catch {}
    await initPrinter();
  }
});

// Чек переживает перезагрузку страницы (например, после обрыва связи):
// раньше pos_cart только читался и нигде не записывался
watch(
  cart,
  (value) => {
    try {
      localStorage.setItem("pos_cart", JSON.stringify(value));
    } catch {}
  },
  { deep: true },
);

onUnmounted(() => {
  window.removeEventListener("keydown", handleGlobalKeyDown);
});

watch(
  () => cart.value.length,
  (newVal) => {
    if (newVal > 0) {
      savedChangeAmount.value = 0;
    }
  },
);

const totalPrice = computed(() => {
  return cart.value.reduce((sum, item) => sum + item.price * item.quantity, 0);
});

const roundMoney = (value) => Math.round(value * 100) / 100;

// Скидка по купону пересчитывается от текущей суммы чека по той же
// формуле, что на сервере (PosController::resolveDiscounts) — иначе итог
// на экране и в проведённом заказе разойдутся.
const couponDiscount = computed(() => {
  const coupon = appliedCoupon.value;
  if (!coupon) return 0;
  const value = Number(coupon.value) || 0;
  const discount =
    coupon.type === "percent" ? (totalPrice.value * value) / 100 : value;
  return roundMoney(Math.min(discount, totalPrice.value));
});

const canGiveDiscount = computed(
  () =>
    authStore.hasPermission("pos.discount") ||
    authStore.hasPermission("pos.discount_unlimited"),
);
const hasUnlimitedDiscount = computed(() =>
  authStore.hasPermission("pos.discount_unlimited"),
);
// Лимит из настроек магазина; 10% — тот же дефолт, что на сервере
const maxDiscountPercent = computed(() => {
  const raw = settings.value?.pos_max_discount_percent;
  const value = Number(raw);
  return raw === undefined || raw === null || raw === "" || !Number.isFinite(value)
    ? 10
    : value;
});
// Максимум ручной скидки в сомах для текущего чека: не больше лимита
// и не больше того, что осталось после купона
const maxManualDiscount = computed(() => {
  const leftAfterCoupon = Math.max(totalPrice.value - couponDiscount.value, 0);
  const limit = hasUnlimitedDiscount.value
    ? leftAfterCoupon
    : Math.min((totalPrice.value * maxDiscountPercent.value) / 100, leftAfterCoupon);
  return roundMoney(limit);
});

const totalDiscount = computed(() =>
  roundMoney(
    Math.min(
      couponDiscount.value + (Number(manualDiscount.value) || 0),
      totalPrice.value,
    ),
  ),
);

// Сумма продажи к оплате (после скидок) — QR-часть не может
// превышать её: в отличие от наличных, сдачу с QR не дают.
const payableAmount = computed(() =>
  Math.max(totalPrice.value - totalDiscount.value, 0),
);

const paidAmount = computed(() => {
  return (
    (parseFloat(cashAmount.value) || 0) +
    (parseFloat(qrAmount.value) || 0)
  );
});

const changeAmount = computed(() => {
  if (isDebt.value) return 0;
  const change = paidAmount.value - (totalPrice.value - totalDiscount.value);
  return change > 0 ? change : 0;
});

// Продажа в долг оформляется в отдельном окне (PosDebtSaleModal): клиент,
// первый взнос и срок вводятся там, касса только проводит продажу
const showDebtModal = ref(false);
// Нужны и настройка магазина, и право роли — сервер проверяет то же самое
const debtAllowed = computed(
  () =>
    settings.value?.pos_allow_debt === "1" &&
    authStore.hasPermission("pos.debt_sale"),
);

const openDebtModal = () => {
  if (!debtAllowed.value || isSubmitting.value) return;
  if (cart.value.length === 0) {
    ui.addToast("Сначала добавьте товары в чек", "warning");
    return;
  }
  showDebtModal.value = true;
};

const closeDebtModal = () => {
  showDebtModal.value = false;
  // Наличные снова «вся сумма чека» (watch(isDebt))
  isDebt.value = false;
};

const confirmDebtSale = async ({ customer, cash, qr, dueDate: due }) => {
  selectedUser.value = customer;
  isDebt.value = true;
  // watch(isDebt) обнуляет оплату — суммы взноса ставим после него
  await nextTick();
  cashAmount.value = cash;
  qrAmount.value = qr;
  dueDate.value = due || "";

  if (await finalizeSale()) {
    showDebtModal.value = false;
  }
};

const { getProducts: getProductsSearch, getAllProducts } = usePos();
const { getProducts } = useProducts();

const loadAllProducts = async () => {
  try {
    const data = await getAllProducts();
    cachedProducts.value = data;
  } catch (e) {
    console.error("Failed to load products for cache:", e);
  } finally {
    isInitialLoading.value = false;
  }
};

const fetchHotProducts = async () => {
  try {
    const data = await getProducts({
      is_hot: true,
      per_page: 50,
      sort: "hot_order",
      direction: "asc",
    });
    hotProducts.value = data.data || [];
  } catch (e) {
    console.error("Failed to fetch hot products:", e);
  }
};

// Отдельное поле «Артикул»: точное совпадение ID товара (или sku/штрихкода).
const articleQuery = ref("");
const addByArticle = async () => {
  const code = articleQuery.value.trim();
  if (!code) return;
  const lower = code.toLowerCase();
  const exact = (p) =>
    String(p.id) === code || (p.sku && String(p.sku).toLowerCase() === lower);

  let found = cachedProducts.value.find(exact);
  if (!found && cachedProducts.value.length === 0) {
    try {
      found = (await getProductsSearch(code)).find(exact);
    } catch (e) {
      console.error(e);
    }
  }

  if (found) {
    addToCart(found);
    articleQuery.value = "";
  } else {
    ui.addToast(`Артикул не найден: ${code}`, "error");
  }
};

const searchProducts = async () => {
  const query = searchQuery.value.toLowerCase().trim();
  if (query.length < 2) {
    searchResults.value = [];
    searchResultIndex.value = -1;
    return;
  }

  searchResultIndex.value = -1;

  if (cachedProducts.value.length > 0) {
    // Ранг: 0 — артикул совпал целиком, 1 — артикул начинается с запроса,
    // 2 — совпадение по названию или по части артикула. Внутри ранга — порядок каталога.
    const rankOf = (p) => {
      const sku = p.sku ? String(p.sku).toLowerCase() : "";
      // Короткий артикул кассира = ID товара (например, 2370).
      if (String(p.id) === query) return 0;
      if (sku && sku === query) return 0;
      if (sku && sku.startsWith(query)) return 1;
      if (p.name && p.name.toLowerCase().includes(query)) return 2;
      if (sku && sku.includes(query)) return 2;
      return -1;
    };
    searchResults.value = cachedProducts.value
      .map((p, i) => ({ p, i, r: rankOf(p) }))
      .filter((x) => x.r >= 0)
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .slice(0, 50)
      .map((x) => x.p);
    // Ничего не нашлось — скорее всего опечатка кассира («малоток»)
    if (searchResults.value.length === 0) {
      searchResults.value = fuzzyFilter(cachedProducts.value, query);
    }
    searchResultIndex.value = searchResults.value.length > 0 ? 0 : -1;
    return;
  }

  isSearching.value = true;
  try {
    const data = await getProductsSearch(searchQuery.value);
    searchResults.value = data;
    searchResultIndex.value = searchResults.value.length > 0 ? 0 : -1;
  } catch (e) {
    console.error(e);
  } finally {
    isSearching.value = false;
  }
};

const { searchUsers: apiSearchUsers, redeemCheckoutQr } = usePos();
const { getImageUrl: posPhotoUrl } = useImageUrl();
const searchUsers = async () => {
  if (userSearchQuery.value.length < 2) {
    users.value = [];
    return;
  }
  isUserSearching.value = true;
  try {
    const data = await apiSearchUsers(userSearchQuery.value);
    users.value = data.data || [];
  } catch (e) {
    console.error(e);
  } finally {
    isUserSearching.value = false;
  }
};

const vkbdFieldMap = computed(() => ({
  search: searchQuery,
  customer: userSearchQuery,
  coupon: couponCode,
}));

// В шаблоне нет глобального setTimeout (_ctx.setTimeout is not a function):
// отложенное закрытие после blur — чтобы успел сработать клик по подсказке
const afterBlur = (fn) => setTimeout(fn, 200);

const vkbdInputHandlers = {
  search: () => searchProducts(),
  customer: () => searchUsers(),
  coupon: () => {},
};

const showKeyboard = computed(
  () => deviceType.value === "monoblock" && vkbdActive.value !== null,
);

const handleVkbdChar = (ch) => {
  const field = vkbdFieldMap.value[vkbdActive.value];
  if (!field) return;
  field.value = (field.value || "") + ch;
  vkbdInputHandlers[vkbdActive.value]?.();
};

const handleVkbdBackspace = () => {
  const field = vkbdFieldMap.value[vkbdActive.value];
  if (!field) return;
  field.value = (field.value || "").slice(0, -1);
  vkbdInputHandlers[vkbdActive.value]?.();
};

const handleVkbdSpace = () => handleVkbdChar(" ");

const handleVkbdEnter = () => {
  vkbdActive.value = null;
  if (typeof document !== "undefined") document.activeElement?.blur();
};

// Весовой товар вручную (кликом/поиском, без штрихкода весов) добавляется
// как 1 кг — кассир правит вес в строке чека. Нужно право pos.manual_weight;
// со штрихкодом весов вес берётся из штрихкода (processBarcode).
const canEnterWeightManually = computed(() => authStore.hasPermission("pos.manual_weight"));
// Продажа не по цене каталога — право роли pos.change_price
const canChangePrice = computed(() => authStore.hasPermission("pos.change_price"));

const addToCart = (product) => {
  if (product.is_weighted) {
    if (!canEnterWeightManually.value) {
      ui.addToast(`«${product.name}»: отсканируйте штрихкод с весов — вводить вес вручную вам не разрешено`, "warning");
      return;
    }
    addWeightedToCart(product, 1, null);
    return;
  }

  // Если у товара настроена упаковка — по умолчанию продаём именно ею
  // (безопаснее для админа/кассира: не нужно каждый раз переключать).
  const defaultIsPackage = !!product.package_unit;
  const existing = cart.value.find(
    (item) => item.product_id === product.id && !!item.is_package === defaultIsPackage
  );
  if (existing) {
    existing.quantity++;
  } else {
    const unitPrice = product.sale_price || product.price;
    cart.value.push({
      id: crypto.randomUUID(),
      product_id: product.id,
      uuid: product.uuid,
      name: product.name,
      price: defaultIsPackage ? product.package_price : unitPrice,
      unit_price: unitPrice,
      purchase_price: product.purchase_price,
      quantity: 1,
      is_package: defaultIsPackage,
      unit: product.unit || "шт",
      package_unit: product.package_unit || null,
      package_size: product.package_size || null,
      package_price: product.package_price || null,
      sku: product.sku,
      image_url: product.image_url,
      stock_quantity: product.stock_quantity,
    });
  }

  activeGroup.value = null;
};

// Переключение строки корзины между продажей упаковкой (рулон/мешок) и
// дробной базовой единицей (метр/кг) — у товара может быть обе цены сразу.
const togglePackageMode = (item) => {
  const sameProduct = () =>
    cart.value.filter((c) => c.product_id === item.product_id);
  const amountBefore = itemsAmount(sameProduct());
  const before = eventItem(item);
  switchPackageMode(item);
  const lost = amountBefore - itemsAmount(sameProduct());
  if (lost > 0.001) {
    recordPosEvent("quantity_reduced", {
      items: [{ ...before, from: before.quantity, quantity: 0 }],
      amount: lost,
      receiptUid: restoredReceiptUid,
    });
  }
};

const switchPackageMode = (item) => {
  const wantPackage = !item.is_package;
  const existingOther = cart.value.find(
    (c) => c !== item && c.product_id === item.product_id && !!c.is_package === wantPackage
  );
  if (existingOther) {
    // Строка с таким режимом уже есть — сливаем в неё, а не дублируем
    existingOther.quantity += wantPackage ? 1 : Number(item.package_size || 1);
    removeFromCart(cart.value.indexOf(item));
    return;
  }
  item.is_package = wantPackage;
  item.price = wantPackage ? item.package_price : item.unit_price;
  item.quantity = 1;
};

// Сканер штрихкодов на кассе: обычный товар — короткий числовой SKU,
// QR "Оплатить" с /tsd — длинный непрозрачный токен (см. checkoutQr на
// бэке). По длине буфера различаем, куда вести код.
const CHECKOUT_TOKEN_MIN_LENGTH = 40;

const addScannedCheckoutItems = (items) => {
  items.forEach((item) => {
    const existing = cart.value.find((c) => c.product_id === item.product_id);
    if (existing) {
      existing.quantity += item.quantity;
    } else {
      cart.value.push({
        id: crypto.randomUUID(),
        product_id: item.product_id,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
        is_package: false,
        sku: item.sku,
        image_url: item.image_url,
        stock_quantity: item.stock_quantity,
      });
    }
  });
};

const redeemCheckoutToken = async (token) => {
  try {
    const res = await redeemCheckoutQr(token);
    const items = res.items || [];
    if (!items.length) {
      ui.addToast("В этой корзине не осталось товаров", "info");
      return;
    }
    addScannedCheckoutItems(items);
    ui.addToast(`Добавлено товаров из QR: ${items.length}`, "success");
  } catch (e) {
    console.error(e);
    ui.addToast(e?.data?.message || "Не удалось прочитать QR", "error");
  }
};

// Весовой товар, цена всегда из каталога. Куски со штрихкодом весов одного
// товара складываются в одну строку, но помнят свои штрихкоды (pieces): сервер
// сверяет вес каждой строки со штрихкодом, поэтому при продаже строка
// разворачивается обратно (expandSaleItems). Ручной вес (без штрихкода) — одна
// строка на товар, повторное добавление +1 кг.
const addWeightedToCart = (product, weightKg, rawBarcode) => {
  const existing = cart.value.find(
    (item) => item.product_id === product.id && item.is_weighted && (rawBarcode ? !!item.barcode : !item.barcode),
  );
  const unitPrice = product.sale_price || product.price;

  if (existing) {
    existing.quantity = Math.round((existing.quantity + weightKg) * 1000) / 1000;
    if (rawBarcode) {
      if (!existing.pieces?.length) {
        existing.pieces = [{ barcode: existing.barcode, weightKg: existing.quantity - weightKg }];
      }
      existing.pieces.push({ barcode: rawBarcode, weightKg });
    }
  } else {
    cart.value.push({
      id: crypto.randomUUID(),
      product_id: product.id,
      uuid: product.uuid,
      name: product.name,
      price: unitPrice,
      unit_price: unitPrice,
      purchase_price: product.purchase_price,
      quantity: weightKg,
      is_package: false,
      is_weighted: true,
      unit: product.unit || "кг",
      sku: product.sku,
      barcode: rawBarcode,
      pieces: rawBarcode ? [{ barcode: rawBarcode, weightKg }] : undefined,
      image_url: product.image_url,
      stock_quantity: product.stock_quantity,
    });
  }

  activeGroup.value = null;
};

const processBarcode = async (code) => {
  const trimmed = code.trim();
  if (!trimmed) return;

  if (trimmed.length >= CHECKOUT_TOKEN_MIN_LENGTH) {
    await redeemCheckoutToken(trimmed);
    return;
  }

  const weightedPrefix = settings.value?.weighted_barcode_prefix || "21";
  const weightedDigits = Number(settings.value?.weighted_barcode_weight_digits) || 5;
  if (isWeightedBarcode(trimmed, weightedPrefix, weightedDigits)) {
    const parsed = parseWeightedBarcode(trimmed, weightedPrefix, weightedDigits);
    if (!parsed) {
      ui.addToast("Некорректный весовой штрихкод", "error");
      return;
    }
    const product = cachedProducts.value.find((p) => p.id === parsed.productId && p.is_weighted);
    if (!product) {
      ui.addToast("Весовой товар не найден", "error");
      return;
    }
    addWeightedToCart(product, parsed.weightKg, trimmed);
    return;
  }

  const found = cachedProducts.value.find(
    (p) => String(p.sku).toLowerCase() === trimmed.toLowerCase()
  );

  if (found) {
    addToCart(found);
  } else {
    ui.addToast(`Товар не найден: ${trimmed}`, "error");
  }
};

// Строки для сервера: сложенные куски разворачиваются, у каждого свой штрихкод и вес.
const expandSaleItems = (items) =>
  items.flatMap((item) => {
    if (!item.pieces || item.pieces.length < 2) {
      const { pieces, ...rest } = item;
      return [rest];
    }
    const { pieces, ...rest } = item;
    return pieces.map((piece, i) => ({
      ...rest,
      id: `${item.id}:${i}`,
      barcode: piece.barcode,
      quantity: piece.weightKg,
    }));
  });

const removeFromCart = (index) => {
  cart.value.splice(index, 1);
};

// ── Журнал для администратора ──────────────────────────────────────────
// Всё, после чего товар уходит из чека, записывается молча — кассиру
// ничего не показываем (см. usePosEvents).
const {
  record: recordPosEvent,
  start: startPosEvents,
  stop: stopPosEvents,
} = usePosEvents();
// Чек, возвращённый из отложенных: правки в нём связываются с ним в журнале
let restoredReceiptUid = null;

const eventItem = (item, extra = {}) => ({
  name: item.name,
  sku: String(item.sku ?? ""),
  quantity: Number(item.quantity) || 0,
  price: Number(item.price) || 0,
  ...extra,
});

const itemsAmount = (items) =>
  items.reduce(
    (sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0),
    0,
  );

const logCart = (type, items, extra = {}) => {
  recordPosEvent(type, {
    items: items.map((item) => eventItem(item)),
    amount: itemsAmount(items),
    receiptUid: restoredReceiptUid,
    ...extra,
  });
};

const logHeld = (type, receipt) => {
  logCart(type, receipt.cart, {
    receiptUid: receipt.uid,
    receiptNumber: receipt.number,
  });
};

// Количество, набранное на цифровой панели, сравниваем после окончания
// ввода: промежуточные цифры («1» перед «12») — не уменьшение
let quantityEdit = null; // { item, from }

const logReduction = (item, from) => {
  const to = Number(item.quantity) || 0;
  if (to < from) {
    recordPosEvent("quantity_reduced", {
      items: [eventItem(item, { from })],
      amount: (from - to) * (Number(item.price) || 0),
      receiptUid: restoredReceiptUid,
    });
  }
  if (quantityEdit?.item === item) quantityEdit.from = to;
};

const finishQuantityEdit = () => {
  if (quantityEdit) logReduction(quantityEdit.item, quantityEdit.from);
};

watch(
  () =>
    isFocused.value && activeField.value === "quantity"
      ? cart.value[activeCartIndex.value] || null
      : null,
  (item) => {
    finishQuantityEdit();
    quantityEdit = item ? { item, from: Number(item.quantity) || 0 } : null;
  },
);

// Кассир убрал строку (урна или окно отмены)
const removeLine = (index) => {
  const item = cart.value[index];
  if (!item) return;
  finishQuantityEdit();
  quantityEdit = null;
  logCart("line_removed", [item]);
  removeFromCart(index);
  if (cart.value.length === 0) restoredReceiptUid = null;
};

onMounted(startPosEvents);
onBeforeUnmount(() => {
  finishQuantityEdit();
  stopPosEvents();
});

const openCancelModal = () => {
  showCancelModal.value = true;
  cancelIdentifier.value = "";
  nextTick(() => cancelInputEl.value?.focus());
};

const closeCancelModal = () => {
  showCancelModal.value = false;
  cancelIdentifier.value = "";
};

const submitCancelIdentifier = () => {
  const value = cancelIdentifier.value.trim();
  if (!value) return;

  let index = -1;

  // Число в пределах длины чека — это номер строки (как в колонке "#"),
  // а не ID товара в базе: кассир видит именно этот номер на экране.
  if (/^\d+$/.test(value)) {
    const lineNumber = parseInt(value, 10);
    if (lineNumber >= 1 && lineNumber <= cart.value.length) {
      index = lineNumber - 1;
    }
  }

  // Не распознали как номер строки — ищем по артикулу (сканер штрихкода).
  if (index === -1) {
    index = cart.value.findIndex((item) => String(item.sku) === value);
  }

  // Штрихкод одного из сложенных кусков — убираем только этот кусок
  if (index === -1) {
    const merged = cart.value.find((item) => item.pieces?.length > 1 && item.pieces.some((p) => p.barcode === value));
    if (merged) {
      const gone = merged.pieces.find((p) => p.barcode === value);
      merged.pieces = merged.pieces.filter((p) => p !== gone);
      merged.barcode = merged.pieces[0].barcode;
      merged.quantity = Math.round((merged.quantity - gone.weightKg) * 1000) / 1000;
      ui.success(`Отменено: ${merged.name}`);
      closeCancelModal();
      return;
    }
  }

  // Такого в чеке нет — показываем уведомление и закрываем окно (как в WPF-кассе)
  if (index === -1) {
    ui.warning(`Товара нет в чеке: ${value}`);
    closeCancelModal();
    return;
  }

  // Строка убирается целиком, со всем количеством
  const item = cart.value[index];
  removeLine(index);
  ui.success(`Отменено: ${item.name}`);
  closeCancelModal();
};

// Вес строки из штрихкода весов менять нельзя — сервер сверяет его со
// штрихкодом. Другой вес = другой кусок = новый скан.
const isQuantityLocked = (item) => {
  if (item?.is_weighted && item?.barcode) {
    ui.addToast("Вес взят со штрихкода весов — изменить его нельзя. Отсканируйте другой кусок.", "warning");
    return true;
  }
  return false;
};

const updateQuantity = (item, delta) => {
  if (isQuantityLocked(item)) return;
  // Для дробной единицы (метр/кг) шаг мельче, чем для штучной/упаковочной продажи
  const step = item.is_package || item.unit === "шт" ? 1 : 0.1;
  const newQty = Math.round((item.quantity + delta * step) * 1000) / 1000;
  if (newQty > 0) {
    const from = Number(item.quantity) || 0;
    item.quantity = newQty;
    if (delta < 0) logReduction(item, from);
  }
};

const selectUser = (user) => {
  selectedUser.value = user;
  userSearchQuery.value = "";
  users.value = [];
};

const handleCashInput = () => {
  // В долг взнос не добивается до суммы чека — остаток уходит в долг
  if (isDebt.value) return;
  paymentTouched.value = true;
  const currentCash = parseFloat(cashAmount.value) || 0;
  const total = payableAmount.value;
  // Пустые наличные не должны сами заполнить QR на всю сумму
  if (currentCash > 0 && currentCash < total) {
    qrAmount.value = parseFloat((total - currentCash).toFixed(2));
  } else {
    qrAmount.value = 0;
  }
};

const handleQrInput = () => {
  // С QR сдачу не дают — сумма не может превышать оплату
  if (qrAmount.value > payableAmount.value) {
    qrAmount.value = payableAmount.value;
  }
  if (isDebt.value) return;
  paymentTouched.value = true;
  const currentQr = parseFloat(qrAmount.value) || 0;
  const total = payableAmount.value;
  if (currentQr < total) {
    cashAmount.value = parseFloat((total - currentQr).toFixed(2));
  } else {
    cashAmount.value = 0;
  }
};

const appendNumber = (num) => {
  if (num === "." && numpadBuffer.value.includes(".")) return;

  const toAdd = num.toString();
  numpadBuffer.value += toAdd;

  const val = parseFloat(numpadBuffer.value);
  if (!isNaN(val)) {
    if (activeField.value === "quantity") {
      if (activeCartIndex.value !== -1 && cart.value[activeCartIndex.value] && !isQuantityLocked(cart.value[activeCartIndex.value])) {
        cart.value[activeCartIndex.value].quantity = val;
      }
    } else if (activeField.value === "price") {
      if (activeCartIndex.value !== -1 && cart.value[activeCartIndex.value]) {
        cart.value[activeCartIndex.value].price = val;
      }
    } else {
      const field = activeField.value === "cash" ? cashAmount : qrAmount;
      field.value = val;
      if (activeField.value === "cash") {
        handleCashInput();
      } else {
        handleQrInput();
        // handleQrInput могла обрезать сумму до максимума — синхронизируем
        // отображаемый буфер, иначе цифропад покажет непринятое значение
        numpadBuffer.value = qrAmount.value.toString();
      }
    }
  }
};

const handleBackspace = () => {
  numpadBuffer.value = numpadBuffer.value.slice(0, -1);
  if (numpadBuffer.value === "" || numpadBuffer.value === "-") {
    numpadBuffer.value = "";
    if (activeField.value === "quantity") {
      if (activeCartIndex.value !== -1 && cart.value[activeCartIndex.value] && !isQuantityLocked(cart.value[activeCartIndex.value])) {
        cart.value[activeCartIndex.value].quantity = 0;
      }
    } else if (activeField.value === "price") {
      if (activeCartIndex.value !== -1 && cart.value[activeCartIndex.value]) {
        cart.value[activeCartIndex.value].price = 0;
      }
    } else {
      const field = activeField.value === "cash" ? cashAmount : qrAmount;
      field.value = 0;
      if (activeField.value === "cash") handleCashInput();
      else handleQrInput();
    }
    return;
  }

  const val = parseFloat(numpadBuffer.value);
  if (!isNaN(val)) {
    if (activeField.value === "quantity") {
      if (activeCartIndex.value !== -1 && cart.value[activeCartIndex.value] && !isQuantityLocked(cart.value[activeCartIndex.value])) {
        cart.value[activeCartIndex.value].quantity = val;
      }
    } else if (activeField.value === "price") {
      if (activeCartIndex.value !== -1 && cart.value[activeCartIndex.value]) {
        cart.value[activeCartIndex.value].price = val;
      }
    } else {
      const field = activeField.value === "cash" ? cashAmount : qrAmount;
      field.value = val;
      if (activeField.value === "cash") handleCashInput();
      else handleQrInput();
    }
  }
};

const handleClear = () => {
  numpadBuffer.value = "";
  if (activeField.value === "quantity") {
    if (activeCartIndex.value !== -1 && cart.value[activeCartIndex.value] && !isQuantityLocked(cart.value[activeCartIndex.value])) {
      cart.value[activeCartIndex.value].quantity = 0;
    }
  } else if (activeField.value === "price") {
    if (activeCartIndex.value !== -1 && cart.value[activeCartIndex.value]) {
      cart.value[activeCartIndex.value].price = 0;
    }
  } else {
    const field = activeField.value === "cash" ? cashAmount : qrAmount;
    field.value = 0;
    if (activeField.value === "cash") handleCashInput();
    else handleQrInput();
  }
};

const setQuickAmount = (amount) => {
  if (amount === "full") {
    cashAmount.value = Math.max(totalPrice.value - totalDiscount.value, 0);
    qrAmount.value = 0;
  } else {
    cashAmount.value = amount;
    handleCashInput();
  }
};

const applyCoupon = async () => {
  if (!couponCode.value) return;
  if (cart.value.length === 0) {
    ui.addToast("Сначала добавьте товары в корзину", "warning");
    return;
  }

  isCouponValidating.value = true;
  try {
    const { apiFetch } = useApi();
    const res = await apiFetch("/coupons/validate", {
      method: "POST",
      body: {
        code: couponCode.value,
        amount: totalPrice.value,
      },
    });

    if (res.valid) {
      appliedCoupon.value = res;
      ui.addToast(
        `Купон "${res.code}" применен! Скидка: ${couponDiscount.value} сом`,
        "success",
      );

      if (cashAmount.value === totalPrice.value) {
        cashAmount.value = Math.max(totalPrice.value - totalDiscount.value, 0);
      }
    }
  } catch (e) {
    ui.addToast(e.data?.message || "Неверный код купона", "error");
    appliedCoupon.value = null;
  } finally {
    isCouponValidating.value = false;
  }
};

const removeCoupon = () => {
  appliedCoupon.value = null;
  couponCode.value = "";
  ui.addToast("Купон удален", "info");
};

// ── Ожидание QR-оплаты (смешанная оплата: наличные + QR GoPay) ──────────
// Сервер создал продажу «ожидает оплаты» и QR на QR-часть суммы. Опрашиваем
// статус; оплату подтверждает банк (вебхук GoPay), кнопка «Проверить
// оплату» дополнительно спрашивает GoPay напрямую.
const QR_POLL_MS = 3000;
const qrSale = ref(null);
const qrImage = ref("");
const qrSecondsLeft = ref(0);
const qrBusy = ref(false);
// Чек ждёт, а QR в банке уже закрыт: declined | expired | closed
const qrClosedReason = ref(null);
const qrRenewed = ref(false);
// Растёт с каждым действием кассира: ответ опроса, отправленного раньше,
// устарел и вернул бы прежний QR
let qrActionSeq = 0;
let qrPollTimer = null;
let qrCountdownTimer = null;

const stopQrTimers = () => {
  if (qrPollTimer) clearInterval(qrPollTimer);
  if (qrCountdownTimer) clearInterval(qrCountdownTimer);
  qrPollTimer = null;
  qrCountdownTimer = null;
};

const qrExpired = computed(() => !!qrSale.value && qrSecondsLeft.value <= 0);
const qrInactiveText = computed(() => {
  if (qrClosedReason.value === "declined") return "Банк отклонил оплату";
  if (qrClosedReason.value === "expired" || qrExpired.value) return "Срок QR истёк";
  return qrClosedReason.value ? "Этот QR больше не действует" : "";
});
const qrTimeLeftLabel = computed(() => {
  const s = Math.max(qrSecondsLeft.value, 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
});

// ── Наличные вместо QR: тем же чеком, без отмены продажи ──
// Больше — почти наверняка штрихкод, отсканированный в поле суммы
const QR_CASH_MAX = 10000000;
const qrCashMode = ref(false);
const qrCashText = ref("");
const qrCashInput = ref(null);

// Весь чек, а в долг — только первый взнос
const qrCashDue = computed(() => {
  const sale = qrSale.value;
  if (!sale) return 0;
  return roundMoney(
    sale.is_debt
      ? Number(sale.cash_received || 0) + Number(sale.transfer_received || 0)
      : Number(sale.total || 0),
  );
});

// Пустое поле — без сдачи
const qrCash = computed(() => {
  const text = String(qrCashText.value ?? "").replace(/\s/g, "").replace(",", ".");
  const received = text === "" ? qrCashDue.value : /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : NaN;
  if (Number.isNaN(received)) return { error: "Введите сумму числом, например 1500 или 1500,50" };
  if (received > QR_CASH_MAX) return { error: "Слишком большая сумма — возможно, в поле отсканирован штрихкод" };
  const diff = roundMoney(received - qrCashDue.value);
  return diff < 0 ? { short: -diff } : { received, change: diff };
});

const openQrCash = async () => {
  qrCashText.value = "";
  qrCashMode.value = true;
  await nextTick();
  qrCashInput.value?.focus();
};

const closeQrCash = () => {
  if (!qrBusy.value) qrCashMode.value = false;
};

const showQrSale = async (sale) => {
  qrSale.value = sale;
  qrImage.value = "";
  qrClosedReason.value = sale?.qr_closed_reason || null;
  const value = sale?.qr_payment?.qr_value;
  if (value) {
    const QRCode = (await import("qrcode")).default;
    qrImage.value = await QRCode.toDataURL(value, { width: 280, margin: 1 });
  }

  if (qrCountdownTimer) clearInterval(qrCountdownTimer);
  const expiresAt = sale?.qr_payment?.expires_at ? new Date(sale.qr_payment.expires_at).getTime() : 0;
  const tick = () => {
    qrSecondsLeft.value = expiresAt ? Math.round((expiresAt - Date.now()) / 1000) : 0;
  };
  tick();
  qrCountdownTimer = setInterval(tick, 1000);
};

// Каждый третий опрос (~9 сек) спрашивает банк напрямую: без вебхука
// (локальная сеть, сбой доставки) оплата иначе не подхватилась бы
const QR_BANK_CHECK_EVERY = 3;
let qrPollTick = 0;

const openQrWait = async (sale) => {
  qrRenewed.value = false;
  qrCashMode.value = false;
  await showQrSale(sale);
  if (qrPollTimer) clearInterval(qrPollTimer);
  qrPollTick = 0;
  qrPollTimer = setInterval(() => {
    // Идёт действие кассира — его ответ важнее опроса
    if (qrBusy.value) return;
    qrPollTick += 1;
    pollQrSale(qrPollTick % QR_BANK_CHECK_EVERY === 0, true);
  }, QR_POLL_MS);
};

const closeQrWait = () => {
  stopQrTimers();
  qrActionSeq += 1;
  qrSale.value = null;
  qrImage.value = "";
  qrClosedReason.value = null;
  qrCashMode.value = false;
};

// Вопрос «Распечатать чек?» после оплаты (если включён в окне «Принтер»)
const printAsk = ref(null);
// Когда пришёл последний символ: сканер шлёт цифры и сразу Enter —
// такой Enter не должен считаться ответом «Да»
let lastCharAt = 0;
const answerPrint = async (yes) => {
  const ask = printAsk.value;
  printAsk.value = null;
  document.activeElement?.blur();
  if (yes && ask) await printReceipt(ask.order, ask.tpl);
};

// Печать после оплаты по настройкам этого компьютера: сразу, с вопросом
// или никак
const printAfterSale = async (order) => {
  const prefs = getReceiptPrefs();
  if (!prefs.print) return;
  const tpl = localStorage.getItem("print_template") || "thermal";
  if (prefs.ask) {
    // Вопрос не задерживает кассу: продажа уже проведена
    lastCharAt = 0;
    printAsk.value = { order, tpl };
    return;
  }
  await printReceipt(order, tpl);
};

const completeQrSale = async (sale) => {
  const wasTakingCash = qrCashMode.value;
  closeQrWait();
  if (sale.payment_method === "cash") {
    const change = Number(sale.change_amount) || 0;
    savedChangeAmount.value = change;
    ui.addToast(
      `Чек #${sale.order_number} оплачен наличными${change > 0 ? `. Сдача: ${change.toLocaleString()} сом` : ""}`,
      "success",
      change > 0 ? 8000 : undefined,
    );
  } else {
    ui.addToast(`Оплата по QR получена, чек #${sale.order_number}`, "success");
    if (wasTakingCash) {
      ui.addToast("Чек оплачен по QR. Если уже взяли наличные, верните их покупателю.", "warning", 8000);
    }
  }
  await printAfterSale(sale);
  resetPos();
};

// true — продажа завершилась (оплачена или отменена), окно закрыто
const applyQrSale = async (sale) => {
  if (!sale) return false;
  // Продажа в долг после QR-взноса проведена (delivered), но оплата по
  // заказу остаётся «ожидает» — остаток в долге
  if (sale.payment_status === "paid" || sale.status === "delivered") {
    await completeQrSale(sale);
    return true;
  }
  if (sale.status === "cancelled") {
    closeQrWait();
    ui.addToast("Продажа отменена", "info");
    return true;
  }
  if (qrSale.value && sale.awaiting_payment) {
    if (sale.qr_closed_reason) {
      qrClosedReason.value = sale.qr_closed_reason;
    } else if (sale.qr_payment && sale.qr_payment.id !== qrSale.value.qr_payment?.id) {
      // QR перевыпустили из другого окна — показываем действующий
      await showQrSale(sale);
    }
  }
  return false;
};

// silent — фоновая проверка у банка без тостов при ошибке (вебхук мог не дойти)
const pollQrSale = async (askProvider, silent = false) => {
  if (!qrSale.value) return;
  const seq = qrActionSeq;
  try {
    const { getSaleStatus } = usePos();
    const sale = await getSaleStatus(qrSale.value.id, askProvider);
    if (seq === qrActionSeq) await applyQrSale(sale);
  } catch (e) {
    // Сеть — баннер «Нет связи» уже показан, опрос продолжится сам
    if (askProvider && !silent && !isNetworkError(e)) {
      ui.addToast(e.data?.message || "Не удалось проверить оплату", "error");
    }
  }
};

const checkQrPayment = async () => {
  qrBusy.value = true;
  try {
    await pollQrSale(true);
    if (qrSale.value && !qrInactiveText.value) ui.addToast("Оплата пока не поступила", "info");
  } finally {
    qrBusy.value = false;
  }
};

// Новый QR на тот же чек. Прежний сервер сначала гасит в банке
const renewQr = async () => {
  if (!qrSale.value || qrBusy.value) return;
  qrBusy.value = true;
  qrActionSeq += 1;
  try {
    const { regenerateSaleQr } = usePos();
    await showQrSale(await regenerateSaleQr(qrSale.value.id));
    qrRenewed.value = true;
  } catch (e) {
    // 409 — старый QR успели оплатить: продажа уже проведена
    if (!(await applyQrSale(e.data?.order))) {
      ui.addToast(e.data?.message || "Не удалось создать новый QR", "error");
    }
  } finally {
    qrBusy.value = false;
  }
};

// Чек, ждавший QR, оплатили наличными — продажа проводится этим же чеком
const confirmQrCash = async () => {
  const received = qrCash.value.received;
  if (!qrSale.value || qrBusy.value || received === undefined) return;
  qrBusy.value = true;
  qrActionSeq += 1;
  try {
    const { paySaleInCash } = usePos();
    await applyQrSale(await paySaleInCash(qrSale.value.id, received));
  } catch (e) {
    if (isNetworkError(e)) {
      // Запрос мог дойти: опрос покажет, чем закончилось
      ui.addToast(
        "Нет ответа сервера, оплата наличными не подтверждена. Не отдавайте товар и сдачу: касса проверяет чек.",
        "error",
        8000,
      );
    } else if (!(await applyQrSale(e.data?.order))) {
      if (isShiftClosedError(e)) forgetShift();
      ui.addToast(e.data?.message || "Не удалось принять наличные", "error");
    }
  } finally {
    qrBusy.value = false;
  }
};

const cancelQrSale = async () => {
  if (!qrSale.value || qrBusy.value) return;
  const cash = Number(qrSale.value.cash_received) || 0;
  const hint =
    "Если покупатель попробует ещё раз или заплатит наличными, отменять не нужно: нажмите «Новый QR» или «Принять наличными».";
  const confirmed = await ui.showConfirm(
    "Отменить продажу?",
    cash > 0
      ? `Верните покупателю ${cash} сом наличными, если он их уже отдал. ${hint}`
      : `Товары останутся в корзине. ${hint}`,
    { yes: "Да, отменить продажу", no: "Не отменять" },
  );
  // Пока кассир думал, оплата могла пройти
  if (!confirmed || !qrSale.value) return;

  qrBusy.value = true;
  qrActionSeq += 1;
  try {
    const { cancelSale } = usePos();
    await cancelSale(qrSale.value.id);
    logCart("qr_cancelled", cart.value);
    closeQrWait();
    // Корзину не очищаем — кассир может провести чек заново наличными
    ui.addToast("Продажа отменена, корзина сохранена", "info");
  } catch (e) {
    if (!(await applyQrSale(e.data?.order))) {
      ui.addToast(e.data?.message || "Не удалось отменить продажу", "error");
    }
  } finally {
    qrBusy.value = false;
  }
};

onBeforeUnmount(stopQrTimers);

const finalizeSale = async () => {
  if (qrSale.value) return;
  if (cart.value.length === 0) {
    ui.addToast("Корзина пуста", "warning");
    return;
  }

  const manual = Number(manualDiscount.value) || 0;
  if (manual < 0 || manual > maxManualDiscount.value + 0.001) {
    ui.addToast(
      hasUnlimitedDiscount.value
        ? "Скидка не может быть больше суммы чека"
        : `Скидка больше допустимой: максимум ${maxDiscountPercent.value}% (${maxManualDiscount.value} сом)`,
      "warning",
    );
    return;
  }

  const total = roundMoney(totalPrice.value - totalDiscount.value);
  const paid = Math.round(paidAmount.value * 100) / 100;

  for (const item of cart.value) {
    if (Number(item.price) < Number(item.purchase_price)) {
      ui.addToast(
        `Цена товара "${item.name}" (${item.price} сом) ниже себестоимости (${item.purchase_price} сом)!`,
        "error",
      );
      return;
    }
  }

  if (!isDebt.value && paid < total) {
    ui.addToast(
      `Недостаточно средств. Нужно ещё ${(total - paid).toFixed(2)} сом`,
      "warning",
    );
    return;
  }

  if (isDebt.value && !selectedUser.value) {
    ui.addToast("Для оформления долга выберите клиента", "error");
    return;
  }

  if (isDebt.value && paid >= total) {
    ui.addToast(
      "Внесённая сумма покрывает весь чек — долга нет. Снимите «В долг» или уменьшите первый взнос.",
      "warning",
    );
    return;
  }

  // Смена открывается сама при первой оплате: кассир называет сумму в ящике
  if (shiftModalOpen.value) return;
  if (!(await shiftBar.value?.ensureOpen())) return;

  isSubmitting.value = true;

  if (typeof document !== "undefined") {
    document.activeElement?.blur();
  }

  savedChangeAmount.value = changeAmount.value;
  isFocused.value = false;
  numpadBuffer.value = "";

  const salePayload = {
    items: expandSaleItems(cart.value),
    user_id: selectedUser.value?.id,
    user_uuid: selectedUser.value?.uuid,
    staff_uuid: authStore.user?.uuid,
    cash_amount: Number(cashAmount.value),
    qr_amount: Number(qrAmount.value),
    is_debt: isDebt.value,
    due_date: isDebt.value && dueDate.value ? dueDate.value : null,
    coupon_code: appliedCoupon.value?.code || null,
    manual_discount: manual,
  };
  const payloadJson = JSON.stringify(salePayload);
  if (!pendingSale || pendingSale.payload !== payloadJson) {
    pendingSale = { key: crypto.randomUUID(), payload: payloadJson };
  }

  try {
    const { createPosSale } = usePos();
    const res = await createPosSale(salePayload, {
      idempotencyKey: pendingSale.key,
    });
    pendingSale = null;

    // Есть QR-часть — продажа ждёт подтверждения банка: показываем QR
    // покупателю, чек печатается только после оплаты
    if (res?.awaiting_payment) {
      await openQrWait(res);
      return true;
    }

    // Продажа оформлена

    // Печатаем, передавая ВЕСЬ объект заказа для локальной генерации чека
    if (res) {
      await printAfterSale(res);
    } else {
      console.warn("No order data returned for printing");
    }

    resetPos();
    return true;
  } catch (e) {
    console.error("SALE ERROR:", e);
    if (isNetworkError(e)) {
      // Ключ (pendingSale) сохраняем: продажа могла пройти, а потеряться
      // только ответ — повтор того же чека её не задвоит
      ui.addToast(
        "Нет связи с сервером — продажа не подтверждена. Когда связь появится, нажмите «Завершить» ещё раз: повтор не создаст вторую продажу.",
        "error",
      );
    } else {
      // Смену закрыли с другого места — следующая оплата предложит открыть новую
      if (isShiftClosedError(e)) forgetShift();
      const errorMsg = e.data?.message || e.message || "Ошибка сервера";
      ui.addToast(errorMsg, e.status === 409 ? "warning" : "error");
    }
  } finally {
    isSubmitting.value = false;
  }
};

const resetPos = () => {
  restoredReceiptUid = null;
  cart.value = [];
  selectedUser.value = null;
  cashAmount.value = 0;
  qrAmount.value = 0;
  paymentTouched.value = false;
  isDebt.value = false;
  dueDate.value = "";
  couponCode.value = "";
  appliedCoupon.value = null;
  manualDiscount.value = 0;
  pendingSale = null;
};

const clearCart = () => {
  finishQuantityEdit();
  quantityEdit = null;
  if (cart.value.length > 0) logCart("cart_cleared", cart.value);
  restoredReceiptUid = null;
  cart.value = [];
  paymentTouched.value = false;
  ui.addToast("Корзина очищена", "info");
};

// ── Отложенные чеки ────────────────────────────────────────────────────
// Покупатель думает или ушёл за товаром: чек откладывается, касса свободна
// для следующего. Вернуть можно в любой момент.
const {
  receipts: heldReceipts,
  load: loadHeldReceipts,
  hold: holdReceipt,
  take: takeHeldReceipt,
  remove: removeHeld,
} = useHeldReceipts();
const showHeldModal = ref(false);

const HELD_SAVE_ERROR =
  "Не удалось сохранить отложенные чеки в памяти кассы. Текущий чек не изменён.";

// Пока продажа отправляется или ждёт оплату по QR, чек менять нельзя
const canSwitchReceipt = () => !isSubmitting.value && !qrSale.value && !printAsk.value;

const snapshotReceipt = () => ({
  cart: cart.value,
  customer: selectedUser.value,
  coupon: appliedCoupon.value,
  manualDiscount: Number(manualDiscount.value) || 0,
  payment: {
    cash: cashAmount.value,
    qr: qrAmount.value,
    touched: paymentTouched.value,
  },
  pendingSale,
});

// Чистый экран для другого чека: оплата, скидки, выбранные строки и поиск
const clearReceiptScreen = () => {
  resetPos();
  activeCartIndex.value = -1;
  activeField.value = "cash";
  isFocused.value = false;
  numpadBuffer.value = "";
  activeGroup.value = null;
  searchQuery.value = "";
  searchResults.value = [];
  searchResultIndex.value = -1;
  userSearchQuery.value = "";
  users.value = [];
  savedChangeAmount.value = 0;
};

const holdCurrentReceipt = () => {
  if (!canSwitchReceipt() || cart.value.length === 0) return;
  finishQuantityEdit();
  let held;
  try {
    held = holdReceipt(snapshotReceipt());
  } catch (e) {
    console.error("HOLD ERROR:", e);
    ui.error(HELD_SAVE_ERROR);
    return;
  }
  logHeld("receipt_held", held);
  quantityEdit = null;
  clearReceiptScreen();
  document.activeElement?.blur();
  ui.success(`Чек отложен под №${held.number}`);
};

const openHeldModal = () => {
  if (!canSwitchReceipt()) return;
  loadHeldReceipts();
  if (heldReceipts.value.length === 0) {
    ui.addToast("Отложенных чеков нет", "info");
    return;
  }
  isFocused.value = false;
  document.activeElement?.blur();
  showHeldModal.value = true;
};

const restoreHeldReceipt = (number) => {
  if (!canSwitchReceipt()) return;
  finishQuantityEdit();
  let result;
  try {
    // Товар следующего покупателя в чеке не пропадает — откладывается взамен
    result = takeHeldReceipt(
      number,
      cart.value.length > 0 ? snapshotReceipt() : null,
    );
  } catch (e) {
    console.error("RESTORE ERROR:", e);
    ui.error(HELD_SAVE_ERROR);
    return;
  }
  showHeldModal.value = false;
  if (!result) {
    ui.warning("Этот чек уже возвращён или удалён");
    return;
  }

  const { taken, held } = result;
  if (held) logHeld("receipt_held", held);
  logHeld("receipt_restored", taken);
  quantityEdit = null;
  clearReceiptScreen();
  restoredReceiptUid = taken.uid || null;
  cart.value = taken.cart;
  selectedUser.value = taken.customer || null;
  appliedCoupon.value = taken.coupon || null;
  couponCode.value = taken.coupon?.code || "";
  // Скидку мог поставить кассир с правом, которого нет у вернувшего чек
  manualDiscount.value = canGiveDiscount.value ? taken.manualDiscount || 0 : 0;

  // Суммы оплаты обычно считаем заново. Исключение — неподтверждённая
  // продажа: повтор должен совпасть с отправленным чеком до сома
  pendingSale = taken.pendingSale || null;
  paymentTouched.value = pendingSale ? !!taken.payment?.touched : false;
  cashAmount.value = pendingSale ? taken.payment?.cash || 0 : payableAmount.value;
  qrAmount.value = pendingSale ? taken.payment?.qr || 0 : 0;

  ui.success(
    held
      ? `Чек №${taken.number} возвращён, а текущий отложен под №${held.number}`
      : `Чек №${taken.number} возвращён в кассу`,
  );
};

const deleteHeldReceipt = async (number) => {
  const confirmed = await ui.showConfirm(
    "Удалить отложенный чек?",
    `Чек №${number} будет удалён, вернуть его не получится.`,
  );
  if (!confirmed) return;
  const receipt = heldReceipts.value.find((r) => r.number === number);
  try {
    removeHeld(number);
    if (receipt) logHeld("held_deleted", receipt);
  } catch (e) {
    console.error("DELETE HELD ERROR:", e);
    ui.error(HELD_SAVE_ERROR);
    return;
  }
  if (heldReceipts.value.length === 0) showHeldModal.value = false;
};

watch(totalPrice, (newTotal) => {
  if (!isDebt.value) {
    // Кассир уже вручную разбил оплату (наличные/QR) — правка цены
    // или количества товара не должна стирать этот ввод, только сумму
    // "наличными" по умолчанию до первого ручного ввода.
    // Сумма не подставляется сама: иначе F10 проводил чек без ввода наличных.
    if (!paymentTouched.value) {
      cashAmount.value = 0;
      qrAmount.value = 0;
    }
  }
});

watch(totalDiscount, (newDiscount) => {
  if (!isDebt.value && !paymentTouched.value) {
    cashAmount.value = 0;
  }
});

// В долг: по умолчанию покупатель не платит ничего — первый взнос кассир
// вводит сам. Иначе в поле оставалась полная сумма чека, и продажа
// проходила как оплаченная наличными без долга.
watch(isDebt, (debt) => {
  paymentTouched.value = false;
  qrAmount.value = 0;
  // Наличные не подставляются автоматически: кассир вводит сумму или жмёт «Без сдачи»
  cashAmount.value = 0;
});
</script>

<template>
  <div
    class="pos-container-fluid p-0 animate-fade-in overflow-hidden"
    style="height: 100vh"
  >
    <div
      v-if="!isServerReachable"
      class="server-offline-banner position-fixed top-0 start-0 end-0 bg-danger text-white d-flex align-items-center justify-content-center gap-3 py-2 px-3 small fw-bold shadow"
      role="alert"
      aria-live="assertive"
    >
      <i class="bi bi-wifi-off fs-5"></i>
      <span>
        Нет связи с сервером — продажи не проводятся. Проверяем подключение…
      </span>
      <button
        type="button"
        class="btn btn-sm btn-light fw-bold"
        :disabled="isCheckingServer"
        @click="recheckServer"
      >
        <span
          v-if="isCheckingServer"
          class="spinner-border spinner-border-sm me-1"
        ></span>
        Проверить
      </button>
    </div>

    <div class="d-flex h-100 overflow-hidden position-relative">
      <div
        class="sidebar-glass d-flex flex-column py-3"
        style="width: 70px; flex-shrink: 0; z-index: 1050"
      >
        <div
          class="d-flex flex-column gap-1 align-items-center w-100 overflow-y-auto custom-scrollbar shadow-none h-100"
        >
          <div class="mb-4 text-center">
            <div
              class="badge bg-primary bg-opacity-10 text-primary x-small border border-primary border-opacity-25 py-1 mb-2"
            >
              F3
            </div>
            <i class="bi bi-stack fs-4 text-white opacity-50"></i>
          </div>
          <button
            v-for="(group, gIdx) in hotGroups"
            :key="group"
            @click="toggleGroup(group)"
            class="pos-sidebar-tab w-100 border-0 transition-all d-flex flex-column align-items-center py-3"
            :class="{ active: activeGroup === group }"
          >
            <div class="active-indicator" v-if="activeGroup === group"></div>
            <i class="bi bi-grid-fill fs-5 mb-1"></i>
            <span class="tab-label text-truncate px-1">{{ group }}</span>
          </button>
        </div>
      </div>
      <Transition name="fade">
        <div
          v-if="activeGroup"
          class="panel-overlay"
          @click="activeGroup = null"
        ></div>
      </Transition>

      <Transition name="panel">
        <div v-if="activeGroup" class="hot-panel shadow-lg d-flex flex-column">
          <div
            class="d-flex align-items-center justify-content-between p-3 border-bottom bg-light"
          >
            <h6 class="fw-bold mb-0 text-primary d-flex align-items-center">
              <i class="bi bi-fire me-2"></i>{{ activeGroup }}
            </h6>
            <button aria-label="Закрыть"
              @click="activeGroup = null"
              class="btn btn-sm btn-link text-muted p-0 border-0"
            >
              <i class="bi bi-x-lg fs-5"></i>
            </button>
          </div>
          <div
            ref="hotPanelEl"
            class="p-2 flex-grow-1 overflow-auto bg-white custom-scrollbar-gray"
          >
            <div class="d-flex flex-column gap-2">
              <button
                v-for="(p, hIdx) in filteredHotProducts"
                :key="p.id"
                @click="addToCart(p)"
                class="hot-item-row w-100 rounded-3 border-0 p-2 d-flex align-items-center text-start transition-all"
                :class="{ 'bg-primary text-white': hotProductIndex === hIdx }"
              >
                <div
                  class="fw-bold me-2 opacity-50 x-small"
                  :class="
                    hotProductIndex === hIdx ? 'text-white' : 'text-primary'
                  "
                  style="width: 20px"
                >
                  {{ hIdx + 1 }}
                </div>
                <div
                  class="hot-tile-image-compact rounded-3 overflow-hidden me-3 flex-shrink-0 bg-light"
                  style="width: 48px; height: 48px"
                >
                  <img
                    v-if="p.image_url"
                    :src="p.image_url"
                    class="h-100 w-100 object-fit-cover img-loading"
                    @load="(e) => e.target.classList.add('is-loaded')"
                    @error="(e) => e.target.classList.add('is-loaded', 'is-broken')"
                  />
                  <div
                    v-else
                    class="h-100 w-100 text-primary d-flex align-items-center justify-content-center fw-bold small opacity-75"
                  >
                    {{ p.name.substring(0, 1).toUpperCase() }}
                  </div>
                </div>
                <div class="flex-grow-1 min-w-0 pr-2">
                  <div
                    class="fw-bold small lh-sm mb-1 text-wrap"
                    :class="
                      hotProductIndex === hIdx ? 'text-white' : 'text-dark'
                    "
                  >
                    {{ p.name }}
                  </div>
                  <div
                    :class="
                      hotProductIndex === hIdx
                        ? 'text-white opacity-75'
                        : 'text-muted'
                    "
                    style="font-size: 0.75rem"
                  >
                    SKU: {{ p.sku }}
                  </div>
                </div>
                <div class="ms-auto flex-shrink-0 text-end">
                  <div
                    class="fw-bold small"
                    :class="
                      hotProductIndex === hIdx ? 'text-white' : 'text-primary'
                    "
                  >
                    {{ p.sale_price || p.price }} сом
                  </div>
                </div>
              </button>
            </div>
            <div
              v-if="filteredHotProducts.length === 0"
              class="text-center py-5 text-muted opacity-50"
            >
              <i class="bi bi-inbox fs-2 d-block mb-2"></i>
              Ничего не найдено
            </div>
          </div>
        </div>
      </Transition>

      <div class="flex-grow-1 d-flex flex-column bg-light overflow-hidden">
        <div class="p-3 pb-0">
          <div
            class="d-flex justify-content-between align-items-center bg-white p-3 rounded-4 shadow-sm border mb-3"
          >
            <div class="d-flex align-items-center gap-3">
              <NuxtLink
                to="/cashier"
                class="btn btn-outline-secondary rounded-4 border-0 shadow-none hover-bg-light"
              >
                <i class="bi bi-arrow-left fs-4"></i>
              </NuxtLink>
              <h4 class="fw-bold m-0 text-muted d-flex align-items-center">
                <i class="bi bi-calculator-fill me-2 text-primary"></i>
                <span>POS ТЕРМИНАЛ</span>
              </h4>
              <PosShiftBar ref="shiftBar" :cart-count="cart.length" />
            </div>
            <div class="d-flex align-items-center gap-2">
              <div
                class="btn btn-light rounded-circle shadow-sm border d-flex align-items-center justify-content-center"
                style="width: 40px; height: 40px"
                :title="`Кассир: ${authStore.user?.name}`"
              >
                <i class="bi bi-person-badge text-primary fs-6"></i>
              </div>
              <div
                class="btn rounded-circle shadow-sm border d-flex align-items-center justify-content-center"
                style="width: 40px; height: 40px"
                :class="isConnected ? 'bg-success-subtle text-success' : 'bg-light text-muted'"
                :title="`Принтер: ${isConnected ? 'Electron' : 'Browser'}`"
              >
                <i class="bi bi-printer-fill fs-6"></i>
              </div>
              <button
                @click="showDeviceModal = true"
                class="btn rounded-circle shadow-sm border bg-light text-dark d-flex align-items-center justify-content-center"
                style="width: 40px; height: 40px"
                :title="`Тип устройства: ${deviceType === 'monoblock' ? 'Моноблок' : 'ПК'} (для экранной клавиатуры)`"
              >
                <i
                  class="bi fs-6"
                  :class="deviceType === 'monoblock' ? 'bi-tablet' : 'bi-pc-display'"
                ></i>
              </button>
              <button
                @click="loadAllProducts"
                class="btn btn-light rounded-circle shadow-sm border"
                style="width: 40px; height: 40px"
                title="Обновить"
              >
                <i
                  class="bi bi-arrow-clockwise"
                  :class="{
                    'spinner-border spinner-border-sm border-0':
                      isInitialLoading,
                  }"
                ></i>
              </button>
            </div>
          </div>
        </div>

        <div class="flex-grow-1 p-3 pt-0 overflow-hidden">
          <div class="row g-3 h-100 overflow-hidden">
            <div
              class="col-lg-8 d-flex flex-column h-100"
              style="min-height: 0"
            >
              <div
                class="card border-0 shadow-sm rounded-4 p-4 flex-grow-1 d-flex flex-column bg-white overflow-hidden"
                style="min-height: 0"
              >
                <div
                  class="d-flex justify-content-between align-items-center mb-3"
                >
                  <h6
                    class="fw-bold mb-0 text-muted opacity-75 text-uppercase x-small"
                  >
                    <i class="bi bi-cart4 me-2"></i>СПИСОК ТОВАРОВ
                    <span
                      class="badge bg-light text-primary rounded-pill ms-2 border"
                      >{{ cart.length }}</span
                    >
                  </h6>
                  <div class="d-flex align-items-center gap-2">
                    <button
                      v-if="cart.length > 0"
                      type="button"
                      @click="holdCurrentReceipt"
                      :disabled="isSubmitting"
                      class="btn btn-sm btn-warning rounded-pill px-3 fw-bold"
                    >
                      <i class="bi bi-pause-circle me-1"></i>Отложить (F7)
                    </button>
                    <button
                      type="button"
                      @click="openHeldModal"
                      :disabled="heldReceipts.length === 0 || isSubmitting"
                      class="btn btn-sm rounded-pill px-3 fw-bold"
                      :class="heldReceipts.length > 0 ? 'btn-outline-primary' : 'btn-outline-secondary border-0'"
                    >
                      <i class="bi bi-collection me-1"></i>Отложенные
                      <span class="badge bg-primary rounded-pill ms-1">{{ heldReceipts.length }}</span>
                    </button>
                    <button
                      v-if="cart.length > 0"
                      @click="clearCart"
                      class="btn btn-sm btn-outline-danger border-0 rounded-pill px-3 x-small"
                    >
                      <i class="bi bi-trash3 me-1"></i>Очистить
                    </button>
                  </div>
                </div>

                <div class="d-flex gap-2 mb-3">
                <div class="search-section position-relative flex-grow-1">
                  <div
                    class="input-group shadow-sm rounded-4 overflow-hidden border border-light"
                  >
                    <span class="input-group-text border-0 bg-white"
                      ><i class="bi bi-search text-muted"></i
                      ><span
                        class="ms-1 x-small fw-bold text-primary opacity-50"
                        >F1</span
                      ></span
                    >
                    <input
                      v-model="searchQuery"
                      @input="searchProducts"
                      @focus="
                        isSearchFocused = true;
                        vkbdActive = 'search';
                        searchProducts();
                      "
                      @blur="
                        afterBlur(() => {
                          isSearchFocused = false;
                          if (vkbdActive === 'search') vkbdActive = null;
                        })
                      "
                      type="text"
                      class="form-control border-0 py-2 fs-6 shadow-none"
                      placeholder="Поиск (F1)..."
                    />
                  </div>

                  <div
                    v-if="isSearchFocused && searchResults.length > 0"
                    ref="searchResultsEl"
                    class="search-results shadow-lg rounded-4 mt-1 bg-white position-absolute w-100 border animate-fade-in custom-scrollbar-gray"
                    style="z-index: 1070"
                  >
                    <div
                      v-for="(p, sIdx) in searchResults"
                      :key="p.id"
                      @click="
                        addToCart(p);
                        searchResults = [];
                        searchQuery = '';
                        searchResultIndex = -1;
                        isSearchFocused = false;
                      "
                      class="py-2 px-3 border-bottom d-flex justify-content-between align-items-center cursor-pointer transition-all"
                      :class="
                        searchResultIndex === sIdx
                          ? 'bg-primary text-white'
                          : 'hover-bg'
                      "
                    >
                      <div class="min-w-0 me-3">
                        <div
                          class="fw-bold text-truncate small"
                          :class="{ 'text-white': searchResultIndex === sIdx }"
                        >
                          {{ p.name }}
                        </div>
                        <div
                          class="x-small font-monospace text-truncate"
                          :class="
                            searchResultIndex === sIdx
                              ? 'text-white-50'
                              : 'text-muted'
                          "
                        >
                          Арт. {{ p.id }}<template v-if="p.sku"> · {{ p.sku }}</template>
                        </div>
                      </div>
                      <div
                        class="fw-bold"
                        :class="
                          searchResultIndex === sIdx
                            ? 'text-white'
                            : 'text-primary'
                        "
                      >
                        {{ p.sale_price || p.price }}
                        <span class="x-small fw-normal">сом</span>
                      </div>
                    </div>
                    <div
                      v-if="searchQuery !== '' && searchResults.length === 0"
                      class="p-4 text-center text-muted"
                    >
                      Ничего не найдено
                    </div>
                  </div>
                </div>

                <!-- Отдельное поле: поиск по короткому артикулу (ID товара) -->
                <div class="article-section" style="width: 190px; flex: none">
                  <div
                    class="input-group shadow-sm rounded-4 overflow-hidden border border-light h-100"
                  >
                    <span class="input-group-text border-0 bg-white"
                      ><i class="bi bi-hash text-muted"></i
                    ></span>
                    <input
                      v-model="articleQuery"
                      @keydown.enter.prevent="addByArticle"
                      type="text"
                      inputmode="numeric"
                      maxlength="20"
                      class="form-control border-0 py-2 fs-6 shadow-none article-input"
                      placeholder="Артикул (F2)"
                      title="Короткий артикул товара (например, 2370) — Enter добавляет в чек"
                    />
                  </div>
                </div>
                </div>

                <div
                  class="cart-scroll-area border rounded-4 flex-grow-1 overflow-auto bg-light-subtle custom-scrollbar"
                >
                  <table class="table table-hover align-middle mb-0">
                    <thead class="bg-light sticky-top">
                      <tr
                        class="small text-muted text-uppercase"
                        style="font-size: 0.75rem"
                      >
                        <th class="ps-3 border-0 py-2" style="width: 40px">
                          #
                        </th>
                        <th class="border-0 py-2">Товар</th>
                        <th class="text-center border-0 py-2">Кол-во</th>
                        <th class="text-center border-0 py-2">Цена</th>
                        <th class="text-end pe-3 border-0 py-2">Сумма</th>
                        <th class="border-0 py-2" style="width: 50px"></th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        v-for="(item, index) in cart"
                        :key="item.id || item.product_id"
                        class="cart-item-row"
                        :class="{
                          'bg-primary bg-opacity-10': activeCartIndex === index,
                        }"
                      >
                        <td
                          class="ps-3 py-2 text-muted small fw-bold"
                          style="width: 40px"
                        >
                          {{ index + 1 }}
                        </td>
                        <td class="py-2">
                          <div class="fw-bold small lh-sm">
                            {{ item.name }}
                          </div>
                          <div class="text-muted" style="font-size: 0.75rem">
                            {{ item.sku }}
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
                              :class="!item.is_package ? 'btn-primary' : 'btn-outline-secondary'"
                              @click="!item.is_package || togglePackageMode(item)"
                            >
                              {{ item.unit }}
                            </button>
                            <button
                              type="button"
                              class="btn py-0 px-2"
                              style="font-size: 0.75rem"
                              :class="item.is_package ? 'btn-primary' : 'btn-outline-secondary'"
                              @click="item.is_package || togglePackageMode(item)"
                            >
                              {{ item.package_unit }}
                            </button>
                          </div>
                        </td>
                        <td class="py-2">
                          <div
                            class="d-flex align-items-center justify-content-center gap-2"
                          >
                            <button aria-label="Уменьшить количество"
                              @click="updateQuantity(item, -1)"
                              class="btn btn-light border border-secondary border-opacity-25 rounded-3 p-0 d-flex align-items-center justify-content-center shadow-xs touch-btn"
                              style="width: 32px; height: 32px"
                            >
                              <i class="bi bi-dash-lg text-secondary"></i>
                            </button>
                            <input
                              type="text"
                              v-model="item.quantity"
                              @focus="
                                activeField = 'quantity';
                                activeCartIndex = index;
                                isFocused = true;
                                numpadBuffer = '';
                              "
                              readonly
                              class="form-control text-center fw-black border-0 bg-transparent p-0 shadow-none fs-5"
                              style="width: 70px"
                            />
                            <button aria-label="Увеличить количество"
                              @click="updateQuantity(item, 1)"
                              class="btn btn-light border border-secondary border-opacity-25 rounded-3 p-0 d-flex align-items-center justify-content-center shadow-xs touch-btn"
                              style="width: 32px; height: 32px"
                            >
                              <i class="bi bi-plus-lg text-secondary"></i>
                            </button>
                          </div>
                        </td>
                        <td class="py-2">
                          <div
                            class="d-flex align-items-center justify-content-center"
                          >
                            <div
                              v-if="
                                !canChangePrice ||
                                activeField !== 'price' ||
                                activeCartIndex !== index
                              "
                              @dblclick="
                                if (canChangePrice) {
                                  activeField = 'price';
                                  activeCartIndex = index;
                                  isFocused = true;
                                  numpadBuffer = '';
                                }
                              "
                              class="fw-black fs-6"
                              :class="{
                                'text-primary':
                                  activeCartIndex === index &&
                                  canChangePrice,
                                'cursor-pointer':
                                  canChangePrice,
                              }"
                            >
                              {{ item.price }} сом
                            </div>
                            <input
                              v-else
                              type="text"
                              v-model="item.price"
                              @focus="
                                isFocused = true;
                                numpadBuffer = '';
                              "
                              readonly
                              class="form-control text-center fw-black border-0 bg-transparent p-0 shadow-none fs-6 text-primary animate-fade-in"
                              style="width: 80px"
                            />
                          </div>
                        </td>
                        <td class="text-end pe-3 py-2 fs-6 fw-black">
                          {{ (item.price * item.quantity).toLocaleString() }}
                        </td>
                        <td class="py-2 text-center">
                          <button aria-label="Удалить позицию"
                            @click="removeLine(index)"
                            class="btn btn-light-danger rounded-circle d-flex align-items-center justify-content-center shadow-xs mx-auto"
                            style="width: 34px; height: 34px"
                          >
                            <i class="bi bi-trash-fill fs-6"></i>
                          </button>
                        </td>
                      </tr>
                      <tr v-if="cart.length === 0">
                        <td
                          colspan="6"
                          class="text-center py-5 text-muted opacity-50"
                        >
                          <i class="bi bi-cart-dash fs-1 d-block mb-3"></i>
                          <div class="small fw-bold">КОРЗИНА ПУСТА</div>
                          <div class="x-small">
                            Выберите товар или используйте поиск
                          </div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div
              class="col-lg-4 d-flex flex-column h-100"
              style="min-height: 0"
            >
              <div
                class="card border-0 shadow-sm rounded-4 p-4 flex-grow-1 overflow-auto d-flex flex-column bg-white h-100"
                style="min-height: 0"
              >
                <div
                  class="d-flex align-items-center gap-2 mb-4 text-muted opacity-75"
                >
                  <i class="bi bi-receipt fs-5"></i>
                  <h6
                    class="fw-bold mb-0 text-uppercase x-small letter-spacing-1"
                  >
                    Расчет заказа
                  </h6>
                </div>

                <div class="payment-section-box mb-4">
                  <label
                    class="form-label x-small fw-bold text-muted text-uppercase mb-2 ps-1"
                    >Клиент</label
                  >

                  <Transition name="fade-item" mode="out-in">
                    <div
                      v-if="selectedUser"
                      class="selected-user-card p-3 rounded-4 d-flex justify-content-between align-items-center mb-0 animate-scale-in"
                    >
                      <div class="d-flex align-items-center gap-3 min-w-0">
                        <div class="avatar-circle-sm bg-primary text-white overflow-hidden">
                          <img
                            v-if="selectedUser.avatar_url"
                            :src="posPhotoUrl(selectedUser.avatar_url)"
                            alt=""
                            class="w-100 h-100 object-fit-cover"
                          />
                          <i v-else class="bi bi-person-fill"></i>
                        </div>
                        <div class="min-w-0">
                          <div class="fw-bold text-truncate small text-dark">
                            {{ selectedUser.name }}
                          </div>
                          <div class="x-small text-muted text-truncate">
                            {{ selectedUser.phone || selectedUser.email }}
                          </div>
                        </div>
                      </div>
                      <button aria-label="Сбросить клиента"
                        @click="selectedUser = null"
                        class="btn btn-sm btn-light-danger rounded-circle p-2 ms-2"
                      >
                        <i class="bi bi-x-lg"></i>
                      </button>
                    </div>

                    <div class="position-relative" v-else>
                      <div
                        class="search-input-group rounded-4 overflow-hidden border"
                      >
                        <span
                          class="search-icon ps-3 text-primary d-flex align-items-center gap-1"
                          ><i class="bi bi-person-search"></i
                          ><span class="x-small fw-bold opacity-50"
                            >Shift+F2</span
                          ></span
                        >
                        <input
                          v-model="userSearchQuery"
                          @input="searchUsers"
                          @focus="vkbdActive = 'customer'"
                          @blur="
                            afterBlur(() => {
                              if (vkbdActive === 'customer') vkbdActive = null;
                              users = [];
                            })
                          "
                          type="text"
                          class="form-control customer-search-input border-0 py-3 shadow-none bg-transparent"
                          placeholder="Поиск клиента (Shift+F2)..."
                        />
                      </div>

                      <Transition name="fade">
                        <div
                          v-if="users.length > 0"
                          class="user-dropdown-results shadow-lg rounded-4 mt-2 bg-white position-absolute w-100 z-3 border"
                        >
                          <div
                            v-for="u in users"
                            :key="u.id"
                            @click="selectUser(u)"
                            class="p-3 border-bottom cursor-pointer user-item-hover transition-all"
                          >
                            <div class="fw-bold small">{{ u.name }}</div>
                            <small class="text-muted x-small d-block mt-1">{{
                              u.phone || u.email
                            }}</small>
                          </div>
                        </div>
                      </Transition>
                    </div>
                  </Transition>
                </div>

                <div class="payment-section-box mb-4">
                  <label
                    class="form-label x-small fw-bold text-muted text-uppercase mb-2 ps-1"
                  >
                    Купон на скидку
                  </label>

                  <div
                    v-if="appliedCoupon"
                    class="applied-coupon-card px-3 py-2 rounded-4 d-flex justify-content-between align-items-center bg-success bg-opacity-10 border border-success border-opacity-25 animate-scale-in"
                  >
                    <div class="d-flex align-items-center gap-2">
                      <i
                        class="bi bi-ticket-perforated-fill text-success fs-5"
                      ></i>
                      <div>
                        <span class="fw-bold text-success small">{{
                          appliedCoupon.code
                        }}</span>
                        <span class="ms-2 x-small text-success opacity-75"
                          >-{{ couponDiscount }} сом</span
                        >
                      </div>
                    </div>
                    <button aria-label="Убрать купон"
                      @click="removeCoupon"
                      class="btn btn-sm btn-link text-danger p-0"
                    >
                      <i class="bi bi-trash"></i>
                    </button>
                  </div>

                  <div
                    v-else
                    class="coupon-input-group rounded-4 overflow-hidden border d-flex"
                  >
                    <span
                      class="ps-3 text-primary d-flex align-items-center gap-1 bg-light border-end"
                      ><i class="bi bi-ticket-perforated"></i
                      ><span class="x-small fw-bold opacity-50">F4</span></span
                    >
                    <input
                      id="coupon-input"
                      v-model="couponCode"
                      type="text"
                      class="form-control border-0 py-2 px-3 shadow-none bg-transparent small fw-bold"
                      placeholder="Введите код купона (F4)..."
                      @keyup.enter="applyCoupon"
                      @focus="vkbdActive = 'coupon'"
                      @blur="
                        afterBlur(() => {
                          if (vkbdActive === 'coupon') vkbdActive = null;
                        })
                      "
                    />
                    <button
                      @click="applyCoupon"
                      :disabled="isCouponValidating || !couponCode"
                      class="btn btn-outline-primary border-0 px-3 transition-all"
                    >
                      <span
                        v-if="isCouponValidating"
                        class="spinner-border spinner-border-sm"
                      ></span>
                      <i v-else class="bi bi-arrow-right-circle-fill"></i>
                    </button>
                  </div>
                </div>

                <div v-if="canGiveDiscount" class="payment-section-box mb-4">
                  <label
                    for="manual-discount-input"
                    class="form-label x-small fw-bold text-muted text-uppercase mb-2 ps-1"
                  >
                    Скидка кассира
                    <span class="text-lowercase fw-normal">
                      (до {{ maxManualDiscount.toLocaleString() }} сом{{
                        hasUnlimitedDiscount ? "" : `, ${maxDiscountPercent}%`
                      }})
                    </span>
                  </label>
                  <div
                    class="coupon-input-group rounded-4 overflow-hidden border d-flex"
                    :class="{
                      'border-danger':
                        Number(manualDiscount) > maxManualDiscount + 0.001,
                    }"
                  >
                    <span
                      class="ps-3 text-primary d-flex align-items-center bg-light border-end"
                      ><i class="bi bi-percent"></i
                    ></span>
                    <input
                      id="manual-discount-input"
                      v-model.number="manualDiscount"
                      type="number"
                      min="0"
                      :max="maxManualDiscount"
                      step="1"
                      inputmode="decimal"
                      class="form-control border-0 py-2 px-3 shadow-none bg-transparent small fw-bold"
                      placeholder="0"
                      @focus="isFocused = false"
                    />
                    <span
                      class="pe-3 d-flex align-items-center small fw-bold text-muted"
                      >сом</span
                    >
                  </div>
                </div>

                <div class="totals-compact-card p-3 rounded-4 mb-3 border-0">
                  <div
                    class="d-flex justify-content-between align-items-center mb-0 opacity-75"
                  >
                    <span class="text-muted x-small fw-bold">ИТОГО:</span>
                    <span class="small fw-bold text-dark"
                      >{{ totalPrice.toLocaleString() }} сом</span
                    >
                  </div>

                  <div
                    v-if="couponDiscount > 0"
                    class="d-flex justify-content-between align-items-center mb-0 text-success opacity-75"
                  >
                    <span class="x-small fw-bold">СКИДКА ПО КУПОНУ:</span>
                    <span class="small fw-bold"
                      >-{{ couponDiscount.toLocaleString() }} сом</span
                    >
                  </div>

                  <div
                    v-if="Number(manualDiscount) > 0"
                    class="d-flex justify-content-between align-items-center mb-0 text-success opacity-75"
                  >
                    <span class="x-small fw-bold">СКИДКА КАССИРА:</span>
                    <span class="small fw-bold"
                      >-{{ Number(manualDiscount).toLocaleString() }} сом</span
                    >
                  </div>

                  <div
                    class="d-flex flex-wrap justify-content-between align-items-center column-gap-2"
                  >
                    <span class="h5 fw-bold mb-0 text-dark text-nowrap">К ОПЛАТЕ:</span>
                    <div class="text-end ms-auto">
                      <span class="h2 fw-black mb-0 text-primary">
                        {{ payableAmount.toLocaleString() }}
                      </span>
                      <span class="small fw-bold text-primary ms-1">сом</span>
                    </div>
                  </div>
                </div>

                <div class="payment-methods-section mb-3">
                  <div class="row g-2">
                    <div class="col-6">
                      <div
                        class="payment-card-premium p-2 rounded-4 transition-all cursor-pointer border"
                        :class="{
                          active: activeField === 'cash',
                          completed: cashAmount > 0,
                        }"
                        @click="activeField = 'cash'"
                      >
                        <div
                          class="d-flex justify-content-between align-items-center mb-1"
                        >
                          <span class="x-small fw-bold text-muted opacity-50"
                            >НАЛИЧНЫЕ
                            <span
                              class="badge bg-success-subtle text-success ms-1"
                              >F5</span
                            ></span
                          >
                          <i
                            class="bi bi-wallet2"
                            :class="
                              activeField === 'cash'
                                ? 'text-white'
                                : 'text-success'
                            "
                          ></i>
                        </div>
                        <div class="payment-amount-display">
                          <input
                            type="number"
                            v-model.number="cashAmount"
                            @focus="
                              activeField = 'cash';
                              isFocused = true;
                              numpadBuffer = '';
                            "
                            @blur="isFocused = false"
                            class="form-control cash-input-field border-0 p-0 fw-black fs-4 bg-transparent shadow-none"
                            placeholder="0"
                            readonly
                          />
                        </div>
                      </div>
                    </div>

                    <div class="col-6">
                      <div
                        class="payment-card-premium p-2 rounded-4 transition-all cursor-pointer border"
                        :class="{
                          active: activeField === 'qr',
                          completed: qrAmount > 0,
                        }"
                        @click="activeField = 'qr'"
                      >
                        <div
                          class="d-flex justify-content-between align-items-center mb-1"
                        >
                          <span class="x-small fw-bold text-muted opacity-50"
                            >QR GoPay
                            <span
                              class="badge bg-primary-subtle text-primary ms-1"
                              >F6</span
                            ></span
                          >
                          <i
                            class="bi bi-qr-code"
                            :class="
                              activeField === 'qr'
                                ? 'text-white'
                                : 'text-primary'
                            "
                          ></i>
                        </div>
                        <div class="payment-amount-display">
                          <input
                            type="number"
                            v-model.number="qrAmount"
                            @focus="
                              activeField = 'qr';
                              isFocused = true;
                              numpadBuffer = '';
                            "
                            @blur="isFocused = false"
                            class="form-control qr-input-field border-0 p-0 fw-black fs-4 bg-transparent shadow-none"
                            placeholder="0"
                            readonly
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="position-relative w-100" style="z-index: 1100">
                  <Transition name="fade">
                    <div
                      v-if="isFocused"
                      class="numpad-backdrop-clean"
                      @click="isFocused = false"
                    ></div>
                  </Transition>

                  <Transition name="pop">
                    <div
                      v-if="isFocused"
                      class="numpad-popover-integrated shadow-2xl rounded-5 border p-3 bg-white"
                    >
                      <div
                        class="numpad-display-box mb-3 p-3 rounded-4 d-flex justify-content-between align-items-center"
                      >
                        <div class="text-start min-w-0 me-3">
                          <div
                            class="x-small fw-bold text-primary text-uppercase opacity-75"
                            style="letter-spacing: 0.5px"
                          >
                            {{
                              activeField === "quantity"
                                ? "Изменение кол-ва"
                                : activeField === "price"
                                  ? "Изменение цены"
                                  : "Ввод суммы"
                            }}
                          </div>
                          <div
                            class="small text-muted fw-bold text-truncate"
                            style="max-width: 150px"
                          >
                            <template v-if="activeField === 'quantity' || activeField === 'price'">
                              {{ cart[activeCartIndex]?.name || "Товар" }}
                            </template>
                            <template v-else>
                              {{
                                activeField === "cash" ? "НАЛИЧНЫЕ" : "QR GoPay"
                              }}
                            </template>
                          </div>
                        </div>
                        <div class="text-end">
                          <span class="h2 fw-black mb-0 text-dark">
                            {{ numpadBuffer || 0 }}
                          </span>
                          <span class="small fw-bold text-muted ms-1">
                            {{ activeField === "quantity" ? "шт" : "сом" }}
                          </span>
                        </div>
                      </div>

                      <div class="row g-2 mb-2">
                        <div
                          class="col-4"
                          v-for="n in [1, 2, 3, 4, 5, 6, 7, 8, 9, '.', 0, '00']"
                          :key="n"
                        >
                          <button
                            @mousedown.prevent
                            @click="appendNumber(n)"
                            class="btn btn-numpad-compact w-100 py-2 rounded-4 fw-bold"
                          >
                            {{ n }}
                          </button>
                        </div>
                        <div class="col-6">
                          <button
                            @mousedown.prevent
                            @click="handleClear"
                            class="btn btn-outline-danger w-100 py-2 rounded-4 fw-bold"
                          >
                            СБРОС
                          </button>
                        </div>
                        <div class="col-6">
                          <button aria-label="Стереть"
                            @mousedown.prevent
                            @click="handleBackspace"
                            class="btn btn-numpad-danger-compact w-100 py-2 rounded-4 fw-bold"
                          >
                            <i class="bi bi-backspace"></i>
                          </button>
                        </div>
                      </div>
                      <div class="d-flex gap-2 mt-2">
                        <button
                          @mousedown.prevent
                          @click="isFocused = false"
                          class="btn btn-success flex-grow-1 py-3 rounded-4 fw-bold shadow-sm"
                        >
                          <i class="bi bi-check-circle me-1"></i>ОК (Enter)
                        </button>
                        <button
                          @mousedown.prevent
                          @click="finalizeSale"
                          class="btn btn-primary flex-grow-1 py-3 rounded-4 fw-bold shadow-sm"
                          :disabled="cart.length === 0 || isSubmitting"
                        >
                          <i class="bi bi-printer-fill me-1"></i>ЗАВЕРШИТЬ (F10)
                        </button>
                      </div>
                    </div>
                  </Transition>
                </div>

                <div class="mt-auto pt-3 border-top">
                  <div class="row g-2 align-items-center">
                    <div
                      class="col-6"
                      v-if="changeAmount > 0 || savedChangeAmount > 0"
                    >
                      <div
                        class="change-card-premium p-2 rounded-4 border-0 d-flex flex-column text-center"
                      >
                        <span class="x-small fw-bold text-success opacity-75"
                          >СДАЧА</span
                        >
                        <span class="h5 mb-0 fw-black text-success">{{
                          (changeAmount > 0
                            ? changeAmount
                            : savedChangeAmount
                          ).toLocaleString()
                        }}</span>
                      </div>
                    </div>

                    <div
                      :class="changeAmount > 0 ? 'col-6' : 'col-12'"
                      v-if="debtAllowed"
                    >
                      <button
                        class="btn btn-light w-100 rounded-4 border border-light-subtle text-muted p-2 transition-all d-flex align-items-center justify-content-center gap-2"
                        :disabled="cart.length === 0 || isSubmitting"
                        @click="openDebtModal"
                      >
                        <i class="bi bi-journal-plus"></i>
                        <span class="x-small fw-bold text-uppercase"
                          >В ДОЛГ</span
                        >
                        <span
                          class="badge bg-primary-subtle text-primary"
                          >F8</span
                        >
                      </button>
                    </div>
                  </div>
                </div>

                <div class="mt-3">
                  <button
                    @click="finalizeSale"
                    class="btn btn-primary btn-lg w-100 rounded-4 py-3 fw-black shadow-lg-primary d-flex align-items-center justify-content-center"
                    :disabled="cart.length === 0 || isSubmitting"
                  >
                    <span
                      v-if="isSubmitting"
                      class="spinner-border spinner-border-sm me-3"
                    ></span>
                    <i v-else class="bi bi-printer-fill me-2 fs-5"></i>
                    <span>ЗАВЕРШИТЬ</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <UiToastContainer />
    <!-- Страница без layout — окно подтверждения подключаем сами -->
    <UiConfirmModal />

    <PosHeldReceiptsModal
      :show="showHeldModal"
      :receipts="heldReceipts"
      @close="showHeldModal = false"
      @restore="restoreHeldReceipt"
      @remove="deleteHeldReceipt"
    />

    <Transition name="pop">
      <PosOnScreenKeyboard
        v-if="showKeyboard"
        @char="handleVkbdChar"
        @backspace="handleVkbdBackspace"
        @space="handleVkbdSpace"
        @enter="handleVkbdEnter"
        @close="vkbdActive = null"
      />
    </Transition>

    <div v-if="showDeviceModal" class="modal-backdrop fade show"></div>
    <div
      v-if="showDeviceModal"
      class="modal fade show d-block"
      tabindex="-1"
      @click.self="showDeviceModal = false"
    >
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content border-0 rounded-4 shadow-lg">
          <div class="modal-header border-0 p-4">
            <h5 class="modal-title fw-bold">Тип устройства кассы</h5>
            <button
              type="button"
              class="btn-close"
              @click="showDeviceModal = false"
            ></button>
          </div>
          <div class="modal-body p-4 pt-0">
            <p class="text-muted small mb-3">
              Настройка сохраняется только на этом устройстве. На моноблоке
              (сенсорный экран без клавиатуры) будет появляться экранная
              клавиатура при вводе текста.
            </p>
            <div class="d-flex flex-column gap-2">
              <button
                class="btn text-start rounded-4 border p-3 d-flex align-items-center gap-3"
                :class="
                  deviceType === 'monoblock'
                    ? 'btn-primary text-white'
                    : 'btn-light'
                "
                @click="setDeviceType('monoblock')"
              >
                <i class="bi bi-tablet fs-4"></i>
                <div>
                  <div class="fw-bold">Моноблок (сенсорный экран)</div>
                  <div class="x-small opacity-75">
                    Показывать экранную клавиатуру
                  </div>
                </div>
              </button>
              <button
                class="btn text-start rounded-4 border p-3 d-flex align-items-center gap-3"
                :class="
                  deviceType === 'desktop' ? 'btn-primary text-white' : 'btn-light'
                "
                @click="setDeviceType('desktop')"
              >
                <i class="bi bi-pc-display fs-4"></i>
                <div>
                  <div class="fw-bold">Обычный компьютер</div>
                  <div class="x-small opacity-75">
                    Есть физическая клавиатура, экранная не нужна
                  </div>
                </div>
              </button>
            </div>
          </div>
          <div class="modal-footer border-0 p-4 pt-0">
            <button
              class="btn btn-light rounded-pill px-4 w-100"
              @click="showDeviceModal = false"
            >
              Готово
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="showCancelModal" class="modal-backdrop fade show"></div>
    <div
      v-if="showCancelModal"
      class="modal fade show d-block"
      tabindex="-1"
      @click.self="closeCancelModal"
    >
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content border-0 rounded-4 shadow-lg">
          <div class="modal-header border-0 p-4">
            <h5 class="modal-title fw-bold text-danger">
              <i class="bi bi-x-circle me-2"></i>Отмена товара
            </h5>
            <button
              type="button"
              class="btn-close"
              @click="closeCancelModal"
            ></button>
          </div>
          <div class="modal-body p-4 pt-0">
            <input
              ref="cancelInputEl"
              v-model="cancelIdentifier"
              type="text"
              class="form-control form-control-lg rounded-4 text-center"
              placeholder="№ строки или артикул..."
              @keyup.enter="submitCancelIdentifier"
            />
          </div>
          <div class="modal-footer border-0 p-4 pt-0">
            <button
              class="btn btn-light rounded-pill px-4"
              @click="closeCancelModal"
            >
              Закрыть (Esc)
            </button>
            <button
              class="btn btn-danger rounded-pill px-4"
              @click="submitCancelIdentifier"
            >
              Отменить
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="printAsk" class="modal-backdrop fade show" style="z-index: 2050"></div>
    <div v-if="printAsk" class="modal fade show d-block" style="z-index: 2060" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered modal-sm">
        <div class="modal-content border-0 rounded-4 shadow-lg text-center p-4">
          <i class="bi bi-printer fs-1 text-primary mb-2"></i>
          <h5 class="fw-bold mb-4">Распечатать чек?</h5>
          <div class="d-flex gap-2">
            <button type="button" class="btn btn-light btn-lg flex-fill" @click="answerPrint(false)">
              Нет <small class="d-block text-muted">Esc</small>
            </button>
            <button type="button" class="btn btn-primary btn-lg flex-fill" @click="answerPrint(true)">
              Да <small class="d-block opacity-75">Enter</small>
            </button>
          </div>
        </div>
      </div>
    </div>

    <PosDebtSaleModal
      :show="showDebtModal"
      :total="payableAmount"
      :initial-customer="selectedUser"
      :submitting="isSubmitting"
      @close="closeDebtModal"
      @confirm="confirmDebtSale"
    />

    <!-- Ожидание оплаты по QR (смешанная оплата) -->
    <div v-if="qrSale" class="modal-backdrop fade show" style="z-index: 2050"></div>
    <div
      v-if="qrSale"
      class="modal fade show d-block"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qrSaleTitle"
      style="z-index: 2060"
    >
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content border-0 rounded-4 shadow-lg">
          <div class="modal-header border-0 p-4 pb-2">
            <h5 id="qrSaleTitle" class="modal-title fw-bold">
              <i :class="['bi me-2', qrCashMode ? 'bi-cash-stack' : 'bi-qr-code']"></i>{{ qrCashMode ? "Наличные" : "Оплата по QR" }} — чек #{{ qrSale.order_number }}
            </h5>
          </div>
          <!-- Покупатель платит наличными — тем же чеком -->
          <form v-if="qrCashMode" @submit.prevent="confirmQrCash">
            <div class="modal-body p-4 pt-0">
              <div class="d-flex justify-content-between align-items-baseline mb-3">
                <span class="fs-5">Взять наличными</span>
                <span class="h2 fw-black text-primary mb-0">{{ qrCashDue.toLocaleString() }} сом</span>
              </div>
              <label for="qrCashInput" class="form-label small text-muted mb-1">Получено наличными</label>
              <input
                id="qrCashInput"
                ref="qrCashInput"
                v-model="qrCashText"
                type="text"
                inputmode="decimal"
                autocomplete="off"
                class="form-control form-control-lg text-end fw-bold"
                placeholder="без сдачи"
                :disabled="qrBusy"
                aria-describedby="qrCashHint"
              />
              <div id="qrCashHint" class="d-flex justify-content-between align-items-baseline mt-3" aria-live="polite">
                <span v-if="qrCash.error" class="text-danger fw-semibold">{{ qrCash.error }}</span>
                <template v-else-if="qrCash.short">
                  <span class="text-danger">Не хватает</span>
                  <span class="h4 fw-bold text-danger mb-0">{{ qrCash.short.toLocaleString() }} сом</span>
                </template>
                <template v-else>
                  <span>Сдача</span>
                  <span class="h4 fw-bold mb-0">{{ qrCash.change.toLocaleString() }} сом</span>
                </template>
              </div>
              <div v-if="Number(qrSale.cash_received) > 0" class="fw-semibold mt-3">
                Сюда входит и наличная часть чека, {{ Number(qrSale.cash_received).toLocaleString() }} сом.
                Введите всё, что дал покупатель, вместе с ней.
              </div>
              <div class="small text-muted mt-3">QR закроется сам, дважды оплатить чек нельзя.</div>
            </div>
            <div class="modal-footer border-0 p-4 pt-0 d-flex gap-2">
              <button type="button" class="btn btn-light btn-lg rounded-pill flex-fill" :disabled="qrBusy" @click="closeQrCash">
                Назад к QR
              </button>
              <button
                type="submit"
                class="btn btn-primary btn-lg rounded-pill flex-fill"
                :disabled="qrBusy || qrCash.received === undefined"
              >
                <span v-if="qrBusy" class="spinner-border spinner-border-sm me-1"></span>
                Провести чек
              </button>
            </div>
          </form>

          <div v-else class="modal-body p-4 pt-0 text-center">
            <div class="h2 fw-black text-primary mb-1">
              {{ Number(qrSale.qr_payment?.amount || 0).toLocaleString() }} сом
            </div>
            <div v-if="Number(qrSale.cash_received) > 0" class="small text-muted mb-3">
              + наличными {{ Number(qrSale.cash_received).toLocaleString() }} сом
            </div>

            <div v-if="!qrInactiveText" class="my-3">
              <img
                v-if="qrImage"
                :src="qrImage"
                alt="QR-код для оплаты в приложении банка"
                width="280"
                height="280"
                class="rounded-3 border"
              />
              <div v-else class="spinner-border text-primary my-5" role="status"></div>
              <div class="small text-muted mt-2">
                Покупатель сканирует QR в приложении банка. Осталось
                <span class="fw-bold">{{ qrTimeLeftLabel }}</span>
              </div>
            </div>
            <div v-else class="alert alert-danger my-3 py-4" role="alert">
              <div class="h4 fw-bold mb-2">{{ qrInactiveText }}</div>
              Нажмите «Новый QR» или «Принять наличными». Чек останется тем же.
            </div>

            <div
              v-if="!qrInactiveText"
              class="d-flex align-items-center justify-content-center gap-2 small text-muted mt-3"
              aria-live="polite"
            >
              <span class="spinner-grow spinner-grow-sm text-primary"></span>
              {{ qrRenewed ? "Новый QR готов, ждём подтверждения банка…" : "Ждём подтверждения банка…" }}
              <button type="button" class="btn btn-link btn-sm p-0" :disabled="qrBusy" @click="checkQrPayment">
                Проверить
              </button>
            </div>
          </div>
          <div v-if="!qrCashMode" class="modal-footer border-0 p-4 pt-0 d-flex flex-wrap gap-2">
            <button
              type="button"
              class="btn btn-primary btn-lg rounded-pill flex-fill text-nowrap"
              :disabled="qrBusy"
              @click="renewQr"
            >
              <span v-if="qrBusy" class="spinner-border spinner-border-sm me-1"></span>
              Новый QR
            </button>
            <button
              type="button"
              class="btn btn-outline-primary btn-lg rounded-pill flex-fill text-nowrap"
              :disabled="qrBusy"
              @click="openQrCash"
            >
              Принять наличными
            </button>
            <button
              type="button"
              class="btn btn-outline-danger rounded-pill w-100"
              :disabled="qrBusy"
              @click="cancelQrSale"
            >
              Отменить продажу
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pos-container-fluid {
  background-color: #f1f5f9;
}

/* Поверх всего интерфейса кассы, включая боковую панель (z-index 1050) */
.server-offline-banner {
  z-index: 2000;
}

.sidebar-glass {
  background: #0f1016 !important;
  border-right: 1px solid rgba(255, 255, 255, 0.05);
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
}

.custom-scrollbar::-webkit-scrollbar {
  width: 5px;
}

.custom-scrollbar::-webkit-scrollbar-thumb {
  background: #cbd5e1;
  border-radius: 10px;
}

.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}

.custom-scrollbar-gray::-webkit-scrollbar {
  width: 4px;
}

.custom-scrollbar-gray::-webkit-scrollbar-thumb {
  background: rgba(0, 0, 0, 0.15);
  border-radius: 10px;
}

.custom-scrollbar-gray::-webkit-scrollbar-track {
  background: transparent;
}

.pos-sidebar-tab {
  background: transparent;
  color: rgba(255, 255, 255, 0.35);
  position: relative;
  text-decoration: none;
  cursor: pointer;
  transition: 0.2s ease; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}

.pos-sidebar-tab:hover {
  background: rgba(255, 255, 255, 0.03);
  color: #fff;
}

.pos-sidebar-tab.active {
  background: rgba(255, 255, 255, 0.07);
  color: #3b82f6;
}

.pos-sidebar-tab .tab-label {
  font-size: 0.75rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  width: 100%;
  text-align: center;
  opacity: 0.8;
}

.active-indicator {
  position: absolute;
  left: 0;
  top: 10%;
  bottom: 10%;
  width: 4px;
  background: #3b82f6;
  border-radius: 0 4px 4px 0;
  box-shadow: 0 0 15px rgba(59, 130, 246, 0.8);
}

.hot-panel {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 70px;
  width: 400px;
  background: white;
  z-index: 1040;
  border-right: 1px solid #e2e8f0;
  box-shadow: 20px 0 50px rgba(0, 0, 0, 0.1);
}

.panel-overlay {
  position: absolute;
  top: 0;
  left: 70px;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.02);
  backdrop-filter: blur(1px);
  z-index: 1030;
}

.hot-item-row {
  background: white;
  transition: 0.2s cubic-bezier(0.4, 0, 0.2, 1); transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
  border: 1px solid #f1f5f9 !important;
}

.hot-item-row:hover {
  background: #f8fafc;
  border-color: #e2e8f0 !important;
  transform: translateX(5px);
}

.hot-item-row:active {
  transform: scale(0.98);
  background: #f1f5f9;
}

.panel-enter-active,
.panel-leave-active {
  transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.2s;
}

.panel-enter-from,
.panel-leave-to {
  transform: translateX(-40px);
  opacity: 0;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-item-enter-active,
.fade-item-leave-active,
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.hot-tile-name {
  line-height: 1.2;
  font-size: 0.875rem;
}

.hot-tile-price-badge {
  letter-spacing: 0.5px;
}

.hot-groups-tabs::-webkit-scrollbar {
  height: 0px;
}

.hot-groups-tabs {
  scrollbar-width: none;
}

.transition-all {
  transition: all 0.2s ease;
}

.hot-grid-scroll::-webkit-scrollbar {
  width: 4px;
}

.hot-grid-scroll::-webkit-scrollbar-thumb {
  background: #cbd5e1;
  border-radius: 10px;
}

.cart-scroll-area {
  flex: 1;
  min-height: 0;
}

.cart-scroll-area::-webkit-scrollbar {
  width: 6px;
}

.cart-scroll-area::-webkit-scrollbar-thumb {
  background: #cbd5e1;
  border-radius: 10px;
}

.fw-extrabold {
  font-weight: 800;
}

.animate-scale-in {
  animation: scaleIn 0.3s ease-out forwards;
}

@keyframes scaleIn {
  from {
    opacity: 0;
    transform: scale(0.9);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.line-clamp-1 {
  display: -webkit-box;
  -webkit-line-clamp: 1;
  line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

input::-webkit-outer-spin-button,
input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
input[type="number"] {
  appearance: textfield;
  -moz-appearance: textfield;
}

.hover-bg:hover {
  background-color: #f8fafc;
}
.cursor-pointer {
  scrollbar-width: thin;
}

.search-results {
  max-height: 450px;
  overflow-y: auto;
  background: white;
  box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.1),
    0 8px 10px -6px rgba(0, 0, 0, 0.1);
}
.search-results .hover-bg {
  border-bottom: 1px solid #f1f5f9;
}
.search-results .hover-bg:last-child {
  border-bottom: none;
}
.user-search-results {
  max-height: 200px;
  overflow-y: auto;
}
.animate-fade-in {
  animation: fadeIn 0.3s ease-out;
}
.btn-white {
  background: white;
  border: 1px solid #dee2e6;
  transition: 0.2s; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}
.btn-white:hover {
  background: #f8fafc;
  border-color: #adb5bd;
}
.btn-light-danger {
  background: #fff5f5;
  border: 1px solid #feb2b2;
}
.transition-all {
  transition: all 0.2s;
}
.ring-2 {
  box-shadow: 0 0 0 2px #4f46e5;
}
@keyframes fadeIn {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
.payment-section-box {
  position: relative;
}

.selected-user-card {
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
  transition: 0.3s cubic-bezier(0.4, 0, 0.2, 1); transition-property: background-color, border-color, box-shadow, color, opacity, transform;
}

.avatar-circle-sm {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.125rem;
}

.search-input-group {
  display: flex;
  align-items: center;
  background: #f8fafc;
  border: 1.5px solid #e2e8f0 !important;
  transition: 0.2s; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}

.search-input-group:focus-within {
  border-color: #3b82f6 !important;
  background: white;
  box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.1);
}

.search-icon {
  font-size: 1.25rem;
  opacity: 0.6;
}

.totals-compact-card {
  background: #f8fafc;
  border: 1px dashed #cbd5e1 !important;
}

.user-dropdown-results {
  max-height: 180px;
  overflow-y: auto;
  z-index: 1200;
}

.numpad-popover-integrated {
  position: absolute;
  /* Открывается вверх от поля целиком: при top: -250px клавиатура выше
     250px свисала вниз, и на экране 1366×800 нижние кнопки упирались в край */
  bottom: calc(100% + 8px);
  left: 0;
  width: 100%;
  max-height: calc(100dvh - 24px);
  overflow-y: auto;
  z-index: 1100;
  transform-origin: center bottom;
}

.pop-enter-active,
.pop-leave-active {
  transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.pop-enter-from,
.pop-leave-to {
  transform: translateY(20px) scale(0.9);
  opacity: 0;
}

.numpad-backdrop-clean {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 1050;
  background: transparent;
}

.btn-numpad-compact {
  height: 50px;
  background: white;
  border: 1px solid #e2e8f0;
  font-size: 1.25rem !important;
  color: #1e293b;
  transition: 0.1s; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}

.btn-numpad-compact:active {
  background: #f1f5f9;
  transform: scale(0.95);
}

.btn-numpad-danger-compact {
  height: 50px;
  background: #fff1f2;
  border: 1px solid #fecdd3;
  color: #e11d48;
}

.payment-card-premium {
  min-height: 80px;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.numpad-display-box {
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
}

.payment-card-premium.active {
  border-color: #3b82f6 !important;
  background: #3b82f6;
  box-shadow: 0 10px 20px rgba(59, 130, 246, 0.2);
}

.payment-card-premium.active * {
  color: white !important;
  opacity: 1 !important;
}

.payment-card-premium.completed:not(.active) {
  border-color: #10b981 !important;
  background: #f0fdf4;
}

.fw-black {
  font-weight: 900;
}

.letter-spacing-1 {
  letter-spacing: 1px;
}

.numpad-popover-premium {
  position: absolute;
  top: -20px;
  left: 0;
  width: 100%;
  z-index: 1080;
  transform-origin: bottom center;
}

.numpad-backdrop-premium {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 1075;
  background: rgba(15, 23, 42, 0.2);
  backdrop-filter: blur(4px);
}

.btn-numpad {
  height: 70px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  font-size: 1.5rem !important;
  color: #1e293b;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.02);
  transition: 0.1s; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}

.btn-numpad:active {
  background: #cbd5e1;
  transform: scale(0.95);
}

.btn-numpad-danger {
  height: 70px;
  background: #fff1f2;
  border: 1px solid #fecdd3;
  color: #e11d48;
  font-size: 1.5rem;
}

.btn-numpad-danger:active {
  background: #fecdd3;
  transform: scale(0.95);
}

.shadow-lg-primary {
  box-shadow: 0 15px 30px rgba(59, 130, 246, 0.3) !important;
}

.shadow-2xl {
  box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25) !important;
}

.change-card-premium {
  background: #f0fdf4;
  border: 1px solid #10b981;
}

.debt-card-premium {
  background: white;
  border-color: #e2e8f0;
}

.hover-scale:hover {
  transform: scale(1.01);
}

.pop-enter-active,
.pop-leave-active {
  transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.pop-enter-from,
.pop-leave-to {
  transform: translateY(20px) scale(0.9);
  opacity: 0;
}

@keyframes fadeIn {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.touch-btn:active {
  background: #f1f5f9 !important;
  transform: scale(0.92);
  transition: transform 0.1s ease;
}

.shadow-xs {
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05) !important;
}
</style>
