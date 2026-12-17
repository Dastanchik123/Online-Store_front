<script setup lang="ts">
import { ref, onMounted, computed, watch } from "vue";
const { getAccountingReports } = useAccounting();

definePageMeta({
  layout: "admin",
  middleware: "admin",
});

const loading = ref(true);
const isInitialLoading = ref(true);
const reports = ref<any>(null);
const authStore = useAuthStore();
const today = new Date().toLocaleDateString("en-CA");
const filters = ref({
  date_from: today,
  date_to: today,
  user_id: "",
});

const staffList = ref<any[]>([]);
const isReturnsModalOpen = ref(false);

const fetchStaff = async () => {
  try {
    const config = useRuntimeConfig();
    const data: any = await $fetch("/pos/staff", {
      baseURL: config.public.apiBase,
      headers: { Authorization: `Bearer ${useAuthStore().token}` },
    });
    staffList.value = data;
  } catch (error) {
    console.error("Staff fetch error:", error);
  }
};


const reportError = ref("");
let requestNo = 0;

const loadReports = async () => {
  const { date_from, date_to } = filters.value;
  if (date_from && date_to && date_from > date_to) {
    reportError.value = "Дата «до» раньше даты «от» — исправьте период.";
    reports.value = null;
    loading.value = false;
    isInitialLoading.value = false;
    return;
  }
  const current = ++requestNo;
  loading.value = true;
  reportError.value = "";
  try {
    // Стоимость склада считает сервер вместе с отчётом (StockValue)
    const reportData: any = await getAccountingReports(filters.value);
    // Пока ждали ответ, фильтр уже сменили — этот ответ устарел
    if (current !== requestNo) return;

    const data = reportData?.data || reportData;
    const summary = data?.summary || data;

    reports.value = {
      ...summary,
      recent_transactions:
        data?.recent_transactions || reportData?.recent_transactions || [],
      chart_data: data?.chart_data || reportData?.chart_data || [],
      // Без закупочных цен себестоимость склада — 0, а не прикидка «70% от цены»
      inventory_market_value: summary?.inventory_market_value ?? 0,
      inventory_cost_estimate: summary?.inventory_cost_estimate ?? 0,
      revenue:
        summary?.revenue ??
        summary?.total_revenue ??
        summary?.total_sales ??
        summary?.total_income,
      total_costs:
        summary?.total_costs ??
        summary?.total_expenses ??
        summary?.expenses ??
        summary?.total_expense ??
        0,
      net_profit_estimate:
        summary?.net_profit_estimate ?? summary?.profit ?? summary?.net_profit,
      total_debts: summary?.total_debts ?? summary?.total_debt ?? 0,
      avg_income_30: summary?.avg_income_30 || 0,
    };
  } catch (error) {
    if (current !== requestNo) return;
    // Цифры прошлого периода не оставляем — их приняли бы за новые
    reports.value = null;
    reportError.value = apiErrorMessage(error, "Не удалось загрузить отчёт");
  } finally {
    if (current === requestNo) {
      loading.value = false;
      isInitialLoading.value = false;
    }
  }
};

const formatPrice = (price: any) => {
  return parseFloat(price || 0).toLocaleString("ru-RU") + " сом";
};

const currentDate = computed(() => {
  return new Date().toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
});

onMounted(() => {
  loadReports();
  fetchStaff();
});

watch(filters, loadReports, { deep: true });
</script>

<template>
  <div class="dashboard-page p-3 p-md-4 animate-fade-in">
    <div class="row align-items-end g-3 mb-4 mb-md-5">
      <div class="col-12 col-xxl">
        <div
          class="badge bg-primary-subtle text-primary rounded-pill px-3 py-2 mb-2 fw-bold"
          style="font-size: 0.75rem; letter-spacing: 0.5px"
        >
          <i class="bi bi-calendar3 me-2"></i>{{ currentDate }}
        </div>
        <h1 class="dash-title fw-bold text-dark-blue mb-1">
          С возвращением, Администратор! 👋
        </h1>
        <p class="text-muted mb-0">
          {{
            filters.date_from || filters.date_to
              ? "Вот отчет за выбранный период."
              : "Вот что произошло в вашем магазине сегодня."
          }}
        </p>
      </div>
      <div class="col-12 col-xxl-auto">
        <div
          class="dash-filters bg-white p-2 rounded-4 shadow-sm border border-light"
        >
          <div class="dash-filter dash-filter-staff">
            <span
              class="small text-muted fw-bold text-uppercase ls-1"
              style="font-size: 0.75rem"
              >Сотрудник</span
            >
            <select
              v-model="filters.user_id"
              class="form-select form-select-sm border-0 bg-light rounded-pill px-3 fw-bold text-dark"
              style="font-size: 0.875rem"
            >
              <option value="">Все</option>
              <option
                v-for="staff in staffList"
                :key="staff.id"
                :value="staff.id"
              >
                {{ staff.name }}
              </option>
            </select>
          </div>
          <div class="dash-filter">
            <span
              class="small text-muted fw-bold text-uppercase ls-1"
              style="font-size: 0.75rem"
              >От</span
            >
            <input
              type="date"
              v-model="filters.date_from"
              class="form-control form-control-sm border-0 bg-light rounded-pill px-3 fw-bold text-dark"
              style="font-size: 0.875rem"
            />
          </div>
          <div class="dash-filter">
            <span
              class="small text-muted fw-bold text-uppercase ls-1"
              style="font-size: 0.75rem"
              >До</span
            >
            <input
              type="date"
              v-model="filters.date_to"
              class="form-control form-control-sm border-0 bg-light rounded-pill px-3 fw-bold text-dark"
              style="font-size: 0.875rem"
            />
          </div>
          <div class="dash-actions">
            <button
              class="btn btn-refresh shadow-none border-0 rounded-pill px-3 py-2 text-primary hover-bg-light"
              @click="loadReports"
              :disabled="loading"
              title="Обновить"
            >
              <i
                class="bi bi-arrow-clockwise fs-5"
                :class="{ spin: loading }"
              ></i>
            </button>
            <div class="vr mx-1 my-1 opacity-10 d-none d-md-block"></div>
            <button
              class="btn btn-refresh shadow-none border-0 rounded-pill px-3 py-2 text-danger hover-bg-light"
              @click="isReturnsModalOpen = true"
            >
              <i class="bi bi-arrow-counterclockwise fs-5"></i>
              <span class="ms-2 small fw-bold">Возвраты</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div
      v-if="reportError"
      class="alert alert-danger d-flex justify-content-between align-items-center rounded-4"
    >
      <span><i class="bi bi-exclamation-triangle me-2"></i>{{ reportError }}</span>
      <button type="button" class="btn btn-sm btn-outline-danger rounded-pill px-3" @click="loadReports">
        Повторить
      </button>
    </div>

    <div
      v-if="reports?.orders_without_cost_count > 0"
      class="alert alert-warning rounded-4 small"
    >
      <i class="bi bi-exclamation-triangle me-2"></i>
      Прибыль завышена: в {{ reports.orders_without_cost_count }} из {{ reports.orders_count }} чеков есть
      товары без закупочной цены (себестоимость считается нулевой).
      <NuxtLink v-if="authStore.isAdmin" to="/admin/analytics" class="alert-link">Подробнее по чекам</NuxtLink>
    </div>

    <div v-if="isInitialLoading" class="row g-2 g-md-4 mb-4 mb-md-5">
      <div v-for="i in 4" :key="i" class="col-6 col-xl-3">
        <div class="card border-0 shadow-sm rounded-4 p-4 animate-pulse">
          <div
            class="bg-light rounded-circle mb-3"
            style="height: 48px; width: 48px"
          ></div>
          <div
            class="bg-light rounded-2 mb-2"
            style="height: 15px; width: 40%"
          ></div>
          <div
            class="bg-light rounded-2"
            style="height: 30px; width: 70%"
          ></div>
        </div>
      </div>
    </div>

    <div
      v-else-if="reports"
      class="row g-2 g-md-4 mb-4 mb-md-5"
      :class="{ 'opacity-75 transition-all': loading }"
    >
      <div class="col-6 col-xl-3">
        <div class="stat-card glass-card luxury-blue">
          <div class="card-content">
            <div class="icon-box">
              <i class="bi bi-wallet2"></i>
            </div>
            <div class="info">
              <span class="label">ОБЩАЯ ВЫРУЧКА</span>
              <h2 class="amount">
                <UiCountUp :value="reports.revenue" suffix=" сом" />
              </h2>
            </div>
          </div>
          <div class="card-wave"></div>
        </div>
      </div>

      <div class="col-6 col-xl-3">
        <div class="stat-card glass-card luxury-rose">
          <div class="card-content">
            <div class="icon-box">
              <i class="bi bi-cart-dash"></i>
            </div>
            <div class="info">
              <span class="label">РАСХОДЫ / ЗАКУПКИ</span>
              <h2 class="amount">
                <UiCountUp :value="reports.total_costs" suffix=" сом" />
              </h2>
            </div>
          </div>
          <div class="card-wave red"></div>
        </div>
      </div>

      <div class="col-6 col-xl-3">
        <div class="stat-card glass-card luxury-emerald">
          <div class="card-content">
            <div class="icon-box">
              <i class="bi bi-graph-up-arrow"></i>
            </div>
            <div class="info">
              <span
                class="label"
                title="Выручка − возвраты − себестоимость проданного − расходы + прочие доходы"
                >ЧИСТАЯ ПРИБЫЛЬ
                <i class="bi bi-info-circle small opacity-50 ms-1"></i>
              </span>
              <h2 class="amount">
                <UiCountUp :value="reports.net_profit_estimate" suffix=" сом" />
              </h2>
            </div>
          </div>
          <div class="card-wave green"></div>
        </div>
      </div>

      <div class="col-6 col-xl-3">
        <div class="stat-card glass-card luxury-amber">
          <div class="card-content">
            <div class="icon-box">
              <i class="bi bi-person-exclamation"></i>
            </div>
            <div class="info">
              <span class="label">ДОЛГИ КЛИЕНТОВ</span>
              <h2 class="amount">
                <UiCountUp :value="reports.total_debts" suffix=" сом" />
              </h2>
            </div>
          </div>
          <div class="card-wave yellow"></div>
        </div>
      </div>
    </div>

    <div
      v-if="!isInitialLoading && reports"
      class="row g-4"
      :class="{ 'opacity-75 transition-all': loading }"
    >
      <div class="col-lg-8">
        <div
          class="card border-0 shadow-sm rounded-4 luxury-table-card overflow-y-auto"
          style="max-height: 500px"
        >
          <div
            class="p-3 p-md-4 d-flex justify-content-between align-items-center gap-2 border-bottom"
          >
            <h5 class="fw-bold mb-0 text-dark-blue fs-6 fs-md-5">
              <i
                class="bi bi-clock-history me-2 text-primary"
                :class="{ spin: loading }"
              ></i
              >Последние транзакции
            </h5>
            <NuxtLink
              to="/admin/orders"
              class="btn btn-link text-primary text-decoration-none small fw-bold text-nowrap"
            >
              Все заказы <i class="bi bi-arrow-right ms-1"></i>
            </NuxtLink>
          </div>
          <div class="table-responsive-cards">
            <table class="table table-hover align-middle mb-0 custom-table">
              <thead class="d-none d-lg-table-header-group">
                <tr>
                  <th class="ps-4">Наименование / Описание</th>
                  <th>Тип</th>
                  <th>Сотрудник</th>
                  <th class="text-end">Сумма</th>
                  <th class="pe-4 text-end">Дата и время</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(tx, idx) in reports?.recent_transactions"
                  :key="idx"
                  class="transaction-row"
                >
                  <td class="ps-4" data-label="Описание">
                    <div class="d-flex align-items-center">
                      <div
                        class="avatar-sm rounded-3 bg-light d-flex align-items-center justify-content-center me-3 d-none d-lg-flex"
                      >
                        <i
                          :class="
                            tx.type === 'income'
                              ? 'bi bi-arrow-down-left-circle text-success'
                              : 'bi bi-arrow-up-right-circle text-danger'
                          "
                          class="fs-5"
                        ></i>
                      </div>
                      <div>
                        <div class="fw-bold text-dark small">
                          {{ tx.description }}
                        </div>
                        <div class="text-muted" style="font-size: 0.75rem">
                          ID: #{{ tx.id }}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td data-label="Тип">
                    <span
                      v-if="tx.type === 'income'"
                      class="badge-modern income"
                      >Доход</span
                    >
                    <span v-else class="badge-modern expense">Расход</span>
                  </td>
                  <td data-label="Сотрудник">
                    <div v-if="tx.user_id" class="small fw-bold">
                      <i class="bi bi-person me-1"></i>
                      {{ tx.user?.name || "ID:" + tx.user_id }}
                    </div>
                    <div v-else class="text-muted small opacity-50">
                      Система
                    </div>
                  </td>
                  <td data-label="Сумма" class="text-end fw-bold">
                    <span
                      :class="
                        tx.type === 'income' ? 'text-success' : 'text-danger'
                      "
                    >
                      {{ tx.type === "income" ? "+" : "-"
                      }}{{ formatPrice(tx.amount) }}
                    </span>
                  </td>
                  <td data-label="Дата" class="pe-4 text-end text-muted small">
                    <div class="fw-bold text-dark">
                      {{ new Date(tx.created_at).toLocaleDateString() }}
                    </div>
                    <div style="font-size: 0.75rem">
                      {{
                        new Date(tx.created_at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      }}
                    </div>
                  </td>
                </tr>
                <tr v-if="!reports?.recent_transactions?.length">
                  <td colspan="5" class="text-center py-5">
                    <i class="bi bi-inbox fs-1 opacity-10 d-block mb-3"></i>
                    <span class="text-muted fw-semi-bold"
                      >Транзакции пока отсутствуют</span
                    >
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="col-lg-4">
        <div
          class="card border-0 shadow-sm rounded-4 h-100 p-0 overflow-hidden"
          style="background: #ffffff"
        >
          <div class="p-3 p-md-4 bg-dark text-white">
            <h5 class="fw-bold mb-0">Динамика за 30 дней</h5>
            <p class="small text-white-50 mb-0">Ежедневный доход</p>

            <div class="chart-container mt-4" style="height: 120px">
              <svg
                viewBox="0 0 300 100"
                class="w-100 h-100"
                preserveAspectRatio="none"
              >
                <defs>
                  <linearGradient
                    id="chartGradient"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.8" />
                    <stop offset="100%" stop-color="#38bdf8" stop-opacity="0" />
                  </linearGradient>
                </defs>

                <path
                  v-if="reports.chart_data && reports.chart_data.length"
                  :d="`M 0,100 ${reports.chart_data
                    .map(
                      (d: any, i: number) =>
                        `L ${i * (300 / 29)},${
                          100 -
                          (d.total /
                            (Math.max(
                              ...reports.chart_data.map((x: any) => x.total)
                            ) || 1)) *
                            80
                        }`
                    )
                    .join(' ')} L 300,100 Z`"
                  fill="url(#chartGradient)"
                />

                <path
                  v-if="reports.chart_data && reports.chart_data.length"
                  :d="`M 0,${
                    100 -
                    (reports.chart_data[0].total /
                      (Math.max(...reports.chart_data.map((x: any) => x.total)) ||
                        1)) *
                      80
                  } ${reports.chart_data
                    .map(
                      (d: any, i: number) =>
                        `L ${i * (300 / 29)},${
                          100 -
                          (d.total /
                            (Math.max(
                              ...reports.chart_data.map((x: any) => x.total)
                            ) || 1)) *
                            80
                        }`
                    )
                    .join(' ')}`"
                  fill="none"
                  stroke="#38bdf8"
                  stroke-width="3"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </div>
            <div
              class="d-flex justify-content-between mt-2 small text-white-50"
            >
              <span>{{ reports.chart_data[0]?.date }}</span>
              <span>{{
                reports.chart_data[reports.chart_data.length - 1]?.date
              }}</span>
            </div>
          </div>

          <div class="p-3 p-md-4">
            <div class="d-flex justify-content-between align-items-center mb-3">
              <span class="small text-muted fw-bold">АНАЛИТИКА</span>
              <span class="badge bg-primary-subtle text-primary">30 дней</span>
            </div>

            <div class="mb-3">
              <div class="small text-muted mb-1">Средний доход в день</div>
              <h4 class="fw-bold mb-0">
                <UiCountUp :value="reports.avg_income_30" suffix=" сом" />
              </h4>
            </div>

            <div class="actions-grid pt-3 border-top">
              <NuxtLink
                to="/admin/purchases"
                class="btn btn-outline-primary rounded-pill w-100 mb-2 py-2 fw-bold small"
              >
                <i class="bi bi-plus-circle me-1"></i> Принять товар
              </NuxtLink>
              <NuxtLink
                to="/admin/inventory"
                class="btn btn-outline-secondary rounded-pill w-100 py-2 fw-bold small"
              >
                <i class="bi bi-clipboard-check me-1"></i> Инвентаризация
              </NuxtLink>
            </div>
          </div>
        </div>
      </div>
    </div>

    <AdminReturnsHistoryModal
      :show="isReturnsModalOpen"
      @close="isReturnsModalOpen = false"
    />
  </div>
</template>

<style scoped>
.dashboard-page {
  background-color: #f8fafc;
  min-height: 100vh;
  min-height: 100dvh;
}

.text-dark-blue {
  color: #0f172a;
}

.dash-title {
  font-size: clamp(1.3rem, 1rem + 1.5vw, 2rem);
}
@media (min-width: 768px) {
  .fs-md-5 {
    font-size: 1.25rem !important;
  }
}

/* Панель фильтров: на десктопе — одна строка, на телефоне/планшете
   переносится (сотрудник во всю ширину, даты по половине, кнопки ниже) —
   раньше строка шириной ~740px растягивала страницу вбок на телефоне */
.dash-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
}
.dash-filter {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex: 1 1 140px;
  min-width: 0;
}
.dash-filter > .form-control,
.dash-filter > .form-select {
  flex: 1;
  min-width: 0;
}
.dash-filter-staff {
  flex-basis: 100%;
}
.dash-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex: 1 1 100%;
  justify-content: flex-end;
}
/* ≥768: поля фиксированной ширины, лишнее переносится само — в одну
   строку вся панель (~740px) влезает только на широком десктопе */
@media (min-width: 768px) {
  .dash-filter,
  .dash-filter-staff {
    flex: 0 0 auto;
  }
  .dash-filter > .form-control,
  .dash-filter > .form-select {
    width: 140px;
    flex: none;
  }
  .dash-actions {
    flex: 0 0 auto;
  }
}

.btn-refresh {
  background: white;
  border: 1px solid #e2e8f0;
  color: #64748b;
  font-weight: 600;
  transition: 0.3s cubic-bezier(0.4, 0, 0.2, 1); transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}
.btn-refresh:hover:not(:disabled) {
  background: #f1f5f9;
  color: #0f172a;
  transform: translateY(-1px);
}
.spin {
  animation: rotate 1s linear infinite;
}
@keyframes rotate {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.stat-card {
  position: relative;
  overflow: hidden;
  border-radius: 24px;
  padding: 24px;
  min-height: 140px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  transition: 0.4s cubic-bezier(0.4, 0, 0.2, 1); transition-property: background-color, border-color, box-shadow, color, opacity, transform;
  border: 1px solid rgba(255, 255, 255, 0.4);
}

.stat-card:hover {
  transform: translateY(-8px) scale(1.02);
  box-shadow: 0 20px 40px rgba(0, 0, 0, 0.1);
}

.card-content {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
}

.icon-box {
  width: 52px;
  height: 52px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.2);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.5rem;
  color: white;
  margin-right: 20px;
  box-shadow: 0 8px 16px rgba(0, 0, 0, 0.05);
}

.info .label {
  font-size: 0.75rem;
  font-weight: 800;
  color: rgba(255, 255, 255, 0.8);
  letter-spacing: 1px;
}

.info .amount {
  font-size: 1.5rem;
  font-weight: 800;
  color: white;
  margin-bottom: 0;
  margin-top: 4px;
}

/* Телефон: карточки по две в ряд — компактнее, иконка над суммой */
@media (max-width: 575.98px) {
  .stat-card {
    padding: 14px;
    min-height: 0;
    border-radius: 18px;
  }
  .card-content {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
  .icon-box {
    width: 36px;
    height: 36px;
    font-size: 1.125rem;
    border-radius: 12px;
    margin-right: 0;
  }
  .info .label {
    font-size: 0.75rem;
    letter-spacing: 0.5px;
  }
  .info .amount {
    font-size: 1.125rem;
    word-break: break-word;
  }
}
/* Подпрыгивание при наведении — только там, где есть мышь */
@media (hover: none) {
  .stat-card:hover {
    transform: none;
    box-shadow: none;
  }
}

.luxury-blue {
  background: linear-gradient(135deg, #3b82f6 0%, #1e40af 100%);
}
.luxury-rose {
  background: linear-gradient(135deg, #f43f5e 0%, #9f1239 100%);
}
.luxury-emerald {
  background: linear-gradient(135deg, #10b981 0%, #064e3b 100%);
}
.luxury-amber {
  background: linear-gradient(135deg, #f59e0b 0%, #92400e 100%);
}

.card-wave {
  position: absolute;
  top: 0;
  right: 0;
  width: 150px;
  height: 150px;
  background: radial-gradient(
    circle,
    rgba(255, 255, 255, 0.15) 0%,
    transparent 70%
  );
  transform: translate(30%, -30%);
  z-index: 1;
}

.card-wave.red {
  background: radial-gradient(
    circle,
    rgba(255, 255, 255, 0.2) 0%,
    transparent 70%
  );
}
.card-wave.green {
  background: radial-gradient(
    circle,
    rgba(255, 255, 255, 0.2) 0%,
    transparent 70%
  );
}
.card-wave.yellow {
  background: radial-gradient(
    circle,
    rgba(255, 255, 255, 0.2) 0%,
    transparent 70%
  );
}

.luxury-table-card {
  background: white;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.03);
  border: 1px solid rgba(0, 0, 0, 0.05) !important;
}

.custom-table thead th {
  background: #f8fafc;
  padding: 18px 15px;
  color: #64748b;
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  border-bottom: 1px solid #f1f5f9;
}

.transaction-row {
  transition: background 0.2s;
}

.transaction-row:hover {
  background-color: #f8fafc;
}

.avatar-sm {
  width: 40px;
  height: 40px;
  box-shadow: 0 4px 8px rgba(0, 0, 0, 0.03);
}

.badge-modern {
  padding: 6px 16px;
  border-radius: 50px;
  font-size: 0.75rem;
  font-weight: 700;
}

.badge-modern.income {
  background: rgba(34, 197, 94, 0.1);
  color: #10b981;
}

.badge-modern.expense {
  background: rgba(239, 68, 68, 0.1);
  color: #f43f5e;
}

.storage-status-card {
  background: linear-gradient(165deg, #1e293b 0%, #0f172a 100%);
  position: relative;
  overflow: hidden;
}

.progress-circle-glow {
  width: 200px;
  height: 200px;
  border-radius: 50%;
  border: 10px solid rgba(59, 130, 246, 0.2);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 0 40px rgba(59, 130, 246, 0.2);
}

.circle-inner {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.action-btn {
  display: block;
  width: 100%;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: white;
  padding: 12px 20px;
  border-radius: 14px;
  margin-bottom: 12px;
  text-decoration: none;
  font-weight: 600;
  font-size: 0.875rem;
  transition: 0.3s ease; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}

.action-btn:hover {
  background: rgba(255, 255, 255, 0.2);
  transform: translateX(5px);
  color: white;
}

.animate-fade-in {
  animation: fadeIn 0.6s ease-out;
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

.animate-pulse {
  animation: pulse 2s infinite;
}

@keyframes pulse {
  0% {
    opacity: 1;
  }
  50% {
    opacity: 0.6;
  }
  100% {
    opacity: 1;
  }
}
</style>
