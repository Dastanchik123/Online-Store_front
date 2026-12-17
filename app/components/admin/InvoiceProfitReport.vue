<script setup lang="ts">
// Отчёт «Прибыль по чекам»: валовая прибыль каждого проданного чека —
// P-… касса, S-… самообслуживание, ORD-… онлайн-заказ. Цифры считает сервер
// тем же расчётом, что и «Валовую прибыль» в сводке выше.
const props = defineProps<{
  period: string | null;
  dateFrom: string;
  dateTo: string;
}>();

const { apiFetch } = useApi();
const { getOrder } = useOrders();
const uiStore = useUiStore();

const channels = [
  { value: "", label: "Все" },
  { value: "pos", label: "Касса (P)" },
  { value: "self_service", label: "Самообслуживание (S)" },
  { value: "online", label: "Онлайн" },
];
const channelLabels: Record<string, string> = {
  pos: "Касса",
  self_service: "Самообслуживание",
  online: "Онлайн",
};
const paymentLabels: Record<string, string> = {
  paid: "Оплачен",
  partial: "Частично (долг)",
  pending: "Не оплачен (долг)",
  refunded: "Возвращён",
};

const filters = ref({
  channel: "",
  search: "",
  sort: "date",
  page: 1,
});

const loading = ref(false);
const error = ref("");
const report = ref<any>(null);
const openedOrder = ref<any>(null);
const orderModalOpen = ref(false);
const openingOrderId = ref<number | null>(null);

// Состав чека — в окне заказа, только просмотр
const openOrder = async (id: number) => {
  openingOrderId.value = id;
  try {
    const data: any = await getOrder(id);
    openedOrder.value = data?.data || data;
    orderModalOpen.value = true;
  } catch (e) {
    uiStore.error(apiErrorMessage(e, "Не удалось открыть заказ"));
  } finally {
    openingOrderId.value = null;
  }
};

let requestNo = 0;
let searchTimer: ReturnType<typeof setTimeout> | undefined;

const fetchReport = async () => {
  const current = ++requestNo;
  loading.value = true;
  error.value = "";
  try {
    const params: Record<string, any> = {
      sort: filters.value.sort,
      page: filters.value.page,
      per_page: 25,
    };
    if (props.dateFrom || props.dateTo) {
      params.date_from = props.dateFrom;
      params.date_to = props.dateTo;
    } else {
      params.period = props.period || "month";
    }
    if (filters.value.channel) params.channel = filters.value.channel;
    if (filters.value.search.trim()) params.search = filters.value.search.trim();

    const data: any = await apiFetch("/analytics/invoices", { params, noCache: true });
    // Пока ждали ответ, период или фильтр уже сменили
    if (current !== requestNo) return;
    report.value = data;
  } catch (e) {
    if (current === requestNo) error.value = apiErrorMessage(e, "Не удалось загрузить отчёт по чекам");
  } finally {
    if (current === requestNo) loading.value = false;
  }
};

// Новый фильтр или период — снова с первой страницы
watch(
  () => [props.period, props.dateFrom, props.dateTo, filters.value.channel, filters.value.sort],
  () => {
    filters.value.page = 1;
    fetchReport();
  },
);
watch(
  () => filters.value.search,
  () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      filters.value.page = 1;
      fetchReport();
    }, 350);
  },
);
onBeforeUnmount(() => clearTimeout(searchTimer));

const changePage = (page: number) => {
  if (!report.value || page < 1 || page > report.value.last_page) return;
  filters.value.page = page;
  fetchReport();
};

onMounted(fetchReport);

const formatPrice = (value: any) =>
  Number(value || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " сом";

const formatDateTime = (value: string) =>
  new Date(value).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

const profitClass = (row: any) => {
  if (row.lines_without_cost > 0) return "text-warning-emphasis";
  return row.gross_profit < 0 ? "text-danger" : "text-success";
};
</script>

<template>
  <div class="card border-0 shadow-sm rounded-4 p-3 p-md-4 mb-4">
    <div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
      <div>
        <h5 class="fw-bold mb-1">Прибыль по чекам</h5>
        <p class="text-muted small mb-0">
          Валовая прибыль каждого чека: выручка после скидки и возвратов минус закупочная цена проданного
        </p>
      </div>
      <span v-if="report?.period" class="badge bg-light text-muted border">
        {{ report.period.from.split("-").reverse().join(".") }} — {{ report.period.to.split("-").reverse().join(".") }}
      </span>
    </div>

    <div class="d-flex flex-wrap gap-2 mb-3">
      <div class="btn-group btn-group-sm flex-wrap" role="group" aria-label="Канал продажи">
        <button
          v-for="c in channels"
          :key="c.value"
          type="button"
          class="btn"
          :class="filters.channel === c.value ? 'btn-primary' : 'btn-outline-secondary'"
          @click="filters.channel = c.value"
        >
          {{ c.label }}
        </button>
      </div>
      <input
        v-model="filters.search"
        type="search"
        class="form-control form-control-sm"
        style="max-width: 180px"
        placeholder="Номер: P-12, S-3…"
        aria-label="Поиск по номеру чека"
      />
      <select v-model="filters.sort" class="form-select form-select-sm" style="max-width: 200px" aria-label="Сортировка">
        <option value="date">Сначала новые</option>
        <option value="profit_desc">Самая большая прибыль</option>
        <option value="profit_asc">Самая маленькая прибыль</option>
        <option value="revenue_desc">Самая большая выручка</option>
      </select>
    </div>

    <div v-if="error" class="alert alert-danger d-flex justify-content-between align-items-center py-2 small">
      <span><i class="bi bi-exclamation-triangle me-1"></i>{{ error }}</span>
      <button type="button" class="btn btn-sm btn-outline-danger" @click="fetchReport">Повторить</button>
    </div>

    <template v-if="report">
      <div
        v-if="report.totals.without_cost > 0"
        class="alert alert-warning py-2 small mb-3"
      >
        <i class="bi bi-exclamation-triangle me-1"></i>
        В {{ report.totals.without_cost }} из {{ report.totals.orders }} чеков есть товары без закупочной цены —
        их себестоимость считается нулевой, и прибыль по ним завышена. Укажите её в
        <NuxtLink to="/admin/opening-balance" class="alert-link">«Начальных остатках»</NuxtLink> или проведите закупку —
        следующие чеки посчитаются верно.
      </div>

      <div class="row g-2 mb-3">
        <div class="col-6 col-md-3">
          <div class="bg-light rounded-3 p-2 px-3 h-100">
            <div class="text-muted x-small">Чеков</div>
            <div class="fw-bold">{{ report.totals.orders }}</div>
          </div>
        </div>
        <div class="col-6 col-md-3">
          <div class="bg-light rounded-3 p-2 px-3 h-100">
            <div class="text-muted x-small">Выручка (после возвратов)</div>
            <div class="fw-bold">{{ formatPrice(report.totals.net) }}</div>
          </div>
        </div>
        <div class="col-6 col-md-3">
          <div class="bg-light rounded-3 p-2 px-3 h-100">
            <div class="text-muted x-small">Себестоимость</div>
            <div class="fw-bold">{{ formatPrice(report.totals.cost) }}</div>
          </div>
        </div>
        <div class="col-6 col-md-3">
          <div class="bg-light rounded-3 p-2 px-3 h-100">
            <div class="text-muted x-small">Валовая прибыль</div>
            <div class="fw-bold" :class="report.totals.gross_profit < 0 ? 'text-danger' : 'text-success'">
              {{ formatPrice(report.totals.gross_profit) }}
              <span v-if="report.totals.margin !== null && !report.totals.without_cost" class="small text-muted fw-normal">
                · {{ report.totals.margin }}%
              </span>
            </div>
          </div>
        </div>
      </div>

      <div class="table-responsive" :class="{ 'opacity-50': loading }">
        <table class="table table-sm align-middle mb-0 small">
          <thead class="text-muted">
            <tr>
              <th>Чек</th>
              <th>Дата</th>
              <th class="d-none d-md-table-cell">Кассир</th>
              <th class="text-end">Выручка</th>
              <th class="text-end d-none d-md-table-cell">Возврат</th>
              <th class="text-end">Себестоимость</th>
              <th class="text-end">Прибыль</th>
              <th class="text-end d-none d-md-table-cell">Наценка</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in report.data" :key="row.id">
              <td>
                <button
                  type="button"
                  class="btn btn-link p-0 fw-bold text-decoration-none"
                  :title="'Открыть заказ ' + row.order_number"
                  :disabled="openingOrderId === row.id"
                  @click="openOrder(row.id)"
                >
                  {{ row.order_number }}
                </button>
                <div class="text-muted x-small">
                  {{ channelLabels[row.channel] || row.channel }} ·
                  {{ paymentLabels[row.payment_status] || row.payment_status }}
                </div>
              </td>
              <td class="text-nowrap">{{ formatDateTime(row.created_at) }}</td>
              <td class="d-none d-md-table-cell">{{ row.staff_name || "—" }}</td>
              <td class="text-end text-nowrap">{{ formatPrice(row.net) }}</td>
              <td class="text-end text-nowrap d-none d-md-table-cell">
                <span v-if="row.returned > 0" class="text-danger">−{{ formatPrice(row.returned) }}</span>
                <span v-else class="text-muted">—</span>
              </td>
              <td class="text-end text-nowrap">
                {{ formatPrice(row.cost) }}
                <div v-if="row.lines_without_cost > 0" class="x-small text-warning-emphasis">
                  <i class="bi bi-exclamation-triangle"></i>
                  без цены: {{ row.lines_without_cost }} поз.
                </div>
              </td>
              <td class="text-end text-nowrap fw-bold" :class="profitClass(row)">
                {{ formatPrice(row.gross_profit) }}
              </td>
              <td class="text-end d-none d-md-table-cell">
                <span v-if="row.margin !== null">{{ row.margin }}%</span>
                <span v-else class="text-muted" title="Нет себестоимости или выручки">—</span>
              </td>
            </tr>
            <tr v-if="!report.data.length">
              <td colspan="8" class="text-center text-muted py-4">Нет продаж за выбранный период</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="report.last_page > 1" class="d-flex justify-content-between align-items-center mt-3 small">
        <span class="text-muted">Стр. {{ report.current_page }} из {{ report.last_page }} · всего {{ report.total }}</span>
        <div class="btn-group btn-group-sm">
          <button class="btn btn-outline-secondary" :disabled="report.current_page <= 1 || loading" @click="changePage(report.current_page - 1)">
            <i class="bi bi-chevron-left"></i>
          </button>
          <button class="btn btn-outline-secondary" :disabled="report.current_page >= report.last_page || loading" @click="changePage(report.current_page + 1)">
            <i class="bi bi-chevron-right"></i>
          </button>
        </div>
      </div>
    </template>

    <div v-else-if="loading" class="py-4 text-center">
      <div class="spinner-border spinner-border-sm text-primary" role="status"></div>
    </div>

    <AdminOrderDetailsModal
      :show="orderModalOpen"
      :order="openedOrder"
      :view-only="true"
      @close="orderModalOpen = false"
    />
  </div>
</template>
