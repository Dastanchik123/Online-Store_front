<script setup>
// Печать этикетки весового товара: товар → вес → «Печать». Код выдаёт сервер
// в момент печати, поэтому вес на этикетке всегда совпадает со штрихкодом.
const props = defineProps({
  initialProductId: { type: [String, Number], default: null },
});

const api = useApi();
const uiStore = useUiStore();
const { settings } = useSettings();
const { printers, activePrinter, printLabelBatch, makeBarcodeSvg } = usePrinter();
const { generateWeightedBarcode } = useProducts();
const { resolveDefaultTemplateId, getRibbonWidthMm } = useLabelTemplateDefaults();

const products = ref([]);
const isLoading = ref(true);
const loadFailed = ref(false);
const search = ref("");
const selected = ref(null);
const weightInput = ref("");
const copies = ref(1);
const weightEl = ref(null);
const searchEl = ref(null);
const isPrinting = ref(false);
const lastLabel = ref(null);

const fetchWeighted = async (extra = "") => {
  const res = await api.apiFetch(
    `/products?is_weighted=1&is_active=1&per_page=-1&fields=list${extra}`,
    { noCache: true },
  );
  return res?.data || [];
};

const loadProducts = async () => {
  isLoading.value = true;
  loadFailed.value = false;
  try {
    products.value = await fetchWeighted();
    const preset = products.value.find((p) => String(p.id) === String(props.initialProductId));
    if (preset) selectProduct(preset);
  } catch (e) {
    console.error("Failed to load weighted products", e);
    loadFailed.value = true;
  } finally {
    isLoading.value = false;
  }
};

const matches = computed(() => {
  const query = normalizeSearchText(search.value);
  if (!query) return products.value.slice(0, 30);
  const direct = products.value.filter(
    (p) =>
      normalizeSearchText(p.name).includes(query) ||
      normalizeSearchText(p.sku).includes(query),
  );
  // Точного нет — скорее всего опечатка: показываем похожие названия
  return (direct.length ? direct : fuzzyFilter(products.value, query)).slice(0, 30);
});

const selectProduct = (product) => {
  selected.value = product;
  search.value = "";
  weightInput.value = "";
  lastLabel.value = null;
  nextTick(() => weightEl.value?.focus());
};

const changeProduct = () => {
  selected.value = null;
  lastLabel.value = null;
  nextTick(() => searchEl.value?.focus());
};

const selectFirstMatch = () => {
  if (matches.value.length) selectProduct(matches.value[0]);
};

const unitPriceOf = (product) => {
  const regular = Number(product?.price || 0);
  const sale = Number(product?.sale_price || 0);
  return sale > 0 && sale < regular ? sale : regular;
};

const weightKg = computed(() => {
  const value = Number(String(weightInput.value).trim().replace(",", "."));
  // До граммов — столько же помещается в штрихкод
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
});

const formatSum = (n) =>
  Number(n || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " сом";

const formatWeight = (n) => Number(n || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 });

// Свои шаблоны весовых этикеток (тип «Весовая этикетка» в редакторе). Пока ни одного
// нет — показываем обычные этикетки со штрихкодом, как было раньше. Ценник вместо
// этикетки не напечатать.
const allTemplates = computed(() => {
  try {
    const parsed = JSON.parse(settings.value?.label_templates_all || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
});
const hasWeightedTemplates = computed(() => allTemplates.value.some((t) => getLabelTemplateKind(t) === "weighted"));
const templateKind = computed(() => (hasWeightedTemplates.value ? "weighted" : "barcode"));
const templates = computed(() => allTemplates.value.filter((t) => getLabelTemplateKind(t) === templateKind.value));
const selectedTemplateId = ref("");
const selectedPrinter = ref(activePrinter.value);
const selectedTemplate = computed(
  () => templates.value.find((t) => t.id === selectedTemplateId.value) || null,
);

const applyDefaultTemplate = async () => {
  const list = templates.value;
  if (!list.length) {
    selectedTemplateId.value = "";
    return;
  }
  let activeId = "";
  try {
    const activeKey = hasWeightedTemplates.value ? "label_active_template_weighted" : "label_active_template_barcode";
    activeId = JSON.parse(settings.value?.[activeKey] || "null")?.id || "";
  } catch (e) {
    /* битый JSON — берём подбор ниже */
  }
  selectedTemplateId.value =
    (await resolveDefaultTemplateId(selectedPrinter.value, list)) ||
    list.find((t) => t.id === activeId)?.id ||
    list.find((t) => t.role === templateKind.value)?.id ||
    list[0].id;
};
watch([() => settings.value?.label_templates_all, selectedPrinter], applyDefaultTemplate, {
  immediate: true,
});
// Список принтеров (и принтер по умолчанию) подгружается после открытия страницы
watch(activePrinter, (name) => {
  if (!selectedPrinter.value) selectedPrinter.value = name;
});

const isElectron = computed(() => typeof window !== "undefined" && !!window.electronAPI);

const print = async () => {
  if (isPrinting.value || !selected.value) return;
  const weight = weightKg.value;
  if (weight <= 0) {
    uiStore.addToast("Введите вес больше нуля", "warning");
    weightEl.value?.focus();
    return;
  }
  const qty = Math.max(1, Math.floor(Number(copies.value) || 1));

  isPrinting.value = true;
  try {
    // Цена на этикетке — из базы на момент печати, а не из загруженного списка
    const [fresh] = await fetchWeighted(`&ids=${selected.value.id}`);
    if (!fresh) {
      uiStore.addToast("Товар больше не продаётся на вес — выберите другой", "error");
      changeProduct();
      await loadProducts();
      return;
    }
    selected.value = fresh;

    const { code } = await generateWeightedBarcode(fresh.id, weight);

    if (selectedPrinter.value && selectedTemplate.value) {
      const ribbonWidthMm = await getRibbonWidthMm(selectedPrinter.value);
      if (ribbonWidthMm && selectedTemplate.value.width > ribbonWidthMm + 0.5) {
        uiStore.addToast(
          `Шаблон шире ленты принтера (${selectedTemplate.value.width}мм > ${ribbonWidthMm}мм) — разметка может уехать.`,
          "warning",
        );
      }
    }

    const sent = await printLabelBatch(
      [{ product: fresh, qty, override: { barcodeValue: code, weightKg: weight } }],
      {
        type: templateKind.value,
        template: selectedTemplate.value || undefined,
        printerName: selectedPrinter.value,
      },
    );
    if (!sent) return;

    lastLabel.value = {
      code,
      weight,
      total: Math.round(weight * unitPriceOf(fresh) * 100) / 100,
      svg: makeBarcodeSvg(code, 40),
    };
    uiStore.addToast(`Отправлено на печать: ${fresh.name}, ${formatWeight(weight)} ${fresh.unit || "кг"}`, "success");
    // Сразу готовы к следующему пакету того же товара
    weightInput.value = "";
    copies.value = 1;
    nextTick(() => weightEl.value?.focus());
  } catch (e) {
    console.error("Weighted label failed", e);
    uiStore.addToast(e?.data?.message || "Не удалось напечатать этикетку", "error");
  } finally {
    isPrinting.value = false;
  }
};

onMounted(loadProducts);
</script>

<template>
  <div class="card border-0 shadow-sm rounded-4 p-3 p-md-4">
    <h6 class="fw-bold mb-3 border-bottom pb-2">
      <i class="bi bi-upc-scan me-1"></i>Весовой товар
    </h6>

    <div v-if="isLoading" class="text-muted small">
      <span class="spinner-border spinner-border-sm me-2"></span>Загрузка весовых товаров…
    </div>
    <div v-else-if="loadFailed" class="text-danger small">
      Не удалось загрузить товары — нет связи с сервером.
      <button type="button" class="btn btn-sm btn-link p-0 align-baseline" @click="loadProducts">Повторить</button>
    </div>
    <div v-else-if="products.length === 0" class="text-muted small">
      Весовых товаров пока нет. Отметьте «Весовой товар» в карточке товара.
    </div>

    <template v-else-if="!selected">
      <input
        ref="searchEl"
        v-model="search"
        type="search"
        class="form-control form-control-lg rounded-3 mb-2"
        placeholder="Название или артикул"
        @keyup.enter="selectFirstMatch"
      />
      <div class="list-group weighted-list">
        <button
          v-for="p in matches"
          :key="p.id"
          type="button"
          class="list-group-item list-group-item-action d-flex justify-content-between align-items-center gap-3"
          @click="selectProduct(p)"
        >
          <span class="fw-semibold text-start">{{ p.name }}</span>
          <span class="small text-muted text-nowrap">{{ formatSum(unitPriceOf(p)) }} / {{ p.unit || "кг" }}</span>
        </button>
        <div v-if="matches.length === 0" class="list-group-item text-muted small">Ничего не найдено</div>
      </div>
    </template>

    <template v-else>
      <div class="d-flex justify-content-between align-items-start gap-3 mb-3">
        <div>
          <div class="fw-bold fs-5">{{ selected.name }}</div>
          <div class="text-muted small">{{ formatSum(unitPriceOf(selected)) }} / {{ selected.unit || "кг" }}</div>
        </div>
        <button type="button" class="btn btn-sm btn-outline-secondary rounded-pill text-nowrap" @click="changeProduct">
          Другой товар
        </button>
      </div>

      <div class="row g-3 align-items-end">
        <div class="col-8 col-md-3">
          <label class="form-label small fw-bold">Вес ({{ selected.unit || "кг" }})</label>
          <input
            ref="weightEl"
            v-model="weightInput"
            type="text"
            inputmode="decimal"
            class="form-control form-control-lg rounded-3 font-monospace"
            placeholder="Напр. 1,25"
            @keyup.enter="print"
          />
        </div>
        <div class="col-4 col-md-2">
          <label class="form-label small fw-bold">Копий</label>
          <input
            v-model.number="copies"
            type="number"
            min="1"
            inputmode="numeric"
            class="form-control form-control-lg rounded-3 text-center font-monospace"
          />
        </div>
        <div class="col-12 col-md">
          <label class="form-label small fw-bold">Шаблон</label>
          <select v-model="selectedTemplateId" class="form-select form-select-lg rounded-3" :disabled="!templates.length">
            <option v-if="!templates.length" value="">Стандартная этикетка</option>
            <option v-for="t in templates" :key="t.id" :value="t.id">
              {{ t.name }} · {{ t.width }}×{{ t.height }} мм
            </option>
          </select>
        </div>
        <div v-if="isElectron" class="col-12">
          <label class="form-label small fw-bold">Принтер</label>
          <select v-model="selectedPrinter" class="form-select form-select-lg rounded-3">
            <option value="">-- По умолчанию --</option>
            <option v-for="p in printers" :key="p" :value="p">{{ p }}</option>
          </select>
        </div>
      </div>

      <button
        type="button"
        class="btn btn-primary btn-lg rounded-pill w-100 fw-bold mt-3"
        :disabled="isPrinting || weightKg <= 0"
        @click="print"
      >
        <span v-if="isPrinting" class="spinner-border spinner-border-sm me-2"></span>
        <i v-else class="bi bi-printer-fill me-2"></i>
        Печать<span v-if="weightKg > 0"> · {{ formatSum(weightKg * unitPriceOf(selected)) }}</span>
      </button>

      <div v-if="lastLabel" class="text-center mt-3">
        <div class="small text-muted mb-1">
          Последняя этикетка: {{ formatWeight(lastLabel.weight) }} {{ selected.unit || "кг" }} · {{ formatSum(lastLabel.total) }}
        </div>
        <div class="p-2 bg-white border rounded d-inline-block" v-html="lastLabel.svg"></div>
        <div class="small text-muted font-monospace">{{ lastLabel.code }}</div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.weighted-list {
  max-height: 320px;
  overflow-y: auto;
}
</style>
