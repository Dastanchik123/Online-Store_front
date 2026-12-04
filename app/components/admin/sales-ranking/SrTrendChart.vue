<script setup lang="ts">
import SrBlock from "./SrBlock.vue";
import SrStackedBars from "./SrStackedBars.vue";

const props = defineProps<{ params: Record<string, any>; categories: any[]; currency: string }>();

const metric = ref<"revenue" | "units">("revenue");
const picks = ref<{ type: "product" | "category"; id: number; name: string }[]>([]);

const chartParams = () => ({
  ...props.params,
  compare_products: picks.value.filter((p) => p.type === "product").map((p) => p.id).join(","),
  compare_categories: picks.value.filter((p) => p.type === "category").map((p) => p.id).join(","),
});
const { data, pending, error, reload } = useSrBlock<any>("chart", chartParams);

// ── выбор до 5 товаров/категорий для сравнения ──
const api = useApi();
const query = ref("");
const suggestions = ref<any[]>([]);
const showSuggest = ref(false);
let t: any;
const search = () => {
  clearTimeout(t);
  if (query.value.trim().length < 2) {
    suggestions.value = [];
    return;
  }
  t = setTimeout(async () => {
    try {
      const res: any = await api.apiFetch("/reports/sales-ranking/products", {
        params: { preset: props.params.preset, date_from: props.params.date_from, date_to: props.params.date_to, search: query.value.trim(), per_page: 8, only_sold: 0, channel: "all" },
        noCache: true,
      });
      suggestions.value = res.data || [];
    } catch {
      suggestions.value = [];
    }
  }, 250);
};
const full = computed(() => picks.value.length >= 5);
const addProduct = (p: any) => {
  if (!full.value && !picks.value.some((x) => x.type === "product" && x.id === p.id)) picks.value.push({ type: "product", id: p.id, name: p.name });
  query.value = "";
  suggestions.value = [];
  showSuggest.value = false;
};
const catId = ref("");
const addCategory = () => {
  const c = props.categories.find((x) => String(x.id) === catId.value);
  if (c && !full.value && !picks.value.some((x) => x.type === "category" && x.id === c.id)) picks.value.push({ type: "category", id: c.id, name: c.name });
  catId.value = "";
};
const remove = (i: number) => picks.value.splice(i, 1);
const hasData = computed(() => !!data.value);
</script>

<template>
  <section class="sr-card" aria-labelledby="sr-trend-title">
    <div class="sr-card__head">
      <h2 id="sr-trend-title" class="sr-card__title">Динамика продаж</h2>
      <div class="sr-seg" role="radiogroup" aria-label="Показатель графика">
        <label><input v-model="metric" type="radio" value="revenue" name="sr-metric" /><span>Выручка</span></label>
        <label><input v-model="metric" type="radio" value="units" name="sr-metric" /><span>Штуки</span></label>
      </div>
    </div>

    <SrBlock :pending="pending" :error="error" :has-data="hasData" skeleton="chart" @retry="reload">
      <SrStackedBars v-if="data" :points="data.points" :bucket="data.bucket" :metric="metric" :currency="currency" :compare="data.compare" />
    </SrBlock>

    <div class="sr-compare">
      <span class="sr-hint">Сравнить (до 5):</span>
      <span v-for="(p, i) in picks" :key="p.type + p.id" class="sr-chip">
        {{ p.name }}
        <button type="button" :aria-label="`Убрать «${p.name}» из сравнения`" @click="remove(i)">×</button>
      </span>
      <div v-if="!full" class="sr-pop">
        <input
          v-model="query"
          class="sr-input"
          type="search"
          placeholder="Товар…"
          aria-label="Добавить товар к сравнению"
          style="width: 180px"
          @input="search"
          @focus="showSuggest = true"
          @keydown.esc="showSuggest = false"
        />
        <div v-if="showSuggest && suggestions.length" class="sr-suggest">
          <button v-for="s in suggestions" :key="s.id" type="button" @click="addProduct(s)">{{ s.name }}</button>
        </div>
      </div>
      <select v-if="!full" v-model="catId" class="sr-select" aria-label="Добавить категорию к сравнению" style="width: 180px" @change="addCategory">
        <option value="">Категория…</option>
        <option v-for="c in categories" :key="c.id" :value="String(c.id)">{{ c.name }}</option>
      </select>
      <span v-else class="sr-hint">Достигнут максимум — уберите позицию, чтобы добавить другую.</span>
    </div>
  </section>
</template>
