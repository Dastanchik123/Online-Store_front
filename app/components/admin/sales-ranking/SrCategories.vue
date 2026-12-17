<script setup lang="ts">
import SrBlock from "./SrBlock.vue";
import SrDelta from "./SrDelta.vue";

const props = defineProps<{ params: Record<string, any>; currency: string; channel: string; compare: boolean }>();
const emit = defineEmits<{ (e: "select", id: number | null): void; (e: "open", id: number): void }>();

const metric = ref<"revenue" | "units">("revenue");
const { data, pending, error, reload } = useSrBlock<any>("categories", () => props.params);
const hasData = computed(() => !!data.value);

// Дерево: корни показаны всегда, подкатегории — по раскрытию
const open = reactive<Record<string, boolean>>({});
const key = (id: number | null) => String(id ?? 0);
const rows = computed(() => {
  const all: any[] = data.value?.rows || [];
  const byId: Record<string, any> = {};
  all.forEach((r) => (byId[key(r.id)] = r));
  return all.filter((r) => {
    let p = r.parent_id;
    while (p !== null && p !== undefined) {
      if (!open[key(p)]) return false;
      p = byId[key(p)]?.parent_id;
    }
    return true;
  });
});
const roots = computed(() => (data.value?.rows || []).filter((r: any) => r.depth === 0));
const maxRoot = computed(() => Math.max(1, ...roots.value.map((r: any) => (metric.value === "revenue" ? r.revenue : r.units))));
const val = (r: any) => (metric.value === "revenue" ? r.revenue : r.units);
const selfVal = (r: any) => (metric.value === "revenue" ? r.ss_revenue : r.ss_units);
const fmtVal = (v: number) => (metric.value === "revenue" ? fmtMoney(v, props.currency) : fmtQty(v));
const showSplit = computed(() => props.channel === "all");
const place = (r: any) => (data.value?.rows || []).filter((x: any) => x.depth === r.depth && x.parent_id === r.parent_id).indexOf(r) + 1;
const leaderTxt = (l: any) => (l ? `${l.name} · ${fmtQty(l.units)}${l.unit && l.unit !== "шт" ? " " + l.unit : ""}` : "—");
</script>

<template>
  <section class="sr-card" aria-labelledby="sr-cat-title">
    <div class="sr-card__head">
      <h2 id="sr-cat-title" class="sr-card__title">Рейтинг по категориям</h2>
      <div class="sr-seg" role="radiogroup" aria-label="Показатель столбцов категорий">
        <label><input v-model="metric" type="radio" value="revenue" name="sr-cat-metric" /><span>Выручка</span></label>
        <label><input v-model="metric" type="radio" value="units" name="sr-cat-metric" /><span>Штуки</span></label>
      </div>
    </div>

    <SrBlock :pending="pending" :error="error" :has-data="hasData" skeleton="table" :rows="6" @retry="reload">
      <template v-if="data">
        <div v-if="!roots.length" class="sr-state"><strong>Продаж за период нет</strong>Выберите другой период.</div>
        <template v-else>
          <div class="sr-bars" role="list" :aria-label="`Категории по убыванию: ${metric === 'revenue' ? 'выручка' : 'штуки'}`">
            <div v-for="r in roots" :key="r.id ?? 0" class="sr-bar" role="listitem">
              <button type="button" class="sr-bar__name" :title="`Показать товары категории «${r.name}»`" @click="emit('select', r.id)">{{ r.name }}</button>
              <div class="sr-bar__track" :title="`${r.name}: ${fmtVal(val(r))}`">
                <template v-if="showSplit">
                  <span :style="{ width: `${((val(r) - selfVal(r)) / maxRoot) * 100}%`, background: 'var(--sr-neutral)' }" />
                  <span :style="{ width: `${(selfVal(r) / maxRoot) * 100}%`, background: 'var(--sr-accent)' }" />
                </template>
                <span v-else :style="{ width: `${(val(r) / maxRoot) * 100}%`, background: channel === 'self_checkout' ? 'var(--sr-accent)' : 'var(--sr-neutral)' }" />
              </div>
              <span class="sr-num">{{ fmtVal(val(r)) }}</span>
            </div>
          </div>
          <div v-if="showSplit" class="sr-legend" style="margin-top: 16px"><span><i class="c-cashier" />Обычная касса</span><span><i class="c-self" />Самообслуживание</span></div>

          <div class="sr-table-wrap" style="margin-top: 24px">
            <table class="sr-table sr-table--cards" style="--sr-table-min: 960px">
              <thead>
                <tr>
                  <th class="sticky">Категория</th>
                  <th class="num">Товаров</th>
                  <th class="num">Продано</th>
                  <th class="num">Выручка</th>
                  <th class="num">Доля</th>
                  <th v-if="compare" class="num">Изм.</th>
                  <th class="num">Самообсл.</th>
                  <th>Лидер</th>
                  <th>Лидер на самообсл.</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in rows" :key="r.id ?? 0">
                  <td class="sticky">
                    <span class="sr-name" :style="{ paddingLeft: `${r.depth * 20}px` }">
                      <button v-if="r.has_children" type="button" class="sr-sortbtn" style="margin-right: 4px" :aria-expanded="!!open[key(r.id)]" :aria-label="`${open[key(r.id)] ? 'Свернуть' : 'Раскрыть'} «${r.name}»`" @click="open[key(r.id)] = !open[key(r.id)]">
                        <svg viewBox="0 0 10 10" style="opacity: 1; width: 10px; height: 10px" aria-hidden="true"><path v-if="open[key(r.id)]" d="M5 8L1 3h8z" fill="currentColor" /><path v-else d="M8 5L3 1v8z" fill="currentColor" /></svg>
                      </button>
                      <span v-else style="display: inline-block; width: 18px" />
                      <span style="color: var(--sr-muted); margin-right: 8px">{{ place(r) }}</span>
                      <button type="button" class="sr-sortbtn" style="font-size: 14px; color: var(--sr-text)" :title="`Показать товары категории «${r.name}»`" @click="emit('select', r.id)">{{ r.name }}</button>
                    </span>
                  </td>
                  <td class="num" data-label="Товаров">{{ fmtInt(r.products_sold) }}</td>
                  <td class="num" data-label="Продано">{{ fmtQty(r.units) }}</td>
                  <td class="num" data-label="Выручка">{{ fmtMoney(r.revenue, currency) }}</td>
                  <td class="num" data-label="Доля">{{ fmtPct(r.share_revenue) }}</td>
                  <td v-if="compare" class="num" data-label="Изменение"><SrDelta :pct="r.change_pct" label="Изменение" /></td>
                  <td class="num" data-label="Самообсл.">{{ fmtPct(r.ss_share, 0) }}</td>
                  <td class="wide" data-label="Лидер"><button v-if="r.leader" type="button" class="sr-sortbtn" style="font-size: 13px; color: var(--sr-text)" @click="emit('open', r.leader.id)">{{ leaderTxt(r.leader) }}</button><span v-else>—</span></td>
                  <td class="wide" data-label="Лидер на самообсл."><button v-if="r.ss_leader" type="button" class="sr-sortbtn" style="font-size: 13px; color: var(--sr-text)" @click="emit('open', r.ss_leader.id)">{{ leaderTxt(r.ss_leader) }}</button><span v-else>—</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </template>
    </SrBlock>
  </section>
</template>
