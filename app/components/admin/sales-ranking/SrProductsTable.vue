<script setup lang="ts">
import SrBlock from "./SrBlock.vue";
import SrDelta from "./SrDelta.vue";
import SrSparkline from "./SrSparkline.vue";
import type { SrFilters } from "~/composables/useSalesRanking";

const props = defineProps<{ filters: SrFilters; params: Record<string, any>; categories: any[]; currency: string; compare: boolean }>();
const emit = defineEmits<{ (e: "open", id: number): void; (e: "clear-category"): void }>();

const PER_PAGE = 20;
const blockParams = () => ({ ...srProductParams(props.filters, props.params), page: props.filters.page, per_page: PER_PAGE });
const { data, pending, error, reload } = useSrBlock<any>("products", blockParams);

const tcatName = computed(() => props.categories.find((c) => c.id === props.filters.tcat)?.name);

const columns = computed(() => {
  const cols: { key: string; label: string; sort?: string; num?: boolean }[] = [
    { key: "name", label: "Товар", sort: "name" },
    { key: "category", label: "Категория" },
    { key: "units", label: "Продано", sort: "units", num: true },
    { key: "revenue", label: "Выручка", sort: "revenue", num: true },
  ];
  if (data.value?.has_cost) cols.push({ key: "profit", label: "Прибыль", sort: "profit", num: true });
  cols.push({ key: "share", label: "Доля", sort: "revenue", num: true }, { key: "velocity", label: "Шт./день", sort: "velocity", num: true });
  if (props.compare) cols.push({ key: "change", label: "Изм.", sort: "change", num: true });
  cols.push(
    { key: "stock", label: "Остаток", sort: "stock", num: true },
    { key: "runway", label: "Хватит на", num: true },
    { key: "ss", label: "Самообсл.", sort: "ss_share", num: true },
    { key: "spark", label: "Динамика" },
  );
  return cols;
});

const setSort = (key: string) => {
  if (props.filters.sort === key) props.filters.dir = props.filters.dir === "desc" ? "asc" : "desc";
  else {
    props.filters.sort = key;
    props.filters.dir = key === "name" ? "asc" : "desc";
  }
};
const quick = computed({
  get: () => (["units", "revenue", "velocity"].includes(props.filters.sort) ? props.filters.sort : ""),
  set: (v: string) => {
    props.filters.sort = v;
    props.filters.dir = "desc";
  },
});
const ariaSort = (c: any) => (c.sort && props.filters.sort === c.sort ? (props.filters.dir === "asc" ? "ascending" : "descending") : "none");
const unitSuffix = (u: string) => (u && u !== "шт" ? ` ${u}` : "");
const hasData = computed(() => !!data.value);
const emptyTable = computed(() => hasData.value && data.value.data.length === 0);
</script>

<template>
  <section id="sr-products" class="sr-card" aria-labelledby="sr-products-title">
    <div class="sr-card__head">
      <div>
        <h2 id="sr-products-title" class="sr-card__title">Рейтинг товаров</h2>
        <div v-if="data" class="sr-hint">{{ fmtInt(data.total) }} {{ data.total === 1 ? "товар" : "товаров" }}</div>
      </div>
      <div class="sr-seg" role="radiogroup" aria-label="Быстрая сортировка">
        <label><input v-model="quick" type="radio" value="units" name="sr-quick-sort" /><span>По количеству</span></label>
        <label><input v-model="quick" type="radio" value="revenue" name="sr-quick-sort" /><span>По выручке</span></label>
        <label><input v-model="quick" type="radio" value="velocity" name="sr-quick-sort" /><span>По скорости</span></label>
      </div>
    </div>

    <div v-if="filters.tcat" style="margin-bottom: 16px">
      <span class="sr-chip">
        Категория: {{ tcatName || `№${filters.tcat}` }}
        <button type="button" aria-label="Сбросить фильтр по категории" @click="emit('clear-category')">×</button>
      </span>
    </div>

    <SrBlock :pending="pending" :error="error" :has-data="hasData" skeleton="table" :rows="8" @retry="reload">
      <div v-if="emptyTable" class="sr-state"><strong>Товаров не найдено</strong>Измените фильтры или период.</div>
      <div v-else-if="data" class="sr-table-wrap">
        <table class="sr-table sr-table--cards">
          <thead>
            <tr>
              <th v-for="(c, i) in columns" :key="c.key" :class="[{ num: c.num, sticky: i === 0 }]" :aria-sort="ariaSort(c)">
                <button v-if="c.sort" type="button" class="sr-sortbtn" :data-active="filters.sort === c.sort" :aria-label="`Сортировать по: ${c.label}`" @click="setSort(c.sort!)">
                  {{ c.label }}
                  <svg viewBox="0 0 10 10" aria-hidden="true"><path v-if="filters.sort !== c.sort || filters.dir === 'desc'" d="M5 8L1 3h8z" fill="currentColor" /><path v-else d="M5 2l4 5H1z" fill="currentColor" /></svg>
                </button>
                <template v-else>{{ c.label }}</template>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in data.data" :key="r.id" class="is-clickable" tabindex="0" :aria-label="`Открыть товар ${r.name}`" @click="emit('open', r.id)" @keydown.enter="emit('open', r.id)">
              <td class="sticky">
                <span class="sr-name"><span class="rank" style="color: var(--sr-muted); margin-right: 8px">{{ r.rank }}</span>{{ r.name }}</span>
              </td>
              <td class="cat" data-label="Категория"><span class="sr-hint">{{ r.category || "—" }}</span></td>
              <td class="num" data-label="Продано">{{ fmtQty(r.units) }}<small class="sr-hint">{{ unitSuffix(r.unit) }}</small></td>
              <td class="num" data-label="Выручка">{{ fmtMoney(r.revenue, currency) }}</td>
              <td v-if="data.has_cost" class="num" data-label="Прибыль">{{ r.profit === null ? "—" : fmtMoney(r.profit, currency) }}</td>
              <td class="num" data-label="Доля выручки">{{ fmtPct(r.share_revenue) }}</td>
              <td class="num" data-label="В день">{{ fmtVelocity(r.velocity) }}</td>
              <td v-if="compare" class="num" data-label="Изменение"><SrDelta :pct="r.change_pct" label="Изменение" /></td>
              <td class="num" data-label="Остаток">{{ r.stock === null ? "—" : fmtQty(r.stock) }}</td>
              <td class="num" data-label="Хватит на">{{ r.days_of_stock === null ? "—" : `${fmtInt(r.days_of_stock)} дн.` }}</td>
              <td class="num" data-label="Самообслуж.">{{ fmtPct(r.ss_share, 0) }}</td>
              <td class="wide" data-label="Динамика"><SrSparkline :values="r.spark" /></td>
            </tr>
          </tbody>
        </table>
      </div>

      <nav v-if="data && data.last_page > 1" class="sr-pager" aria-label="Страницы таблицы товаров">
        <span class="sr-hint">Страница {{ data.page }} из {{ data.last_page }}</span>
        <span style="display: inline-flex; gap: 8px">
          <button type="button" class="sr-btn sr-btn--sm" :disabled="data.page <= 1" @click="filters.page = data.page - 1">← Назад</button>
          <button type="button" class="sr-btn sr-btn--sm" :disabled="data.page >= data.last_page" @click="filters.page = data.page + 1">Далее →</button>
        </span>
      </nav>
    </SrBlock>
  </section>
</template>
