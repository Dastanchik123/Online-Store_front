<script setup lang="ts">
import SrDelta from "./SrDelta.vue";

const props = defineProps<{ data: any | null; pending: boolean; error: string | null; compare: boolean; channel: string }>();
defineEmits<{ (e: "retry"): void }>();

const cur = computed(() => props.data?.currency || "сом");
const shareTitle = computed(() => (props.channel === "cashier" ? "Доля обычной кассы" : "Доля самообслуживания"));
const cards = computed(() => {
  const k = props.data?.kpi;
  if (!k) return [];
  return [
    { key: "revenue", label: "Выручка", value: fmtMoney(k.revenue.value, cur.value), pct: k.revenue.change_pct },
    { key: "units", label: "Продано единиц", value: fmtQty(k.units.value), pct: k.units.change_pct },
    { key: "orders", label: "Заказов", value: fmtInt(k.orders.value), pct: k.orders.change_pct },
    { key: "avg", label: "Средний чек", value: fmtMoney(k.average_check.value, cur.value), pct: k.average_check.change_pct },
  ];
});
</script>

<template>
  <div>
    <div v-if="error && !data" class="sr-card sr-state" role="alert" style="margin-bottom: 24px">
      <strong>Не удалось загрузить показатели</strong>
      {{ error }}
      <div><button type="button" class="sr-btn sr-btn--primary" @click="$emit('retry')">Повторить</button></div>
    </div>

    <div v-else class="sr-kpis" :class="{ 'sr-dim': pending && data }" :aria-busy="pending">
      <template v-if="!data">
        <div v-for="i in 5" :key="i" class="sr-card sr-kpi"><div class="sr-skel" style="height: 14px; width: 60%" /><div class="sr-skel" style="height: 28px; margin: 12px 0" /><div class="sr-skel" style="height: 14px; width: 40%" /></div>
      </template>
      <template v-else>
        <div v-for="c in cards" :key="c.key" class="sr-card sr-kpi">
          <div class="sr-kpi__label">{{ c.label }}</div>
          <div class="sr-kpi__value">{{ c.value }}</div>
          <div v-if="compare"><SrDelta :pct="c.pct" :label="c.label" /> <span class="sr-hint">к пред. периоду</span></div>
        </div>
        <div class="sr-card sr-kpi sr-kpi--accent">
          <div class="sr-kpi__label">{{ shareTitle }}</div>
          <div class="sr-kpi__value">{{ fmtPct(data.channel_share.revenue_pct) }}</div>
          <div class="sr-kpi__sub">выручки · {{ fmtPct(data.channel_share.units_pct) }} единиц</div>
          <div v-if="compare && data.channel_share.has_prev" style="margin-top: 4px">
            <SrDelta :pct="data.channel_share.revenue_delta_pp" pp :label="shareTitle" /> <span class="sr-hint">к пред. периоду</span>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
