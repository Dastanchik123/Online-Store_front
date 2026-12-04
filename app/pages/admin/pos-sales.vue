<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "pos",
});

const authStore = useAuthStore();
const uiStore = useUiStore();
const { getOrders } = useOrders();
const { getPosSummary, getStaff, getSaleStatus } = usePos();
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

const openDetails = (order: any, item: any = null) => {
  highlightedItemId.value = item?.id ?? null;
  selectedOrder.value = order;
  showModal.value = true;
};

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

const paymentStatusLabel = (sale: any) => {
  if (sale.status === "cancelled") return "Отменён";
  if (sale.payment_status === "paid") return "Оплачено";
  if (isQrPending(sale)) return "Ожидает QR";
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

onMounted(() => {
  fetchPosSales();
  fetchStaff();
});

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
    <div class="d-flex justify-content-between align-items-center mb-4">
      <div>
        <h2 class="fw-bold mb-1">Оффлайн продажи (POS)</h2>
        <p class="text-muted mb-0">История и статистика продаж в магазине</p>
      </div>
      <NuxtLink
        to="/cashier/pos"
        class="btn btn-primary rounded-4 px-4 py-2 fw-bold shadow-sm"
      >
        <i class="bi bi-plus-lg me-2"></i> Новая продажа
      </NuxtLink>
    </div>

    <div class="row g-2 mb-3">
      <div class="col-md-3">
        <div
          class="card border-0 shadow-sm rounded-4 p-3 h-100 bg-white border-start border-success border-4"
        >
          <div class="d-flex align-items-center mb-1">
            <div
              class="icon-box bg-success-subtle text-success rounded-3 me-2 p-1"
            >
              <i class="bi bi-cash-stack fs-6"></i>
            </div>
            <span class="fw-bold text-muted">Наличными</span>
          </div>
          <h3 class="fw-bold mb-0 fs-5 text-success">
            {{ formatPrice(summary.cash_total) }}
          </h3>
          <small class="text-muted">За сегодня</small>
        </div>
      </div>
      <div class="col-md-3">
        <div
          class="card border-0 shadow-sm rounded-4 p-3 h-100 bg-white border-start border-primary border-4"
        >
          <div class="d-flex align-items-center mb-1">
            <div
              class="icon-box bg-primary-subtle text-primary rounded-3 me-2 p-1"
            >
              <i class="bi bi-credit-card fs-6"></i>
            </div>
            <span class="fw-bold text-muted">QR GoPay</span>
          </div>
          <h3 class="fw-bold mb-0 fs-5 text-primary">
            {{ formatPrice(summary.qr_total) }}
          </h3>
          <small class="text-muted">За сегодня</small>
        </div>
      </div>
      <div class="col-md-3">
        <div
          class="card border-0 shadow-sm rounded-4 p-3 h-100 bg-dark text-white shadow"
        >
          <div class="d-flex align-items-center mb-1 text-white-50">
            <div
              class="icon-box bg-white bg-opacity-25 text-white rounded-3 me-2 p-1"
            >
              <i class="bi bi-wallet2 fs-6"></i>
            </div>
            <span class="fw-bold text-white opacity-75">Общая выручка</span>
          </div>
          <h3 class="fw-bold mb-0 fs-5 text-white">
            {{ formatPrice(summary.total) }}
          </h3>
          <small class="opacity-50">Сумма всех оплат</small>
        </div>
      </div>
      <div class="col-md-3">
        <div class="card border-0 shadow-sm rounded-4 p-3 h-100 bg-white">
          <div class="d-flex align-items-center mb-1">
            <div class="icon-box bg-info-subtle text-info rounded-3 me-2 p-1">
              <i class="bi bi-receipt fs-6"></i>
            </div>
            <span class="fw-bold text-muted">Всего чеков</span>
          </div>
          <h3 class="fw-bold mb-0 fs-5">{{ summary.sales_count }}</h3>
          <small class="text-muted">Кол-во операций</small>
        </div>
      </div>
    </div>

    <div
      class="card border-0 shadow-sm rounded-4 overflow-hidden d-flex flex-column"
      style="min-height: calc(100vh - 230px); max-height: calc(100vh - 230px); background: #f8fafc;"
    >
      <div class="card-header bg-white px-4 py-3 border-0 shrink-0">
        <div class="row g-3">
          <div class="col-md-4">
            <h5 class="fw-bold mb-0">История операций</h5>
          </div>
          <div class="col-md-8">
            <div class="d-flex gap-2 flex-wrap justify-content-md-end">
              <select
                v-model="filters.staff_id"
                class="form-select form-select-sm rounded-3 shadow-sm"
                style="width: auto"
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
                style="width: auto"
              />
              <input
                type="date"
                v-model="filters.date_to"
                @change="fetchPosSales"
                class="form-control form-control-sm rounded-3 shadow-sm"
                style="width: auto"
              />
            </div>
          </div>
        </div>
      </div>

      <div class="table-responsive grow overflow-auto custom-scrollbar" style="background: #f8fafc;">
        <table class="table table-hover align-middle mb-0 sticky-head">
          <thead class="bg-light">
            <tr>
              <th class="ps-4">Товар</th>
              <th class="text-end">Кол-во</th>
              <th class="text-end">Цена</th>
              <th class="text-end">Сумма</th>
              <th>Накладная</th>
              <th>Кассир</th>
              <th>Дата и время</th>
              <th class="pe-4">Оплата</th>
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
              title="Двойной клик — открыть накладную"
              @dblclick="openDetails(row.order, row.item)"
            >
              <td class="ps-4">
                <template v-if="row.item">
                  <div class="fw-semibold">{{ row.item.product_name }}</div>
                </template>
                <span v-else class="text-muted small">Нет позиций</span>
              </td>
              <td class="text-end small">
                {{ row.item ? formatQty(row.item) : "—" }}
              </td>
              <td class="text-end small">
                {{ row.item ? formatPrice(row.item.price) : "—" }}
              </td>
              <td class="text-end fw-bold">
                {{ row.item ? formatPrice(row.item.total) : "—" }}
              </td>
              <td class="small">
                <span class="fw-bold">#{{ row.order.order_number }}</span>
                <div class="text-muted">
                  итого {{ formatPrice(row.order.total) }}
                </div>
              </td>
              <td class="small">{{ row.order.staff?.name || "Система" }}</td>
              <td class="small">
                {{ new Date(row.order.created_at).toLocaleString("ru-RU") }}
              </td>
              <td class="pe-4">
                <div class="d-flex flex-wrap align-items-center gap-2">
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
        class="d-flex justify-content-between align-items-center px-4 py-2 border-top bg-light flex-shrink-0"
      >
        <span class="text-muted small">
          Позиций: {{ itemsCount }} · накладных на странице
          {{ orders.data.length }} из {{ orders.total }}
          <span class="ms-2 text-secondary">
            <i class="bi bi-mouse"></i> двойной клик по строке — открыть накладную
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
          class="modal-header border-0 p-4 bg-light d-flex justify-content-between align-items-center"
        >
          <div>
            <h5 class="fw-bold mb-0">Накладная №{{ selectedOrder.order_number }}</h5>
            <small class="text-muted">{{
              new Date(selectedOrder.created_at).toLocaleString("ru-RU")
            }}</small>
          </div>
          <button @click="showModal = false" class="btn-close"></button>
        </div>
        <div class="modal-body p-4">
          <div
            class="staff-info mb-4 p-3 bg-light rounded-3 d-flex justify-content-between align-items-center"
          >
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
                  >{{ item.quantity }} x {{ formatPrice(item.price) }}</small
                >
              </div>
              <div class="fw-bold text-end">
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
          </div>
        </div>
        <div class="modal-footer border-0 p-4 text-center gap-2 justify-content-center">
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
.pos-sales-page {
  background: #f8fafc;
  min-height: 100vh;
  min-height: 100dvh;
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
</style>
