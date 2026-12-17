<script setup lang="ts">
// Основной график: стековые столбцы «обычная касса / самообслуживание».
// Если выбраны товары/категории для сравнения — вместо столбцов рисуются их линии.
// Точные значения — в тултипе (мышь, касание или стрелки ←/→ на клавиатуре).
const props = defineProps<{
  points: any[];
  bucket: string;
  metric: "revenue" | "units";
  currency: string;
  compare?: any[];
  height?: number;
  subject?: string; // «Динамика продаж», «Динамика товара»
}>();

const root = ref<HTMLElement | null>(null);
const W = useSrWidth(root);
const H = computed(() => props.height ?? 280);
const M = { l: 56, r: 12, t: 12, b: 28 };
const COLORS = ["#4338ca", "#0e7490", "#b45309", "#be185d", "#4d7c0f"];
const DASH = ["", "", "", "", "6 4"];

const n = computed(() => props.points.length);
const comparing = computed(() => (props.compare?.length ?? 0) > 0);
const cashier = (p: any) => Number(p[`cashier_${props.metric}`] || 0);
const self = (p: any) => Number(p[`self_${props.metric}`] || 0);

const maxV = computed(() =>
  comparing.value
    ? Math.max(0, ...props.compare!.flatMap((c: any) => c[props.metric]))
    : Math.max(0, ...props.points.map((p) => cashier(p) + self(p))),
);
const scale = computed(() => niceScale(maxV.value));
const ticks = computed(() => {
  const out: number[] = [];
  for (let v = 0; v <= scale.value.max + 1e-9; v += scale.value.step) out.push(v);
  return out;
});
const plotW = computed(() => W.value - M.l - M.r);
const plotH = computed(() => H.value - M.t - M.b);
const band = computed(() => plotW.value / Math.max(n.value, 1));
const bw = computed(() => Math.max(2, Math.min(band.value * 0.72, 40)));
const y = (v: number) => M.t + plotH.value - (v / scale.value.max) * plotH.value;
const cx = (i: number) => M.l + (i + 0.5) * band.value;

const labelEvery = computed(() => Math.max(1, Math.ceil(n.value / Math.floor(plotW.value / 64))));
const fmtVal = (v: number) => (props.metric === "revenue" ? fmtMoney(v, props.currency) : fmtQty(v));

const total = computed(() => props.points.reduce((s, p) => s + cashier(p) + self(p), 0));
const aria = computed(
  () =>
    `${props.subject || "Динамика продаж"}, ${props.metric === "revenue" ? "выручка" : "штуки"}: ${n.value} точек, всего ${fmtVal(total.value)}. ` +
    "Стрелки влево и вправо — значения по периодам.",
);

const active = ref<number | null>(null);

const onMove = (e: PointerEvent) => {
  const el = root.value?.querySelector("svg");
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * W.value;
  const i = Math.floor((x - M.l) / band.value);
  active.value = i >= 0 && i < n.value ? i : null;
};
const onKey = (e: KeyboardEvent) => {
  if (!n.value) return;
  if (e.key === "ArrowRight") active.value = Math.min(n.value - 1, (active.value ?? -1) + 1);
  else if (e.key === "ArrowLeft") active.value = Math.max(0, (active.value ?? n.value) - 1);
  else if (e.key === "Home") active.value = 0;
  else if (e.key === "End") active.value = n.value - 1;
  else if (e.key === "Escape") active.value = null;
  else return;
  e.preventDefault();
};

const tip = computed(() => {
  const i = active.value;
  if (i === null || !props.points[i]) return null;
  const p = props.points[i];
  const top = comparing.value ? Math.max(...props.compare!.map((c: any) => c[props.metric][i] || 0)) : cashier(p) + self(p);
  return { i, p, left: (cx(i) / W.value) * 100, top: (y(top) / H.value) * 100 };
});
const polyline = (series: number[]) => series.map((v, i) => `${cx(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
</script>

<template>
  <div>
    <div
      ref="root"
      class="sr-chart"
      tabindex="0"
      role="img"
      :aria-label="aria"
      @pointermove="onMove"
      @pointerleave="active = null"
      @keydown="onKey"
      @blur="active = null"
    >
      <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <g class="grid">
          <g v-for="t in ticks" :key="t">
            <line :x1="M.l" :x2="W - M.r" :y1="y(t)" :y2="y(t)" />
            <text :x="M.l - 8" :y="y(t) + 4" text-anchor="end">{{ fmtAxis(t) }}</text>
          </g>
        </g>

        <template v-if="!comparing">
          <g v-for="(p, i) in points" :key="p.bucket">
            <rect
              :x="cx(i) - bw / 2"
              :y="y(cashier(p))"
              :width="bw"
              :height="Math.max(0, y(0) - y(cashier(p)))"
              fill="var(--sr-neutral)"
              :opacity="active === null || active === i ? 1 : 0.45"
            />
            <rect
              :x="cx(i) - bw / 2"
              :y="y(cashier(p) + self(p))"
              :width="bw"
              :height="Math.max(0, y(cashier(p)) - y(cashier(p) + self(p)))"
              fill="var(--sr-accent)"
              :opacity="active === null || active === i ? 1 : 0.45"
            />
          </g>
        </template>
        <template v-else>
          <polyline
            v-for="(c, k) in compare"
            :key="c.type + c.id"
            :points="polyline(c[metric])"
            fill="none"
            :stroke="COLORS[k % 5]"
            stroke-width="2"
            :stroke-dasharray="DASH[k]"
            stroke-linejoin="round"
          />
          <template v-if="active !== null">
            <circle v-for="(c, k) in compare" :key="'d' + k" :cx="cx(active)" :cy="y(c[metric][active] || 0)" r="4" :fill="COLORS[k % 5]" />
          </template>
        </template>

        <line v-if="active !== null" :x1="cx(active)" :x2="cx(active)" :y1="M.t" :y2="y(0)" stroke="var(--sr-muted)" stroke-dasharray="3 3" opacity="0.5" />

        <g>
          <text
            v-for="(p, i) in points"
            v-show="i % labelEvery === 0"
            :key="'x' + p.bucket"
            :x="cx(i)"
            :y="H - 8"
            text-anchor="middle"
          >
            {{ bucketLabel(p.bucket, bucket) }}
          </text>
        </g>
      </svg>

      <div v-if="tip" class="sr-tip" role="status" :style="{ left: `${Math.min(Math.max(tip.left, 14), 86)}%`, top: `calc(${tip.top}% - 8px)` }">
        <b>{{ bucketTitle(tip.p.bucket, bucket) }}</b>
        <template v-if="!comparing">
          <div class="sr-tip__row"><span><i class="sr-tip__dot" style="background: var(--sr-neutral)" />Обычная касса</span><span>{{ fmtVal(cashier(tip.p)) }}</span></div>
          <div class="sr-tip__row"><span><i class="sr-tip__dot" style="background: #a5b4fc" />Самообслуживание</span><span>{{ fmtVal(self(tip.p)) }}</span></div>
          <div class="sr-tip__row"><b>Всего</b><b>{{ fmtVal(cashier(tip.p) + self(tip.p)) }}</b></div>
        </template>
        <template v-else>
          <div v-for="(c, k) in compare" :key="c.type + c.id" class="sr-tip__row">
            <span><i class="sr-tip__dot" :style="{ background: COLORS[k % 5] }" />{{ c.name }}</span>
            <span>{{ fmtVal(c[metric][tip.i] || 0) }}</span>
          </div>
        </template>
      </div>
    </div>

    <div v-if="!comparing" class="sr-legend" style="margin-top: 12px">
      <span><i class="c-cashier" />Обычная касса</span>
      <span><i class="c-self" />Самообслуживание</span>
    </div>
    <div v-else class="sr-legend" style="margin-top: 12px">
      <span v-for="(c, k) in compare" :key="c.type + c.id"><i :style="{ background: COLORS[k % 5] }" />{{ c.name }}</span>
    </div>
  </div>
</template>
