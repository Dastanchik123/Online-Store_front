<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "admin",
});

const uiStore = useUiStore();
const { apiFetch } = useApi();

const TYPES: Record<string, { label: string; badge: string }> = {
  line_removed: { label: "Убрана позиция", badge: "bg-danger-subtle text-danger" },
  quantity_reduced: { label: "Уменьшено количество", badge: "bg-warning-subtle text-warning-emphasis" },
  cart_cleared: { label: "Очищен чек", badge: "bg-danger-subtle text-danger" },
  receipt_cancelled: { label: "Отменён чек", badge: "bg-danger-subtle text-danger" },
  qr_cancelled: { label: "Отменена QR-оплата", badge: "bg-danger-subtle text-danger" },
  receipt_held: { label: "Чек отложен", badge: "bg-primary-subtle text-primary" },
  receipt_restored: { label: "Чек возвращён", badge: "bg-success-subtle text-success" },
  held_deleted: { label: "Отложенный удалён", badge: "bg-danger-subtle text-danger" },
};
const HELD_STATES: Record<string, { label: string; badge: string }> = {
  open: { label: "не возвращён", badge: "bg-danger" },
  restored: { label: "возвращён", badge: "bg-success" },
  deleted: { label: "удалён", badge: "bg-secondary" },
};
// Колонки итогов по кассирам
const GROUPS = [
  { key: "reduced", label: "Убрано из чеков", types: ["line_removed", "quantity_reduced"] },
  { key: "cancelled", label: "Очищено и отменено", types: ["cart_cleared", "receipt_cancelled", "qr_cancelled"] },
  { key: "held", label: "Отложено", types: ["receipt_held"] },
  { key: "deleted", label: "Удалено отложенных", types: ["held_deleted"] },
];

const today = new Date().toLocaleDateString("en-CA");
const filters = ref({
  date_from: today,
  date_to: today,
  user_id: "",
  type: "",
  page: 1,
});
const data = ref<any>({
  events: { data: [], current_page: 1, last_page: 1, total: 0 },
  summary: [],
  open_held: { count: 0, amount: 0 },
  cashiers: [],
});
const isLoading = ref(false);

const load = async () => {
  isLoading.value = true;
  try {
    const query = Object.fromEntries(
      Object.entries(filters.value).filter(([, v]) => v !== ""),
    );
    data.value = await apiFetch("/pos/events", { query });
  } catch (error) {
    console.error(error);
    uiStore.error("Не удалось загрузить журнал кассы");
  } finally {
    isLoading.value = false;
  }
};

const applyFilters = () => {
  filters.value.page = 1;
  load();
};

const changePage = (page: number) => {
  if (page < 1 || page > data.value.events.last_page) return;
  filters.value.page = page;
  load();
};

const money = (value: any) =>
  `${(Number(value) || 0).toLocaleString("ru-RU")} сом`;

const cashierName = (userId: number) =>
  data.value.cashiers.find((c: any) => c.id === userId)?.name || "Неизвестно";

const totals = (rows: any[], types: string[]) =>
  rows
    .filter((row) => types.includes(row.type))
    .reduce(
      (acc, row) => ({ count: acc.count + row.count, amount: acc.amount + row.amount }),
      { count: 0, amount: 0 },
    );

const byCashier = computed(() => {
  const ids = [...new Set<number>(data.value.summary.map((row: any) => row.user_id))];
  return ids.map((id) => {
    const rows = data.value.summary.filter((row: any) => row.user_id === id);
    return {
      id,
      name: cashierName(id),
      groups: GROUPS.map((group) => ({ key: group.key, ...totals(rows, group.types) })),
    };
  });
});

const describe = (event: any) =>
  (event.items || [])
    .map((item: any) => {
      const quantity =
        item.from !== undefined && item.from !== null
          ? `${item.from} → ${item.quantity}`
          : `× ${item.quantity}`;
      return `${item.name || item.sku} ${quantity}`;
    })
    .join(", ");

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

onMounted(load);
</script>

<template>
  <div class="p-4 animate-fade-in">
    <div class="mb-4">
      <h2 class="fw-bold mb-1">Журнал кассы</h2>
      <p class="text-muted mb-0">
        Отмены, очистки и отложенные чеки. Кассиры этот раздел не видят.
      </p>
    </div>

    <div class="card border-0 shadow-sm rounded-4 p-3 mb-4">
      <div class="row g-3 align-items-end">
        <div class="col-md-3">
          <label for="events-from" class="form-label small text-muted">С даты</label>
          <input id="events-from" v-model="filters.date_from" type="date" class="form-control" @change="applyFilters" />
        </div>
        <div class="col-md-3">
          <label for="events-to" class="form-label small text-muted">По дату</label>
          <input id="events-to" v-model="filters.date_to" type="date" class="form-control" @change="applyFilters" />
        </div>
        <div class="col-md-3">
          <label for="events-user" class="form-label small text-muted">Кассир</label>
          <select id="events-user" v-model="filters.user_id" class="form-select" @change="applyFilters">
            <option value="">Все</option>
            <option v-for="c in data.cashiers" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </div>
        <div class="col-md-3">
          <label for="events-type" class="form-label small text-muted">Действие</label>
          <select id="events-type" v-model="filters.type" class="form-select" @change="applyFilters">
            <option value="">Все</option>
            <option v-for="(t, key) in TYPES" :key="key" :value="key">{{ t.label }}</option>
          </select>
        </div>
      </div>
    </div>

    <div
      v-if="data.open_held.count > 0"
      class="alert alert-danger rounded-4 d-flex align-items-center gap-2"
      role="alert"
    >
      <i class="bi bi-exclamation-triangle-fill"></i>
      <span>
        Отложено и не возвращено за период: <strong>{{ data.open_held.count }}</strong>
        на <strong>{{ money(data.open_held.amount) }}</strong>
      </span>
    </div>

    <div v-if="byCashier.length" class="card border-0 shadow-sm rounded-4 mb-4 overflow-hidden">
      <!-- Телефон: по карточке на кассира -->
      <div class="adm-mlist d-md-none">
        <div v-for="row in byCashier" :key="row.id" class="adm-mcard">
          <div class="adm-mtitle">{{ row.name }}</div>
          <div v-for="g in row.groups" :key="g.key" class="adm-kv">
            <span>{{ GROUPS.find((x) => x.key === g.key)?.label }} · {{ g.count }} раз</span>
            <span>{{ money(g.amount) }}</span>
          </div>
        </div>
      </div>
      <div class="table-responsive d-none d-md-block">
        <table class="table align-middle mb-0">
          <thead>
            <tr class="small text-muted">
              <th class="ps-3">Кассир</th>
              <th v-for="g in GROUPS" :key="g.key" class="text-end">{{ g.label }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in byCashier" :key="row.id">
              <td class="ps-3 fw-bold">{{ row.name }}</td>
              <td v-for="g in row.groups" :key="g.key" class="text-end">
                <div class="fw-bold">{{ money(g.amount) }}</div>
                <small class="text-muted">{{ g.count }} раз</small>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="card border-0 shadow-sm rounded-4 overflow-hidden">
      <div class="d-md-none">
        <div v-if="isLoading" class="text-center py-4">
          <span class="spinner-border text-primary" role="status"></span>
        </div>
        <div v-else-if="data.events.data.length === 0" class="adm-empty">За этот период записей нет</div>
        <div v-else class="adm-mlist">
          <div v-for="event in data.events.data" :key="event.id" class="adm-mcard">
            <div class="adm-mline">
              <span class="adm-mtitle">
                <span class="badge me-1" :class="TYPES[event.type]?.badge">
                  {{ TYPES[event.type]?.label || event.type }}
                </span>
                {{ event.user?.name || "Неизвестно" }}
              </span>
              <span class="adm-mval">{{ money(event.amount) }}</span>
            </div>
            <div class="adm-msub">
              {{ formatTime(event.occurred_at) }} · {{ event.register === "wpf" ? "касса Windows" : "веб-касса" }}
              <template v-if="event.receipt_number"> · чек №{{ event.receipt_number }}</template>
              <span v-if="event.held_state" class="badge ms-1" :class="HELD_STATES[event.held_state]?.badge">
                {{ HELD_STATES[event.held_state]?.label }}
              </span>
            </div>
            <div v-if="describe(event)" class="small text-body-secondary">{{ describe(event) }}</div>
          </div>
        </div>
      </div>
      <div class="table-responsive d-none d-md-block">
        <table class="table table-hover align-middle mb-0">
          <thead>
            <tr class="small text-muted">
              <th class="ps-3">Время</th>
              <th>Кассир</th>
              <th>Действие</th>
              <th>Товары</th>
              <th class="text-end pe-3">Сумма</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="event in data.events.data" :key="event.id">
              <td class="ps-3 text-nowrap small">{{ formatTime(event.occurred_at) }}</td>
              <td class="small">
                {{ event.user?.name || "Неизвестно" }}
                <div class="text-muted">{{ event.register === "wpf" ? "касса Windows" : "веб-касса" }}</div>
              </td>
              <td>
                <span class="badge" :class="TYPES[event.type]?.badge">
                  {{ TYPES[event.type]?.label || event.type }}
                </span>
                <div v-if="event.receipt_number" class="small text-muted mt-1">
                  чек №{{ event.receipt_number }}
                  <span v-if="event.held_state" class="badge ms-1" :class="HELD_STATES[event.held_state]?.badge">
                    {{ HELD_STATES[event.held_state]?.label }}
                  </span>
                </div>
              </td>
              <td class="small">{{ describe(event) }}</td>
              <td class="text-end pe-3 fw-bold text-nowrap">{{ money(event.amount) }}</td>
            </tr>
            <tr v-if="!isLoading && data.events.data.length === 0">
              <td colspan="5" class="text-center text-muted py-5">За этот период записей нет</td>
            </tr>
            <tr v-if="isLoading">
              <td colspan="5" class="text-center py-4">
                <span class="spinner-border text-primary" role="status"></span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div
        v-if="data.events.last_page > 1"
        class="d-flex justify-content-center align-items-center gap-3 p-3 border-top"
      >
        <button
          class="btn btn-sm btn-light border"
          :disabled="data.events.current_page <= 1"
          @click="changePage(data.events.current_page - 1)"
        >
          Назад
        </button>
        <small class="text-muted">
          {{ data.events.current_page }} из {{ data.events.last_page }}
        </small>
        <button
          class="btn btn-sm btn-light border"
          :disabled="data.events.current_page >= data.events.last_page"
          @click="changePage(data.events.current_page + 1)"
        >
          Дальше
        </button>
      </div>
    </div>
  </div>
</template>
