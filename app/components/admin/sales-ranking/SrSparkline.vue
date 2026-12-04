<script setup lang="ts">
// Мини-график продаж по корзинам периода. Декоративный: точные значения —
// в таблице и боковой панели, поэтому для скринридера только краткая сводка.
const props = defineProps<{ values: number[]; width?: number; height?: number }>();
const W = computed(() => props.width ?? 96);
const H = computed(() => props.height ?? 28);
const max = computed(() => Math.max(...(props.values || [0]), 0));
const points = computed(() => {
  const v = props.values || [];
  if (v.length < 2) return "";
  const step = (W.value - 2) / (v.length - 1);
  return v.map((x, i) => `${(1 + i * step).toFixed(1)},${(H.value - 2 - (max.value ? (x / max.value) * (H.value - 4) : 0)).toFixed(1)}`).join(" ");
});
const area = computed(() => (points.value ? `1,${H.value - 2} ${points.value} ${W.value - 1},${H.value - 2}` : ""));
const label = computed(() => `Динамика продаж, максимум за период ${fmtQty(max.value)}`);
</script>

<template>
  <svg :width="W" :height="H" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="label" style="display: block">
    <polygon v-if="area" :points="area" fill="var(--sr-accent)" opacity="0.1" />
    <polyline v-if="points" :points="points" fill="none" stroke="var(--sr-accent)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
    <line v-else :x1="1" :x2="W - 1" :y1="H - 2" :y2="H - 2" stroke="var(--sr-border)" />
  </svg>
</template>
