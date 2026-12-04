<script setup>
definePageMeta({
  layout: "admin",
  middleware: "permission",
  permission: "debts.view",
});

const uiStore = useUiStore();
const {
  getDebts,
  payDebt,
  createDebtQr,
  getDebtQrStatus,
  cancelDebtQr,
  deleteDebt,
  deleteDebtPayment,
  downloadDebtsReport,
  downloadDebtsExcel,
} = useAccounting();
const route = useRoute();
const router = useRouter();

const debts = ref({
  data: [],
  current_page: 1,
  last_page: 1,
  total: 0,
  per_page: 15,
});

const isLoading = ref(false);
const isUpdating = ref(false);

const filters = ref({
  status: "active",
  search: "",
  page: 1,
});

const paymentModal = ref({
  isOpen: false,
  debtId: null,
  maxAmount: 0,
  amount: 0,
  method: "cash",
  debt: null,
});

const detailsModal = ref({
  isOpen: false,
  order: null,
});

const openOrderDetails = (debt) => {
  if (debt.order) {
    detailsModal.value.order = debt.order;
    detailsModal.value.isOpen = true;
  } else {
    uiStore.error("Данные заказа не найдены");
  }
};

const handleDeleteDebt = async (debtId) => {
  const confirmed = await uiStore.showConfirm(
    "Удаление долга",
    "Вы уверены, что хотите полностью удалить эту запись о долге? Это действие невозможно отменить."
  );

  if (!confirmed) return;

  isUpdating.value = true;
  try {
    await deleteDebt(debtId);
    uiStore.success("Запись о долге удалена");
    fetchDebts();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Ошибка при удалении"));
  } finally {
    isUpdating.value = false;
  }
};

let debounceTimer = null;

const fetchDebts = async () => {
  isLoading.value = true;
  try {
    const data = await getDebts({
      ...filters.value,
      status: filters.value.status === "all" ? undefined : filters.value.status,
    });
    debts.value = data;
  } catch (error) {
    console.error(error);
  } finally {
    isLoading.value = false;
  }
};

watch(
  () => filters.value.search,
  () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      filters.value.page = 1;
      fetchDebts();
    }, 500);
  }
);

const changePage = (page) => {
  if (page < 1 || page > debts.value.last_page) return;
  filters.value.page = page;
  fetchDebts();
};

const openPaymentModal = (debt) => {
  paymentModal.value = {
    isOpen: true,
    debtId: debt.id,
    maxAmount: debt.remaining_amount,
    amount: debt.remaining_amount,
    method: "cash",
    debt: debt,
  };
};

// Безнал — QR GoPay: выплата записывается в долг только после
// подтверждения банка, до этого окно показывает QR и ждёт оплату
const DEBT_QR_POLL_MS = 3000;
const debtQr = ref(null);
const debtQrImage = ref("");
const debtQrSecondsLeft = ref(0);
let debtQrPollTimer = null;
let debtQrCountdownTimer = null;

const stopDebtQrTimers = () => {
  clearInterval(debtQrPollTimer);
  clearInterval(debtQrCountdownTimer);
  debtQrPollTimer = null;
  debtQrCountdownTimer = null;
};

const debtQrTimeLeft = computed(() => {
  const s = Math.max(debtQrSecondsLeft.value, 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
});

const showDebtQr = async (qr) => {
  debtQr.value = qr;
  debtQrImage.value = "";
  if (qr.qr_value) {
    const QRCode = (await import("qrcode")).default;
    debtQrImage.value = await QRCode.toDataURL(qr.qr_value, {
      width: 240,
      margin: 1,
    });
  }

  stopDebtQrTimers();
  const expiresAt = qr.expires_at ? new Date(qr.expires_at).getTime() : 0;
  const tick = () => {
    debtQrSecondsLeft.value = expiresAt
      ? Math.round((expiresAt - Date.now()) / 1000)
      : 0;
  };
  tick();
  debtQrCountdownTimer = setInterval(tick, 1000);
  debtQrPollTimer = setInterval(() => pollDebtQr(false), DEBT_QR_POLL_MS);
};

const closeDebtQr = () => {
  stopDebtQrTimers();
  debtQr.value = null;
  debtQrImage.value = "";
};

// true — QR больше не ждёт оплаты (оплачен или закрыт)
const applyDebtQr = (qr) => {
  if (!qr || !debtQr.value) return false;
  if (qr.status === "completed") {
    closeDebtQr();
    uiStore.success(`Оплата по QR получена: ${formatPrice(qr.amount)}`);
    if (qr.debt) {
      paymentModal.value.debt = qr.debt;
      paymentModal.value.maxAmount = qr.debt.remaining_amount;
      paymentModal.value.amount = qr.debt.remaining_amount;
    }
    fetchDebts();
    return true;
  }
  if (qr.status === "failed") {
    closeDebtQr();
    uiStore.error("QR закрыт без оплаты");
    return true;
  }
  return false;
};

const pollDebtQr = async (askProvider) => {
  if (!debtQr.value) return;
  try {
    applyDebtQr(await getDebtQrStatus(debtQr.value.id, askProvider));
  } catch (error) {
    if (askProvider) {
      uiStore.error(apiErrorMessage(error, "Не удалось проверить оплату"));
    }
  }
};

const cancelPendingDebtQr = async () => {
  if (!debtQr.value) return;
  isUpdating.value = true;
  try {
    const qr = await cancelDebtQr(debtQr.value.id);
    // Банк мог принять оплату перед самой отменой — тогда она проведена
    if (!applyDebtQr(qr)) closeDebtQr();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось отменить QR"));
  } finally {
    isUpdating.value = false;
  }
};

const closePaymentModal = async () => {
  if (debtQr.value) await cancelPendingDebtQr();
  if (!debtQr.value) paymentModal.value.isOpen = false;
};

onUnmounted(stopDebtQrTimers);

const submitPayment = async () => {
  if (paymentModal.value.amount <= 0) {
    uiStore.error("Сумма должна быть больше 0");
    return;
  }
  if (paymentModal.value.amount > paymentModal.value.maxAmount) {
    uiStore.error("Сумма превышает остаток долга");
    return;
  }

  isUpdating.value = true;
  try {
    if (paymentModal.value.method === "qr") {
      await showDebtQr(
        await createDebtQr(paymentModal.value.debtId, paymentModal.value.amount),
      );
      return;
    }

    await payDebt(paymentModal.value.debtId, {
      amount: paymentModal.value.amount,
      payment_method: "cash",
    });
    uiStore.success("Оплата принята");
    paymentModal.value.isOpen = false;
    fetchDebts();
  } catch (error) {
    console.error(error);
    uiStore.error(apiErrorMessage(error, "Ошибка при оплате"));
  } finally {
    isUpdating.value = false;
  }
};

const removePayment = async (paymentId) => {
  const confirmed = await uiStore.showConfirm(
    "Отмена платежа",
    "Вы уверены, что хотите отменить этот платеж?"
  );
  if (!confirmed) return;

  isUpdating.value = true;
  try {
    await deleteDebtPayment(paymentId);
    uiStore.success("Платеж отменен");
    paymentModal.value.isOpen = false;
    fetchDebts();
  } catch (error) {
    console.error(error);
    uiStore.error(apiErrorMessage(error, "Ошибка при удалении платежа"));
  } finally {
    isUpdating.value = false;
  }
};

const formatPrice = (price) => {
  return parseFloat(price || 0).toLocaleString("ru-RU") + " сом";
};

const formatDate = (dateStr) => {
  if (!dateStr) return "-";
  return new Date(dateStr).toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
};

const formatDateTime = (dateStr) => {
  if (!dateStr) return "-";
  return new Date(dateStr).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

// Первый взнос на кассе хранится не отдельным платежом, а в paid_amount
// долга: внесено всего минус выплаты по долгу
const firstInstallment = (debt) => {
  if (!debt) return 0;
  const payments = (debt.payments || []).reduce(
    (sum, p) => sum + Number(p.amount || 0),
    0,
  );
  return Math.max(
    Math.round((Number(debt.paid_amount || 0) - payments) * 100) / 100,
    0,
  );
};

const firstInstallmentMethod = (debt) => {
  const cash = Number(debt?.order?.cash_received || 0);
  const qr = Number(debt?.order?.transfer_received || 0);
  if (cash > 0 && qr > 0) return "Наличные + QR-код";
  if (qr > 0) return "QR-код";
  return "Наличные";
};

const getStatusBadge = (status) => {
  switch (status) {
    case "active":
      return "badge bg-danger";
    case "partial":
      return "badge bg-warning text-dark";
    case "paid":
      return "badge bg-success";
    case "cancelled":
      return "badge bg-secondary";
    default:
      return "badge bg-light text-dark";
  }
};

const getStatusText = (status) => {
  const map = {
    active: "Не оплачен",
    partial: "Частично",
    paid: "Оплачен",
    cancelled: "Отменен",
  };
  return map[status] || status;
};

const translatePaymentMethod = (method) => {
  const map = {
    cash: "Наличные",
    card: "Картой",
    bank_transfer: "Перевод",
    mbank: "MBank",
    qr: "QR-код",
  };
  return map[method] || method;
};

const isExportingPdf = ref(false);
const exportPdf = async () => {
  isExportingPdf.value = true;
  try {
    await downloadDebtsReport({
      ...filters.value,
      isGrouped: isGrouped.value,
      expandedGroups: Array.from(expandedGroups.value),
    });
  } catch (error) {
    uiStore.error(error.message || "Ошибка при экспорте PDF");
  } finally {
    isExportingPdf.value = false;
  }
};

const exportExcel = async () => {
  try {
    await downloadDebtsExcel({
      ...filters.value,
      isGrouped: isGrouped.value,
      expandedGroups: Array.from(expandedGroups.value),
    });
  } catch (error) {
    uiStore.error("Ошибка при экспорте Excel");
  }
};

const isGrouped = ref(true);
const expandedGroups = ref(new Set());

const toggleGroup = (groupId) => {
  if (expandedGroups.value.has(groupId)) {
    expandedGroups.value.delete(groupId);
  } else {
    expandedGroups.value.add(groupId);
  }
};

const expandedOrders = ref(new Set());
const toggleOrderDetails = (orderId) => {
  if (expandedOrders.value.has(orderId)) {
    expandedOrders.value.delete(orderId);
  } else {
    expandedOrders.value.add(orderId);
  }
};

const groupedDebts = computed(() => {
  const groups = [];
  const map = new Map();

  debts.value.data.forEach((debt) => {
    const groupId = debt.user_id || "guest-" + (debt.user?.name || "Гость");
    if (!map.has(groupId)) {
      map.set(groupId, {
        id: groupId,
        user: debt.user,
        debts: [],
        total_remaining: 0,
        total_paid: 0,
        total_amount: 0,
      });
      groups.push(map.get(groupId));
    }
    const group = map.get(groupId);
    group.debts.push(debt);
    group.total_remaining += parseFloat(debt.remaining_amount || 0);
    group.total_paid += parseFloat(debt.paid_amount || 0);
    group.total_amount += parseFloat(debt.total_amount || 0);
  });

  return groups;
});

const debtTotals = computed(() =>
  debts.value.data.reduce(
    (acc, d) => {
      acc.remaining += parseFloat(d.remaining_amount || 0);
      acc.paid += parseFloat(d.paid_amount || 0);
      return acc;
    },
    { remaining: 0, paid: 0 },
  ),
);

// 1 заказ, 2 заказа, 5 заказов, 21 заказ
const pluralOrders = (n) => {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return "заказ";
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "заказа";
  return "заказов";
};

onMounted(() => {
  if (route.query.status) filters.value.status = String(route.query.status);
  if (route.query.search) filters.value.search = String(route.query.search);
  if (route.query.page) filters.value.page = Number(route.query.page);

  fetchDebts();

  router.replace({ query: {} });
});
</script>

<template>
  <div class="adm-page debts-page p-3 p-md-4 animate-fade-in">
    <div class="adm-head header-card glass-header text-white rounded-4 shadow-sm p-3">
      <div class="adm-head-title">
        <h1 class="h4 mb-0">Долги клиентов</h1>
        <p class="mb-0 opacity-75 small">Задолженности по заказам</p>
      </div>
      <div class="adm-head-actions">
        <button
          class="btn btn-light rounded-pill fw-bold"
          :disabled="isExportingPdf"
          @click="exportPdf"
        >
          <span v-if="isExportingPdf" class="spinner-border spinner-border-sm me-1"></span>
          <i v-else class="bi bi-file-earmark-pdf text-danger me-1"></i>PDF
        </button>
        <button class="btn btn-light rounded-pill fw-bold" @click="exportExcel">
          <i class="bi bi-file-earmark-spreadsheet text-success me-1"></i>Excel
        </button>
      </div>
    </div>

    <div class="adm-stats">
      <div class="adm-stat">
        <div class="adm-stat-ico bg-danger-subtle text-danger"><i class="bi bi-exclamation-circle"></i></div>
        <div class="min-w-0">
          <div class="adm-stat-label">Остаток долга</div>
          <div class="adm-stat-value text-danger">{{ formatPrice(debtTotals.remaining) }}</div>
        </div>
      </div>
      <div class="adm-stat">
        <div class="adm-stat-ico bg-success-subtle text-success"><i class="bi bi-check2-circle"></i></div>
        <div class="min-w-0">
          <div class="adm-stat-label">Оплачено</div>
          <div class="adm-stat-value text-success">{{ formatPrice(debtTotals.paid) }}</div>
        </div>
      </div>
      <div class="adm-stat">
        <div class="adm-stat-ico bg-primary-subtle text-primary"><i class="bi bi-people"></i></div>
        <div class="min-w-0">
          <div class="adm-stat-label">Клиентов</div>
          <div class="adm-stat-value">{{ groupedDebts.length }}</div>
        </div>
      </div>
      <div class="adm-stat">
        <div class="adm-stat-ico bg-warning-subtle text-warning"><i class="bi bi-receipt"></i></div>
        <div class="min-w-0">
          <div class="adm-stat-label">Записей</div>
          <div class="adm-stat-value">{{ debts.data.length }}</div>
        </div>
      </div>
    </div>

    <div class="card border-0 shadow-sm rounded-4 mb-3 p-3">
      <div class="adm-filters">
        <div class="adm-filter-full adm-filter-wide">
          <label class="form-label">Поиск</label>
          <div class="input-group">
            <span class="input-group-text bg-white border-end-0">
              <i class="bi bi-search text-muted"></i>
            </span>
            <input
              v-model="filters.search"
              type="text"
              class="form-control border-start-0 ps-0"
              placeholder="Имя или телефон клиента..."
            />
          </div>
        </div>
        <div class="adm-filter-full">
          <label class="form-label">Статус</label>
          <select v-model="filters.status" class="form-select rounded-3" @change="fetchDebts">
            <option value="active">Только должники</option>
            <option value="partial">Частично погашенные</option>
            <option value="paid">Оплаченные</option>
            <option value="cancelled">Отменённые</option>
            <option value="all">Все статусы</option>
          </select>
        </div>
        <div class="d-flex align-items-center gap-2 adm-filter-full">
          <div class="form-check form-switch mb-0 me-auto">
            <input v-model="isGrouped" class="form-check-input" type="checkbox" id="groupToggle" />
            <label class="form-check-label small fw-bold" for="groupToggle">По клиентам</label>
          </div>
          <button class="adm-ico primary" title="Обновить" style="width: 38px; height: 38px;" @click="fetchDebts">
            <i class="bi bi-arrow-clockwise"></i>
          </button>
        </div>
      </div>
    </div>

    <div class="card border-0 shadow-sm rounded-4 overflow-hidden">
      <div v-if="debts.data.length === 0" class="adm-empty">
        <i class="bi bi-emoji-smile fs-1 d-block mb-2 opacity-50"></i>
        Записей не найдено
      </div>

      <!-- ── Телефон: карточки ── -->
      <div v-else class="adm-mlist d-md-none">
        <template v-if="isGrouped">
          <div v-for="group in groupedDebts" :key="group.id" class="debt-group-m">
            <div class="adm-mcard clickable" @click="toggleGroup(group.id)">
              <div class="adm-mline">
                <span class="adm-mtitle">
                  <i class="bi bi-person-circle text-primary me-1"></i>{{ group.user?.name || "Гость" }}
                </span>
                <span class="adm-mval text-danger">{{ formatPrice(group.total_remaining) }}</span>
              </div>
              <div class="adm-mline">
                <span class="adm-msub">
                  {{ group.user?.phone || "Нет телефона" }} · {{ group.debts.length }} {{ pluralOrders(group.debts.length) }}
                  · оплачено {{ formatPrice(group.total_paid) }}
                </span>
                <i class="bi bi-chevron-down accordion-arrow" :class="{ 'is-expanded': expandedGroups.has(group.id) }"></i>
              </div>
            </div>
            <div v-if="expandedGroups.has(group.id)" class="debt-group-children">
              <div v-for="debt in group.debts" :key="debt.id" class="adm-mcard">
                <div class="adm-mline">
                  <span class="adm-mtitle">Заказ #{{ debt.order_id }}</span>
                  <span :class="getStatusBadge(debt.status)">{{ getStatusText(debt.status) }}</span>
                </div>
                <div class="adm-mline">
                  <span class="adm-msub">
                    Всего {{ formatPrice(debt.total_amount) }} · оплачено {{ formatPrice(debt.paid_amount) }}
                  </span>
                  <span class="adm-mval text-danger small">{{ formatPrice(debt.remaining_amount) }}</span>
                </div>
                <div class="adm-mline">
                  <button class="btn btn-link btn-sm p-0 text-decoration-none" @click="toggleOrderDetails(debt.id)">
                    <i class="bi" :class="expandedOrders.has(debt.id) ? 'bi-eye-slash' : 'bi-eye'"></i>
                    {{ expandedOrders.has(debt.id) ? "Скрыть состав" : "Состав заказа" }}
                  </button>
                  <div class="adm-mactions">
                    <button v-if="debt.status === 'paid'" class="adm-ico danger" title="Удалить" @click="handleDeleteDebt(debt.id)">
                      <i class="bi bi-trash"></i>
                    </button>
                    <button
                      class="btn btn-sm rounded-pill px-3"
                      :class="debt.status === 'paid' ? 'btn-outline-primary' : 'btn-success'"
                      @click="openPaymentModal(debt)"
                    >
                      <i class="bi" :class="debt.status === 'paid' ? 'bi-clock-history' : 'bi-wallet2'"></i>
                      {{ debt.status === "paid" ? "История" : "Оплатить" }}
                    </button>
                  </div>
                </div>
                <div v-if="expandedOrders.has(debt.id)" class="order-items-m">
                  <div v-for="item in debt.order?.items" :key="item.id" class="adm-mline py-1">
                    <span class="adm-msub text-dark">
                      {{ item.product_name || item.product?.name || "Товар удалён" }}
                      <span class="text-muted">× {{ item.quantity }}</span>
                    </span>
                    <span class="small fw-bold text-nowrap">{{ formatPrice(item.price * item.quantity) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>
        <template v-else>
          <div v-for="debt in debts.data" :key="debt.id" class="adm-mcard">
            <div class="adm-mline">
              <NuxtLink :to="`/admin/users/${debt.user_id}`" class="adm-mtitle text-decoration-none">
                {{ debt.user?.name || "Гость" }}
              </NuxtLink>
              <span class="adm-mval text-danger">{{ formatPrice(debt.remaining_amount) }}</span>
            </div>
            <div class="adm-mline">
              <span class="adm-msub">
                Заказ #{{ debt.order_id }} · всего {{ formatPrice(debt.total_amount) }} · срок {{ formatDate(debt.due_date) }}
              </span>
              <span :class="getStatusBadge(debt.status)">{{ getStatusText(debt.status) }}</span>
            </div>
            <div class="adm-mline justify-content-end">
              <div class="adm-mactions">
                <button v-if="debt.status === 'paid'" class="adm-ico danger" title="Удалить" @click="handleDeleteDebt(debt.id)">
                  <i class="bi bi-trash"></i>
                </button>
                <button
                  class="btn btn-sm rounded-pill px-3"
                  :class="debt.status === 'paid' ? 'btn-outline-primary' : 'btn-success'"
                  @click="openPaymentModal(debt)"
                >
                  <i class="bi" :class="debt.status === 'paid' ? 'bi-clock-history' : 'bi-wallet2'"></i>
                  {{ debt.status === "paid" ? "История" : "Оплатить" }}
                </button>
              </div>
            </div>
          </div>
        </template>
      </div>

      <!-- ── Планшет и десктоп: плотная таблица ── -->
      <div
        v-if="debts.data.length"
        class="adm-table-wrap d-none d-md-block"
        style="max-height: calc(100vh - 400px); min-height: 260px;"
      >
        <table class="adm-table">
          <thead>
            <tr>
              <th>Клиент</th>
              <th>Заказ</th>
              <th class="text-end">Всего</th>
              <th class="text-end">Оплачено</th>
              <th class="text-end text-danger">Остаток</th>
              <th>Статус</th>
              <th>Срок</th>
              <th class="text-end">Действия</th>
            </tr>
          </thead>
          <tbody>
            <template v-if="isGrouped">
              <template v-for="group in groupedDebts" :key="group.id">
                <tr class="group-header" @click="toggleGroup(group.id)">
                  <td colspan="2">
                    <div class="d-flex align-items-center gap-2 min-w-0">
                      <i class="bi bi-chevron-right accordion-arrow" :class="{ 'is-expanded-r': expandedGroups.has(group.id) }"></i>
                      <i class="bi bi-person-circle text-primary"></i>
                      <span class="fw-bold text-truncate">{{ group.user?.name || "Гость" }}</span>
                      <span class="small text-muted text-nowrap">{{ group.user?.phone || "" }}</span>
                    </div>
                  </td>
                  <td class="text-end adm-nowrap fw-bold">{{ formatPrice(group.total_amount) }}</td>
                  <td class="text-end adm-nowrap text-success">{{ formatPrice(group.total_paid) }}</td>
                  <td class="text-end adm-nowrap text-danger fw-bold">{{ formatPrice(group.total_remaining) }}</td>
                  <td colspan="3">
                    <span class="badge bg-light text-dark border rounded-pill">
                      {{ group.debts.length }} {{ pluralOrders(group.debts.length) }}
                    </span>
                  </td>
                </tr>
                <template v-if="expandedGroups.has(group.id)">
                  <template v-for="debt in group.debts" :key="debt.id">
                    <tr class="child-row">
                      <td class="ps-4">
                        <button class="btn btn-link btn-sm p-0 text-decoration-none" @click="toggleOrderDetails(debt.id)">
                          <i class="bi" :class="expandedOrders.has(debt.id) ? 'bi-eye-slash' : 'bi-eye'"></i>
                          {{ expandedOrders.has(debt.id) ? "Скрыть" : "Состав" }}
                        </button>
                      </td>
                      <td class="adm-nowrap text-muted">#{{ debt.order_id }}</td>
                      <td class="text-end adm-nowrap">{{ formatPrice(debt.total_amount) }}</td>
                      <td class="text-end adm-nowrap text-success">{{ formatPrice(debt.paid_amount) }}</td>
                      <td class="text-end adm-nowrap text-danger fw-bold">{{ formatPrice(debt.remaining_amount) }}</td>
                      <td class="adm-nowrap"><span :class="getStatusBadge(debt.status)">{{ getStatusText(debt.status) }}</span></td>
                      <td class="adm-nowrap text-muted small">{{ formatDate(debt.due_date) }}</td>
                      <td class="adm-nowrap text-end">
                        <div class="d-inline-flex gap-1">
                          <button v-if="debt.status === 'paid'" class="adm-ico danger" title="Удалить" @click="handleDeleteDebt(debt.id)">
                            <i class="bi bi-trash"></i>
                          </button>
                          <button
                            class="btn btn-sm rounded-pill px-2 py-0"
                            :class="debt.status === 'paid' ? 'btn-outline-primary' : 'btn-success'"
                            @click="openPaymentModal(debt)"
                          >
                            <i class="bi" :class="debt.status === 'paid' ? 'bi-clock-history' : 'bi-wallet2'"></i>
                            {{ debt.status === "paid" ? "История" : "Оплатить" }}
                          </button>
                        </div>
                      </td>
                    </tr>
                    <tr v-if="expandedOrders.has(debt.id)" class="items-details-row">
                      <td colspan="8" class="p-0">
                        <div class="order-items-box">
                          <div class="fw-bold mb-1 small text-uppercase text-muted">Состав заказа #{{ debt.order_id }}</div>
                          <table class="table table-sm table-borderless mb-0 small">
                            <tbody>
                              <tr v-for="item in debt.order?.items" :key="item.id">
                                <td>
                                  <span class="fw-bold">{{ item.product_name || item.product?.name || "Товар удалён" }}</span>
                                  <span class="text-muted ms-2">{{ item.product_sku || item.product?.sku || "" }}</span>
                                </td>
                                <td class="text-center text-nowrap">{{ item.quantity }}</td>
                                <td class="text-end text-nowrap">{{ formatPrice(item.price) }}</td>
                                <td class="text-end text-nowrap fw-bold">{{ formatPrice(item.price * item.quantity) }}</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </td>
                    </tr>
                  </template>
                </template>
              </template>
            </template>

            <template v-else>
              <tr v-for="debt in debts.data" :key="debt.id">
                <td class="adm-clip">
                  <NuxtLink :to="`/admin/users/${debt.user_id}`" class="text-decoration-none text-dark">
                    <span class="fw-bold">{{ debt.user?.name || "Гость" }}</span>
                    <span class="small text-muted ms-2">{{ debt.user?.phone || debt.user?.email }}</span>
                  </NuxtLink>
                </td>
                <td class="adm-nowrap text-muted">#{{ debt.order_id }}</td>
                <td class="text-end adm-nowrap fw-bold">{{ formatPrice(debt.total_amount) }}</td>
                <td class="text-end adm-nowrap text-success">{{ formatPrice(debt.paid_amount) }}</td>
                <td class="text-end adm-nowrap text-danger fw-bold">{{ formatPrice(debt.remaining_amount) }}</td>
                <td class="adm-nowrap"><span :class="getStatusBadge(debt.status)">{{ getStatusText(debt.status) }}</span></td>
                <td class="adm-nowrap text-muted small">{{ formatDate(debt.due_date) }}</td>
                <td class="adm-nowrap text-end">
                  <div class="d-inline-flex gap-1">
                    <button v-if="debt.status === 'paid'" class="adm-ico danger" title="Удалить" @click="handleDeleteDebt(debt.id)">
                      <i class="bi bi-trash"></i>
                    </button>
                    <button
                      class="btn btn-sm rounded-pill px-2 py-0"
                      :class="debt.status === 'paid' ? 'btn-outline-primary' : 'btn-success'"
                      @click="openPaymentModal(debt)"
                    >
                      <i class="bi" :class="debt.status === 'paid' ? 'bi-clock-history' : 'bi-wallet2'"></i>
                      {{ debt.status === "paid" ? "История" : "Оплатить" }}
                    </button>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      
      <div v-if="debts.last_page > 1" class="p-3 d-flex justify-content-end">
        <nav>
          <ul class="pagination mb-0">
            <li
              class="page-item"
              :class="{ disabled: debts.current_page === 1 }"
            >
              <button
                class="page-link"
                @click="changePage(debts.current_page - 1)"
              >
                Назад
              </button>
            </li>
            <li class="page-item active">
              <span class="page-link">{{ debts.current_page }}</span>
            </li>
            <li
              class="page-item"
              :class="{ disabled: debts.current_page === debts.last_page }"
            >
              <button
                class="page-link"
                @click="changePage(debts.current_page + 1)"
              >
                Вперед
              </button>
            </li>
          </ul>
        </nav>
      </div>
    </div>

    
    <UiBaseModal
      :show="paymentModal.isOpen"
      title="История и оплата долга"
      @close="closePaymentModal"
    >
      <div v-if="paymentModal.debt">
        <div class="row g-3">
          <div class="col-md-6">
            <label class="form-label text-muted small mb-0">Клиент</label>
            <div class="fw-bold">{{ paymentModal.debt.user?.name }}</div>
            <div class="small text-muted">
              Заказ #{{ paymentModal.debt.order_id }}
            </div>
          </div>
          <div class="col-md-6">
            <label class="form-label text-muted small mb-0"
              >Остаток долга</label
            >
            <div class="fs-5 fw-bold text-danger">
              {{ formatPrice(paymentModal.debt.remaining_amount) }}
            </div>
          </div>
        </div>

        <hr />

        <!-- Ожидание оплаты по QR -->
        <div v-if="debtQr" class="debt-qr-panel text-center p-3 mb-3 rounded-4">
          <div class="small text-muted mb-1">Покажите QR покупателю</div>
          <div class="fs-4 fw-bold mb-2">{{ formatPrice(debtQr.amount) }}</div>
          <img
            v-if="debtQrImage"
            :src="debtQrImage"
            alt="QR-код для оплаты долга"
            width="240"
            height="240"
            class="rounded-3 bg-white p-2 border"
          />
          <div v-else class="py-5">
            <span class="spinner-border text-primary"></span>
          </div>
          <div class="d-flex align-items-center justify-content-center gap-2 small mt-2">
            <span class="spinner-grow spinner-grow-sm text-primary"></span>
            <span v-if="debtQrSecondsLeft > 0"
              >Ждём оплату · осталось {{ debtQrTimeLeft }}</span
            >
            <span v-else class="text-danger">Время QR истекло</span>
          </div>
          <div class="d-flex gap-2 justify-content-center mt-3">
            <button
              type="button"
              class="btn btn-outline-primary btn-sm rounded-pill px-3"
              :disabled="isUpdating"
              @click="pollDebtQr(true)"
            >
              <i class="bi bi-arrow-repeat me-1"></i>Проверить оплату
            </button>
            <button
              type="button"
              class="btn btn-light btn-sm rounded-pill px-3"
              :disabled="isUpdating"
              @click="cancelPendingDebtQr"
            >
              Отменить QR
            </button>
          </div>
        </div>

        <div v-else class="mb-3">
          <label class="form-label fw-bold small">Принять оплату</label>
          <div
            class="btn-group w-100 mb-2"
            role="radiogroup"
            aria-label="Способ оплаты"
          >
            <input
              id="debt-pay-cash"
              v-model="paymentModal.method"
              type="radio"
              class="btn-check"
              value="cash"
            />
            <label class="btn btn-outline-success" for="debt-pay-cash">
              <i class="bi bi-cash-stack me-1"></i>Наличные
            </label>
            <input
              id="debt-pay-qr"
              v-model="paymentModal.method"
              type="radio"
              class="btn-check"
              value="qr"
              :disabled="!paymentModal.debt?.order_id"
            />
            <label class="btn btn-outline-primary" for="debt-pay-qr">
              <i class="bi bi-qr-code me-1"></i>Безнал (QR)
            </label>
          </div>
          <div class="input-group">
            <input
              type="number"
              v-model.number="paymentModal.amount"
              class="form-control"
              :max="paymentModal.maxAmount"
              min="0"
              placeholder="Сумма"
              @keyup.enter="submitPayment"
            />
            <span class="input-group-text">сом</span>
            <button
              class="btn"
              :class="
                paymentModal.method === 'qr' ? 'btn-primary' : 'btn-success'
              "
              :disabled="isUpdating || paymentModal.amount <= 0"
              @click="submitPayment"
            >
              <span
                v-if="isUpdating"
                class="spinner-border spinner-border-sm"
              ></span>
              <template v-else>{{
                paymentModal.method === "qr" ? "Сгенерировать QR" : "Принять"
              }}</template>
            </button>
          </div>
          <div
            v-if="paymentModal.method === 'qr'"
            class="form-text"
          >
            Выплата запишется в долг после подтверждения банка.
          </div>
        </div>

        <div
          v-if="
            paymentModal.debt?.payments?.length ||
            firstInstallment(paymentModal.debt) > 0
          "
          class="mt-4 pt-3 border-top"
        >
          <h6 class="fw-bold mb-2 small text-muted text-uppercase">
            История выплат
          </h6>
          <div
            class="list-group list-group-flush border rounded-3 overflow-hidden"
          >
            <div
              v-if="firstInstallment(paymentModal.debt) > 0"
              class="list-group-item py-2 bg-light-subtle"
            >
              <div class="fw-bold small">
                {{ formatPrice(firstInstallment(paymentModal.debt)) }}
                <span class="badge bg-primary-subtle text-primary ms-1"
                  >Первый взнос</span
                >
              </div>
              <div class="text-muted" style="font-size: 0.75rem">
                {{ formatDateTime(paymentModal.debt.created_at) }} •
                {{ firstInstallmentMethod(paymentModal.debt) }}
              </div>
            </div>
            <div
              v-for="pay in paymentModal.debt.payments"
              :key="pay.id"
              class="list-group-item d-flex justify-content-between align-items-center py-2 bg-light-subtle"
            >
              <div>
                <div class="fw-bold small">{{ formatPrice(pay.amount) }}</div>
                <div class="text-muted" style="font-size: 0.75rem">
                  {{ formatDateTime(pay.created_at) }} •
                  {{ translatePaymentMethod(pay.payment_method) }}
                </div>
              </div>
              <!-- QR-оплату подтвердил банк — её не удаляют -->
              <button aria-label="Удалить"
                v-if="pay.payment_method !== 'qr'"
                class="btn btn-sm text-danger p-0"
                @click="removePayment(pay.id)"
                :disabled="isUpdating"
              >
                <i class="bi bi-trash"></i>
              </button>
            </div>
          </div>
        </div>
      </div>
    </UiBaseModal>

    
    <UiBaseModal
      :show="detailsModal.isOpen"
      title="Детали заказа"
      @close="detailsModal.isOpen = false"
    >
      <div v-if="detailsModal.order">
        <div class="mb-3 d-flex justify-content-between align-items-center">
          <span class="badge bg-primary rounded-pill"
            >Заказ #{{ detailsModal.order.id }}</span
          >
          <span class="text-muted small">{{
            formatDate(detailsModal.order.created_at)
          }}</span>
        </div>
        <div class="table-responsive">
          <table class="table table-sm table-borderless">
            <thead class="bg-light">
              <tr class="small text-muted text-uppercase">
                <th>Товар</th>
                <th class="text-center">Кол-во</th>
                <th class="text-end">Цена</th>
                <th class="text-end">Итого</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in detailsModal.order.items"
                :key="item.id"
                class="border-bottom-dashed"
              >
                <td>
                  <div class="fw-bold small">
                    {{ item.product_name || item.product?.name || "Товар удален" }}
                  </div>
                  <div class="text-muted" style="font-size: 0.75rem">
                    SKU: {{ item.product_sku || item.product?.sku || "N/A" }}
                  </div>
                </td>
                <td class="text-center small">{{ item.quantity }}</td>
                <td class="text-end small">{{ formatPrice(item.price) }}</td>
                <td class="text-end fw-bold small">
                  {{ formatPrice(item.price * item.quantity) }}
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td colspan="3" class="text-end text-muted small pt-3">
                  Подытог:
                </td>
                <td class="text-end small pt-3">
                  {{ formatPrice(detailsModal.order.subtotal) }}
                </td>
              </tr>
              <tr v-if="parseFloat(detailsModal.order.discount) > 0">
                <td colspan="3" class="text-end text-muted small">Скидка:</td>
                <td class="text-end text-danger small">
                  -{{ formatPrice(detailsModal.order.discount) }}
                </td>
              </tr>
              <tr>
                <td colspan="3" class="text-end fw-bold border-top">
                  Итого к оплате:
                </td>
                <td class="text-end fw-bold text-primary border-top">
                  {{ formatPrice(detailsModal.order.total) }}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      <template #footer>
        <button
          class="btn btn-primary rounded-pill px-4"
          @click="detailsModal.isOpen = false"
        >
          Закрыть
        </button>
      </template>
    </UiBaseModal>
  </div>
</template>

<style scoped>
.debt-qr-panel {
  background: var(--bs-primary-bg-subtle);
}

.glass-header {
  background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
}
.group-header {
  background-color: #f8fafc;
  border-bottom: 2px solid #e2e8f0;
  transition: background-color 0.2s;
}
.group-header:hover {
  background-color: #f1f5f9;
}
.client-group-icon {
  width: 40px;
  height: 40px;
  background: white;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.05);
}
.child-row {
  border-left: 4px solid #3b82f6;
  background-color: #fff !important;
}
.child-row:hover {
  background-color: #f1f5f9 !important;
}
.fw-black {
  font-weight: 900;
}
.accordion-arrow {
  display: inline-block;
  transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  color: #64748b;
  font-size: 1.125rem;
  vertical-align: middle;
}
.accordion-arrow.is-expanded {
  transform: rotate(180deg);
  color: #3b82f6;
}
.border-bottom-dashed {
  border-bottom: 1px dashed #e2e8f0;
}
.bg-light-subtle {
  background-color: #fcfcfc;
}
.tiny {
  font-size: 0.75rem;
}
.items-details-row {
  background-color: #f8fafc !important;
}
.group-header {
  cursor: pointer;
}
.group-header > td {
  background: #f8fafc;
}
.child-row > td:first-child {
  box-shadow: inset 3px 0 0 #3b82f6;
}
.accordion-arrow.is-expanded-r {
  transform: rotate(90deg);
  color: #3b82f6;
}
.order-items-box {
  margin: 0.4rem 0.75rem 0.6rem 2rem;
  padding: 0.6rem 0.8rem;
  background: #fff;
  border-left: 3px solid #3b82f6;
  border-radius: 0.5rem;
}
.debt-group-m {
  border-bottom: 1px solid #e2e8f0;
}
.debt-group-m > .adm-mcard {
  background: #f8fafc;
  border-bottom: 0;
}
.debt-group-children .adm-mcard {
  padding-left: 1.25rem;
  border-left: 3px solid #3b82f6;
  border-top: 1px solid #eef2f7;
  border-bottom: 0;
}
.order-items-m {
  background: #f8fafc;
  border-radius: 0.5rem;
  padding: 0.25rem 0.6rem;
}
.min-w-0 {
  min-width: 0;
}
.debts-page .adm-head {
  margin-bottom: 1rem;
}
</style>
