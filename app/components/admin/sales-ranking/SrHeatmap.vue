<script setup lang="ts">
import SrBlock from "./SrBlock.vue";

// Блок i: матрица «товар × период». Цвет — один оттенок акцента, насыщенность = объём.
const props = defineProps<{ params: Record<string, any> }>();
const emit = defineEmits<{ (e: "open", id: number): void }>();

const ch = ref<"all" | "cashier" | "self_checkout">("all");
const { data, pending, error, reload } = useSrBlock<any>("heatmap", () => ({ ...props.params, heatmap_channel: ch.value }));
const hasData = computed(() => !!data.value);

// Текст на тёмной заливке — белый, на светлой — тёмный (контраст ≥ 4.5:1)
const style = (v: number) => {
  const max = data.value?.max || 1;
  const t = v > 0 ? 0.12 + 0.88 * Math.sqrt(v / max) : 0;
  return { background: v > 0 ? `rgba(67, 56, 202, ${t.toFixed(2)})` : "#f3f4f8", color: t > 0.5 ? "#fff" : "#1f2937" };
};
</script>

<template>
  <section class="sr-card" aria-labelledby="sr-heat-title">
    <div class="sr-card__head">
      <div>
        <h2 id="sr-heat-title" class="sr-card__title">Товар × период</h2>
        <div class="sr-hint">Топ-20 товаров, штуки по {{ data?.bucket === "month" ? "месяцам" : data?.bucket === "day" ? "дням" : "неделям" }}</div>
      </div>
      <div class="sr-seg" role="radiogroup" aria-label="Канал тепловой карты">
        <label><input v-model="ch" type="radio" value="all" name="sr-heat-ch" /><span>Все</span></label>
        <label><input v-model="ch" type="radio" value="cashier" name="sr-heat-ch" /><span>Обычная касса</span></label>
        <label><input v-model="ch" type="radio" value="self_checkout" name="sr-heat-ch" /><span>Самообслуживание</span></label>
      </div>
    </div>
    <SrBlock :pending="pending" :error="error" :has-data="hasData" skeleton="table" :rows="8" @retry="reload">
      <template v-if="data">
        <div v-if="!data.rows.length" class="sr-state"><strong>{{ ch === "self_checkout" ? "На кассе самообслуживания продаж за период нет" : "Продаж за период нет" }}</strong>Выберите другой период или канал.</div>
        <div v-else class="sr-table-wrap">
          <table class="sr-heat">
            <caption class="sr-sr-only">Продажи в штуках: товары по строкам, периоды по столбцам</caption>
            <thead>
              <tr>
                <th scope="col" style="text-align: left">Товар</th>
                <th v-for="b in data.buckets" :key="b" scope="col">{{ bucketLabel(b, data.bucket) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in data.rows" :key="r.id">
                <th scope="row" class="label" style="text-align: left; font-weight: 500; font-size: 13px; color: var(--sr-text)">
                  <button type="button" class="sr-sortbtn" style="font-size: 13px; color: var(--sr-text)" @click="emit('open', r.id)">{{ r.name }}</button>
                </th>
                <td v-for="(c, i) in r.cells" :key="i" class="cell" :style="style(c)" :title="`${r.name}, ${bucketTitle(data.buckets[i], data.bucket)}: ${fmtQty(c)}`">{{ c ? fmtQty(c) : "" }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </SrBlock>
  </section>
</template>
