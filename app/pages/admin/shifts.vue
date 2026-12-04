<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "permission",
  permission: "shifts.view",
});

const uiStore = useUiStore();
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
  <div class="p-4 animate-fade-in">
    <div class="mb-4">
      <h2 class="fw-bold mb-1">Кассовые смены</h2>
      <p class="text-muted mb-0">
        Открытия и закрытия смен, X/Z-отчёты, внесения и изъятия наличных. Отчёты нефискальные.
      </p>
    </div>

    <ul class="nav nav-pills mb-3 gap-2">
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

      <div class="row g-3 mb-4">
        <div class="col-md-4">
          <div class="card border-0 shadow-sm rounded-4 p-3 h-100">
            <small class="text-muted">Смен за период</small>
            <div class="fs-4 fw-bold">{{ shiftData.totals.count }}</div>
          </div>
        </div>
        <div class="col-md-4">
          <div class="card border-0 shadow-sm rounded-4 p-3 h-100">
            <small class="text-muted">Недостачи</small>
            <div class="fs-4 fw-bold" :class="{ 'text-danger': shiftData.totals.shortage < 0 }">
              {{ money(-shiftData.totals.shortage) }}
            </div>
          </div>
        </div>
        <div class="col-md-4">
          <div class="card border-0 shadow-sm rounded-4 p-3 h-100">
            <small class="text-muted">Излишки</small>
            <div class="fs-4 fw-bold">{{ money(shiftData.totals.surplus) }}</div>
          </div>
        </div>
      </div>

      <div class="card border-0 shadow-sm rounded-4">
        <div class="table-responsive">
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

      <div class="row g-3 mb-4">
        <div class="col-md-6">
          <div class="card border-0 shadow-sm rounded-4 p-3 h-100">
            <small class="text-muted">Внесено ({{ opData.totals.deposit.count }})</small>
            <div class="fs-4 fw-bold text-success">+{{ money(opData.totals.deposit.amount) }}</div>
          </div>
        </div>
        <div class="col-md-6">
          <div class="card border-0 shadow-sm rounded-4 p-3 h-100">
            <small class="text-muted">Изъято ({{ opData.totals.withdrawal.count }})</small>
            <div class="fs-4 fw-bold text-danger">−{{ money(opData.totals.withdrawal.amount) }}</div>
          </div>
        </div>
      </div>

      <div class="card border-0 shadow-sm rounded-4">
        <div class="table-responsive">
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
