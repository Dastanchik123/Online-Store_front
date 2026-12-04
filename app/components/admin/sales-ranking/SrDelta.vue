<script setup lang="ts">
// Дельта со стрелкой. pct === null — сравнивать не с чем.
const props = defineProps<{ pct: number | null | undefined; pp?: boolean; label?: string }>();
const dir = computed(() => (props.pct === null || props.pct === undefined || props.pct === 0 ? "flat" : props.pct > 0 ? "up" : "down"));
const text = computed(() => (props.pct === null || props.pct === undefined ? "нет данных" : props.pp ? fmtPp(props.pct) : fmtSignedPct(props.pct)));
const aria = computed(() => {
  const w = dir.value === "up" ? "рост" : dir.value === "down" ? "снижение" : "без изменений";
  return `${props.label ? props.label + ": " : ""}${w} ${text.value}`;
});
</script>

<template>
  <span class="sr-delta" :class="`sr-delta--${dir}`" :aria-label="aria">
    <svg v-if="dir === 'up'" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2l4.5 6h-9z" fill="currentColor" /></svg>
    <svg v-else-if="dir === 'down'" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 10L1.5 4h9z" fill="currentColor" /></svg>
    <span aria-hidden="true">{{ text }}</span>
  </span>
</template>
