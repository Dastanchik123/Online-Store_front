<script setup lang="ts">
import SrBlock from "./SrBlock.vue";
import SrDelta from "./SrDelta.vue";

// Блок f: быстрые срезы (данные приходят из обзора) + список «Товары без продаж».
const props = defineProps<{ data: any | null; pending: boolean; error: string | null; params: Record<string, any>; compare: boolean }>();
const emit = defineEmits<{ (e: "open", id: number): void; (e: "retry"): void }>();

const api = useApi();
const showNo = ref(false);
const no = reactive<{ items: any[]; page: number; last: number; total: number; loading: boolean; error: string }>({ items: [], page: 0, last: 1, total: 0, loading: false, error: "" });

const loadNo = async (page = 1) => {
  no.loading = true;
  no.error = "";
  try {
    const res: any = await api.apiFetch("/reports/sales-ranking/no-sales", { params: { ...props.params, page, per_page: 20 }, noCache: true });
    no.items = page === 1 ? res.data : [...no.items, ...res.data];
    no.page = res.page;
    no.last = res.last_page;
    no.total = res.total;
  } catch (e: any) {
    no.error = e?.data?.message || e?.message || "Не удалось загрузить список";
  } finally {
    no.loading = false;
  }
};
const toggleNo = () => {
  showNo.value = !showNo.value;
  if (showNo.value && !no.items.length) loadNo(1);
};
// Период/фильтры сменились — список устарел
watch(() => JSON.stringify(props.params), () => {
  no.items = [];
  if (showNo.value) loadNo(1);
});

const lists = computed(() => [
  { key: "fastest", title: "Быстрее всего продаются", meta: (r: any) => `${fmtVelocity(r.velocity)} ${r.unit && r.unit !== "шт" ? r.unit : "шт."}/день`, delta: false },
  { key: "growing", title: "Растут", meta: null, delta: true },
  { key: "falling", title: "Падают", meta: null, delta: true },
]);
const hasData = computed(() => !!props.data);
</script>

<template>
  <section class="sr-card" aria-labelledby="sr-quick-title">
    <div class="sr-card__head">
      <h2 id="sr-quick-title" class="sr-card__title">Быстрые срезы</h2>
    </div>
    <SrBlock :pending="pending" :error="error" :has-data="hasData" skeleton="list" :rows="6" @retry="emit('retry')">
      <div v-if="data" class="sr-grid" style="margin-bottom: 0">
        <div v-for="l in lists" :key="l.key" class="sr-col-4">
          <h3 class="sr-subtitle">{{ l.title }}</h3>
          <ul v-if="data.quick[l.key].length" class="sr-list">
            <li v-for="(r, i) in data.quick[l.key]" :key="r.id">
              <button type="button" :title="r.name" @click="emit('open', r.id)"><span style="color: var(--sr-muted); margin-right: 8px">{{ i + 1 }}</span>{{ r.name }}</button>
              <span v-if="!l.delta" class="meta">{{ l.meta!(r) }}</span>
              <SrDelta v-else :pct="r.change_pct" :label="r.name" />
            </li>
          </ul>
          <p v-else class="sr-hint">{{ l.delta && !compare ? "Включите сравнение с предыдущим периодом." : l.key === "growing" ? "Нет товаров с ростом." : l.key === "falling" ? "Нет товаров с падением." : "Нет продаж за период." }}</p>
        </div>
      </div>

      <div v-if="data" style="margin-top: 24px">
        <button type="button" class="sr-btn sr-btn--sm" :aria-expanded="showNo" @click="toggleNo">
          Товары без продаж за период: {{ fmtInt(data.no_sales_count) }}
        </button>
        <div v-if="showNo" style="margin-top: 16px">
          <div v-if="no.error" class="sr-alert" role="alert">{{ no.error }} <button class="sr-btn sr-btn--sm" type="button" @click="loadNo(1)">Повторить</button></div>
          <div v-else-if="no.loading && !no.items.length" style="display: grid; gap: 8px"><div v-for="i in 4" :key="i" class="sr-skel" style="height: 20px" /></div>
          <p v-else-if="!no.items.length" class="sr-hint">Все активные товары продавались.</p>
          <ul v-else class="sr-list" style="max-height: 320px; overflow: auto">
            <li v-for="r in no.items" :key="r.id">
              <span style="min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">{{ r.name }}<span class="sr-hint"> · {{ r.category || "без категории" }}</span></span>
              <span class="meta">остаток {{ r.stock === null ? "—" : fmtQty(r.stock) }}</span>
            </li>
          </ul>
          <button v-if="no.page < no.last" type="button" class="sr-btn sr-btn--sm" style="margin-top: 12px" :disabled="no.loading" @click="loadNo(no.page + 1)">Показать ещё</button>
        </div>
      </div>
    </SrBlock>
  </section>
</template>
