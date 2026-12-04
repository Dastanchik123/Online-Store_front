<script setup lang="ts">
import "~/assets/css/sales-ranking.css";
import SrFilters from "~/components/admin/sales-ranking/SrFilters.vue";
import SrKpi from "~/components/admin/sales-ranking/SrKpi.vue";
import SrTrendChart from "~/components/admin/sales-ranking/SrTrendChart.vue";
import SrProductsTable from "~/components/admin/sales-ranking/SrProductsTable.vue";
import SrSelfService from "~/components/admin/sales-ranking/SrSelfService.vue";
import SrQuick from "~/components/admin/sales-ranking/SrQuick.vue";
import SrCategories from "~/components/admin/sales-ranking/SrCategories.vue";
import SrChannelCompare from "~/components/admin/sales-ranking/SrChannelCompare.vue";
import SrHeatmap from "~/components/admin/sales-ranking/SrHeatmap.vue";
import SrDrawer from "~/components/admin/sales-ranking/SrDrawer.vue";

// Доступ — через существующую систему прав: reports.view (бэкенд проверяет то же право).
definePageMeta({ layout: "admin", middleware: "permission", permission: "reports.view" });
useHead({ title: "Рейтинг продаж" });

const api = useApi();
const ui = useUiStore();
const { filters, apiParams, reset, isDefault } = useSalesRankingFilters();

// Справочники фильтров (категории, кассы самообслуживания)
const options = ref<any>(null);
onMounted(async () => {
  try {
    options.value = await api.apiFetch("/reports/sales-ranking/filters", { noCache: true });
  } catch {
    options.value = { categories: [], terminals: [], currency: "сом" };
  }
});

// Обзор: KPI, быстрые срезы, сравнение каналов
const overview = useSrBlock<any>("overview", () => apiParams.value);
const currency = computed(() => overview.data.value?.currency || options.value?.currency || "сом");

const subtitle = computed(() => {
  const p = overview.data.value?.period;
  const period = p ? (p.date_from === p.date_to ? fmtDate(p.date_from) : `${fmtDate(p.date_from)} – ${fmtDate(p.date_to)}`) : SR_PRESETS.find((x) => x.value === filters.preset)?.label;
  return `Период: ${period || "…"} · Канал: ${srChannelLabel(filters.channel)}`;
});

// j) пустые состояния
const isEmpty = computed(() => {
  const k = overview.data.value?.kpi;
  return !!k && !overview.pending.value && Number(k.units.value) === 0 && Number(k.orders.value) === 0;
});
const emptyText = computed(() =>
  filters.channel === "self_checkout"
    ? "На кассе самообслуживания продаж за период нет"
    : filters.channel === "cashier"
      ? "На обычной кассе продаж за период нет"
      : "Продаж за период нет",
);

// Боковая панель товара
const drawerId = ref<number | null>(null);
const open = (id: number) => (drawerId.value = id);

// Клик по категории → фильтр таблицы товаров
const selectCategory = (id: number | null) => {
  filters.tcat = id && filters.tcat !== id ? id : null;
  nextTick(() => document.getElementById("sr-products")?.scrollIntoView({ behavior: "smooth", block: "start" }));
};

// Экспорт того, что на экране: те же фильтры, сортировка и категория, что у таблицы
const exporting = ref(false);
const doExport = async (format: "csv" | "xlsx" | "pdf") => {
  exporting.value = true;
  try {
    const params = { ...srProductParams(filters, apiParams.value), format };
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== "" && v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString();
    const p = overview.data.value?.period;
    const name = `sales-ranking-${p?.date_from || "period"}_${p?.date_to || ""}.${format}`;
    await api.downloadFile(`/reports/sales-ranking/export?${qs}`, name);
  } catch (e: any) {
    ui.addToast(e?.message || "Не удалось скачать файл", "error");
  } finally {
    exporting.value = false;
  }
};
</script>

<template>
  <div class="sr">
    <header class="sr-head">
      <div>
        <h1>Рейтинг продаж</h1>
        <p class="sr-sub" aria-live="polite">{{ subtitle }}</p>
      </div>
    </header>

    <SrFilters :filters="filters" :options="options" :is-default="isDefault" :exporting="exporting" @reset="reset" @export="doExport" />

    <SrKpi :data="overview.data.value" :pending="overview.pending.value" :error="overview.error.value" :compare="filters.compare" :channel="filters.channel" @retry="overview.reload" />

    <div v-if="isEmpty" class="sr-card sr-state" style="margin-bottom: 24px">
      <strong>{{ emptyText }}</strong>
      Выберите другой период или измените фильтры.
      <div>
        <button type="button" class="sr-btn sr-btn--primary" @click="filters.preset = '30d'">Показать 30 дней</button>
      </div>
    </div>

    <template v-else>
      <div class="sr-grid"><div class="sr-col-12"><SrTrendChart :params="apiParams" :categories="options?.categories || []" :currency="currency" /></div></div>
      <div class="sr-grid"><div class="sr-col-12"><SrProductsTable :filters="filters" :params="apiParams" :categories="options?.categories || []" :currency="currency" :compare="filters.compare" @open="open" @clear-category="filters.tcat = null" /></div></div>
    </template>

    <div class="sr-grid"><div class="sr-col-12"><SrSelfService :params="apiParams" :currency="currency" @open="open" /></div></div>

    <template v-if="!isEmpty">
      <div class="sr-grid">
        <div class="sr-col-12">
          <SrQuick :data="overview.data.value" :pending="overview.pending.value" :error="overview.error.value" :params="apiParams" :compare="filters.compare" @open="open" @retry="overview.reload" />
        </div>
      </div>
      <div class="sr-grid"><div class="sr-col-12"><SrCategories :params="apiParams" :currency="currency" :channel="filters.channel" :compare="filters.compare" @select="selectCategory" @open="open" /></div></div>
      <div class="sr-grid"><div class="sr-col-12"><SrChannelCompare :data="overview.data.value" :pending="overview.pending.value" :error="overview.error.value" :currency="currency" @retry="overview.reload" /></div></div>
      <div class="sr-grid"><div class="sr-col-12"><SrHeatmap :params="apiParams" @open="open" /></div></div>
    </template>

    <SrDrawer :product-id="drawerId" :params="apiParams" :currency="currency" @close="drawerId = null" />
  </div>
</template>
