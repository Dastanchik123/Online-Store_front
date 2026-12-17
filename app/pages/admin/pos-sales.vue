<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "pos",
});

const authStore = useAuthStore();
const uiStore = useUiStore();
const { getOrders, setOrderCustomer } = useOrders();
const { getPosSummary, getStaff, getSaleStatus, searchUsers } = usePos();
const { roleLabel } = useRoleLabels();
const checkingId = ref<number | null>(null);

const orders = ref<any>({
  data: [],
  current_page: 1,
  last_page: 1,
  total: 0,
});
const summary = ref<any>({
  cash_total: 0,
  qr_total: 0,
  total: 0,
  sales_count: 0,
});
const staffList = ref<any[]>([]);
const isLoading = ref(false);
const selectedOrder = ref<any>(null);
const showModal = ref(false);

const filters = ref({
  source: "pos",
  date_from: new Date().toLocaleDateString("en-CA"),
  date_to: new Date().toLocaleDateString("en-CA"),
  staff_id: "",
  search: "",
  per_page: 15,
  page: 1,
});

// Границы дня переводим в UTC по часовому поясу браузера — бэкенд
// сравнивает created_at с этой меткой как есть (без whereDate), поэтому
// без 23:59:59.999 на конце дня date_to отсекает почти все чеки за день
const toUtcDayBoundary = (dateStr: string, endOfDay: boolean) => {
  if (!dateStr) return undefined;
  const time = endOfDay ? "23:59:59.999" : "00:00:00.000";
  return new Date(`${dateStr}T${time}`).toISOString();
};

const fetchPosSales = async () => {
  isLoading.value = true;
  try {
    const [ordersData, summaryData]: [any, any] = await Promise.all([
      getOrders({
        ...filters.value,
        search: filters.value.search.trim() || undefined,
        date_from: toUtcDayBoundary(filters.value.date_from, false),
        date_to: toUtcDayBoundary(filters.value.date_to, true),
        with_items: 1,
      } as any),
      getPosSummary(filters.value.staff_id),
    ]);
    orders.value = ordersData;
    summary.value = summaryData;
  } catch (error) {
    console.error(error);
    uiStore.error("Ошибка при загрузке данных");
  } finally {
    isLoading.value = false;
  }
};

const fetchStaff = async () => {
  try {
    const data: any = await getStaff();
    staffList.value = data;
  } catch (error) {
    console.error("Staff fetch error:", error);
  }
};

// Каждая строка таблицы — одна проданная позиция. Один и тот же товар
// может встречаться много раз (в разных накладных); по двойному клику
// открывается накладная, к которой относится строка.
const itemRows = computed(() => {
  const rows: any[] = [];
  orders.value.data.forEach((order: any, orderIndex: number) => {
    const items = order.items?.length ? order.items : [null];
    items.forEach((item: any, idx: number) => {
      rows.push({
        key: `${order.id}-${item?.id ?? idx}`,
        order,
        item,
        isFirstOfOrder: idx === 0,
        groupOdd: orderIndex % 2 === 1,
      });
    });
  });
  return rows;
});

const itemsCount = computed(() =>
  itemRows.value.filter((r) => r.item).length,
);

const formatQty = (item: any) => {
  const q = parseFloat(item.quantity);
  const qty = Number.isInteger(q) ? q : q.toLocaleString("ru-RU");
  return item.unit ? `${qty} ${item.unit}` : `${qty}`;
};

const highlightedItemId = ref<number | null>(null);

// Смена клиента в накладной: деньги и склад не меняются, только «кто купил»
const canEditCustomer = computed(
  () =>
    authStore.hasPermission("orders.edit") &&
    selectedOrder.value?.channel === "pos" &&
    !selectedOrder.value?.is_debt &&
    !selectedOrder.value?.debt,
);
const editingCustomer = ref(false);
const customerQuery = ref("");
const customerResults = ref<any[]>([]);
const savingCustomer = ref(false);
let customerTimer: ReturnType<typeof setTimeout> | null = null;

const startEditCustomer = () => {
  customerQuery.value = "";
  customerResults.value = [];
  editingCustomer.value = true;
};

watch(customerQuery, (q) => {
  if (customerTimer) clearTimeout(customerTimer);
  const text = q.trim();
  if (text.length < 2) {
    customerResults.value = [];
    return;
  }
  customerTimer = setTimeout(async () => {
    const res: any = await searchUsers(text);
    // Ответ мог устареть, пока кассир печатал дальше
    if (customerQuery.value.trim() === text) {
      customerResults.value = res?.data ?? [];
    }
  }, 300);
});

const applyCustomer = async (customer: any | null) => {
  if (!selectedOrder.value || savingCustomer.value) return;
  savingCustomer.value = true;
  try {
    const updated: any = await setOrderCustomer(selectedOrder.value.id, customer?.id ?? null);
    selectedOrder.value.user = updated.user ?? null;
    selectedOrder.value.user_id = updated.user_id ?? null;
    const inList = orders.value.data.find((o: any) => o.id === selectedOrder.value.id);
    if (inList) {
      inList.user = selectedOrder.value.user;
      inList.user_id = selectedOrder.value.user_id;
    }
    editingCustomer.value = false;
    uiStore.success(customer ? `Клиент: ${customer.name}` : "Клиент убран, продажа на гостя");
  } catch (e: any) {
    uiStore.error(e?.data?.message || "Не удалось изменить клиента");
  } finally {
    savingCustomer.value = false;
  }
};

const openDetails = (order: any, item: any = null) => {
  editingCustomer.value = false;
  highlightedItemId.value = item?.id ?? null;
  selectedOrder.value = order;
  showModal.value = true;
};

// Короткая дата для таблицы и карточек: 06.12, 15:27
const formatShort = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

const formatPrice = (price: any) => {
  return parseFloat(price).toLocaleString("ru-RU") + " сом";
};

const changePage = (page: number) => {
  if (page < 1 || page > orders.value.last_page) return;
  filters.value.page = page;
  fetchPosSales();
};

const getStatusBadgeClass = (status: any) => {
  switch (status) {
    case "paid":
      return "bg-success-subtle text-success";
    case "pending":
      return "bg-warning-subtle text-warning";
    default:
      return "bg-light text-dark";
  }
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Наличные",
  qr: "QR GoPay",
  mixed: "Смешанная",
  bank: "Безнал",
  mbank: "Безнал",
};
const paymentMethodLabel = (method: any) =>
  PAYMENT_METHOD_LABELS[method] || method || "—";

// QR-часть ещё не подтверждена банком (вебхук мог не дойти)
const isQrPending = (sale: any) =>
  sale?.payment_status === "pending" && ["qr", "mixed"].includes(sale?.payment_method);

// Продажа в долг с остатком: сколько уже внесено (с учётом погашений) и сколько нет
const debtInfo = (sale: any) => {
  const remaining = parseFloat(sale?.debt?.remaining_amount ?? 0);
  if (sale?.status === "cancelled" || !(remaining > 0)) return null;
  return {
    paid: parseFloat(sale.debt.paid_amount),
    remaining,
    due: sale.debt.due_date
      ? new Date(sale.debt.due_date).toLocaleDateString("ru-RU")
      : null,
  };
};

const paymentStatusLabel = (sale: any) => {
  if (sale.status === "cancelled") return "Отменён";
  if (sale.payment_status === "paid") return "Оплачено";
  if (isQrPending(sale)) return "Ожидает QR";
  const debt = debtInfo(sale);
  if (debt) return debt.paid > 0 ? "Частично" : "Долг";
  if (sale.is_debt) return "Долг";
  return "Не оплачен";
};

// Спросить банк напрямую: если оплата прошла, продажа проводится
const checkQrSale = async (sale: any) => {
  checkingId.value = sale.id;
  try {
    const updated: any = await getSaleStatus(sale.id, true);
    if (updated?.payment_status === "paid") {
      uiStore.success(`Чек #${sale.order_number} оплачен по QR`);
    } else {
      uiStore.info(`Чек #${sale.order_number}: оплата по QR пока не поступила`);
    }
    await fetchPosSales();
    if (selectedOrder.value?.id === sale.id) {
      selectedOrder.value =
        orders.value.data.find((o: any) => o.id === sale.id) ?? selectedOrder.value;
    }
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось проверить оплату"));
  } finally {
    checkingId.value = null;
  }
};

// Сенсорный экран (планшет, телефон): двойного клика нет — строка
// открывается одним касанием. Мышь — по-прежнему двойным кликом.
const isTouch = ref(false);

// Высота блока с таблицей — ровно до низа экрана (от его верхней границы),
// чтобы не было второй прокрутки страницы. На телефоне (<768) не задаём:
// там карточки и страница листается целиком.
const salesBox = ref<HTMLElement | null>(null);
const boxHeight = ref<number | null>(null);
const updateBoxHeight = () => {
  const el = salesBox.value;
  if (!el || window.innerWidth < 768) {
    boxHeight.value = null;
    return;
  }
  const scroller = el.closest(".content") as HTMLElement | null;
  const top = el.getBoundingClientRect().top + (scroller?.scrollTop || 0);
  // 24px — нижний отступ страницы (p-4)
  boxHeight.value = Math.max(380, window.innerHeight - top - 24);
};
const boxStyle = computed(() =>
  boxHeight.value ? { height: `${boxHeight.value}px` } : undefined,
);
let boxObserver: ResizeObserver | null = null;
// После смены ширины разметка (меню, шапка) перестраивается не сразу —
// мерить на следующем кадре
const scheduleBoxHeight = () => requestAnimationFrame(updateBoxHeight);

onBeforeUnmount(() => {
  window.removeEventListener("resize", scheduleBoxHeight);
  boxObserver?.disconnect();
});

onMounted(() => {
  isTouch.value = window.matchMedia("(pointer: coarse)").matches;
  window.addEventListener("resize", scheduleBoxHeight);
  // шапка страницы и плитки могут поменять высоту (перенос строк)
  if (typeof ResizeObserver !== "undefined") {
    boxObserver = new ResizeObserver(scheduleBoxHeight);
    // шапка страницы и плитки над таблицей
    const page = salesBox.value?.parentElement;
    Array.from(page?.children || [])
      .filter((child) => child !== salesBox.value)
      .forEach((child) => boxObserver!.observe(child));
  }
  nextTick(updateBoxHeight);
  fetchPosSales();
  fetchStaff();
});

// Поиск по клиенту (имя или телефон), номеру накладной — с задержкой, чтобы не слать запрос на каждую букву
let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(
  () => filters.value.search,
  () => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      filters.value.page = 1;
      fetchPosSales();
    }, 500);
  },
);

watch(
  () => filters.value.staff_id,
  () => {
    filters.value.page = 1;
    fetchPosSales();
  },
);
</script>

<template>
  <div class="pos-sales-page p-4 animate-fade-in">
    <div class="page-head mb-3 mb-lg-4">
      <div class="min-w-0">
        <h2 class="fw-bold mb-1">Оффлайн продажи (POS)</h2>
        <p class="text-muted mb-0">История и статистика продаж в магазине</p>
      </div>
      <NuxtLink
        to="/cashier/pos"
        class="btn btn-primary rounded-4 px-4 py-2 fw-bold shadow-sm new-sale-btn"
      >
        <i class="bi bi-plus-lg me-2"></i> Новая продажа
      </NuxtLink>
    </div>

    <div class="row g-2 mb-3 stats-row">
      <div class="col-6 col-md-3">
        <div
          class="card border-0 shadow-sm rounded-4 p-3 h-100 stat-card bg-white border-start border-success border-4"
        >
          <div class="d-flex align-items-center mb-1">
            <div
              class="icon-box bg-success-subtle text-success rounded-3 me-2 p-1"
            >
              <i class="bi bi-cash-stack fs-6"></i>
            </div>
            <span class="fw-bold text-muted stat-label">Наличными</span>
          </div>
          <h3 class="fw-bold mb-0 fs-5 text-success">
            {{ formatPrice(summary.cash_total) }}
          </h3>
          <small class="stat-sub text-muted">За сегодня</small>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div
          class="card border-0 shadow-sm rounded-4 p-3 h-100 stat-card bg-white border-start border-primary border-4"
        >
          <div class="d-flex align-items-center mb-1">
            <div
              class="icon-box bg-primary-subtle text-primary rounded-3 me-2 p-1"
            >
              <i class="bi bi-credit-card fs-6"></i>
            </div>
            <span class="fw-bold text-muted stat-label">QR GoPay</span>
          </div>
          <h3 class="fw-bold mb-0 fs-5 text-primary">
            {{ formatPrice(summary.qr_total) }}
          </h3>
          <small class="stat-sub text-muted">За сегодня</small>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div
          class="card border-0 shadow-sm rounded-4 p-3 h-100 stat-card bg-dark text-white shadow"
        >
          <div class="d-flex align-items-center mb-1 text-white-50">
            <div
              class="icon-box bg-white bg-opacity-25 text-white rounded-3 me-2 p-1"
            >
              <i class="bi bi-wallet2 fs-6"></i>
            </div>
            <span class="fw-bold text-white opacity-75 stat-label">Общая выручка</span>
          </div>
          <h3 class="fw-bold mb-0 fs-5 text-white">
            {{ formatPrice(summary.total) }}
          </h3>
          <small class="stat-sub opacity-50">Сумма всех оплат</small>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div class="card border-0 shadow-sm rounded-4 p-3 h-100 stat-card bg-white">
          <div class="d-flex align-items-center mb-1">
            <div class="icon-box bg-info-subtle text-info rounded-3 me-2 p-1">
              <i class="bi bi-receipt fs-6"></i>
            </div>
            <span class="fw-bold text-muted stat-label">Всего чеков</span>
          </div>
          <h3 class="fw-bold mb-0 fs-5">{{ summary.sales_count }}</h3>
          <small class="stat-sub text-muted">Кол-во операций</small>
        </div>
      </div>
    </div>

    <div
      ref="salesBox"
      class="card border-0 shadow-sm rounded-4 overflow-hidden d-flex flex-column sales-box"
      :style="boxStyle"
    >
      <div class="card-header bg-white px-3 px-lg-4 py-3 border-0 shrink-0">
        <div class="filters-head">
          <h5 class="fw-bold mb-0">История операций</h5>
          <div class="sales-filters">
              <input
                type="search"
                v-model="filters.search"
                @keyup.enter="fetchPosSales"
                class="form-control form-control-sm rounded-3 shadow-sm search-input"
                placeholder="Клиент: имя или телефон, № накладной"
                aria-label="Поиск по клиенту"
              />
              <select
                v-model="filters.staff_id"
                class="form-select form-select-sm rounded-3 shadow-sm"
                aria-label="Кассир"
              >
                <option value="">Все кассиры</option>
                <option
                  v-for="staff in staffList"
                  :key="staff.id"
                  :value="staff.id"
                >
                  {{ staff.name }} ({{ roleLabel(staff.role) }})
                </option>
              </select>
              <input
                type="date"
                v-model="filters.date_from"
                @change="fetchPosSales"
                class="form-control form-control-sm rounded-3 shadow-sm"
                aria-label="С даты"
              />
              <input
                type="date"
                v-model="filters.date_to"
                @change="fetchPosSales"
                class="form-control form-control-sm rounded-3 shadow-sm"
                aria-label="По дату"
              />
          </div>
        </div>
      </div>

      <!-- Телефон: карточка на накладную, нажатие открывает её (двойного клика на телефоне нет) -->
      <div class="d-md-none">
        <div v-if="isLoading" class="text-center py-4">
          <span class="spinner-border text-primary spinner-border-sm me-2"></span>Загрузка...
        </div>
        <div v-else-if="orders.data.length === 0" class="adm-empty">Продаж за выбранный период не найдено</div>
        <div v-else class="adm-mlist">
          <div
            v-for="order in orders.data"
            :key="order.id"
            class="adm-mcard clickable"
            :class="{ 'opacity-50': order.status === 'cancelled' }"
            role="button"
            @click="openDetails(order)"
          >
            <div class="adm-mline">
              <span class="adm-mtitle">#{{ order.order_number }}</span>
              <span class="adm-mval">{{ formatPrice(order.total) }}</span>
            </div>
            <div class="adm-mline">
              <span class="adm-msub">
                {{ formatShort(order.created_at) }}
                · {{ order.staff?.name || "Система" }}
              </span>
              <span class="badge rounded-pill" :class="getStatusBadgeClass(order.payment_status)">
                {{ paymentStatusLabel(order) }}
              </span>
            </div>
            <div class="adm-msub">
              {{ paymentMethodLabel(order.payment_method) }} ·
              {{ (order.items || []).length }} поз.:
              {{ (order.items || []).map((i: any) => i.product_name).join(", ") || "нет позиций" }}
            </div>
            <div v-if="debtInfo(order)" class="adm-msub">
              <span class="text-success">Оплачено {{ formatPrice(debtInfo(order)!.paid) }}</span>
              ·
              <span class="text-danger fw-bold">Долг {{ formatPrice(debtInfo(order)!.remaining) }}</span>
            </div>
            <div v-if="isQrPending(order)" class="adm-mbtns">
              <button
                class="btn btn-outline-warning"
                :disabled="checkingId === order.id"
                @click.stop="checkQrSale(order)"
              >
                <i class="bi bi-qr-code"></i> Проверить QR
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="table-responsive grow overflow-auto custom-scrollbar d-none d-md-block" style="background: #f8fafc;">
        <table class="table table-hover align-middle mb-0 sticky-head">
          <thead class="bg-light">
            <tr>
              <th class="ps-3 ps-lg-4">Товар</th>
              <th class="text-end">Кол-во</th>
              <th class="text-end d-none d-xl-table-cell">Цена</th>
              <th class="text-end">Сумма</th>
              <th>Накладная</th>
              <th class="d-none d-xl-table-cell">Кассир</th>
              <th>
                Дата<span class="d-xl-none"> · кассир</span>
              </th>
              <th class="pe-3 pe-lg-4">Оплата</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in itemRows"
              :key="row.key"
              class="item-row"
              :class="{
                'order-start': row.isFirstOfOrder,
                'group-odd': row.groupOdd,
                'row-cancelled': row.order.status === 'cancelled',
              }"
              :title="isTouch ? 'Нажмите — открыть накладную' : 'Двойной клик — открыть накладную'"
              @click="isTouch && openDetails(row.order, row.item)"
              @dblclick="!isTouch && openDetails(row.order, row.item)"
            >
              <td class="ps-3 ps-lg-4 col-product">
                <template v-if="row.item">
                  <div class="fw-semibold">{{ row.item.product_name }}</div>
                </template>
                <span v-else class="text-muted small">Нет позиций</span>
              </td>
              <td class="text-end small text-nowrap">
                {{ row.item ? formatQty(row.item) : "—" }}
                <div v-if="row.item" class="text-muted d-xl-none">
                  × {{ formatPrice(row.item.price) }}
                </div>
              </td>
              <td class="text-end small text-nowrap d-none d-xl-table-cell">
                {{ row.item ? formatPrice(row.item.price) : "—" }}
              </td>
              <td class="text-end fw-bold text-nowrap">
                {{ row.item ? formatPrice(row.item.total) : "—" }}
              </td>
              <td class="small text-nowrap">
                <span class="fw-bold">#{{ row.order.order_number }}</span>
                <div class="text-muted">
                  итого {{ formatPrice(row.order.total) }}
                </div>
              </td>
              <td class="small d-none d-xl-table-cell">{{ row.order.staff?.name || "Система" }}</td>
              <td class="small text-nowrap">
                {{ formatShort(row.order.created_at) }}
                <div class="text-muted d-xl-none text-truncate" style="max-width: 140px">
                  {{ row.order.staff?.name || "Система" }}
                </div>
              </td>
              <td class="pe-3 pe-lg-4">
                <div class="d-flex flex-wrap align-items-center gap-1 gap-xl-2">
                  <span class="small text-muted">{{ paymentMethodLabel(row.order.payment_method) }}</span>
                  <span
                    class="badge rounded-pill px-2 py-1"
                    :class="getStatusBadgeClass(row.order.payment_status)"
                  >
                    {{ paymentStatusLabel(row.order) }}
                  </span>
                  <button
                    v-if="row.isFirstOfOrder && isQrPending(row.order)"
                    class="btn btn-sm btn-outline-warning rounded-pill px-2 py-0 small"
                    :disabled="checkingId === row.order.id"
                    @click.stop="checkQrSale(row.order)"
                    @dblclick.stop
                  >
                    Проверить QR
                  </button>
                </div>
                <div v-if="row.isFirstOfOrder && debtInfo(row.order)" class="small text-nowrap">
                  <div class="text-success">Оплачено {{ formatPrice(debtInfo(row.order)!.paid) }}</div>
                  <div class="text-danger fw-bold">Долг {{ formatPrice(debtInfo(row.order)!.remaining) }}</div>
                </div>
              </td>
            </tr>
            <tr v-if="orders.data.length === 0 && !isLoading">
              <td colspan="8" class="text-center py-5 text-muted">
                Продаж за выбранный период не найдено
              </td>
            </tr>
            <tr v-if="isLoading">
              <td colspan="8" class="text-center py-5">
                <div
                  class="spinner-border text-primary spinner-border-sm me-2"
                ></div>
                Загрузка...
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div
        class="d-flex flex-wrap gap-2 justify-content-between align-items-center px-3 px-lg-4 py-2 border-top bg-light flex-shrink-0 sales-footer"
      >
        <span class="text-muted small">
          Позиций: {{ itemsCount }} · накладных на странице
          {{ orders.data.length }} из {{ orders.total }}
          <span class="ms-2 text-secondary d-none d-md-inline">
            <template v-if="isTouch"><i class="bi bi-hand-index"></i> нажмите на строку — открыть накладную</template>
            <template v-else><i class="bi bi-mouse"></i> двойной клик по строке — открыть накладную</template>
          </span>
        </span>
        <nav v-if="orders.last_page > 1">
          <ul class="pagination pagination-sm mb-0 shadow-sm">
            <li
              class="page-item"
              :class="{ disabled: orders.current_page === 1 }"
            >
              <button
                class="page-link border-0 rounded-start-3 px-3"
                @click="changePage(orders.current_page - 1)"
              >
                <i class="bi bi-chevron-left"></i> Назад
              </button>
            </li>
            <li class="page-item disabled">
              <span class="page-link border-0 bg-white fw-bold px-3">
                {{ orders.current_page }} / {{ orders.last_page }}
              </span>
            </li>
            <li
              class="page-item"
              :class="{ disabled: orders.current_page === orders.last_page }"
            >
              <button
                class="page-link border-0 rounded-end-3 px-3"
                @click="changePage(orders.current_page + 1)"
              >
                Вперед <i class="bi bi-chevron-right"></i>
              </button>
            </li>
          </ul>
        </nav>
      </div>
    </div>

    <div v-if="showModal" class="modal-overlay" @click.self="showModal = false">
      <div
        class="modal-content shadow-lg rounded-4 overflow-hidden animate-slide-up"
      >
        <div
          class="modal-header border-0 p-3 p-md-4 bg-light d-flex justify-content-between align-items-center"
        >
          <div>
            <h5 class="fw-bold mb-0">Накладная №{{ selectedOrder.order_number }}</h5>
            <small class="text-muted">{{
              new Date(selectedOrder.created_at).toLocaleString("ru-RU")
            }}</small>
          </div>
          <button @click="showModal = false" class="btn-close" aria-label="Закрыть"></button>
        </div>
        <div class="modal-body p-3 p-md-4">
          <div
            class="staff-info mb-4 p-3 bg-light rounded-3 d-flex justify-content-between align-items-center"
          >
            <div>
              <small class="text-muted d-block">Клиент</small>
              <NuxtLink
                v-if="selectedOrder.user?.id"
                :to="`/admin/users/${selectedOrder.user.id}`"
                class="fw-bold text-decoration-none"
                >{{ selectedOrder.user.name }}</NuxtLink
              >
              <span v-else class="fw-bold text-muted">Гость</span>
              <small v-if="selectedOrder.user?.phone" class="text-muted d-block">{{
                selectedOrder.user.phone
              }}</small>
              <button
                v-if="canEditCustomer && !editingCustomer"
                type="button"
                class="btn btn-link btn-sm p-0 mt-1 text-decoration-none"
                @click="startEditCustomer"
              >
                <i class="bi bi-pencil me-1"></i>{{ selectedOrder.user ? "Изменить клиента" : "Указать клиента" }}
              </button>
            </div>
            <div>
              <small class="text-muted d-block">Кассир</small>
              <span class="fw-bold">{{
                selectedOrder.staff?.name || "Система"
              }}</span>
            </div>
            <div class="text-end">
              <small class="text-muted d-block">Тип оплаты</small>
              <span class="badge bg-secondary rounded-pill">{{
                paymentMethodLabel(selectedOrder.payment_method)
              }}</span>
            </div>
          </div>

          <div v-if="editingCustomer" class="customer-edit mb-4 p-3 border rounded-3">
            <div class="d-flex justify-content-between align-items-center mb-2">
              <b>Кто купил</b>
              <button type="button" class="btn-close" aria-label="Отмена" @click="editingCustomer = false"></button>
            </div>
            <input
              v-model="customerQuery"
              type="search"
              class="form-control form-control-sm"
              placeholder="Имя или телефон клиента…"
              autofocus
            />
            <div class="list-group list-group-flush mt-2">
              <button
                v-for="c in customerResults"
                :key="c.id"
                type="button"
                class="list-group-item list-group-item-action d-flex justify-content-between"
                :disabled="savingCustomer"
                @click="applyCustomer(c)"
              >
                <span class="fw-semibold">{{ c.name }}</span>
                <span class="text-muted small">{{ c.phone || c.email }}</span>
              </button>
            </div>
            <button
              v-if="selectedOrder.user"
              type="button"
              class="btn btn-outline-secondary btn-sm mt-2"
              :disabled="savingCustomer"
              @click="applyCustomer(null)"
            >
              Убрать клиента (гость)
            </button>
            <small class="text-muted d-block mt-2">Меняется только запись «кто купил» — товары, деньги и склад остаются как были.</small>
          </div>

          <div
            v-if="selectedOrder.payment_method === 'mixed'"
            class="d-flex justify-content-between small px-1 mb-4"
          >
            <span class="text-muted">Наличными: <b class="text-dark">{{ formatPrice(selectedOrder.cash_received) }}</b></span>
            <span class="text-muted">QR GoPay: <b class="text-dark">{{ formatPrice(selectedOrder.transfer_received) }}</b></span>
          </div>

          <p class="fw-bold mb-3">Состав чека:</p>
          <div class="items-list mb-4">
            <div
              v-for="item in selectedOrder.items"
              :key="item.id"
              class="d-flex justify-content-between align-items-center py-2 px-2 border-bottom border-light rounded-2"
              :class="{ 'item-highlight': item.id === highlightedItemId }"
            >
              <div class="flex-grow-1">
                <div class="fw-bold small">{{ item.product_name }}</div>
                <small class="text-muted"
                  >{{ formatQty(item) }} × {{ formatPrice(item.price) }}</small
                >
              </div>
              <div class="fw-bold text-end text-nowrap ms-2">
                {{ formatPrice(item.total) }}
              </div>
            </div>
          </div>

          <div class="summary-box p-3 bg-dark text-white rounded-3">
            <div class="d-flex justify-content-between mb-1 opacity-75 small">
              <span>Сумма</span>
              <span>{{ formatPrice(selectedOrder.total) }}</span>
            </div>
            <div
              class="d-flex justify-content-between border-top border-white border-opacity-25 mt-2 pt-2 fw-bold fs-5"
            >
              <span>ИТОГО:</span>
              <span>{{ formatPrice(selectedOrder.total) }}</span>
            </div>
            <template v-if="debtInfo(selectedOrder)">
              <div class="d-flex justify-content-between border-top border-white border-opacity-25 mt-2 pt-2">
                <span>Оплачено</span>
                <span class="fw-bold">{{ formatPrice(debtInfo(selectedOrder)!.paid) }}</span>
              </div>
              <div class="d-flex justify-content-between text-warning fw-bold">
                <span>Не оплачено (долг)</span>
                <span>{{ formatPrice(debtInfo(selectedOrder)!.remaining) }}</span>
              </div>
              <div v-if="debtInfo(selectedOrder)!.due" class="d-flex justify-content-between small opacity-75">
                <span>Срок оплаты</span>
                <span>{{ debtInfo(selectedOrder)!.due }}</span>
              </div>
            </template>
          </div>
        </div>
        <div class="modal-footer border-0 p-3 p-md-4 text-center gap-2 justify-content-center sale-modal-footer">
          <button
            v-if="isQrPending(selectedOrder)"
            @click="checkQrSale(selectedOrder)"
            class="btn btn-outline-warning rounded-pill px-4"
            :disabled="checkingId === selectedOrder.id"
          >
            Проверить QR
          </button>
          <button
            @click="showModal = false"
            class="btn btn-light rounded-pill px-5"
          >
            Закрыть
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ── Раскладка по ширине ──────────────────────────────────────────
   ≥1200 (ПК): таблица из 8 колонок, высота под экран.
   992–1199 (небольшой ПК, рядом меню 260px) и 768–991 (планшет):
     цена уходит под количество, кассир — под дату, 6 колонок.
   <768 (телефон): карточки накладных, страница листается целиком. */
.page-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}
.min-w-0 {
  min-width: 0;
}
/* Высоту задаёт скрипт (updateBoxHeight); это — запасной вариант до замера */
.sales-box {
  height: calc(100vh - 230px);
  background: #f8fafc;
}
.filters-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}
.sales-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: flex-end;
}
.sales-filters .form-select {
  width: auto;
  max-width: 260px;
}
.sales-filters .form-control {
  width: 150px;
}
.sales-filters .search-input {
  width: 280px;
  max-width: 100%;
}
.stat-card h3 {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.stat-label {
  line-height: 1.2;
}
.col-product {
  min-width: 160px;
}

.pos-sales-page {
  background: #f8fafc;
  /* не 100vh: на планшете над страницей ещё шапка с меню */
  min-height: 100%;
}
.icon-box {
  width: 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.avatar-sm {
  background: #e2e8f0;
}

.sticky-head thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: #f8f9fa;
  box-shadow: inset 0 -1px 0 #dee2e6;
}

.pos-sales-page .table > :not(caption) > * > * {
  padding-top: 0.2rem;
  padding-bottom: 0.2rem;
  line-height: 1.3;
}

.item-row {
  cursor: pointer;
  user-select: none;
}
.item-row.group-odd > td {
  background: #f8fafc;
}
.item-row.order-start > td {
  border-top: 2px solid #e2e8f0;
}
.item-row.row-cancelled > td {
  opacity: 0.55;
}
.item-highlight {
  background: #eff6ff;
  box-shadow: inset 3px 0 0 #3b82f6;
}

.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(15, 23, 42, 0.6);
  backdrop-filter: blur(4px);
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  overflow-y: auto;
}
.modal-content {
  background: white;
  width: 100%;
  max-width: 650px;
  max-height: 90vh;
  display: flex;
  flex-direction: column;
}

.modal-body {
  overflow-y: auto;
}

.items-list {
  max-height: 300px;
  overflow-y: auto;
  padding-right: 5px;
}

.items-list::-webkit-scrollbar {
  width: 4px;
}
.items-list::-webkit-scrollbar-thumb {
  background: #e2e8f0;
  border-radius: 10px;
}

.animate-fade-in {
  animation: fadeIn 0.4s ease-out;
}
.animate-slide-up {
  animation: slideUp 0.3s ease-out;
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
@keyframes slideUp {
  from {
    opacity: 0;
    transform: translateY(30px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.custom-scrollbar::-webkit-scrollbar {
  width: 4px;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background: #cbd5e1;
  border-radius: 10px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}
/* Небольшой ПК и планшет */
@media (max-width: 1199.98px) {
  .stat-card {
    padding: 0.75rem !important;
  }
  .stat-label {
    font-size: 0.85rem;
  }
}
/* Планшет: под шапкой с кнопкой меню высоты меньше */
@media (max-width: 991.98px) {
  .sales-box {
    height: calc(100dvh - 120px);
  }
  .pos-sales-page h2 {
    font-size: 1.5rem;
  }
}
/* Телефон */
@media (max-width: 767.98px) {
  .pos-sales-page {
    padding: 0.75rem !important;
  }
  .pos-sales-page h2 {
    font-size: 1.3rem;
  }
  .pos-sales-page .page-head p {
    font-size: 0.875rem;
  }
  .new-sale-btn {
    width: 100%;
  }
  .sales-box {
    height: auto !important;
  }
  .stat-card {
    padding: 0.6rem 0.7rem !important;
  }
  .stat-card .icon-box {
    width: 26px;
    height: 26px;
  }
  .stat-card h3 {
    font-size: 1rem !important;
  }
  .stat-sub {
    display: none;
  }
  .filters-head h5 {
    font-size: 1rem;
  }
  /* Кассир на всю строку, даты — пополам */
  .sales-filters {
    display: grid;
    grid-template-columns: 1fr 1fr;
    width: 100%;
  }
  .sales-filters .search-input {
    grid-column: 1 / -1;
    width: 100%;
  }
  .sales-filters .form-select {
    grid-column: 1 / -1;
    max-width: none;
    width: 100%;
  }
  .sales-filters .form-control,
  .sales-filters .form-select {
    width: 100%;
    min-height: 40px;
    font-size: 0.9rem;
  }
  .sales-footer {
    justify-content: center !important;
  }
  /* Накладная — снизу на весь экран, кнопки крупные */
  .modal-overlay {
    padding: 0;
    align-items: flex-end;
  }
  .modal-content {
    max-width: none;
    max-height: 92dvh;
    border-radius: 1rem 1rem 0 0 !important;
  }
  .items-list {
    max-height: none;
  }
  .sale-modal-footer {
    padding-bottom: calc(1rem + env(safe-area-inset-bottom, 0px)) !important;
  }
  .sale-modal-footer .btn {
    flex: 1 1 0;
    min-height: 44px;
    padding-left: 1rem !important;
    padding-right: 1rem !important;
  }
}
</style>
