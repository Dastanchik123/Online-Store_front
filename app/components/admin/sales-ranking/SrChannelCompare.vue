<script setup lang="ts">
import SrBlock from "./SrBlock.vue";

// Блок h: сгруппированные столбцы «обычная касса / самообслуживание» по неделям или месяцам
// и линия доли самообслуживания (правая ось, 0–100 %).
const props = defineProps<{ data: any | null; pending: boolean; error: string | null; currency: string }>();
defineEmits<{ (e: "retry"): void }>();

const metric = ref<"revenue" | "units">("revenue");
const root = ref<HTMLElement | null>(null);
const W = useSrWidth(root);
const H = 260;
const M = { l: 56, r: 44, t: 12, b: 28 };
const rows = computed<any[]>(() => props.data?.channel_comparison?.rows || []);
const bucket = computed(() => props.data?.channel_comparison?.bucket || "week");
const n = computed(() => rows.value.length);
const v = (r: any, ch: "cashier" | "self") => Number(r[`${ch}_${metric.value}`] || 0);
const maxV = computed(() => Math.max(0, ...rows.value.flatMap((r) => [v(r, "cashier"), v(r, "self")])));
const scale = computed(() => niceScale(maxV.value));
const ticks = computed(() => {
  const o: number[] = [];
  for (let t = 0; t <= scale.value.max + 1e-9; t += scale.value.step) o.push(t);
  return o;
});
const plotW = computed(() => W.value - M.l - M.r);
const plotH = H - M.t - M.b;
const band = computed(() => plotW.value / Math.max(n.value, 1));
const bw = computed(() => Math.max(2, Math.min(band.value * 0.36, 24)));
const y = (val: number) => M.t + plotH - (val / scale.value.max) * plotH;
const yPct = (p: number) => M.t + plotH - (p / 100) * plotH;
const cx = (i: number) => M.l + (i + 0.5) * band.value;
const every = computed(() => Math.max(1, Math.ceil(n.value / Math.floor(plotW.value / 64))));
const line = computed(() => rows.value.map((r, i) => `${cx(i).toFixed(1)},${yPct(r.self_share_pct).toFixed(1)}`).join(" "));
const fmtVal = (x: number) => (metric.value === "revenue" ? fmtMoney(x, props.currency) : fmtQty(x));

const active = ref<number | null>(null);
const onMove = (e: PointerEvent) => {
  const svg = root.value?.querySelector("svg");
  if (!svg) return;
  const rect = svg.getBoundingClientRect();
  const i = Math.floor((((e.clientX - rect.left) / rect.width) * W.value - M.l) / band.value);
  active.value = i >= 0 && i < n.value ? i : null;
};
const onKey = (e: KeyboardEvent) => {
  if (!n.value) return;
  if (e.key === "ArrowRight") active.value = Math.min(n.value - 1, (active.value ?? -1) + 1);
  else if (e.key === "ArrowLeft") active.value = Math.max(0, (active.value ?? n.value) - 1);
  else if (e.key === "Escape") active.value = null;
  else return;
  e.preventDefault();
};
const tip = computed(() => {
  const i = active.value;
  if (i === null || !rows.value[i]) return null;
  return { r: rows.value[i], left: (cx(i) / W.value) * 100, top: (y(Math.max(v(rows.value[i], "cashier"), v(rows.value[i], "self"))) / H) * 100 };
});
const aria = computed(() => `Сравнение каналов по ${bucket.value === "month" ? "месяцам" : bucket.value === "week" ? "неделям" : "дням"}: ${n.value} периодов. Стрелки влево и вправо — значения.`);
const hasData = computed(() => !!props.data);
</script>

<template>
  <section class="sr-card" aria-labelledby="sr-cmp-title">
    <div class="sr-card__head">
      <div>
        <h2 id="sr-cmp-title" class="sr-card__title">Сравнение каналов по периодам</h2>
        <div class="sr-hint">Линия — доля самообслуживания в штуках, %</div>
      </div>
      <div class="sr-seg" role="radiogroup" aria-label="Показатель сравнения каналов">
        <label><input v-model="metric" type="radio" value="revenue" name="sr-cmp-metric" /><span>Выручка</span></label>
        <label><input v-model="metric" type="radio" value="units" name="sr-cmp-metric" /><span>Штуки</span></label>
      </div>
    </div>
    <SrBlock :pending="pending" :error="error" :has-data="hasData" skeleton="chart" @retry="$emit('retry')">
      <div v-if="data && !rows.length" class="sr-state"><strong>Продаж за период нет</strong></div>
      <template v-else-if="data">
        <div ref="root" class="sr-chart" tabindex="0" role="img" :aria-label="aria" @pointermove="onMove" @pointerleave="active = null" @keydown="onKey" @blur="active = null">
          <svg :viewBox="`0 0 ${W} ${H}`" aria-hidden="true">
            <g class="grid">
              <g v-for="t in ticks" :key="t"><line :x1="M.l" :x2="W - M.r" :y1="y(t)" :y2="y(t)" /><text :x="M.l - 8" :y="y(t) + 4" text-anchor="end">{{ fmtAxis(t) }}</text></g>
            </g>
            <text v-for="p in [0, 50, 100]" :key="'p' + p" :x="W - M.r + 8" :y="yPct(p) + 4">{{ p }}%</text>
            <g v-for="(r, i) in rows" :key="r.bucket" :opacity="active === null || active === i ? 1 : 0.5">
              <rect :x="cx(i) - bw - 1" :y="y(v(r, 'cashier'))" :width="bw" :height="Math.max(0, y(0) - y(v(r, 'cashier')))" fill="var(--sr-neutral)" />
              <rect :x="cx(i) + 1" :y="y(v(r, 'self'))" :width="bw" :height="Math.max(0, y(0) - y(v(r, 'self')))" fill="var(--sr-accent)" />
            </g>
            <polyline :points="line" fill="none" stroke="#111827" stroke-width="2" stroke-linejoin="round" />
            <circle v-for="(r, i) in rows" :key="'c' + r.bucket" :cx="cx(i)" :cy="yPct(r.self_share_pct)" :r="active === i ? 4 : 2.5" fill="#111827" />
            <text v-for="(r, i) in rows" v-show="i % every === 0" :key="'x' + r.bucket" :x="cx(i)" :y="H - 8" text-anchor="middle">{{ bucketLabel(r.bucket, bucket) }}</text>
          </svg>
          <div v-if="tip" class="sr-tip" role="status" :style="{ left: `${Math.min(Math.max(tip.left, 14), 86)}%`, top: `calc(${tip.top}% - 8px)` }">
            <b>{{ bucketTitle(tip.r.bucket, bucket) }}</b>
            <div class="sr-tip__row"><span><i class="sr-tip__dot" style="background: var(--sr-neutral)" />Обычная касса</span><span>{{ fmtVal(v(tip.r, "cashier")) }}</span></div>
            <div class="sr-tip__row"><span><i class="sr-tip__dot" style="background: #a5b4fc" />Самообслуживание</span><span>{{ fmtVal(v(tip.r, "self")) }}</span></div>
            <div class="sr-tip__row"><b>Доля самообсл.</b><b>{{ fmtPct(tip.r.self_share_pct) }}</b></div>
          </div>
        </div>
        <div class="sr-legend" style="margin-top: 12px">
          <span><i class="c-cashier" />Обычная касса</span><span><i class="c-self" />Самообслуживание</span><span><i style="background: #111827; height: 3px; vertical-align: 3px" />Доля самообслуживания</span>
        </div>
      </template>
    </SrBlock>
  </section>
</template>
