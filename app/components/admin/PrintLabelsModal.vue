<script setup>
const props = defineProps({
  show: { type: Boolean, default: false },
  items: { type: Array, default: () => [] },
});
const emit = defineEmits(["update:show"]);

const { printers, activePrinter, fetchPrinters, printLabelBatch } = usePrinter();
const { settings, fetchPublicSettings } = useSettings();
const { resolveDefaultTemplateId, getRibbonWidthMm } = useLabelTemplateDefaults();
const uiStore = useUiStore();

const isElectron = computed(
  () => typeof window !== "undefined" && !!window.electronAPI,
);

// Что печатаем — ценники или этикетки. Тип шаблона закреплён в редакторе
// этикеток (kind): в списке только шаблоны этого типа, а printLabelBatch
// дополнительно отказывает при несовпадении.
const printKind = ref("barcode");
if (import.meta.client) {
  printKind.value = localStorage.getItem("label_print_kind") === "price_tag" ? "price_tag" : "barcode";
}
watch(printKind, (val) => {
  if (import.meta.client) localStorage.setItem("label_print_kind", val);
});

const allTemplates = computed(() => {
  try {
    const parsed = JSON.parse(settings.value?.label_templates_all || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
});
const availableTemplates = computed(() =>
  allTemplates.value.filter((t) => getLabelTemplateKind(t) === printKind.value),
);
const selectedTemplateId = ref("");
// Шаблон по умолчанию: привязанный к принтеру/терминалу (если он нужного
// типа) → основной шаблон типа → первый шаблон типа.
const applyDefaultTemplate = async () => {
  if (!availableTemplates.value.length) {
    selectedTemplateId.value = "";
    return;
  }
  const resolved = await resolveDefaultTemplateId(selectedPrinter.value, availableTemplates.value);
  selectedTemplateId.value =
    resolved ||
    availableTemplates.value.find((t) => t.role === printKind.value)?.id ||
    availableTemplates.value[0].id;
};
const selectedTemplate = computed(
  () => availableTemplates.value.find((t) => t.id === selectedTemplateId.value) || null,
);

const paperMode = ref("a4");
if (import.meta.client) {
  paperMode.value = localStorage.getItem("label_paper_mode") || "a4";
}
watch(paperMode, (val) => {
  if (import.meta.client) localStorage.setItem("label_paper_mode", val);
});

const localItems = ref([]);
const selectedPrinter = ref("");
const isPrinting = ref(false);

const totalLabels = computed(() =>
  localItems.value.reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
);

const removeItem = (index) => {
  localItems.value.splice(index, 1);
};

// При открытии копируем переданные позиции в локальный список — правки
// внутри модалки (название/цена/кол-во) не должны влиять на исходную форму
// приёма/страницу, откуда её открыли.
watch(
  () => props.show,
  async (val) => {
    if (!val) return;
    localItems.value = props.items.map((i) => ({ ...i }));
    selectedPrinter.value = activePrinter.value;
    if (isElectron.value) await fetchPrinters();
    if (!Object.keys(settings.value || {}).length) await fetchPublicSettings();
    if (!availableTemplates.value.some((t) => t.id === selectedTemplateId.value)) {
      await applyDefaultTemplate();
    }
  },
);
watch(printKind, applyDefaultTemplate);

const close = () => emit("update:show", false);

const print = async () => {
  if (localItems.value.length === 0) return;
  if (!selectedTemplate.value) {
    uiStore.addToast(
      printKind.value === "price_tag"
        ? "Нет шаблона ценника — создайте его в редакторе этикеток (тип «Ценник»)"
        : "Нет шаблона этикетки — создайте его в редакторе этикеток (тип «Этикетка со штрихкодом»)",
      "warning",
    );
    return;
  }
  if (selectedPrinter.value) {
    const ribbonWidthMm = await getRibbonWidthMm(selectedPrinter.value);
    if (ribbonWidthMm && selectedTemplate.value.width > ribbonWidthMm + 0.5) {
      uiStore.addToast(
        `Шаблон шире ленты принтера (${selectedTemplate.value.width}мм > ${ribbonWidthMm}мм) — разметка может уехать.`,
        "warning",
      );
    }
  }
  isPrinting.value = true;
  try {
    await printLabelBatch(
      localItems.value.map((item) => ({
        product: {
          id: item.id,
          name: item.name,
          sku: item.sku,
          unit: item.unit || "",
          price: item.price,
          sale_price: item.sale_price || 0,
        },
        qty: Math.max(1, Number(item.qty) || 1),
      })),
      {
        type: printKind.value,
        template: selectedTemplate.value,
        printerName: selectedPrinter.value,
        paperMode: paperMode.value,
      },
    );
    uiStore.addToast(
      `Отправлено на печать: ${totalLabels.value} ${printKind.value === "price_tag" ? "ценников" : "этикеток"}`,
      "success",
    );
    close();
  } finally {
    isPrinting.value = false;
  }
};
</script>

<template>
  <UiBaseModal :show="show" title="Печать этикеток" size="xl" @close="close">
    <div v-if="localItems.length === 0" class="text-center text-muted py-4">
      Нет товаров для печати
    </div>

    <template v-else>
      <table class="table align-middle mb-4">
        <thead class="bg-light">
          <tr style="font-size: 0.75rem; color: #64748b; text-transform: uppercase;">
            <th class="ps-3">Название</th>
            <th width="120">Артикул</th>
            <th width="130">Цена</th>
            <th width="100" class="text-center">Копий</th>
            <th width="50"></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(item, index) in localItems" :key="item.id + '-' + index">
            <td class="ps-3">
              <input
                v-model="item.name"
                type="text"
                class="form-control form-control-sm border-0 bg-light rounded-3"
              />
            </td>
            <td>
              <span class="small font-monospace text-muted">{{ item.sku }}</span>
            </td>
            <td>
              <div class="input-group input-group-sm">
                <input
                  v-model.number="item.price"
                  type="number"
                  step="0.01"
                  class="form-control border-0 bg-light"
                />
                <span class="input-group-text border-0 bg-light" style="font-size: 0.75rem;">сом</span>
              </div>
            </td>
            <td>
              <input
                v-model.number="item.qty"
                type="number"
                min="1"
                class="form-control form-control-sm border-0 bg-light rounded-pill text-center font-monospace"
              />
            </td>
            <td class="text-center">
              <button aria-label="Убрать" class="btn btn-sm btn-link text-danger p-1" @click="removeItem(index)">
                <i class="bi bi-x-circle"></i>
              </button>
            </td>
          </tr>
        </tbody>
      </table>

      <div class="row g-3">
        <div class="col-md-6">
          <label class="form-label small fw-bold">Что печатаем</label>
          <div class="btn-group w-100" role="group">
            <button
              type="button"
              class="btn btn-sm"
              :class="printKind === 'barcode' ? 'btn-primary' : 'btn-outline-primary'"
              @click="printKind = 'barcode'"
            >
              <i class="bi bi-upc me-1"></i>Этикетки
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :class="printKind === 'price_tag' ? 'btn-primary' : 'btn-outline-primary'"
              @click="printKind = 'price_tag'"
            >
              <i class="bi bi-tag me-1"></i>Ценники
            </button>
          </div>
        </div>

        <div class="col-md-6">
          <label class="form-label small fw-bold">Шаблон</label>
          <select
            v-model="selectedTemplateId"
            class="form-select rounded-3"
            :disabled="availableTemplates.length === 0"
          >
            <option v-if="availableTemplates.length === 0" value="">
              {{ printKind === "price_tag" ? "Нет шаблонов ценников" : "Нет шаблонов этикеток" }} — создайте в редакторе этикеток
            </option>
            <option v-for="t in availableTemplates" :key="t.id" :value="t.id">
              {{ t.role === printKind ? "★ " : "" }}{{ t.name }} · {{ t.width }}×{{ t.height }} мм
            </option>
          </select>
        </div>

        <div v-if="selectedTemplate && printKind === 'price_tag'" class="col-md-6">
          <label class="form-label small fw-bold">Бумага</label>
          <select v-model="paperMode" class="form-select rounded-3">
            <option value="a4">А4 (несколько столбцов, листами)</option>
            <option value="roll80">Чековая лента 80мм (впритык, без разрывов)</option>
          </select>
        </div>

        <div class="col-md-6">
          <label class="form-label small fw-bold d-flex justify-content-between">
            <span>Принтер</span>
            <span :class="isElectron ? 'text-success' : 'text-info'" style="font-size: 0.75rem;">
              {{ isElectron ? "Electron" : "Обычный режим (браузер)" }}
            </span>
          </label>
          <select v-model="selectedPrinter" class="form-select rounded-3" :disabled="!isElectron">
            <option value="">-- По умолчанию --</option>
            <option v-for="p in printers" :key="p" :value="p">{{ p }}</option>
          </select>
          <small v-if="!isElectron" class="text-muted d-block mt-1">
            В браузере печатается один документ через диалог печати. Для
            прямой печати без диалога запустите приложение через Electron.
          </small>
        </div>
      </div>
    </template>

    <template #footer>
      <button class="btn btn-light rounded-pill px-4" @click="close">Отмена</button>
      <button
        class="btn btn-primary rounded-pill px-4 fw-bold"
        :disabled="isPrinting || localItems.length === 0"
        @click="print"
      >
        <span v-if="isPrinting" class="spinner-border spinner-border-sm me-2"></span>
        <i v-else class="bi bi-printer-fill me-2"></i>
        Печать ({{ totalLabels }})
      </button>
    </template>
  </UiBaseModal>
</template>
