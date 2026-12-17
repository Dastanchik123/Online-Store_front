<script setup>
// Очередь онлайн-заказов: что собрать, что уже собрано и ждёт выдачи.
// pending → «В сборку» → processing → «Собран» (клиенту уходит SMS/push) →
// shipped → «Выдан» → delivered. Неоплаченный заказ на выдаче: «Оплачен и
// выдан» отмечает оплату тем же запросом, а «Выдать в долг» — только после
// подтверждения (выдача без оплаты записывает покупателю долг).
definePageMeta({
  layout: "admin",
  middleware: "permission",
  permission: "orders.edit",
});

const { getOrders, updateOrder } = useOrders();
const ui = useUiStore();
const { printReceipt, initPrinter } = usePrinter();

const STAGES = [
  { status: "pending", title: "Новые", action: "В сборку", next: "processing", icon: "bi-inbox" },
  { status: "processing", title: "Собираются", action: "Собран", next: "shipped", icon: "bi-box-seam" },
  { status: "shipped", title: "Собраны, ждут выдачи", action: "Выдан", next: "delivered", icon: "bi-bag-check" },
];

const lists = ref({ pending: [], processing: [], shipped: [] });
const loading = ref(true);
const busyId = ref(null);
const active = ref("pending");

const fetchStage = async (status) => {
  const res = await getOrders({
    source: "online",
    status,
    per_page: 50,
    // Заказы, ждущие QR-оплату, в очередь не попадают, пока не оплачены
    hide_awaiting_qr: 1,
  });
  lists.value[status] = res?.data || [];
};

const refresh = async () => {
  try {
    await Promise.all(STAGES.map((s) => fetchStage(s.status)));
  } catch (e) {
    ui.addToast("Не удалось загрузить заказы", "error");
  } finally {
    loading.value = false;
  }
};

const isUnpaidHandout = (o, stage) => stage.next === "delivered" && o.payment_status !== "paid";

// paid = true — деньги приняты при выдаче; on_credit — выдать без оплаты (в долг)
const advance = async (order, stage, { paid = false, onCredit = false } = {}) => {
  if (busyId.value) return;
  if (onCredit) {
    const ok = await ui.showConfirm(
      "Выдать в долг?",
      `Заказ ${order.order_number} не оплачен. Покупателю будет записан долг ${money(order.total)}.`,
    );
    if (!ok) return;
  }
  busyId.value = order.id;
  try {
    await updateOrder(order.id, {
      status: stage.next,
      payment_status: paid ? "paid" : order.payment_status,
      payment_method: order.payment_method,
    });
    ui.addToast(
      stage.next === "shipped" ? "Заказ собран, клиент уведомлён" : "Статус обновлён",
      "success",
    );
    await refresh();
  } catch (e) {
    ui.addToast(e?.data?.message || "Не удалось обновить заказ", "error");
  } finally {
    busyId.value = null;
  }
};

// Чек 80 мм — тот же шаблон, что на кассе и на странице «Заказы»
const printingId = ref(null);
const printOrderReceipt = async (order) => {
  if (printingId.value) return;
  printingId.value = order.id;
  try {
    await printReceipt(order.id, "thermal");
  } catch (e) {
    ui.addToast(e?.message || "Не удалось напечатать чек", "error");
  } finally {
    printingId.value = null;
  }
};

const customerOf = (o) => o.user?.name || "Гость";
const phoneOf = (o) => o.user?.phone || "";
const itemName = (i) => i.product_name || i.product?.name || "Товар";
const money = (v) => `${Number(v || 0).toLocaleString("ru-RU")} сом`;
const when = (v) =>
  v ? new Date(v).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";

let timer = null;
onMounted(() => {
  initPrinter();
  refresh();
  timer = setInterval(refresh, 30000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <div class="oq container-fluid py-3">
    <div class="d-flex align-items-center justify-content-between mb-3">
      <h1 class="h4 mb-0">Очередь онлайн-заказов</h1>
      <button class="btn btn-outline-secondary btn-sm" @click="refresh" aria-label="Обновить">
        <i class="bi bi-arrow-clockwise"></i> Обновить
      </button>
    </div>

    <div class="d-flex gap-2 mb-3 flex-wrap" role="tablist">
      <button
        v-for="s in STAGES"
        :key="s.status"
        class="btn"
        :class="active === s.status ? 'btn-primary' : 'btn-outline-primary'"
        role="tab"
        :aria-selected="active === s.status"
        @click="active = s.status"
      >
        <i class="bi me-1" :class="s.icon"></i>{{ s.title }}
        <span class="badge bg-light text-dark ms-1">{{ lists[s.status].length }}</span>
      </button>
    </div>

    <div v-if="loading" class="text-center py-5">
      <div class="spinner-border" role="status"></div>
    </div>

    <template v-else>
      <template v-for="s in STAGES" :key="s.status">
        <div v-if="active === s.status">
          <p v-if="!lists[s.status].length" class="text-muted py-4 text-center">Здесь пока пусто</p>
          <div class="row g-3">
            <div v-for="o in lists[s.status]" :key="o.id" class="col-12 col-md-6 col-xl-4">
              <div class="card h-100 shadow-sm">
                <div class="card-body d-flex flex-column">
                  <div class="d-flex justify-content-between">
                    <strong>{{ o.order_number }}</strong>
                    <small class="text-muted">{{ when(o.created_at) }}</small>
                  </div>
                  <div class="mb-2">
                    {{ customerOf(o) }}
                    <a v-if="phoneOf(o)" :href="`tel:${phoneOf(o)}`" class="ms-1">{{ phoneOf(o) }}</a>
                  </div>
                  <ul class="list-unstyled small flex-grow-1 mb-2">
                    <li v-for="i in o.items" :key="i.id">
                      {{ itemName(i) }} — {{ Number(i.quantity) }} {{ i.unit || "шт" }}
                    </li>
                  </ul>
                  <div class="d-flex justify-content-between align-items-center mb-2">
                    <span class="fw-semibold">{{ money(o.total) }}</span>
                    <span
                      class="badge"
                      :class="o.payment_status === 'paid' ? 'bg-success' : o.payment_status === 'partial' ? 'bg-info text-dark' : 'bg-warning text-dark'"
                    >
                      {{ o.payment_status === "paid" ? "Оплачен" : o.payment_status === "partial" ? "Оплачен частично" : "Не оплачен" }}
                    </span>
                  </div>
                  <div class="d-flex gap-2 flex-wrap">
                    <template v-if="isUnpaidHandout(o, s)">
                      <button
                        class="btn btn-success flex-grow-1"
                        :disabled="busyId === o.id"
                        @click="advance(o, s, { paid: true })"
                      >
                        Оплачен и выдан
                      </button>
                      <button
                        class="btn btn-outline-warning"
                        :disabled="busyId === o.id"
                        @click="advance(o, s, { onCredit: true })"
                      >
                        В долг
                      </button>
                    </template>
                    <button
                      v-else
                      class="btn btn-primary flex-grow-1"
                      :disabled="busyId === o.id"
                      @click="advance(o, s)"
                    >
                      {{ s.action }}
                    </button>
                    <button
                      class="btn btn-outline-secondary"
                      :disabled="printingId === o.id"
                      title="Распечатать чек"
                      aria-label="Распечатать чек"
                      @click="printOrderReceipt(o)"
                    >
                      <span v-if="printingId === o.id" class="spinner-border spinner-border-sm"></span>
                      <i v-else class="bi bi-printer"></i>
                      <span class="ms-1">Чек</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>
