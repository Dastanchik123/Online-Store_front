<script setup lang="ts">
import type { SrFilters } from "~/composables/useSalesRanking";

// Фильтры в одну строку. Период и канал видны всегда; остальное на телефоне
// уходит в выдвижную панель. Состояние — в query string (см. useSalesRankingFilters).
const props = defineProps<{ filters: SrFilters; options: any | null; isDefault: boolean; exporting: boolean }>();
const emit = defineEmits<{ (e: "reset"): void; (e: "export", format: "csv" | "xlsx" | "pdf"): void }>();

const panelOpen = ref(false);
const catOpen = ref(false);
const exportOpen = ref(false);

// Поиск — с задержкой, чтобы не слать запрос на каждую букву
const searchText = ref(props.filters.search);
let st: any;
watch(searchText, (v) => {
  clearTimeout(st);
  st = setTimeout(() => (props.filters.search = v), 350);
});
watch(() => props.filters.search, (v) => (searchText.value = v));

const tree = computed(() => {
  const cats: any[] = props.options?.categories || [];
  const kids: Record<string, any[]> = {};
  cats.forEach((c) => (kids[String(c.parent_id ?? 0)] ||= []).push(c));
  const out: any[] = [];
  const walk = (pid: number, depth: number) =>
    (kids[String(pid)] || []).sort((a, b) => a.name.localeCompare(b.name, "ru")).forEach((c) => {
      out.push({ ...c, depth });
      walk(c.id, depth + 1);
    });
  walk(0, 0);
  return out;
});
const toggleCat = (id: number) => {
  const i = props.filters.categories.indexOf(id);
  if (i >= 0) props.filters.categories.splice(i, 1);
  else props.filters.categories.push(id);
};
const catLabel = computed(() => (props.filters.categories.length ? `Категории: ${props.filters.categories.length}` : "Все категории"));
const terminals = computed(() => props.options?.terminals || []);
const onPreset = () => {
  if (props.filters.preset === "custom" && !props.filters.date_from) {
    const d = new Date().toLocaleDateString("en-CA");
    props.filters.date_from = d;
    props.filters.date_to = d;
  }
};
const closeAll = () => {
  catOpen.value = false;
  exportOpen.value = false;
};
</script>

<template>
  <form class="sr-filters" role="search" aria-label="Фильтры рейтинга продаж" @submit.prevent @keydown.esc="closeAll">
    <div class="sr-filters__group">
      <label class="sr-sr-only" for="sr-preset">Период</label>
      <select id="sr-preset" v-model="filters.preset" class="sr-select" @change="onPreset">
        <option v-for="p in SR_PRESETS" :key="p.value" :value="p.value">{{ p.label }}</option>
      </select>
      <span v-if="filters.preset === 'custom'" class="sr-dates">
        <input v-model="filters.date_from" type="date" class="sr-input" aria-label="Начало периода" :max="filters.date_to || undefined" />
        <span aria-hidden="true">—</span>
        <input v-model="filters.date_to" type="date" class="sr-input" aria-label="Конец периода" :min="filters.date_from || undefined" />
      </span>

      <div class="sr-seg sr-seg--lg" role="radiogroup" aria-label="Канал продажи">
        <label v-for="c in SR_CHANNELS" :key="c.value">
          <input v-model="filters.channel" type="radio" name="sr-channel" :value="c.value" /><span>{{ c.label }}</span>
        </label>
      </div>
    </div>

    <button type="button" class="sr-btn sr-filters__more-toggle" :aria-expanded="panelOpen" @click="panelOpen = true">Фильтры</button>
    <div v-if="panelOpen" class="sr-filters__backdrop" @click="panelOpen = false" />

    <div class="sr-filters__group sr-filters__group--secondary" :class="{ 'is-open': panelOpen }">
      <button v-if="panelOpen" type="button" class="sr-btn sr-btn--sm" style="align-self: flex-end" @click="panelOpen = false">Готово</button>

      <label class="sr-switch"><input v-model="filters.compare" type="checkbox" /> Сравнить с пред. периодом</label>

      <div class="sr-pop">
        <button type="button" class="sr-btn" :aria-expanded="catOpen" aria-haspopup="true" @click="catOpen = !catOpen">{{ catLabel }}</button>
        <div v-if="catOpen" class="sr-pop__panel sr-tree" role="group" aria-label="Категории">
          <button v-if="filters.categories.length" type="button" class="sr-btn sr-btn--sm sr-btn--ghost" @click="filters.categories = []">Снять выбор</button>
          <label v-for="c in tree" :key="c.id" :style="{ paddingLeft: `${8 + c.depth * 20}px` }">
            <input type="checkbox" :checked="filters.categories.includes(c.id)" @change="toggleCat(c.id)" /> {{ c.name }}
          </label>
          <p v-if="!tree.length" class="sr-hint" style="padding: 8px">Категорий нет</p>
        </div>
      </div>

      <label class="sr-sr-only" for="sr-search">Поиск по названию, артикулу или штрихкоду</label>
      <input id="sr-search" v-model="searchText" type="search" class="sr-input sr-field-search" placeholder="Название, артикул, штрихкод" title="Поиск по названию, артикулу или штрихкоду" />

      <template v-if="terminals.length > 1">
        <label class="sr-sr-only" for="sr-terminal">Касса самообслуживания</label>
        <select id="sr-terminal" v-model="filters.terminal" class="sr-select">
          <option value="">Все кассы самообслуживания</option>
          <option v-for="t in terminals" :key="t.id" :value="t.id">{{ t.label }}</option>
        </select>
      </template>

      <label class="sr-switch"><input v-model="filters.only_sold" type="checkbox" /> Только товары с продажами</label>

      <span class="sr-filters__spacer" />
      <button type="button" class="sr-btn" :disabled="isDefault" @click="emit('reset')">Сбросить</button>

      <div class="sr-pop">
        <button type="button" class="sr-btn" :disabled="exporting" :aria-expanded="exportOpen" aria-haspopup="true" @click="exportOpen = !exportOpen">{{ exporting ? "Готовим файл…" : "Экспорт" }}</button>
        <div v-if="exportOpen" class="sr-pop__panel" style="width: 240px; right: 0; left: auto" role="menu">
          <button type="button" role="menuitem" class="sr-btn sr-btn--ghost" style="width: 100%" @click="(exportOpen = false), emit('export', 'pdf')">Скачать PDF (альбомный)</button>
          <button type="button" role="menuitem" class="sr-btn sr-btn--ghost" style="width: 100%" @click="(exportOpen = false), emit('export', 'xlsx')">Скачать XLSX</button>
          <button type="button" role="menuitem" class="sr-btn sr-btn--ghost" style="width: 100%" @click="(exportOpen = false), emit('export', 'csv')">Скачать CSV</button>
        </div>
      </div>
    </div>
  </form>
</template>
