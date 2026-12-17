<script setup>
// «Долги клиентов» — и учёт, и рабочее место взыскателя: просрочка по сроку
// оплаты (цвет по степени), фильтры, сортировка по сумме, звонок/WhatsApp/уведомление в приложении,
// журнал контактов с обещаниями, приём оплаты, выгрузки.
definePageMeta({
  layout: "admin",
  middleware: "permission",
  permission: "debts.view",
});

const uiStore = useUiStore();
const {
  getCollectorDebts,
  getCollectorClients,
  getClientContacts,
  sendDebtPush,
  sendClientPush,
  getPushStatus,
  addClientContact,
  postponeClientDue,
  getDebtContacts,
  addDebtContact,
  deleteDebtContact,
  downloadCollectorCsv,
} = useAccounting();
const authStore = useAuthStore();
const route = useRoute();
const router = useRouter();
const { deleteDebt, downloadDebtsReport, downloadDebtsExcel } = useAccounting();
const canManage = computed(() => authStore.isAdmin || authStore.hasPermission("debts.manage"));
// Эта же страница открывается кассиру (/cashier/debts): выгрузки, платные SMS
// и карточки клиентов ему не нужны
const canExport = computed(() => authStore.isAdmin || authStore.hasPermission("reports.view"));
const isCashier = computed(() => authStore.user?.role === "cashier");

// Фото должника: показ в списке и добавление/замена из окна «Работа с должником»
const { getImageUrl: debtorPhoto } = useImageUrl();
const { setCustomerPhoto } = usePos();
const debtorPhotoError = ref("");
// Крупный просмотр фото по клику на миниатюру
const photoView = ref({ show: false, src: "", caption: "" });
const openPhoto = (user) => {
  if (!user?.avatar_url) return;
  photoView.value = { show: true, src: debtorPhoto(user.avatar_url), caption: user.name || "" };
};
const saveDebtorPhoto = async (file) => {
  const user = contactModal.value.row?.user;
  if (!file || !user?.id) return;
  debtorPhotoError.value = "";
  try {
    const res = await setCustomerPhoto(user.id, file);
    user.avatar_url = res.customer.avatar_url;
    user.avatar_path = res.customer.avatar_path;
  } catch (e) {
    debtorPhotoError.value =
      e?.data?.errors?.photo?.[0] || e?.data?.message || "Не удалось сохранить фото.";
  }
};

// Группы по просрочке: подпись, цвет полосы/бейджа
const BUCKETS = {
  d90_plus: { label: "90+ дней", color: "#7f1d1d", text: "#fff" },
  d31_90: { label: "31–90 дней", color: "#dc2626", text: "#fff" },
  d8_30: { label: "8–30 дней", color: "#f97316", text: "#fff" },
  d1_7: { label: "1–7 дней", color: "#facc15", text: "#422006" },
  today: { label: "Срок сегодня", color: "#3b82f6", text: "#fff" },
  upcoming: { label: "Срок не наступил", color: "#22c55e", text: "#fff" },
  no_date: { label: "Без срока", color: "#94a3b8", text: "#fff" },
  closed: { label: "Закрыт", color: "#cbd5e1", text: "#334155" },
};
const BUCKET_ORDER = ["d90_plus", "d31_90", "d8_30", "d1_7", "today", "upcoming", "no_date"];

const emptySummary = () => ({
  count: 0,
  total: 0,
  clients: 0,
  overdue_count: 0,
  overdue_total: 0,
  buckets: {},
});

const rows = ref([]);
const meta = ref({ current_page: 1, last_page: 1, total: 0 });
const summary = ref(emptySummary());
const isLoading = ref(false);

const filters = ref({
  search: "",
  status: "open",
  bucket: "all",
  min_amount: "",
  max_amount: "",
  promise: "all",
  contact: "all",
  sort: "amount",
  dir: "desc",
});
const isOpen = computed(() => filters.value.status === "open");
const page = ref(1);
// Размер страницы запоминается в localStorage
const PER_PAGE_KEY = "debts_per_page";
const PER_PAGE_OPTIONS = [10, 25, 50, 100];
const readPerPage = () => {
  try {
    const v = Number(localStorage.getItem(PER_PAGE_KEY));
    return PER_PAGE_OPTIONS.includes(v) ? v : 25;
  } catch (e) {
    return 25;
  }
};
const perPage = ref(readPerPage());
const setPerPage = (n) => {
  perPage.value = Number(n);
  try {
    localStorage.setItem(PER_PAGE_KEY, String(perPage.value));
  } catch (e) {
    /* хранилище недоступно — не критично */
  }
  page.value = 1;
  fetchRows();
};
// Номера страниц с многоточиями: 1 … 4 5 [6] 7 8 … 20
const pageItems = computed(() => {
  const last = meta.value.last_page, cur = meta.value.current_page;
  const set = new Set([1, last, cur - 1, cur, cur + 1]);
  const nums = [...set].filter((n) => n >= 1 && n <= last).sort((a, b) => a - b);
  const out = [];
  nums.forEach((n, i) => {
    if (i && n - nums[i - 1] > 1) out.push("…");
    out.push(n);
  });
  return out;
});
const rangeText = computed(() => {
  const { current_page: c, total } = meta.value;
  if (!total) return "Нет записей";
  const from = (c - 1) * perPage.value + 1;
  return `${from}–${Math.min(total, c * perPage.value)} из ${total}`;
});
const selected = ref(new Set());
const expanded = ref(new Set());

// Строка клиента (открытые долги) или отдельного долга (закрытые)
const isClientRow = (row) => !!row?.debts;
const rowId = (row) => (isClientRow(row) ? row.user_id : row.id);
const remainingOf = (row) => (isClientRow(row) ? row.total_remaining : row.remaining_amount);
const totalOf = (row) => (isClientRow(row) ? row.total_amount : row.total_amount);
const dueOf = (row) => (isClientRow(row) ? row.oldest_due : row.due_date);
const toggleExpand = (row) => {
  const next = new Set(expanded.value);
  const id = rowId(row);
  next.has(id) ? next.delete(id) : next.add(id);
  expanded.value = next;
};
const orderText = (row) => {
  if (!isClientRow(row)) return row.order_id ? `#${row.order_id}` : "—";
  if (row.debts_count === 1) return row.debts[0]?.order_id ? `#${row.debts[0].order_id}` : "—";
  return `${row.debts_count} долг.`;
};

const query = () => ({
  ...filters.value,
  bucket: filters.value.bucket === "all" ? undefined : filters.value.bucket,
  promise: filters.value.promise === "all" ? undefined : filters.value.promise,
  contact: filters.value.contact === "all" ? undefined : filters.value.contact,
  min_amount: filters.value.min_amount === "" ? undefined : filters.value.min_amount,
  max_amount: filters.value.max_amount === "" ? undefined : filters.value.max_amount,
  search: filters.value.search || undefined,
  page: page.value,
  per_page: perPage.value,
});

let requestSeq = 0;
const fetchRows = async () => {
  const seq = ++requestSeq;
  isLoading.value = true;
  try {
    // Открытые долги — по клиентам (одна строка = клиент с общей суммой),
    // закрытые/отменённые — по отдельным долгам
    const res = isOpen.value ? await getCollectorClients(query()) : await getCollectorDebts(query());
    if (seq !== requestSeq) return; // устаревший ответ
    rows.value = res.data;
    meta.value = { current_page: res.current_page, last_page: res.last_page, total: res.total };
    summary.value = res.summary || emptySummary();
    selected.value = new Set();
    expanded.value = new Set();
  } catch (error) {
    if (seq === requestSeq) uiStore.error(apiErrorMessage(error, "Не удалось загрузить долги"));
  } finally {
    if (seq === requestSeq) isLoading.value = false;
  }
};

let debounce = null;
watch(
  filters,
  () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      page.value = 1;
      fetchRows();
    }, 400);
  },
  { deep: true },
);
onUnmounted(() => clearTimeout(debounce));

const changePage = (p) => {
  if (p < 1 || p > meta.value.last_page) return;
  page.value = p;
  fetchRows();
};

const setBucket = (key) => {
  filters.value.bucket = filters.value.bucket === key ? "all" : key;
};

const sortBy = (key) => {
  if (filters.value.sort === key) {
    filters.value.dir = filters.value.dir === "desc" ? "asc" : "desc";
  } else {
    filters.value.sort = key;
    filters.value.dir = key === "client" ? "asc" : "desc";
  }
};
const sortIcon = (key) =>
  filters.value.sort !== key
    ? "bi-arrow-down-up opacity-25"
    : filters.value.dir === "desc"
      ? "bi-sort-down"
      : "bi-sort-up";

const resetFilters = () => {
  filters.value = {
    search: "",
    status: "open",
    bucket: "all",
    min_amount: "",
    max_amount: "",
    promise: "all",
    contact: "all",
    sort: "amount",
    dir: "desc",
  };
};
const hasFilters = computed(
  () =>
    filters.value.search ||
    filters.value.status !== "open" ||
    filters.value.bucket !== "all" ||
    filters.value.min_amount !== "" ||
    filters.value.max_amount !== "" ||
    filters.value.promise !== "all" ||
    filters.value.contact !== "all",
);

// ── форматирование ──
const formatPrice = (v) => parseFloat(v || 0).toLocaleString("ru-RU") + " сом";
const formatDate = (d) =>
  d
    ? new Date(d).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" })
    : "—";
const formatDateTime = (d) =>
  d
    ? new Date(d).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

const STATUS_TEXT = { active: "Не оплачен", partial: "Частично", paid: "Оплачен", cancelled: "Отменён" };

const daysText = (row) => {
  if (row.bucket === "closed") return STATUS_TEXT[row.status] || "Закрыт";
  const d = row.days_overdue;
  if (d === null || d === undefined) return "без срока";
  if (d > 0) return `просрочка ${d} дн.`;
  if (d === 0) return "срок сегодня";
  return `через ${-d} дн.`;
};

const bucketOf = (row) => BUCKETS[row.bucket] || BUCKETS.no_date;

const TYPE_LABEL = { call: "Звонок", sms: "SMS", push: "Уведомление", whatsapp: "WhatsApp", visit: "Визит", note: "Заметка" };
const TYPE_ICON = {
  call: "bi-telephone",
  sms: "bi-chat-dots",
  whatsapp: "bi-whatsapp",
  visit: "bi-geo-alt",
  note: "bi-journal-text",
};
const OUTCOME_LABEL = {
  reached: "Дозвонились",
  no_answer: "Не ответил",
  promised: "Обещал оплатить",
  refused: "Отказался",
  wrong_number: "Неверный номер",
};

const phoneDigits = (p) => (p || "").replace(/\D+/g, "");
const telHref = (p) => (p ? `tel:+${phoneDigits(p)}` : null);
// Текст для чата: приветствие по имени и сумма долга. У клиента с несколькими
// долгами — общая сумма, как в SMS-напоминании. Для закрытых долгов текста нет.
const waText = (row) => {
  if (!row) return "";
  if (!isClientRow(row) && !["active", "partial"].includes(row.status)) return "";
  const sum = isClientRow(row)
    ? row.total_remaining
    : row.client_debts_count > 1
      ? row.client_total_remaining
      : row.remaining_amount;
  const amount = parseFloat(sum || 0).toLocaleString("ru-RU");
  const name = row.user?.name;
  return `${name ? `Здравствуйте, ${name}!` : "Здравствуйте!"} Напоминаем о задолженности ${amount} сом. Просим погасить её в ближайшее время.`;
};

const waHref = (row) => {
  const digits = phoneDigits(row?.user?.phone);
  if (!digits) return null;
  const text = waText(row);
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
};

// WhatsApp Web запрещает связь между вкладками (COOP), поэтому найти уже
// открытую вкладку нельзя. Сначала пробуем приложение WhatsApp на компьютере:
// оно открывает чат в уже запущенном окне. Если приложение не ответило —
// через 1,5 с открываем wa.me в новой вкладке.
const openWhatsApp = (row) => {
  const digits = phoneDigits(row?.user?.phone);
  if (!digits) return;

  let handedOff = false;
  const markHandedOff = () => {
    handedOff = true;
  };
  window.addEventListener("blur", markHandedOff, { once: true });
  document.addEventListener("visibilitychange", markHandedOff, { once: true });

  const text = waText(row);
  window.location.href = `whatsapp://send?phone=${digits}${text ? `&text=${encodeURIComponent(text)}` : ""}`;

  setTimeout(() => {
    window.removeEventListener("blur", markHandedOff);
    document.removeEventListener("visibilitychange", markHandedOff);
    if (!handedOff) window.open(waHref(row), "_blank", "noopener");
  }, 1500);
};

const copyPhone = async (p) => {
  try {
    await navigator.clipboard.writeText(p);
    uiStore.success("Номер скопирован");
  } catch {
    uiStore.error("Не удалось скопировать");
  }
};

const promiseState = (row) => {
  if (!row.promise_date) return null;
  const today = todayStr();
  if (row.promise_date < today) return "broken";
  if (row.promise_date === today) return "today";
  return "active";
};
const PROMISE_CLASS = {
  broken: "text-danger fw-bold",
  today: "text-primary fw-bold",
  active: "text-success",
};

// ── выбор строк ──
const allSelected = computed(
  () => rows.value.length > 0 && rows.value.every((r) => selected.value.has(rowId(r))),
);
const toggleAll = () => {
  selected.value = allSelected.value ? new Set() : new Set(rows.value.map((r) => rowId(r)));
};
const toggleOne = (id) => {
  const next = new Set(selected.value);
  next.has(id) ? next.delete(id) : next.add(id);
  selected.value = next;
};


// ── журнал контактов ──
const contactModal = ref({ open: false, row: null, items: [], loading: false });
const todayStr = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const form = ref({ type: "call", outcome: "", note: "", promise_date: todayStr(), promise_amount: "" });
const postpone = ref({ scope: "all", date: "", note: "" });
const isPostponing = ref(false);
// Заготовка уведомления в приложении: тот же текст, что в WhatsApp; кассир может его изменить
const pushText = ref("");
const isPushing = ref(false);
// null — проверяем, true/false — есть ли у клиента приложение с уведомлениями
const pushAvailable = ref(null);
const isSaving = ref(false);

const resetForm = () => {
  form.value = { type: "call", outcome: "", note: "", promise_date: todayStr(), promise_amount: "" };
  postpone.value = { scope: "all", date: "", note: "" };
};

const loadContacts = async () => {
  const row = contactModal.value.row;
  if (!row) return;
  contactModal.value.loading = true;
  try {
    contactModal.value.items = isClientRow(row)
      ? await getClientContacts(row.user_id)
      : await getDebtContacts(row.id);
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось загрузить журнал"));
  } finally {
    contactModal.value.loading = false;
  }
};

const openContacts = async (row) => {
  contactModal.value = { open: true, row, items: [], loading: true };
  resetForm();
  pushText.value = waText(row);
  pushAvailable.value = null;
  const clientId = row.user_id || row.user?.id;
  if (clientId) {
    getPushStatus(clientId)
      .then((r) => {
        if (contactModal.value.row === row) pushAvailable.value = !!r?.available;
      })
      .catch(() => {
        pushAvailable.value = false;
      });
  } else {
    pushAvailable.value = false;
  }
  await loadContacts();
};

const saveContact = async () => {
  const f = form.value;
  // Дата и время самого контакта сервер ставит сам. Здесь только обещание:
  // дата по умолчанию — сегодня, а обещанием она становится при «Обещал оплатить»
  const promising = f.outcome === "promised";
  if (promising && !f.promise_date) {
    return uiStore.error("Укажите дату, когда клиент обещал оплатить");
  }
  isSaving.value = true;
  try {
    const row = contactModal.value.row;
    const payload = {
      type: f.type,
      outcome: f.outcome || null,
      note: f.note || null,
      promise_date: promising ? f.promise_date : null,
      promise_amount: promising && f.promise_amount !== "" ? f.promise_amount : null,
    };
    if (isClientRow(row)) await addClientContact(row.user_id, payload);
    else await addDebtContact(row.id, payload);
    uiStore.success("Контакт записан");
    resetForm();
    await loadContacts();
    await refreshAfterChange();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось сохранить"));
  } finally {
    isSaving.value = false;
  }
};

const removeContact = async (id) => {
  const ok = await uiStore.showConfirm("Удалить запись", "Удалить эту запись из журнала?");
  if (!ok) return;
  try {
    await deleteDebtContact(id);
    await loadContacts();
    await refreshAfterChange();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось удалить"));
  }
};

const canDeleteContact = computed(() => authStore.isAdmin || authStore.hasPermission?.("debts.manage"));

const sendPush = async () => {
  const row = contactModal.value.row;
  const text = pushText.value.trim();
  if (!text) return uiStore.error("Введите текст уведомления");
  isPushing.value = true;
  try {
    if (isClientRow(row)) await sendClientPush(row.user_id, text);
    else await sendDebtPush(row.id, text);
    uiStore.success("Уведомление отправлено");
    pushText.value = waText(row);
    await loadContacts();
    await refreshAfterChange();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось отправить уведомление"));
  } finally {
    isPushing.value = false;
  }
};

// Перенос срока оплаты: меняет срок у долгов (а значит, и просрочку/цвет),
// запись в журнал с датой и временем сервер делает сам
const postponeOptions = computed(() => contactModal.value.row?.debts || []);
const canPostpone = computed(() => isClientRow(contactModal.value.row) && contactModal.value.row.debts.length > 0);
const addDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  const pad = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const savePostpone = async () => {
  const row = contactModal.value.row;
  if (!postpone.value.date) return uiStore.error("Укажите новую дату оплаты");
  isPostponing.value = true;
  try {
    await postponeClientDue(row.user_id, {
      due_date: postpone.value.date,
      debt_id: postpone.value.scope === "all" ? null : Number(postpone.value.scope),
      note: postpone.value.note.trim() || null,
    });
    uiStore.success(`Срок оплаты перенесён на ${formatDate(postpone.value.date)}`);
    postpone.value = { scope: "all", date: "", note: "" };
    await loadContacts();
    await refreshAfterChange();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось перенести срок"));
  } finally {
    isPostponing.value = false;
  }
};

// После любого изменения: перезагрузить список и обновить открытую карточку
const refreshAfterChange = async () => {
  await fetchRows();
  const cur = contactModal.value.row;
  if (!cur || !contactModal.value.open) return;
  const fresh = rows.value.find((r) => rowId(r) === rowId(cur));
  if (fresh) contactModal.value.row = fresh;
};

// ── оплата ──
const payModal = ref({ open: false, debt: null, method: "cash" });
const clientPayModal = ref({ open: false, client: null });
const openPay = (debt, client = null, method = "cash") => {
  payModal.value = { open: true, debt: client ? { ...debt, user: client.user } : debt, method };
};

const openClientPay = (client) => {
  clientPayModal.value = { open: true, client };
};
const onPaid = () => refreshAfterChange();

// ── экспорт ──
const isExporting = ref(false);
const exportCsv = async () => {
  isExporting.value = true;
  try {
    const { page: _p, per_page: _pp, ...params } = query();
    await downloadCollectorCsv(params);
  } catch (error) {
    uiStore.error(error.message || "Ошибка экспорта");
  } finally {
    isExporting.value = false;
  }
};

// PDF/Excel — сводка по клиентам (имя и общая сумма долга): учитывают статус и поиск
const reportParams = () => ({
  status: filters.value.status === "open" ? "active" : filters.value.status,
  search: filters.value.search || undefined,
});
const isExportingPdf = ref(false);
const exportPdf = async () => {
  isExportingPdf.value = true;
  try {
    await downloadDebtsReport(reportParams());
  } catch (error) {
    uiStore.error(error.message || "Ошибка при экспорте PDF");
  } finally {
    isExportingPdf.value = false;
  }
};
const exportExcel = async () => {
  try {
    await downloadDebtsExcel(reportParams());
  } catch {
    uiStore.error("Ошибка при экспорте Excel");
  }
};

// ── удаление долга (право debts.manage) ──
const handleDeleteDebt = async (row) => {
  const ok = await uiStore.showConfirm(
    "Удаление долга",
    "Вы уверены, что хотите полностью удалить эту запись о долге? Это действие невозможно отменить.",
  );
  if (!ok) return;
  try {
    await deleteDebt(row.id);
    uiStore.success("Запись о долге удалена");
    fetchRows();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Ошибка при удалении"));
  }
};

// ── состав заказа ──
const expandedOrders = ref(new Set());
const toggleOrder = (id) => {
  const next = new Set(expandedOrders.value);
  next.has(id) ? next.delete(id) : next.add(id);
  expandedOrders.value = next;
};

// Ссылки с других страниц: ?search=имя, ?status=active|partial|paid|cancelled|all
onMounted(() => {
  const q = route.query;
  if (q.search) filters.value.search = String(q.search);
  if (q.status) {
    const map = { active: "open", partial: "open", open: "open", paid: "paid", cancelled: "cancelled", all: "all" };
    filters.value.status = map[String(q.status)] || "open";
  }
  if (q.search || q.status) router.replace({ query: {} });
  fetchRows();
});

// Группы по просрочке есть только у открытых долгов
watch(
  () => filters.value.status,
  (st) => {
    if (st !== "open") filters.value.bucket = "all";
  },
);
</script>

<template>
  <div class="adm-page collector-page p-3 p-md-4 animate-fade-in">
    <div class="adm-head header-card glass-header text-white rounded-4 shadow-sm p-3">
      <!-- Кассовая страница кладёт сюда кнопку «На кассу» -->
      <slot name="back" />
      <div class="adm-head-title">
        <h1 class="h4 mb-0">Долги клиентов</h1>
        <p class="mb-0 opacity-75 small">Просрочка, обзвон, напоминания и приём оплаты</p>
      </div>
      <div class="adm-head-actions">
        <button v-if="canExport" class="btn btn-light rounded-pill fw-bold" :disabled="isExportingPdf" @click="exportPdf">
          <span v-if="isExportingPdf" class="spinner-border spinner-border-sm me-1"></span>
          <i v-else class="bi bi-file-earmark-pdf text-danger me-1"></i>PDF
        </button>
        <button v-if="canExport" class="btn btn-light rounded-pill fw-bold" @click="exportExcel">
          <i class="bi bi-file-earmark-spreadsheet text-success me-1"></i>Excel
        </button>
        <button
          v-if="canExport"
          class="btn btn-light rounded-pill fw-bold"
          :disabled="isExporting"
          title="Выгрузка с учётом всех фильтров и сортировки"
          @click="exportCsv"
        >
          <span v-if="isExporting" class="spinner-border spinner-border-sm me-1"></span>
          <i v-else class="bi bi-filetype-csv me-1"></i>По фильтрам
        </button>
        <button class="btn btn-light rounded-pill fw-bold" title="Обновить" @click="fetchRows">
          <i class="bi bi-arrow-clockwise"></i>
        </button>
      </div>
    </div>

    <!-- Итоги -->
    <div class="adm-stats">
      <div class="adm-stat">
        <div class="adm-stat-ico bg-danger-subtle text-danger"><i class="bi bi-cash-coin"></i></div>
        <div class="min-w-0">
          <div class="adm-stat-label">{{ isOpen ? "Всего к взысканию" : "Остаток по выборке" }}</div>
          <div class="adm-stat-value text-danger">{{ formatPrice(summary.total) }}</div>
        </div>
      </div>
      <div class="adm-stat">
        <div class="adm-stat-ico bg-warning-subtle text-warning"><i class="bi bi-alarm"></i></div>
        <div class="min-w-0">
          <div class="adm-stat-label">Просрочено · {{ summary.overdue_count }}</div>
          <div class="adm-stat-value">{{ formatPrice(summary.overdue_total) }}</div>
        </div>
      </div>
      <div class="adm-stat">
        <div class="adm-stat-ico bg-primary-subtle text-primary"><i class="bi bi-people"></i></div>
        <div class="min-w-0">
          <div class="adm-stat-label">Должников</div>
          <div class="adm-stat-value">{{ summary.clients }}</div>
        </div>
      </div>
      <div class="adm-stat">
        <div class="adm-stat-ico bg-secondary-subtle text-secondary"><i class="bi bi-receipt"></i></div>
        <div class="min-w-0">
          <div class="adm-stat-label">Долгов</div>
          <div class="adm-stat-value">{{ summary.count }}</div>
        </div>
      </div>
    </div>

    <!-- Группы по просрочке -->
    <div v-if="isOpen" class="bucket-row mb-3">
      <button
        type="button"
        class="bucket-chip"
        :class="{ active: filters.bucket === 'all' }"
        @click="filters.bucket = 'all'"
      >
        <span class="bucket-name">Все</span>
        <span class="bucket-count">{{ summary.count }}</span>
        <span class="bucket-sum">{{ formatPrice(summary.total) }}</span>
      </button>
      <button
        type="button"
        class="bucket-chip"
        :class="{ active: filters.bucket === 'overdue' }"
        :style="{ '--bc': '#dc2626' }"
        @click="setBucket('overdue')"
      >
        <span class="bucket-name">Все просроченные</span>
        <span class="bucket-count">{{ summary.overdue_count }}</span>
        <span class="bucket-sum">{{ formatPrice(summary.overdue_total) }}</span>
      </button>
      <button
        v-for="key in BUCKET_ORDER"
        :key="key"
        type="button"
        class="bucket-chip"
        :class="{ active: filters.bucket === key }"
        :style="{ '--bc': BUCKETS[key].color }"
        @click="setBucket(key)"
      >
        <span class="bucket-dot"></span>
        <span class="bucket-name">{{ BUCKETS[key].label }}</span>
        <span class="bucket-count">{{ summary.buckets[key]?.count ?? 0 }}</span>
        <span class="bucket-sum">{{ formatPrice(summary.buckets[key]?.total ?? 0) }}</span>
      </button>
    </div>

    <!-- Фильтры -->
    <div class="card border-0 shadow-sm rounded-4 mb-3 p-3">
      <div class="adm-filters">
        <div class="adm-filter-full adm-filter-wide">
          <label class="form-label">Поиск</label>
          <div class="input-group">
            <span class="input-group-text bg-white border-end-0"><i class="bi bi-search text-muted"></i></span>
            <input
              v-model="filters.search"
              type="text"
              class="form-control border-start-0 ps-0"
              placeholder="Имя, телефон, № заказа..."
            />
          </div>
        </div>
        <div class="adm-filter-full">
          <label class="form-label">Статус</label>
          <select v-model="filters.status" class="form-select rounded-3">
            <option value="open">Только должники</option>
            <option value="paid">Оплаченные</option>
            <option value="cancelled">Отменённые</option>
            <option value="all">Все статусы</option>
          </select>
        </div>
        <div class="adm-filter-full">
          <label class="form-label">Остаток от, сом</label>
          <input v-model="filters.min_amount" type="number" min="0" class="form-control rounded-3" placeholder="0" />
        </div>
        <div class="adm-filter-full">
          <label class="form-label">Остаток до, сом</label>
          <input v-model="filters.max_amount" type="number" min="0" class="form-control rounded-3" placeholder="∞" />
        </div>
        <div class="adm-filter-full">
          <label class="form-label">Обещание</label>
          <select v-model="filters.promise" class="form-select rounded-3">
            <option value="all">Любое</option>
            <option value="today">Обещали оплатить сегодня</option>
            <option value="active">Обещание в силе</option>
            <option value="broken">Не сдержали обещание</option>
            <option value="none">Не обещали</option>
          </select>
        </div>
        <div class="adm-filter-full">
          <label class="form-label">Контакт</label>
          <select v-model="filters.contact" class="form-select rounded-3">
            <option value="all">Любой</option>
            <option value="never">Ещё не связывались</option>
            <option value="stale">Не связывались 7+ дней</option>
            <option value="today">Связывались сегодня</option>
          </select>
        </div>
        <div v-if="hasFilters" class="adm-filter-full d-flex align-items-end">
          <button type="button" class="btn btn-light rounded-pill" @click="resetFilters">
            <i class="bi bi-x-circle me-1"></i>Сбросить
          </button>
        </div>
      </div>
    </div>

    <!-- Массовые действия -->
    <div v-if="selected.size" class="bulk-bar rounded-4 shadow-sm mb-3 p-2 px-3 d-flex align-items-center gap-3">
      <span class="fw-bold">Выбрано: {{ selected.size }}</span>
      <button class="btn btn-light btn-sm rounded-pill ms-auto" @click="selected = new Set()">Снять выбор</button>
    </div>

    <div class="card border-0 shadow-sm rounded-4 overflow-hidden" :class="{ 'is-loading': isLoading }">
      <div v-if="!rows.length && !isLoading" class="adm-empty">
        <i class="bi bi-emoji-smile fs-1 d-block mb-2 opacity-50"></i>
        Должников по этим условиям нет
      </div>

      <!-- Телефон: карточки -->
      <div v-if="rows.length" class="adm-mlist d-md-none">
        <div
          v-for="row in rows"
          :key="rowId(row)"
          class="adm-mcard debt-m"
          :style="{ '--bc': bucketOf(row).color }"
        >
          <div class="adm-mline">
            <span class="adm-mtitle d-flex align-items-center gap-2">
              <input
                v-if="!isCashier"
                type="checkbox"
                class="form-check-input mt-0"
                :checked="selected.has(rowId(row))"
                aria-label="Выбрать"
                @change="toggleOne(rowId(row))"
              />
              {{ row.user?.name || "Гость" }}
            </span>
            <span class="adm-mval text-danger">{{ formatPrice(remainingOf(row)) }}</span>
          </div>
          <div class="adm-mline">
            <span class="adm-msub">
              {{ isClientRow(row) ? `Долгов: ${row.debts_count} · ` : row.order_id ? `Заказ #${row.order_id} · ` : "" }}срок {{ formatDate(dueOf(row)) }}
            </span>
            <span class="badge" :style="{ background: bucketOf(row).color, color: bucketOf(row).text }">
              {{ daysText(row) }}
            </span>
          </div>
          <div v-if="row.last_contact || row.promise_date" class="adm-mline">
            <span class="adm-msub">
              <template v-if="row.last_contact">
                {{ TYPE_LABEL[row.last_contact.type] }} {{ formatDateTime(row.last_contact.created_at) }}
              </template>
              <template v-if="row.promise_date">
                · <span :class="PROMISE_CLASS[promiseState(row)]">обещал {{ formatDate(row.promise_date) }}</span>
              </template>
            </span>
          </div>
          <!-- Связь с клиентом: подписанные кнопки во всю ширину, чтобы их было видно -->
          <div v-if="row.user?.phone" class="adm-mbtns">
            <a class="btn btn-outline-primary" :href="telHref(row.user.phone)">
              <i class="bi bi-telephone-fill"></i> Позвонить
            </a>
            <a class="btn btn-wa" :href="waHref(row)" @click.prevent="openWhatsApp(row)">
              <i class="bi bi-whatsapp"></i> WhatsApp
            </a>
          </div>
          <div v-else class="adm-msub text-warning">нет телефона</div>
          <div class="adm-mline mt-1">
            <div class="d-flex gap-2">
              <button type="button" class="adm-ico" title="Журнал и напоминания" aria-label="Журнал и напоминания" @click="openContacts(row)">
                <i class="bi bi-journal-text"></i>
                <span v-if="row.contacts_count" class="ico-count">{{ row.contacts_count }}</span>
              </button>
              <button
                v-if="isClientRow(row)"
                type="button"
                class="adm-ico"
                title="Заказы клиента"
                aria-label="Заказы клиента"
                @click="toggleExpand(row)"
              >
                <i class="bi" :class="expanded.has(rowId(row)) ? 'bi-chevron-up' : 'bi-chevron-down'"></i>
              </button>
              <button
                v-if="canManage && !isOpen"
                type="button"
                class="adm-ico danger"
                title="Удалить"
                aria-label="Удалить"
                @click="handleDeleteDebt(row)"
              >
                <i class="bi bi-trash"></i>
              </button>
            </div>
            <button
              type="button"
              class="btn rounded-pill px-4 fw-semibold"
              style="min-height: 40px"
              :class="['paid', 'cancelled'].includes(row.status) ? 'btn-outline-primary' : 'btn-success'"
              @click="isClientRow(row) ? openClientPay(row) : openPay(row)"
            >
              <i class="bi me-1" :class="['paid', 'cancelled'].includes(row.status) ? 'bi-clock-history' : 'bi-wallet2'"></i>
              {{ ["paid", "cancelled"].includes(row.status) ? "История" : "Оплатить" }}
            </button>
          </div>
          <div v-if="isClientRow(row) && expanded.has(rowId(row))" class="mt-2">
            <div
              v-for="d in row.debts"
              :key="d.id"
              class="d-flex justify-content-between align-items-center small py-2 border-top gap-2"
            >
              <span class="min-w-0">
                {{ d.order_id ? `Заказ #${d.order_id}` : "Без заказа" }}
                <span class="text-muted d-block">срок {{ formatDate(d.due_date) }}</span>
              </span>
              <span class="d-flex align-items-center gap-2 flex-shrink-0">
                <b class="text-danger">{{ formatPrice(d.remaining_amount) }}</b>
                <button type="button" class="btn btn-outline-success btn-sm rounded-pill px-3" style="min-height: 36px" @click="openPay(d, row)">
                  Оплатить
                </button>
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Планшет и десктоп: таблица -->
      <div
        v-if="rows.length"
        class="adm-table-wrap d-none d-md-block"
        style="max-height: calc(100vh - 480px); min-height: 280px"
      >
        <table class="adm-table collector-table">
          <thead>
            <tr>
              <th style="width: 34px">
                <input
                  type="checkbox"
                  class="form-check-input"
                  v-if="!isCashier"
                  :checked="allSelected"
                  aria-label="Выбрать все"
                  @change="toggleAll"
                />
              </th>
              <th class="sortable" @click="sortBy('client')">
                Клиент <i class="bi" :class="sortIcon('client')"></i>
              </th>
              <th>{{ isOpen ? "Долги" : "Заказ" }}</th>
              <th class="text-end sortable text-danger" @click="sortBy('amount')">
                Остаток <i class="bi" :class="sortIcon('amount')"></i>
              </th>
              <th class="sortable" @click="sortBy('overdue')">
                Просрочка <i class="bi" :class="sortIcon('overdue')"></i>
              </th>
              <th class="sortable" @click="sortBy('last_contact')">
                Последний контакт <i class="bi" :class="sortIcon('last_contact')"></i>
              </th>
              <th>Обещание</th>
              <th class="text-end">Действия</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="row in rows" :key="rowId(row)">
            <tr :style="{ '--bc': bucketOf(row).color }" class="debt-row">
              <td class="stripe-cell">
                <input
                  v-if="!isCashier"
                  type="checkbox"
                  class="form-check-input"
                  :checked="selected.has(rowId(row))"
                  aria-label="Выбрать"
                  @change="toggleOne(rowId(row))"
                />
              </td>
              <td style="min-width: 210px">
                <img
                  v-if="row.user?.avatar_url"
                  :src="debtorPhoto(row.user.avatar_url)"
                  :alt="`Фото: ${row.user.name}`"
                  class="debtor-thumb"
                  role="button"
                  tabindex="0"
                  title="Открыть фото"
                  @click.stop="openPhoto(row.user)"
                  @keydown.enter="openPhoto(row.user)"
                />
                <span v-if="isCashier" class="fw-bold">{{ row.user?.name || "Гость" }}</span>
                <NuxtLink v-else :to="`/admin/users/${row.user_id}`" class="text-decoration-none text-dark fw-bold">
                  {{ row.user?.name || "Гость" }}
                </NuxtLink>
                <div class="small text-muted">
                  <template v-if="row.user?.phone">
                    {{ row.user.phone }}
                    <button
                      type="button"
                      class="btn btn-link btn-sm p-0 ms-1 text-muted"
                      title="Копировать номер"
                      @click="copyPhone(row.user.phone)"
                    >
                      <i class="bi bi-clipboard"></i>
                    </button>
                  </template>
                  <span v-else class="text-warning">нет телефона</span>
                  <span v-if="!isClientRow(row) && row.client_debts_count > 1" class="ms-2">
                    · всего {{ formatPrice(row.client_total_remaining) }} ({{ row.client_debts_count }})
                  </span>
                </div>
              </td>
              <td class="adm-nowrap text-muted">
                <button
                  v-if="isClientRow(row)"
                  type="button"
                  class="btn btn-link btn-sm p-0 text-decoration-none"
                  @click="toggleExpand(row)"
                >
                  <i class="bi" :class="expanded.has(rowId(row)) ? 'bi-chevron-up' : 'bi-chevron-down'"></i>
                  {{ orderText(row) }}
                </button>
                <template v-else>{{ orderText(row) }}</template>
              </td>
              <td class="text-end adm-nowrap">
                <div class="fw-bold text-danger">{{ formatPrice(remainingOf(row)) }}</div>
                <div class="small text-muted">из {{ formatPrice(totalOf(row)) }}</div>
              </td>
              <td class="adm-nowrap">
                <span class="badge" :style="{ background: bucketOf(row).color, color: bucketOf(row).text }">
                  {{ daysText(row) }}
                </span>
                <div class="small text-muted mt-1">до {{ formatDate(dueOf(row)) }}</div>
              </td>
              <td class="small">
                <template v-if="row.last_contact">
                  <i class="bi me-1" :class="TYPE_ICON[row.last_contact.type]"></i>
                  {{ TYPE_LABEL[row.last_contact.type] }} · {{ formatDateTime(row.last_contact.created_at) }}
                  <div class="text-muted">
                    {{ OUTCOME_LABEL[row.last_contact.outcome] || "" }}
                    <span v-if="row.last_contact.author">· {{ row.last_contact.author }}</span>
                  </div>
                </template>
                <span v-else class="text-muted">не связывались</span>
              </td>
              <td class="small adm-nowrap">
                <template v-if="row.promise_date">
                  <span :class="PROMISE_CLASS[promiseState(row)]">{{ formatDate(row.promise_date) }}</span>
                  <div v-if="promiseState(row) === 'broken'" class="text-danger">не сдержал</div>
                </template>
                <span v-else class="text-muted">—</span>
              </td>
              <td class="adm-nowrap text-end">
                <div class="d-inline-flex gap-1 align-items-center">
                  <a
                    v-if="row.user?.phone"
                    class="adm-ico primary"
                    :href="telHref(row.user.phone)"
                    title="Позвонить"
                  >
                    <i class="bi bi-telephone"></i>
                  </a>
                  <a
                    v-if="row.user?.phone"
                    class="adm-ico"
                    :href="waHref(row)"
                    title="WhatsApp"
                    @click.prevent="openWhatsApp(row)"
                  >
                    <i class="bi bi-whatsapp"></i>
                  </a>
                  <button type="button" class="adm-ico" title="Журнал контактов и напоминания" @click="openContacts(row)">
                    <i class="bi bi-journal-text"></i>
                    <span v-if="row.contacts_count" class="ico-count">{{ row.contacts_count }}</span>
                  </button>
                  <button
                    v-if="canManage && !isOpen"
                    type="button"
                    class="adm-ico danger"
                    title="Удалить"
                    @click="handleDeleteDebt(row)"
                  >
                    <i class="bi bi-trash"></i>
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm rounded-pill px-2 py-0"
                    :class="['paid', 'cancelled'].includes(row.status) ? 'btn-outline-primary' : 'btn-success'"
                    @click="isClientRow(row) ? openClientPay(row) : openPay(row)"
                  >
                    <i class="bi" :class="['paid', 'cancelled'].includes(row.status) ? 'bi-clock-history' : 'bi-wallet2'"></i>
                    {{ ["paid", "cancelled"].includes(row.status) ? "История" : "Оплатить" }}
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="isClientRow(row) && expanded.has(rowId(row))" class="sub-row">
              <td></td>
              <td colspan="7" class="p-0">
                <div class="sub-debts">
                  <div v-for="d in row.debts" :key="d.id" class="sub-debt">
                    <div class="sub-debt-main">
                      <span class="fw-bold">{{ d.order_id ? `Заказ #${d.order_id}` : "Без заказа" }}</span>
                      <span class="text-muted small ms-2">срок {{ formatDate(d.due_date) }}</span>
                      <span v-if="d.status === 'partial'" class="badge bg-warning-subtle text-warning-emphasis ms-2">частично</span>
                      <button
                        v-if="d.order?.items?.length"
                        type="button"
                        class="btn btn-link btn-sm p-0 ms-2 text-decoration-none"
                        @click="toggleOrder(d.id)"
                      >
                        {{ expandedOrders.has(d.id) ? "скрыть состав" : "состав" }}
                      </button>
                      <div v-if="expandedOrders.has(d.id)" class="small text-muted mt-1">
                        <div v-for="item in d.order.items" :key="item.id">
                          {{ item.product_name || item.product?.name || "Товар удалён" }} × {{ item.quantity }} —
                          {{ formatPrice(item.price * item.quantity) }}
                        </div>
                      </div>
                    </div>
                    <div class="text-end text-nowrap">
                      <b class="text-danger">{{ formatPrice(d.remaining_amount) }}</b>
                      <span class="text-muted small"> из {{ formatPrice(d.total_amount) }}</span>
                    </div>
                    <button type="button" class="btn btn-outline-success btn-sm rounded-pill py-0 px-3" @click="openPay(d, row)">
                      Оплатить / QR
                    </button>
                  </div>
                </div>
              </td>
            </tr>
            </template>
          </tbody>
        </table>
      </div>

      <div class="p-3 d-flex flex-wrap gap-2 justify-content-between align-items-center">
        <div class="d-flex align-items-center gap-2 small text-muted">
          <span>{{ rangeText }}</span>
          <select
            class="form-select form-select-sm w-auto"
            :value="perPage"
            aria-label="Строк на странице"
            @change="setPerPage($event.target.value)"
          >
            <option v-for="n in PER_PAGE_OPTIONS" :key="n" :value="n">{{ n }} на странице</option>
          </select>
        </div>
        <ul v-if="meta.last_page > 1" class="pagination pagination-sm mb-0">
          <li class="page-item" :class="{ disabled: meta.current_page === 1 }">
            <button class="page-link" @click="changePage(meta.current_page - 1)">‹</button>
          </li>
          <li
            v-for="(it, i) in pageItems"
            :key="i"
            class="page-item"
            :class="{ active: it === meta.current_page, disabled: it === '…' }"
          >
            <span v-if="it === '…'" class="page-link">…</span>
            <button v-else class="page-link" @click="changePage(it)">{{ it }}</button>
          </li>
          <li class="page-item" :class="{ disabled: meta.current_page === meta.last_page }">
            <button class="page-link" @click="changePage(meta.current_page + 1)">›</button>
          </li>
        </ul>
      </div>
    </div>

    <!-- Журнал контактов -->
    <UiBaseModal
      :show="contactModal.open"
      size="lg"
      title="Работа с должником"
      @close="contactModal.open = false"
    >
      <div v-if="contactModal.row">
        <div v-if="contactModal.row.user?.id" class="mb-3 d-flex align-items-center gap-2 flex-wrap">
          <img
            v-if="contactModal.row.user.avatar_url"
            :src="debtorPhoto(contactModal.row.user.avatar_url)"
            alt="Фото должника"
            class="debtor-photo"
            role="button"
            tabindex="0"
            title="Открыть фото"
            @click="openPhoto(contactModal.row.user)"
            @keydown.enter="openPhoto(contactModal.row.user)"
          />
          <div>
            <div class="small text-muted mb-1">Фото должника</div>
            <CommonPhotoPicker
              :model-value="null"
              :size="0"
              compact
              class="debtor-picker"
              @update:model-value="saveDebtorPhoto"
            />
            <div v-if="debtorPhotoError" class="small text-danger mt-1">{{ debtorPhotoError }}</div>
          </div>
        </div>
        <div class="d-flex flex-wrap justify-content-between gap-3 mb-3">
          <div>
            <div class="fs-5 fw-bold">{{ contactModal.row.user?.name || "Гость" }}</div>
            <div class="text-muted small">
              {{ contactModal.row.user?.phone || "нет телефона" }}
              <template v-if="isClientRow(contactModal.row)"> · долгов: {{ contactModal.row.debts_count }}</template>
              <template v-else-if="contactModal.row.order_id"> · заказ #{{ contactModal.row.order_id }}</template>
            </div>
            <div v-if="contactModal.row.user?.phone" class="d-flex gap-2 mt-2">
              <a class="btn btn-outline-primary btn-sm rounded-pill" :href="telHref(contactModal.row.user.phone)">
                <i class="bi bi-telephone me-1"></i>Позвонить
              </a>
              <a
                class="btn btn-outline-success btn-sm rounded-pill"
                :href="waHref(contactModal.row)"
                @click.prevent="openWhatsApp(contactModal.row)"
              >
                <i class="bi bi-whatsapp me-1"></i>WhatsApp
              </a>
              <button
                type="button"
                class="btn btn-outline-secondary btn-sm rounded-pill"
                @click="copyPhone(contactModal.row.user.phone)"
              >
                <i class="bi bi-clipboard me-1"></i>Копировать
              </button>
            </div>
          </div>
          <div class="text-end">
            <div class="text-muted small">Остаток</div>
            <div class="fs-4 fw-bold text-danger">{{ formatPrice(remainingOf(contactModal.row)) }}</div>
            <span
              class="badge"
              :style="{ background: bucketOf(contactModal.row).color, color: bucketOf(contactModal.row).text }"
            >
              {{ daysText(contactModal.row) }}
            </span>
            <div class="small text-muted mt-1">срок {{ formatDate(dueOf(contactModal.row)) }}</div>
          </div>
        </div>

        <!-- Записать контакт -->
        <div class="p-3 rounded-4 bg-light mb-3">
          <div class="fw-bold small text-uppercase text-muted mb-2">Записать контакт</div>
          <div class="row g-2">
            <div class="col-6 col-md-3">
              <select v-model="form.type" class="form-select form-select-sm" aria-label="Тип контакта">
                <option v-for="(label, key) in TYPE_LABEL" :key="key" :value="key">{{ label }}</option>
              </select>
            </div>
            <div class="col-6 col-md-4">
              <select v-model="form.outcome" class="form-select form-select-sm" aria-label="Результат">
                <option value="">Результат —</option>
                <option v-for="(label, key) in OUTCOME_LABEL" :key="key" :value="key">{{ label }}</option>
              </select>
            </div>
            <template v-if="form.outcome === 'promised'">
              <div class="col-6 col-md-3">
                <input
                  v-model="form.promise_date"
                  type="date"
                  class="form-control form-control-sm"
                  :min="todayStr()"
                  aria-label="Дата обещанной оплаты"
                  title="Когда обещал оплатить"
                />
              </div>
              <div class="col-6 col-md-2">
                <input
                  v-model="form.promise_amount"
                  type="number"
                  min="0"
                  class="form-control form-control-sm"
                  placeholder="Сумма"
                  aria-label="Обещанная сумма"
                />
              </div>
            </template>
            <div class="col-12 form-text mt-0">
              Дата и время контакта запишутся в журнал сами.
              <template v-if="form.outcome === 'promised'">Укажите, когда клиент обещал оплатить.</template>
            </div>
            <div class="col-12">
              <textarea
                v-model="form.note"
                rows="2"
                maxlength="1000"
                class="form-control form-control-sm"
                placeholder="Заметка: о чём договорились"
              ></textarea>
            </div>
            <div class="col-12 text-end">
              <button type="button" class="btn btn-primary btn-sm rounded-pill px-3" :disabled="isSaving" @click="saveContact">
                <span v-if="isSaving" class="spinner-border spinner-border-sm me-1"></span>Сохранить
              </button>
            </div>
          </div>
        </div>

        <!-- Перенос срока оплаты -->
        <div v-if="canPostpone" class="p-3 rounded-4 bg-light mb-3">
          <div class="fw-bold small text-uppercase text-muted mb-2">Перенести срок оплаты</div>
          <div class="row g-2">
            <div class="col-12 col-md-5">
              <select v-model="postpone.scope" class="form-select form-select-sm" aria-label="Какой долг">
                <option value="all">Все долги клиента</option>
                <option v-for="d in postponeOptions" :key="d.id" :value="d.id">
                  {{ d.order_id ? `Заказ #${d.order_id}` : "Без заказа" }} · {{ formatPrice(d.remaining_amount) }} · срок {{ formatDate(d.due_date) }}
                </option>
              </select>
            </div>
            <div class="col-12 col-md-4">
              <input
                v-model="postpone.date"
                type="date"
                class="form-control form-control-sm"
                :min="todayStr()"
                aria-label="Новая дата оплаты"
              />
            </div>
            <div class="col-12 col-md-3 d-flex gap-1 flex-wrap">
              <button v-for="n in [3, 7, 14, 30]" :key="n" type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" @click="postpone.date = addDays(n)">
                +{{ n }} дн.
              </button>
            </div>
            <div class="col-12">
              <input
                v-model="postpone.note"
                type="text"
                maxlength="500"
                class="form-control form-control-sm"
                placeholder="Причина (необязательно): о чём договорились"
              />
            </div>
            <div class="col-12 form-text mt-0">Срок изменится у долга, пересчитаются просрочка и цвет. В журнал запишется дата и время переноса.</div>
            <div class="col-12 text-end">
              <button type="button" class="btn btn-warning btn-sm rounded-pill px-3" :disabled="isPostponing || !postpone.date" @click="savePostpone">
                <span v-if="isPostponing" class="spinner-border spinner-border-sm me-1"></span>Перенести срок
              </button>
            </div>
          </div>
        </div>

        <!-- Уведомление в приложении клиента: только если клиент входил в приложение -->
        <div v-if="pushAvailable" class="p-3 rounded-4 bg-light mb-3">
          <div class="d-flex justify-content-between align-items-center mb-2">
            <div class="fw-bold small text-uppercase text-muted">Уведомление в приложении</div>
            <button
              type="button"
              class="btn btn-link btn-sm p-0 text-decoration-none"
              @click="pushText = waText(contactModal.row)"
            >
              <i class="bi bi-arrow-counterclockwise me-1"></i>Исходный текст
            </button>
          </div>
          <textarea
            v-model="pushText"
            rows="3"
            maxlength="300"
            class="form-control form-control-sm mb-2"
            placeholder="Текст уведомления"
          ></textarea>
          <div class="d-flex align-items-center justify-content-between">
            <span class="x-small text-muted">Придёт на телефон клиента. Текст можно изменить. Бесплатно.</span>
            <button type="button" class="btn btn-primary btn-sm rounded-pill px-3 flex-shrink-0 ms-2" :disabled="isPushing || !pushText.trim()" @click="sendPush">
              <span v-if="isPushing" class="spinner-border spinner-border-sm me-1"></span>
              <i v-else class="bi bi-bell me-1"></i>Отправить
            </button>
          </div>
        </div>

        <!-- Состав заказа -->
        <div v-if="!isClientRow(contactModal.row) && contactModal.row.order?.items?.length" class="mb-3">
          <button
            type="button"
            class="btn btn-link btn-sm p-0 text-decoration-none"
            @click="toggleOrder(contactModal.row.id)"
          >
            <i class="bi" :class="expandedOrders.has(contactModal.row.id) ? 'bi-eye-slash' : 'bi-eye'"></i>
            {{ expandedOrders.has(contactModal.row.id) ? "Скрыть состав заказа" : "Состав заказа" }}
          </button>
          <table v-if="expandedOrders.has(contactModal.row.id)" class="table table-sm table-borderless small mb-0 mt-2">
            <tbody>
              <tr v-for="item in contactModal.row.order.items" :key="item.id">
                <td class="fw-bold">{{ item.product_name || item.product?.name || "Товар удалён" }}</td>
                <td class="text-center text-nowrap">× {{ item.quantity }}</td>
                <td class="text-end text-nowrap fw-bold">{{ formatPrice(item.price * item.quantity) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- История -->
        <div class="fw-bold small text-uppercase text-muted mb-2">История работы</div>
        <div v-if="contactModal.loading" class="text-center py-3"><span class="spinner-border spinner-border-sm"></span></div>
        <div v-else-if="!contactModal.items.length" class="text-muted small">Записей пока нет</div>
        <ul v-else class="timeline list-unstyled mb-0">
          <li v-for="c in contactModal.items" :key="c.id" class="timeline-item">
            <div class="d-flex justify-content-between gap-2">
              <div class="fw-bold small">
                <i class="bi me-1" :class="TYPE_ICON[c.type]"></i>{{ TYPE_LABEL[c.type] }}
                <span v-if="c.debt?.order_id && contactModal.row.debts_count > 1" class="text-muted fw-normal">· заказ #{{ c.debt.order_id }}</span>
                <span v-if="c.outcome" class="badge bg-light text-dark border ms-1">{{ OUTCOME_LABEL[c.outcome] }}</span>
              </div>
              <div class="small text-muted text-nowrap">
                {{ formatDateTime(c.created_at) }}
                <button
                  v-if="canDeleteContact"
                  type="button"
                  class="btn btn-link btn-sm p-0 ms-1 text-danger"
                  aria-label="Удалить запись"
                  @click="removeContact(c.id)"
                >
                  <i class="bi bi-trash"></i>
                </button>
              </div>
            </div>
            <div v-if="c.note" class="small">{{ c.note }}</div>
            <div v-if="c.promise_date" class="small text-primary">
              Обещал оплатить {{ formatDate(c.promise_date) }}
              <template v-if="c.promise_amount"> — {{ formatPrice(c.promise_amount) }}</template>
            </div>
            <div v-if="c.author" class="small text-muted">{{ c.author.name }}</div>
          </li>
        </ul>
      </div>
    </UiBaseModal>

    <DebtsClientPayModal
      :show="clientPayModal.open"
      :client="clientPayModal.client"
      @close="clientPayModal.open = false"
      @changed="onPaid"
    />
    <DebtsPayModal
      :show="payModal.open"
      :debt="payModal.debt"
      :initial-method="payModal.method"
      @close="payModal.open = false"
      @changed="onPaid"
    />
      <CommonPhotoViewer
      :show="photoView.show"
      :src="photoView.src"
      :caption="photoView.caption"
      @close="photoView.show = false"
    />
</div>
</template>

<style scoped>
.debtor-thumb { cursor: zoom-in; width: 28px; height: 28px; border-radius: 50%; object-fit: cover; margin-right: 8px; vertical-align: middle; }
.debtor-photo { cursor: zoom-in; width: 72px; height: 72px; border-radius: 50%; object-fit: cover; }
.debtor-picker :deep(.pp-thumb) { display: none; }
.glass-header {
  background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
}
.min-w-0 {
  min-width: 0;
}
.is-loading {
  opacity: 0.6;
  transition: opacity 0.15s;
}

/* Чипы групп */
.bucket-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.bucket-chip {
  --bc: #475569;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.4rem 0.8rem;
  border: 1px solid #e2e8f0;
  border-left: 5px solid var(--bc);
  border-radius: 0.75rem;
  background: #fff;
  font-size: 0.85rem;
  cursor: pointer;
  transition: box-shadow 0.15s, background 0.15s;
}
.bucket-chip:hover {
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
}
.bucket-chip.active {
  background: var(--bc);
  border-color: var(--bc);
  color: #fff;
}
.bucket-chip.active .bucket-sum {
  color: rgba(255, 255, 255, 0.85);
}
.bucket-name {
  font-weight: 600;
}
.bucket-count {
  font-weight: 700;
  background: rgba(100, 116, 139, 0.15);
  border-radius: 999px;
  padding: 0 0.5rem;
}
.bucket-chip.active .bucket-count {
  background: rgba(255, 255, 255, 0.25);
}
.bucket-sum {
  color: #64748b;
  font-size: 0.78rem;
}

.bulk-bar {
  background: #eff6ff;
  border: 1px solid #bfdbfe;
}

/* Строки: цветная полоса слева по степени просрочки */
.debt-row > td.stripe-cell {
  box-shadow: inset 5px 0 0 var(--bc);
}
.debt-m {
  border-left: 5px solid var(--bc);
}
.sortable {
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
}
.adm-ico {
  position: relative;
}
.ico-count {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 8px;
  background: #3b82f6;
  color: #fff;
  font-size: 0.65rem;
  line-height: 16px;
  text-align: center;
}

.sub-debts {
  background: #f8fafc;
  padding: 0.25rem 0.75rem;
}
.sub-debt {
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 0.45rem 0;
  border-bottom: 1px dashed #e2e8f0;
}
.sub-debt:last-child {
  border-bottom: 0;
}
.sub-debt-main {
  flex: 1;
  min-width: 0;
}

/* История */
.timeline-item {
  position: relative;
  padding: 0 0 0.9rem 1rem;
  border-left: 2px solid #e2e8f0;
  margin-left: 0.3rem;
}
.timeline-item::before {
  content: "";
  position: absolute;
  left: -6px;
  top: 4px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #3b82f6;
}
</style>
