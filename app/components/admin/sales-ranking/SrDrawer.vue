<script setup lang="ts">
import SrDelta from "./SrDelta.vue";
import SrStackedBars from "./SrStackedBars.vue";

// Боковая панель товара: общая для таблицы товаров, блока самообслуживания, быстрых срезов и категорий.
// Панель всегда показывает оба канала — фильтр канала страницы здесь не действует.
const props = defineProps<{ productId: number | null; params: Record<string, any>; currency: string }>();
const emit = defineEmits<{ (e: "close"): void }>();

const api = useApi();
const data = ref<any>(null);
const loading = ref(false);
const error = ref("");
const metric = ref<"revenue" | "units">("units");
let seq = 0;

const load = async () => {
  if (!props.productId) return;
  const id = ++seq;
  loading.value = true;
  error.value = "";
  try {
    const { categories, search, channel, ...base } = props.params; // фильтры списка панели не нужны
    const res = await api.apiFetch(`/reports/sales-ranking/products/${props.productId}`, { params: base, noCache: true });
    if (id === seq) data.value = res;
  } catch (e: any) {
    if (id === seq) {
      data.value = null;
      error.value = e?.data?.message || e?.message || "Не удалось загрузить товар";
    }
  } finally {
    if (id === seq) loading.value = false;
  }
};
watch(() => [props.productId, JSON.stringify(props.params)], () => {
  data.value = null;
  load();
}, { immediate: true });

const p = computed(() => data.value?.product);
const rows = computed(() => (data.value?.periods || []).filter((r: any) => r.cashier_units || r.self_units || r.cashier_revenue || r.self_revenue).reverse());
const pref = computed(() => p.value?.preference_index);
const prefText = computed(() => {
  if (pref.value === null || pref.value === undefined) return "нет данных";
  return pref.value > 1 ? "чаще среднего берут на самообслуживании" : pref.value < 1 ? "чаще среднего берут на обычной кассе" : "как в среднем по магазину";
});
const close = () => emit("close");
const dlg = ref<HTMLElement | null>(null);
watch(() => props.productId, (v) => v && nextTick(() => dlg.value?.focus()));
const unit = computed(() => (p.value?.unit && p.value.unit !== "шт" ? ` ${p.value.unit}` : ""));
</script>

<template>
  <div v-if="productId" class="sr" style="padding: 0; min-height: 0; background: transparent">
    <div class="sr-drawer-backdrop" @click="close" />
    <aside ref="dlg" class="sr-drawer" role="dialog" aria-modal="true" aria-labelledby="sr-drawer-title" tabindex="-1" @keydown.esc="close">
      <div style="display: flex; justify-content: space-between; gap: 16px; align-items: flex-start">
        <div style="min-width: 0">
          <h2 id="sr-drawer-title">{{ p?.name || "Товар" }}</h2>
          <div v-if="p" class="sr-hint">{{ p.category || "Без категории" }}<template v-if="p.sku"> · {{ p.sku }}</template></div>
        </div>
        <button type="button" class="sr-btn sr-btn--sm" aria-label="Закрыть панель товара" @click="close">Закрыть</button>
      </div>

      <div v-if="loading && !data" style="display: grid; gap: 12px; margin-top: 24px"><div v-for="i in 6" :key="i" class="sr-skel" style="height: 36px" /></div>
      <div v-else-if="error" class="sr-state" role="alert"><strong>Не удалось загрузить товар</strong>{{ error }}<div><button type="button" class="sr-btn sr-btn--primary" @click="load">Повторить</button></div></div>

      <template v-else-if="p">
        <dl class="sr-stats">
          <div><dt>Продано</dt><dd>{{ fmtQty(p.units) }}{{ unit }}</dd></div>
          <div><dt>Выручка</dt><dd>{{ fmtMoney(p.revenue, currency) }}</dd></div>
          <div><dt>Скорость</dt><dd>{{ fmtVelocity(p.velocity) }} /день</dd></div>
          <div><dt>Изменение</dt><dd><SrDelta :pct="p.change_pct" label="Изменение" /></dd></div>
          <div><dt>Остаток</dt><dd>{{ p.stock === null ? "—" : fmtQty(p.stock) }}<span v-if="p.days_of_stock !== null" class="sr-hint" style="font-size: 12px; font-weight: 400"> · на {{ fmtInt(p.days_of_stock) }} дн.</span></dd></div>
          <div><dt>Место в общем рейтинге</dt><dd>{{ data.overall_rank ? `№ ${data.overall_rank}` : "—" }}</dd></div>
          <div><dt>Доля самообслуживания</dt><dd>{{ fmtPct(p.ss_share) }}</dd></div>
          <div>
            <dt>Индекс предпочтения канала</dt>
            <dd>{{ pref === null || pref === undefined ? "—" : fmtVelocity(pref) }}</dd>
            <div class="sr-hint" style="border: 0; padding: 0; font-size: 12px">{{ prefText }}</div>
          </div>
        </dl>

        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px">
          <h3 class="sr-card__title">Продажи по периодам</h3>
          <div class="sr-seg" role="radiogroup" aria-label="Показатель графика товара">
            <label><input v-model="metric" type="radio" value="units" name="sr-d-metric" /><span>Штуки</span></label>
            <label><input v-model="metric" type="radio" value="revenue" name="sr-d-metric" /><span>Выручка</span></label>
          </div>
        </div>
        <SrStackedBars :points="data.periods" :bucket="data.bucket" :metric="metric" :currency="currency" :height="200" subject="Динамика продаж товара" />

        <div class="sr-table-wrap" style="margin: 24px -24px 0; max-height: 360px; overflow-y: auto">
          <table class="sr-table" style="min-width: 520px">
            <thead>
              <tr><th>Период</th><th class="num">Касса, шт.</th><th class="num">Касса, выручка</th><th class="num">Самообсл., шт.</th><th class="num">Самообсл., выручка</th></tr>
            </thead>
            <tbody>
              <tr v-for="r in rows" :key="r.bucket">
                <td>{{ bucketTitle(r.bucket, data.bucket) }}</td>
                <td class="num">{{ fmtQty(r.cashier_units) }}</td>
                <td class="num">{{ fmtMoney(r.cashier_revenue, currency) }}</td>
                <td class="num">{{ fmtQty(r.self_units) }}</td>
                <td class="num">{{ fmtMoney(r.self_revenue, currency) }}</td>
              </tr>
              <tr v-if="!rows.length"><td colspan="5" class="sr-hint">Продаж за период нет</td></tr>
            </tbody>
          </table>
        </div>
      </template>
    </aside>
  </div>
</template>
