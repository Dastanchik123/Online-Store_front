<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "permission",
  permission: "shifts.view",
});

const uiStore = useUiStore();
const authStore = useAuthStore();
const canClose = computed(() => authStore.hasPermission("shifts.close"));
const { apiFetch, getAuthToken, baseURL } = useApi();
const { printHtml } = usePrinter();

const tab = ref<"shifts" | "operations">("shifts");
const today = new Date().toLocaleDateString("en-CA");
const weekAgo = new Date(Date.now() - 6 * 86400000).toLocaleDateString("en-CA");

// ---------- Смены ----------
const shiftFilters = ref({
  date_from: weekAgo,
  date_to: today,
  user_id: "",
  status: "",
  difference: "",
  page: 1,
});
const shiftData = ref<any>({
  shifts: { data: [], current_page: 1, last_page: 1, total: 0 },
  totals: { count: 0, shortage: 0, surplus: 0 },
  filters: { cashiers: [], terminals: [] },
});
const shiftsLoading = ref(false);

const cleanQuery = (filters: Record<string, any>) =>
  Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== "" && v !== null));

const loadShifts = async () => {
  shiftsLoading.value = true;
  try {
    shiftData.value = await apiFetch("/pos/shifts", { query: cleanQuery(shiftFilters.value) });
  } catch (error) {
    console.error(error);
    uiStore.error("Не удалось загрузить смены");
  } finally {
    shiftsLoading.value = false;
  }
};

const applyShiftFilters = () => {
  shiftFilters.value.page = 1;
  loadShifts();
};

const changeShiftPage = (page: number) => {
  if (page < 1 || page > shiftData.value.shifts.last_page) return;
  shiftFilters.value.page = page;
  loadShifts();
};

// ---------- Внесения и изъятия ----------
const opFilters = ref({
  date_from: weekAgo,
  date_to: today,
  user_id: "",
  type: "",
  page: 1,
});
const opData = ref<any>({
  operations: { data: [], current_page: 1, last_page: 1, total: 0 },
  totals: { deposit: { count: 0, amount: 0 }, withdrawal: { count: 0, amount: 0 } },
  filters: { cashiers: [], terminals: [] },
});
const opsLoading = ref(false);

const loadOperations = async () => {
  opsLoading.value = true;
  try {
    opData.value = await apiFetch("/pos/cash-operations", { query: cleanQuery(opFilters.value) });
  } catch (error) {
    console.error(error);
    uiStore.error("Не удалось загрузить внесения и изъятия");
  } finally {
    opsLoading.value = false;
  }
};

const applyOpFilters = () => {
  opFilters.value.page = 1;
  loadOperations();
};

const changeOpPage = (page: number) => {
  if (page < 1 || page > opData.value.operations.last_page) return;
  opFilters.value.page = page;
  loadOperations();
};

const showOperationsOfShift = (shift: any) => {
  opFilters.value = { date_from: "", date_to: "", user_id: "", type: "", page: 1 };
  (opFilters.value as any).shift_id = shift.id;
  tab.value = "operations";
  loadOperations();
};

const clearShiftFilterOnOps = () => {
  delete (opFilters.value as any).shift_id;
  opFilters.value.date_from = weekAgo;
  opFilters.value.date_to = today;
  applyOpFilters();
};

watch(tab, (value) => {
  if (value === "operations" && !opData.value.operations.data.length) loadOperations();
});

// ---------- Отчёт смены ----------
const report = ref<{ shift: any; html: string } | null>(null);
const reportLoading = ref<number | null>(null);

const openReport = async (shift: any) => {
  reportLoading.value = shift.id;
  try {
    const response = await fetch(`${baseURL}/pos/shifts/${shift.id}/report/html`, {
      headers: { Authorization: `Bearer ${getAuthToken()}`, Accept: "text/html" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    report.value = { shift, html: await response.text() };
  } catch (error) {
    console.error(error);
    uiStore.error("Не удалось получить отчёт смены");
  } finally {
    reportLoading.value = null;
  }
};

const printReport = async () => {
  if (!report.value) return;
  try {
    await printHtml(report.value.html, { kind: "receipt" });
  } catch (error: any) {
    uiStore.error("Ошибка печати: " + (error?.message || error));
  }
};

// ---------- Закрытие смены администратором ----------
const closing = ref<{ shift: any; counted: string; reason: string } | null>(null);
const closeBusy = ref(false);

const askClose = (shift: any) => {
  closing.value = { shift, counted: "", reason: "" };
};

const submitClose = async () => {
  if (!closing.value || closeBusy.value) return;
  const { shift, counted, reason } = closing.value;
  if (reason.trim().length < 3) {
    uiStore.error("Укажите причину закрытия");
    return;
  }
  closeBusy.value = true;
  try {
    const body: Record<string, any> = { reason: reason.trim() };
    if (counted !== "") body.counted_cash = Number(counted);
    await apiFetch(`/pos/shifts/${shift.id}/close`, { method: "POST", body });
    uiStore.success(`Смена №${shift.number} закрыта`);
    closing.value = null;
    await loadShifts();
  } catch (error: any) {
    uiStore.error(error?.data?.message || "Не удалось закрыть смену");
  } finally {
    closeBusy.value = false;
  }
};

// ---------- Форматирование ----------
const money = (value: any) =>
  `${(Number(value) || 0).toLocaleString("ru-RU", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} сом`;

const formatTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

const duration = (shift: any) => {
  const end = shift.closed_at ? new Date(shift.closed_at) : new Date();
  const minutes = Math.max(0, Math.round((end.getTime() - new Date(shift.opened_at).getTime()) / 60000));
  const h = Math.floor(minutes / 60);
  return h ? `${h} ч ${minutes % 60} мин` : `${minutes} мин`;
};

const register = (shift: any) =>
  shift.terminal?.name || (shift.register === "web" ? "Веб-касса" : "Касса Windows");

const differenceBadge = (value: number | null) => {
  if (value === null || value === undefined) return null;
  if (value < 0) return { label: `недостача ${money(-value)}`, cls: "bg-danger" };
  if (value > 0) return { label: `излишек ${money(value)}`, cls: "bg-warning text-dark" };
  return { label: "сошлось", cls: "bg-success" };
};

const onKeydown = (event: KeyboardEvent) => {
  if (event.key === "Escape" && report.value) report.value = null;
};

onMounted(() => {
  loadShifts();
  window.addEventListener("keydown", onKeydown);
});
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <div class="p-4 adm-shifts animate-fade-in">
    <div class="mb-4">
      <h2 class="fw-bold mb-1">Кассовые смены</h2>
      <p class="text-muted mb-0">
        Открытия и закрытия смен, X/Z-отчёты, внесения и изъятия наличных. Отчёты нефискальные.
      </p>
    </div>

    <ul class="nav nav-pills mb-3 gap-2 flex-nowrap">
      <li class="nav-item">
        <button class="nav-link" :class="{ active: tab === 'shifts' }" @click="tab = 'shifts'">
          <i class="bi bi-clock-history me-1"></i> Смены
        </button>
      </li>
      <li class="nav-item">
        <button class="nav-link" :class="{ active: tab === 'operations' }" @click="tab = 'operations'">
          <i class="bi bi-arrow-left-right me-1"></i> Внесения и изъятия
        </button>
      </li>
    </ul>

    <!-- ================= Смены ================= -->
    <template v-if="tab === 'shifts'">
      <div class="card border-0 shadow-sm rounded-4 p-3 mb-4">
        <div class="row g-3 align-items-end">
          <div class="col-6 col-md-2">
            <label for="sh-from" class="form-label small text-muted">Открыта с</label>
            <input id="sh-from" v-model="shiftFilters.date_from" type="date" class="form-control" @change="applyShiftFilters" />
          </div>
          <div class="col-6 col-md-2">
            <label for="sh-to" class="form-label small text-muted">по</label>
            <input id="sh-to" v-model="shiftFilters.date_to" type="date" class="form-control" @change="applyShiftFilters" />
          </div>
          <div class="col-6 col-md-2">
            <label for="sh-user" class="form-label small text-muted">Кассир</label>
            <select id="sh-user" v-model="shiftFilters.user_id" class="form-select" @change="applyShiftFilters">
              <option value="">Все</option>
              <option v-for="c in shiftData.filters.cashiers" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </div>
          <div class="col-6 col-md-2">
            <label for="sh-status" class="form-label small text-muted">Статус</label>
            <select id="sh-status" v-model="shiftFilters.status" class="form-select" @change="applyShiftFilters">
              <option value="">Все</option>
              <option value="open">Открытые</option>
              <option value="closed">Закрытые</option>
            </select>
          </div>
          <div class="col-6 col-md-2">
            <label for="sh-diff" class="form-label small text-muted">Расхождение</label>
            <select id="sh-diff" v-model="shiftFilters.difference" class="form-select" @change="applyShiftFilters">
              <option value="">Любое</option>
              <option value="any">Есть расхождение</option>
              <option value="shortage">Недостача</option>
              <option value="surplus">Излишек</option>
              <option value="none">Сошлось</option>
            </select>
          </div>
        </div>
      </div>

      <div class="row g-2 g-md-3 mb-3 mb-md-4">
        <div class="col-4">
          <div class="card border-0 shadow-sm rounded-4 p-2 p-md-3 h-100 stat-card">
            <small class="text-muted">Смен</small>
            <div class="stat-val fw-bold">{{ shiftData.totals.count }}</div>
          </div>
        </div>
        <div class="col-4">
          <div class="card border-0 shadow-sm rounded-4 p-2 p-md-3 h-100 stat-card">
            <small class="text-muted">Недостачи</small>
            <div class="stat-val fw-bold" :class="{ 'text-danger': shiftData.totals.shortage < 0 }">
              {{ money(-shiftData.totals.shortage) }}
            </div>
          </div>
        </div>
        <div class="col-4">
          <div class="card border-0 shadow-sm rounded-4 p-2 p-md-3 h-100 stat-card">
            <small class="text-muted">Излишки</small>
            <div class="stat-val fw-bold">{{ money(shiftData.totals.surplus) }}</div>
          </div>
        </div>
      </div>

      <div class="card border-0 shadow-sm rounded-4 overflow-hidden">
        <!-- Телефон: карточка на смену, без прокрутки вбок -->
        <div class="d-md-none">
          <div v-if="shiftsLoading" class="text-center py-4">
            <span class="spinner-border text-primary" role="status"></span>
          </div>
          <div v-else-if="shiftData.shifts.data.length === 0" class="adm-empty">За этот период смен нет</div>
          <div v-else class="adm-mlist">
            <div
              v-for="shift in shiftData.shifts.data"
              :key="shift.id"
              class="adm-mcard shift-m"
              :class="{ 'is-open': shift.is_open }"
            >
              <div class="adm-mline">
                <span class="adm-mtitle">
                  Смена №{{ shift.number }}
                  <span class="fw-normal text-muted small">· {{ register(shift) }}</span>
                </span>
                <span v-if="shift.is_open" class="badge bg-primary">открыта</span>
                <span v-else class="badge" :class="differenceBadge(shift.cash_difference)?.cls">
                  {{ differenceBadge(shift.cash_difference)?.label }}
                </span>
              </div>
              <div class="adm-msub">
                <i class="bi bi-person me-1"></i>{{ shift.opened_by?.name || "—" }}
                <template v-if="shift.closed_by && shift.closed_by.id !== shift.opened_by?.id">
                  · закрыл: {{ shift.closed_by.name }}
                </template>
              </div>
              <div class="adm-msub">
                <i class="bi bi-clock me-1"></i>{{ formatTime(shift.opened_at) }} →
                {{ shift.closed_at ? formatTime(shift.closed_at) : "идёт" }} · {{ duration(shift) }}
              </div>

              <div class="shift-m-body">
                <div class="adm-kv">
                  <span>Продажи ({{ shift.sales_count }} чеков)</span>
                  <span class="fs-6 fw-bold">{{ money(shift.sales_total) }}</span>
                </div>
                <div class="adm-kv">
                  <span>Наличные / QR</span>
                  <span>{{ money(shift.cash) }} / {{ money(shift.qr) }}</span>
                </div>
                <div class="adm-kv">
                  <span>Внесено / изъято</span>
                  <span>
                    <span class="text-success">+{{ money(shift.deposits) }}</span> /
                    <span class="text-danger">−{{ money(shift.withdrawals) }}</span>
                  </span>
                </div>
                <div v-if="shift.is_open" class="adm-kv">
                  <span>В ящике по учёту сейчас</span>
                  <span>{{ money(shift.expected_now) }}</span>
                </div>
                <div v-else class="adm-kv">
                  <span>В ящике: учёт / факт</span>
                  <span>{{ money(shift.expected_cash) }} / {{ money(shift.counted_cash) }}</span>
                </div>
              </div>

              <div class="adm-mbtns">
                <button
                  class="btn btn-primary"
                  :disabled="reportLoading === shift.id"
                  @click="openReport(shift)"
                >
                  <span v-if="reportLoading === shift.id" class="spinner-border spinner-border-sm"></span>
                  <template v-else>
                    <i class="bi bi-receipt"></i> {{ shift.is_open ? "X-отчёт" : "Z-отчёт" }}
                  </template>
                </button>
                <button class="btn btn-light border" @click="showOperationsOfShift(shift)">
                  <i class="bi bi-arrow-left-right"></i> Внесения
                </button>
                <button v-if="shift.is_open && canClose" class="btn btn-outline-danger" @click="askClose(shift)">
                  <i class="bi bi-lock"></i> Закрыть
                </button>
              </div>
            </div>
          </div>
        </div>

        <div class="table-responsive d-none d-md-block">
          <table class="table table-hover align-middle mb-0">
            <thead>
              <tr class="small text-muted">
                <th class="ps-3">Смена</th>
                <th>Открыта / закрыта</th>
                <th>Кассир</th>
                <th class="text-end">Продажи</th>
                <th class="text-end">Внесено / изъято</th>
                <th class="text-end">Наличные в ящике</th>
                <th class="pe-3"></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="shift in shiftData.shifts.data" :key="shift.id">
                <td class="ps-3">
                  <div class="fw-bold">№{{ shift.number }}</div>
                  <div class="small text-muted">{{ register(shift) }}</div>
                  <span v-if="shift.is_open" class="badge bg-primary-subtle text-primary">открыта</span>
                </td>
                <td class="small text-nowrap">
                  <div>{{ formatTime(shift.opened_at) }}</div>
                  <div class="text-muted">{{ shift.closed_at ? formatTime(shift.closed_at) : "идёт" }} · {{ duration(shift) }}</div>
                </td>
                <td class="small">
                  <div>{{ shift.opened_by?.name || "—" }}</div>
                  <div v-if="shift.closed_by && shift.closed_by.id !== shift.opened_by?.id" class="text-muted">
                    закрыл: {{ shift.closed_by.name }}
                  </div>
                </td>
                <td class="text-end text-nowrap">
                  <div class="fw-bold">{{ money(shift.sales_total) }}</div>
                  <div class="small text-muted">{{ shift.sales_count }} чеков</div>
                  <div class="small text-muted">нал {{ money(shift.cash) }} · QR {{ money(shift.qr) }}</div>
                </td>
                <td class="text-end small text-nowrap">
                  <div class="text-success">+{{ money(shift.deposits) }}</div>
                  <div class="text-danger">−{{ money(shift.withdrawals) }}</div>
                </td>
                <td class="text-end small text-nowrap">
                  <template v-if="shift.is_open">
                    <div class="fw-bold">{{ money(shift.expected_now) }}</div>
                    <small class="text-muted">по учёту сейчас</small>
                  </template>
                  <template v-else>
                    <div>учёт {{ money(shift.expected_cash) }}</div>
                    <div>факт {{ money(shift.counted_cash) }}</div>
                    <span class="badge" :class="differenceBadge(shift.cash_difference)?.cls">
                      {{ differenceBadge(shift.cash_difference)?.label }}
                    </span>
                    <div v-if="shift.admin_close" class="text-muted" :title="shift.admin_close.reason">
                      <i class="bi bi-shield-lock"></i> закрыта админом
                    </div>
                  </template>
                </td>
                <td class="pe-3 text-end text-nowrap">
                  <button
                    class="btn btn-sm btn-light border me-1"
                    :disabled="reportLoading === shift.id"
                    @click="openReport(shift)"
                  >
                    <span v-if="reportLoading === shift.id" class="spinner-border spinner-border-sm"></span>
                    <template v-else>{{ shift.is_open ? "X-отчёт" : "Z-отчёт" }}</template>
                  </button>
                  <button class="btn btn-sm btn-light border" title="Внесения и изъятия смены" @click="showOperationsOfShift(shift)">
                    <i class="bi bi-arrow-left-right"></i>
                  </button>
                  <button
                    v-if="shift.is_open && canClose"
                    class="btn btn-sm btn-outline-danger ms-1"
                    title="Закрыть смену"
                    @click="askClose(shift)"
                  >
                    <i class="bi bi-lock"></i>
                  </button>
                </td>
              </tr>
              <tr v-if="!shiftsLoading && shiftData.shifts.data.length === 0">
                <td colspan="7" class="text-center text-muted py-5">За этот период смен нет</td>
              </tr>
              <tr v-if="shiftsLoading">
                <td colspan="7" class="text-center py-4">
                  <span class="spinner-border text-primary" role="status"></span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="shiftData.shifts.last_page > 1" class="d-flex justify-content-center align-items-center gap-3 p-3 border-top">
          <button class="btn btn-sm btn-light border" :disabled="shiftData.shifts.current_page <= 1" @click="changeShiftPage(shiftData.shifts.current_page - 1)">Назад</button>
          <small class="text-muted">{{ shiftData.shifts.current_page }} из {{ shiftData.shifts.last_page }}</small>
          <button class="btn btn-sm btn-light border" :disabled="shiftData.shifts.current_page >= shiftData.shifts.last_page" @click="changeShiftPage(shiftData.shifts.current_page + 1)">Дальше</button>
        </div>
      </div>
    </template>

    <!-- ================= Внесения и изъятия ================= -->
    <template v-else>
      <div class="card border-0 shadow-sm rounded-4 p-3 mb-4">
        <div v-if="(opFilters as any).shift_id" class="alert alert-info py-2 d-flex align-items-center justify-content-between">
          <span>Показаны операции смены №{{ (opFilters as any).shift_id }}</span>
          <button class="btn btn-sm btn-light border" @click="clearShiftFilterOnOps">Все смены</button>
        </div>
        <div class="row g-3 align-items-end">
          <div class="col-6 col-md-3">
            <label for="op-from" class="form-label small text-muted">С даты</label>
            <input id="op-from" v-model="opFilters.date_from" type="date" class="form-control" @change="applyOpFilters" />
          </div>
          <div class="col-6 col-md-3">
            <label for="op-to" class="form-label small text-muted">По дату</label>
            <input id="op-to" v-model="opFilters.date_to" type="date" class="form-control" @change="applyOpFilters" />
          </div>
          <div class="col-6 col-md-3">
            <label for="op-user" class="form-label small text-muted">Кассир</label>
            <select id="op-user" v-model="opFilters.user_id" class="form-select" @change="applyOpFilters">
              <option value="">Все</option>
              <option v-for="c in opData.filters.cashiers" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </div>
          <div class="col-6 col-md-3">
            <label for="op-type" class="form-label small text-muted">Операция</label>
            <select id="op-type" v-model="opFilters.type" class="form-select" @change="applyOpFilters">
              <option value="">Все</option>
              <option value="deposit">Внесения</option>
              <option value="withdrawal">Изъятия</option>
            </select>
          </div>
        </div>
      </div>

      <div class="row g-2 g-md-3 mb-3 mb-md-4">
        <div class="col-6">
          <div class="card border-0 shadow-sm rounded-4 p-2 p-md-3 h-100 stat-card">
            <small class="text-muted">Внесено ({{ opData.totals.deposit.count }})</small>
            <div class="stat-val fw-bold text-success">+{{ money(opData.totals.deposit.amount) }}</div>
          </div>
        </div>
        <div class="col-6">
          <div class="card border-0 shadow-sm rounded-4 p-2 p-md-3 h-100 stat-card">
            <small class="text-muted">Изъято ({{ opData.totals.withdrawal.count }})</small>
            <div class="stat-val fw-bold text-danger">−{{ money(opData.totals.withdrawal.amount) }}</div>
          </div>
        </div>
      </div>

      <div class="card border-0 shadow-sm rounded-4 overflow-hidden">
        <div class="d-md-none">
          <div v-if="opsLoading" class="text-center py-4">
            <span class="spinner-border text-primary" role="status"></span>
          </div>
          <div v-else-if="opData.operations.data.length === 0" class="adm-empty">Операций нет</div>
          <div v-else class="adm-mlist">
            <div v-for="op in opData.operations.data" :key="op.id" class="adm-mcard">
              <div class="adm-mline">
                <span class="adm-mtitle">
                  <span class="badge me-1" :class="op.type === 'deposit' ? 'bg-success-subtle text-success' : 'bg-danger-subtle text-danger'">
                    {{ op.type === "deposit" ? "Внесение" : "Изъятие" }}
                  </span>
                  {{ op.user?.name || "—" }}
                </span>
                <span class="adm-mval" :class="op.type === 'deposit' ? 'text-success' : 'text-danger'">
                  {{ op.type === "deposit" ? "+" : "−" }}{{ money(op.amount) }}
                </span>
              </div>
              <div class="adm-msub">
                {{ formatTime(op.created_at) }} · смена №{{ op.pos_shift_id }}
                <template v-if="op.shift?.terminal?.name"> · {{ op.shift.terminal.name }}</template>
              </div>
              <div v-if="op.comment" class="small text-muted">{{ op.comment }}</div>
            </div>
          </div>
        </div>

        <div class="table-responsive d-none d-md-block">
          <table class="table table-hover align-middle mb-0">
            <thead>
              <tr class="small text-muted">
                <th class="ps-3">Время</th>
                <th>Операция</th>
                <th>Кассир</th>
                <th>Смена</th>
                <th>Комментарий</th>
                <th class="text-end pe-3">Сумма</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="op in opData.operations.data" :key="op.id">
                <td class="ps-3 small text-nowrap">{{ formatTime(op.created_at) }}</td>
                <td>
                  <span class="badge" :class="op.type === 'deposit' ? 'bg-success-subtle text-success' : 'bg-danger-subtle text-danger'">
                    {{ op.type === "deposit" ? "Внесение" : "Изъятие" }}
                  </span>
                </td>
                <td class="small">{{ op.user?.name || "—" }}</td>
                <td class="small">
                  №{{ op.pos_shift_id }}
                  <span class="text-muted">{{ op.shift?.terminal?.name || "" }}</span>
                </td>
                <td class="small text-muted">{{ op.comment || "" }}</td>
                <td class="text-end pe-3 fw-bold text-nowrap" :class="op.type === 'deposit' ? 'text-success' : 'text-danger'">
                  {{ op.type === "deposit" ? "+" : "−" }}{{ money(op.amount) }}
                </td>
              </tr>
              <tr v-if="!opsLoading && opData.operations.data.length === 0">
                <td colspan="6" class="text-center text-muted py-5">Операций нет</td>
              </tr>
              <tr v-if="opsLoading">
                <td colspan="6" class="text-center py-4">
                  <span class="spinner-border text-primary" role="status"></span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="opData.operations.last_page > 1" class="d-flex justify-content-center align-items-center gap-3 p-3 border-top">
          <button class="btn btn-sm btn-light border" :disabled="opData.operations.current_page <= 1" @click="changeOpPage(opData.operations.current_page - 1)">Назад</button>
          <small class="text-muted">{{ opData.operations.current_page }} из {{ opData.operations.last_page }}</small>
          <button class="btn btn-sm btn-light border" :disabled="opData.operations.current_page >= opData.operations.last_page" @click="changeOpPage(opData.operations.current_page + 1)">Дальше</button>
        </div>
      </div>
    </template>

    <!-- ================= Закрытие смены ================= -->
    <Teleport to="body">
      <div v-if="closing" class="modal d-block" tabindex="-1" style="background: rgba(0, 0, 0, 0.5)" @click.self="closing = null">
        <div class="modal-dialog modal-dialog-centered" style="max-width: 440px">
          <form class="modal-content rounded-4 border-0" @submit.prevent="submitClose">
            <div class="modal-header">
              <h5 class="modal-title fw-bold">Закрыть смену №{{ closing.shift.number }}</h5>
              <button type="button" class="btn-close" aria-label="Закрыть" @click="closing = null"></button>
            </div>
            <div class="modal-body">
              <p class="small text-muted">
                {{ register(closing.shift) }} · кассир {{ closing.shift.opened_by?.name || "—" }}. По учёту в ящике
                <b>{{ money(closing.shift.expected_now) }}</b>.
              </p>
              <label for="cl-counted" class="form-label small text-muted">Фактическая сумма в ящике (необязательно)</label>
              <input
                id="cl-counted"
                v-model="closing.counted"
                type="number"
                min="0"
                step="0.01"
                class="form-control mb-3"
                placeholder="Пусто — закрыть по учёту, без расхождения"
              />
              <label for="cl-reason" class="form-label small text-muted">Причина</label>
              <input
                id="cl-reason"
                v-model="closing.reason"
                type="text"
                maxlength="255"
                class="form-control"
                placeholder="Кассир не закрыл смену / тестовая смена"
                required
              />
              <div class="small text-muted mt-3">
                В отчёте будет отметка «закрыта администратором». Кассе придётся открыть новую смену.
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-light border" @click="closing = null">Отмена</button>
              <button type="submit" class="btn btn-danger" :disabled="closeBusy">
                <span v-if="closeBusy" class="spinner-border spinner-border-sm me-1"></span>Закрыть смену
              </button>
            </div>
          </form>
        </div>
      </div>
    </Teleport>

    <!-- ================= Окно отчёта ================= -->
    <Teleport to="body">
      <div v-if="report" class="modal d-block" tabindex="-1" style="background: rgba(0, 0, 0, 0.5)" @click.self="report = null">
        <div class="modal-dialog modal-dialog-scrollable" style="max-width: 420px">
          <div class="modal-content rounded-4 border-0">
            <div class="modal-header">
              <h5 class="modal-title fw-bold">
                {{ report.shift.is_open ? "X-отчёт" : "Z-отчёт" }} — смена №{{ report.shift.number }}
              </h5>
              <button type="button" class="btn-close" aria-label="Закрыть" @click="report = null"></button>
            </div>
            <div class="modal-body p-2 bg-light">
              <iframe
                :srcdoc="report.html"
                title="Отчёт смены"
                class="w-100 border bg-white"
                style="height: 65vh"
                sandbox=""
              ></iframe>
            </div>
            <div class="modal-footer">
              <button class="btn btn-light border" @click="report = null">Закрыть</button>
              <button class="btn btn-primary" @click="printReport"><i class="bi bi-printer me-1"></i> Печать</button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.stat-val {
  font-size: 1.5rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.shift-m.is-open {
  box-shadow: inset 4px 0 0 #3b82f6;
}
.shift-m-body {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin-top: 0.25rem;
  padding: 0.5rem 0.65rem;
  background: #f8fafc;
  border-radius: 10px;
}
@media (max-width: 767.98px) {
  .adm-shifts {
    padding: 0.75rem !important;
  }
  .adm-shifts h2 {
    font-size: 1.35rem;
  }
  .stat-card small {
    font-size: 0.7rem;
  }
  .stat-val {
    font-size: 1rem;
  }
  .adm-shifts .nav-link {
    padding: 0.45rem 0.8rem;
    font-size: 0.9rem;
    white-space: nowrap;
  }
}
</style>
