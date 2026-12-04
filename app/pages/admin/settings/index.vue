<script setup>
const { getAllSettings, updateSettings, uploadFile } = useSettings();
const { printers: printerList, fetchPrinters: fetchPrinterList } = usePrinter();
const {
  getPrinterConfig,
  setPrinterTemplateId,
  setPrinterRibbonWidth,
  getDefaultTemplateId,
  setDefaultTemplateId,
} = useLabelTemplateDefaults();
const ui = useUiStore();

definePageMeta({
  layout: "admin",
  middleware: "admin",
});

const loading = ref(true);
const saving = ref(false);
const sett = ref({});
const logoFile = ref(null);
const labelEditorFrame = ref(null);

const tabs = [
  { key: "general", label: "Общее", icon: "bi-gear" },
  { key: "contacts", label: "Контакты", icon: "bi-telephone" },
  { key: "social", label: "Соцсети", icon: "bi-share" },
  { key: "payment", label: "Оплата", icon: "bi-credit-card" },
  { key: "pos", label: "Касса и чек", icon: "bi-display" },
  { key: "label-editor", label: "Редактор этикетки/ценника", icon: "bi-easel3" },
  { key: "printers", label: "Принтеры", icon: "bi-printer" },
];
// ?tab=label-editor — открыть сразу нужную вкладку (ссылка со страницы печати этикеток)
const queryTab = useRoute().query.tab;
const activeTab = ref(tabs.some((t) => t.key === queryTab) ? queryTab : "general");

const defaultPriceTagTemplate = () => ({
  width_mm: 58,
  height_mm: 40,
  show_description: true,
  show_date: true,
  show_barcode: true,
  show_old_price: true,
  show_company: true,
  mirrored: false,
});
const defaultBarcodeTemplate = () => ({
  width_mm: 40,
  height_mm: 30,
});

const priceTagTemplate = ref(defaultPriceTagTemplate());
const barcodeTemplate = ref(defaultBarcodeTemplate());

const fetchSettings = async () => {
  loading.value = true;
  try {
    const data = await getAllSettings();

    const obj = {};
    data.forEach((s) => {
      obj[s.key] = s.value;
    });
    sett.value = obj;

    if (obj.label_template_price_tag) {
      try {
        priceTagTemplate.value = {
          ...defaultPriceTagTemplate(),
          ...JSON.parse(obj.label_template_price_tag),
        };
      } catch (e) {
        /* используем дефолт при битом JSON */
      }
    }
    if (obj.label_template_barcode) {
      try {
        barcodeTemplate.value = {
          ...defaultBarcodeTemplate(),
          ...JSON.parse(obj.label_template_barcode),
        };
      } catch (e) {
        /* используем дефолт при битом JSON */
      }
    }

    lastSyncedPriceTag.value = obj.label_active_template_price_tag || "";
    lastSyncedBarcode.value = obj.label_active_template_barcode || "";
    lastSyncedWeighted.value = obj.label_active_template_weighted || "";
    lastSyncedAllTemplates.value = obj.label_templates_all || "";

    settingsLoaded.value = true;
    maybePushTemplatesToLabelEditor();
  } catch (e) {
    ui.addToast("Ошибка при загрузке настроек", "error");
  } finally {
    loading.value = false;
  }
};

const save = async () => {
  if (!sett.value.site_name) {
    ui.addToast("Название магазина не может быть пустым", "warning");
    return;
  }

  saving.value = true;
  try {
    await updateSettings({
      ...sett.value,
      label_template_price_tag: JSON.stringify(priceTagTemplate.value),
      label_template_barcode: JSON.stringify(barcodeTemplate.value),
    });
    hasUnsavedLabelChanges.value = false;
    ui.addToast("Настройки успешно сохранены", "success");
  } catch (e) {
    ui.addToast(apiErrorMessage(e, "Ошибка при сохранении"), "error");
  } finally {
    saving.value = false;
  }
};

// Редактор этикеток (label-editor.html, встроен через iframe) сам решает,
// какой шаблон помечен ролью "Ценник"/"Штрихкод" в его собственном UI и на
// каждое изменение шлёт сюда postMessage. Правки только копятся в sett.value
// (в памяти) и уходят на сервер по общей кнопке "Сохранить изменения" —
// как и остальные вкладки настроек, без отдельного автосохранения.
const lastSyncedPriceTag = ref(undefined);
const lastSyncedBarcode = ref(undefined);
const lastSyncedWeighted = ref(undefined);
const lastSyncedAllTemplates = ref(undefined);
const hasUnsavedLabelChanges = ref(false);

// Редактор хранит свои шаблоны в localStorage браузера и сам их оттуда не
// подтягивает — только шлёт наружу через postMessage. Поэтому при первом
// открытии (пустой localStorage) он показывает демо-заглушку, а не то, что
// реально лежит в БД. Чтобы так не путать, при загрузке iframe и по его
// запросу отправляем туда актуальный label_templates_all.
const iframeLoaded = ref(false);
const settingsLoaded = ref(false);
const pushTemplatesToLabelEditor = () => {
  if (!labelEditorFrame.value?.contentWindow) return;
  let templates = [];
  try {
    templates = JSON.parse(sett.value.label_templates_all || "[]");
  } catch (e) {
    templates = [];
  }
  if (!templates.length) return;
  labelEditorFrame.value.contentWindow.postMessage({ source: "settings-page", templates }, "*");
};
const maybePushTemplatesToLabelEditor = () => {
  if (iframeLoaded.value && settingsLoaded.value) pushTemplatesToLabelEditor();
};
const onLabelEditorFrameLoad = () => {
  iframeLoaded.value = true;
  maybePushTemplatesToLabelEditor();
};

const handleLabelEditorMessage = (event) => {
  if (!event.data || event.data.source !== "label-editor") return;
  if (labelEditorFrame.value && event.source !== labelEditorFrame.value.contentWindow) return;

  if (event.data.requestTemplates) {
    pushTemplatesToLabelEditor();
    return;
  }

  const priceTagJson = event.data.priceTag ? JSON.stringify(event.data.priceTag) : "";
  const barcodeJson = event.data.barcode ? JSON.stringify(event.data.barcode) : "";
  const weightedJson = event.data.weighted ? JSON.stringify(event.data.weighted) : "";
  const allTemplatesJson = event.data.allTemplates ? JSON.stringify(event.data.allTemplates) : "";

  const updates = {};
  if (priceTagJson !== lastSyncedPriceTag.value) updates.label_active_template_price_tag = priceTagJson;
  if (barcodeJson !== lastSyncedBarcode.value) updates.label_active_template_barcode = barcodeJson;
  if (weightedJson !== lastSyncedWeighted.value) updates.label_active_template_weighted = weightedJson;
  if (allTemplatesJson !== lastSyncedAllTemplates.value) updates.label_templates_all = allTemplatesJson;
  if (Object.keys(updates).length === 0) return;

  // Только копим в памяти — на сервер уйдёт вместе с остальными настройками
  // по кнопке "Сохранить изменения" вверху страницы.
  Object.assign(sett.value, updates);
  lastSyncedPriceTag.value = priceTagJson;
  lastSyncedBarcode.value = barcodeJson;
  lastSyncedWeighted.value = weightedJson;
  lastSyncedAllTemplates.value = allTemplatesJson;
  hasUnsavedLabelChanges.value = true;
};

onMounted(() => {
  window.addEventListener("message", handleLabelEditorMessage);
});
onBeforeUnmount(() => {
  window.removeEventListener("message", handleLabelEditorMessage);
});

const handleLogoUpload = async (event) => {
  const file = event.target.files[0];
  if (!file) return;

  try {
    const res = await uploadFile(file, "site_logo");
    sett.value.site_logo = res.path;
    ui.addToast("Логотип обновлен", "success");
  } catch (e) {
    ui.addToast(apiErrorMessage(e, "Ошибка при загрузке логотипа"), "error");
  }
};

const handleQrUpload = async (event) => {
  const file = event.target.files[0];
  if (!file) return;

  try {
    const res = await uploadFile(file, "payment_mbank_qr_image");
    sett.value.payment_mbank_qr_image = res.path;
    ui.addToast("QR-код обновлен", "success");
  } catch (e) {
    ui.addToast(apiErrorMessage(e, "Ошибка при загрузке QR-кода"), "error");
  }
};

const getImageUrl = (url) => {
  if (!url) return "";
  if (url.startsWith("http")) return url;
  const config = useRuntimeConfig();
  const baseUrl = config.public.apiBase.replace(/\/api$/, "");

  let path = url;
  if (!path.startsWith("/storage") && !path.startsWith("storage")) {
    path = "storage/" + (path.startsWith("/") ? path.substring(1) : path);
  }

  return `${baseUrl}${path.startsWith("/") ? "" : "/"}${path}`;
};

// Вкладка "Принтеры" — локальные настройки терминала (формат по умолчанию
// для принтера + ширина его ленты), не идут через updateSettings()/Laravel —
// каждый терминал может быть подключён к принтеру другой ширины.
const isElectronSettings = computed(() => typeof window !== "undefined" && !!window.electronAPI);
const printerConfig = ref({});
const globalDefaultTemplateId = ref("");
const availableTemplatesForPrinters = computed(() => {
  try {
    const parsed = JSON.parse(sett.value.label_templates_all || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
});

const loadPrinterSettings = async () => {
  if (isElectronSettings.value) await fetchPrinterList();
  printerConfig.value = await getPrinterConfig();
  globalDefaultTemplateId.value = await getDefaultTemplateId();
};

const onGlobalDefaultChange = async () => {
  await setDefaultTemplateId(globalDefaultTemplateId.value);
  ui.addToast("Формат по умолчанию сохранён", "success");
};

const onPrinterTemplateChange = async (printerName, templateId) => {
  await setPrinterTemplateId(printerName, templateId);
  printerConfig.value = await getPrinterConfig();
  ui.addToast(`Формат для «${printerName}» сохранён`, "success");
};

const onPrinterRibbonChange = async (printerName, value) => {
  await setPrinterRibbonWidth(printerName, Number(value) || null);
  printerConfig.value = await getPrinterConfig();
};

onMounted(fetchSettings);
onMounted(loadPrinterSettings);
</script>

<template>
  <div class="p-4 animate-fade-in">
    <div class="d-flex justify-content-between align-items-center mb-3">
      <div>
        <h1 class="h3 fw-bold mb-1">Настройки магазина</h1>
        <p class="text-muted small">
          Управление общими данными, контактами и соцсетями
        </p>
      </div>
      <button
        class="btn btn-primary rounded-pill px-4"
        @click="save"
        :disabled="saving"
      >
        <span
          v-if="saving"
          class="spinner-border spinner-border-sm me-2"
        ></span>
        <i v-else class="bi bi-check2-circle me-2"></i> Сохранить изменения
      </button>
    </div>

    <div class="settings-tabs mb-4">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        class="settings-tab"
        :class="{ active: activeTab === tab.key }"
        @click="activeTab = tab.key"
      >
        <i :class="tab.icon" class="bi me-2"></i>{{ tab.label }}
      </button>
    </div>

    <div v-if="loading" class="text-center py-5">
      <div class="spinner-border text-primary" role="status"></div>
    </div>

    <div v-else>
      <div v-show="activeTab === 'general'" class="card border-0 shadow-sm rounded-4 p-4" style="max-width: 640px;">
        <div class="mb-3">
          <label class="form-label small fw-bold">Название магазина</label>
          <input
            v-model="sett.site_name"
            type="text"
            class="form-control rounded-3"
            placeholder="MyShop"
          />
        </div>

        <div class="mb-3">
          <label class="form-label small fw-bold">ИНН организации</label>
          <input
            v-model="sett.site_inn"
            type="text"
            class="form-control rounded-3"
            placeholder="12345678901234"
          />
        </div>

        <div class="mb-3">
          <label class="form-label small fw-bold">Логотип сайта</label>
          <div class="d-flex align-items-center gap-3">
            <div
              v-if="sett.site_logo"
              class="bg-light rounded p-2 border"
              style="width: 100px; height: 60px"
            >
              <img
                :src="getImageUrl(sett.site_logo)"
                class="w-100 h-100 object-fit-contain"
              />
            </div>
            <input
              type="file"
              class="form-control form-control-sm rounded-3"
              @change="handleLogoUpload"
              accept="image/*"
            />
          </div>
        </div>

        <div class="row">
          <div class="col-md-6 mb-3">
            <label class="form-label small fw-bold">Символ валюты</label>
            <input
              v-model="sett.currency_symbol"
              type="text"
              class="form-control rounded-3"
              placeholder="сом"
            />
          </div>
          <div class="col-md-6 mb-3">
            <label class="form-label small fw-bold"
              >Порог бесплатной доставки</label
            >
            <input
              v-model="sett.free_shipping_threshold"
              type="number"
              class="form-control rounded-3"
              placeholder="5000"
            />
          </div>
        </div>
      </div>

      <div v-show="activeTab === 'contacts'" class="card border-0 shadow-sm rounded-4 p-4" style="max-width: 640px;">
        <div class="mb-3">
          <label class="form-label small fw-bold">Телефон</label>
          <input
            v-model="sett.contact_phone"
            type="text"
            class="form-control rounded-3"
            placeholder="+996 ..."
          />
        </div>

        <div class="mb-3">
          <label class="form-label small fw-bold">Email</label>
          <input
            v-model="sett.contact_email"
            type="email"
            class="form-control rounded-3"
            placeholder="info@..."
          />
        </div>

        <div class="mb-0">
          <label class="form-label small fw-bold">Адрес (физический)</label>
          <textarea
            v-model="sett.contact_address"
            class="form-control rounded-3"
            rows="2"
          ></textarea>
        </div>
      </div>

      <div v-show="activeTab === 'social'" class="card border-0 shadow-sm rounded-4 p-4" style="max-width: 640px;">
        <div class="mb-3">
          <label class="form-label small fw-bold">Instagram URL</label>
          <div class="input-group">
            <span class="input-group-text bg-light border-end-0"
              ><i class="bi bi-instagram"></i
            ></span>
            <input
              v-model="sett.social_instagram"
              type="text"
              class="form-control border-start-0 rounded-end-3"
              placeholder="https://instagram.com/..."
            />
          </div>
        </div>

        <div class="mb-3">
          <label class="form-label small fw-bold"
            >WhatsApp URL / Number</label
          >
          <div class="input-group">
            <span class="input-group-text bg-light border-end-0"
              ><i class="bi bi-whatsapp"></i
            ></span>
            <input
              v-model="sett.social_whatsapp"
              type="text"
              class="form-control border-start-0 rounded-end-3"
              placeholder="https://wa.me/..."
            />
          </div>
        </div>

        <div class="mb-0">
          <label class="form-label small fw-bold">Telegram URL</label>
          <div class="input-group">
            <span class="input-group-text bg-light border-end-0"
              ><i class="bi bi-telegram"></i
            ></span>
            <input
              v-model="sett.social_telegram"
              type="text"
              class="form-control border-start-0 rounded-end-3"
              placeholder="https://t.me/..."
            />
          </div>
        </div>
      </div>

      <div
        v-show="activeTab === 'payment'"
        class="card border-0 shadow-sm rounded-4 p-4 text-white"
        style="background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%); max-width: 640px;"
      >
        <div class="mb-3">
          <label class="form-label small fw-bold"
            >Реквизиты для перевода (номер/счет)</label
          >
          <input
            v-model="sett.payment_contact"
            type="text"
            class="form-control bg-dark text-white border-secondary rounded-3"
            placeholder="+996 ..."
          />
        </div>

        <div class="mb-3">
          <label class="form-label small fw-bold">Имя получателя</label>
          <input
            v-model="sett.payment_recipient"
            type="text"
            class="form-control bg-dark text-white border-secondary rounded-3"
            placeholder="Иван И. (МБанк)"
          />
        </div>

        <div class="mb-0">
          <label class="form-label small fw-bold">Фото QR MBank</label>
          <div class="d-flex align-items-center gap-3">
            <div
              v-if="sett.payment_mbank_qr_image"
              class="bg-white rounded p-1 border shadow-sm"
              style="width: 100px; height: 100px"
            >
              <img
                :src="getImageUrl(sett.payment_mbank_qr_image)"
                class="w-100 h-100 object-fit-contain"
              />
            </div>
            <input
              type="file"
              class="form-control form-control-sm bg-dark text-white border-secondary rounded-3"
              @change="handleQrUpload"
              accept="image/*"
            />
          </div>
          <div class="form-text text-light opacity-50 small mt-2">
            Загрузите изображение QR-кода вашего банка. Оно будет отображаться
            клиентам при оформлении заказа.
          </div>
        </div>
      </div>

      <div v-show="activeTab === 'pos'" class="card border-0 shadow-sm rounded-4 p-4" style="max-width: 640px;">
        <div class="form-check form-switch mb-3">
          <input
            v-model="sett.pos_allow_debt"
            class="form-check-input"
            type="checkbox"
            role="switch"
            id="allowDebtSwitch"
            true-value="1"
            false-value="0"
          />
          <label class="form-check-label fw-bold small" for="allowDebtSwitch">
            Разрешить продажу в долг кассиру
          </label>
          <div class="form-text small">
            Если отключено, кнопка "Долг" в терминале кассира будет скрыта.
          </div>
        </div>

        <div class="alert alert-light border small mb-4">
          <i class="bi bi-shield-lock me-1"></i>
          Изменение цены, продажа больше остатка и ввод веса вручную
          настраиваются для каждой роли на странице
          <NuxtLink to="/admin/permissions">«Права доступа»</NuxtLink>
          (группа «Касса»).
        </div>

        <div class="mb-4">
          <label class="form-label small fw-bold" for="maxDiscountInput"
            >Лимит скидки кассира, %</label
          >
          <input
            id="maxDiscountInput"
            v-model="sett.pos_max_discount_percent"
            type="number"
            min="0"
            max="100"
            step="1"
            class="form-control rounded-3"
            placeholder="10"
            style="max-width: 160px"
          />
          <div class="form-text small">
            Максимальная ручная скидка в чеке для ролей с правом «Скидка
            кассира». Роли с правом «Скидка без лимита» он не ограничивает.
            Права выдаются на странице «Права доступа».
          </div>
        </div>

        <div class="row g-3 mb-4">
          <div class="col-sm-6">
            <label class="form-label small fw-bold" for="onlineTtlInput"
              >Срок оплаты онлайн-заказа по QR, мин</label
            >
            <input
              id="onlineTtlInput"
              v-model="sett.online_order_payment_ttl_minutes"
              type="number"
              min="10"
              max="10080"
              step="5"
              class="form-control rounded-3"
              placeholder="20"
            />
            <div class="form-text small">
              Неоплаченный заказ отменится автоматически, товар вернётся на
              склад (проверка раз в 15 минут, поэтому отмена приходит с
              запасом до 15 минут). Заказы с оплатой при получении не
              отменяются.
            </div>
          </div>
          <div class="col-sm-6">
            <label class="form-label small fw-bold" for="kioskTimeoutInput"
              >Время на оплату в киоске, сек</label
            >
            <input
              id="kioskTimeoutInput"
              v-model="sett.self_service_payment_timeout"
              type="number"
              min="300"
              max="86400"
              step="30"
              class="form-control rounded-3"
              placeholder="300"
            />
            <div class="form-text small">
              Сколько живёт QR на кассе самообслуживания (не меньше 300 —
              требование GoPay).
            </div>
          </div>
        </div>

        <div class="mb-3">
          <label class="form-label small fw-bold"
            >Название группы горячих товаров</label
          >
          <input
            v-model="sett.pos_hot_products_title"
            type="text"
            class="form-control rounded-3"
            placeholder="Горячие товары"
          />
          <div class="form-text small">
            Это название будет отображаться в боковом меню и заголовках.
          </div>
        </div>

        <hr />
        <h6 class="fw-bold mb-3 small text-muted text-uppercase">
          Настройка печатного чека
        </h6>
        <div
          class="alert alert-info py-2 px-3 mb-3 border-0 rounded-3"
          style="font-size: 0.75rem; background: #f0f9ff; color: #0369a1"
        >
          <i class="bi bi-info-circle me-1"></i> Название магазина, ИНН и
          Адрес подставляются автоматически во все документы.
        </div>

        <div class="mb-3">
          <label class="form-label small fw-bold">Заголовок (Магазин)</label>
          <input
            v-model="sett.receipt_header"
            type="text"
            class="form-control form-control-sm"
            placeholder="Название магазина"
          />
        </div>

        <div class="mb-3">
          <label class="form-label small fw-bold">Подзаголовок</label>
          <input
            v-model="sett.receipt_title"
            type="text"
            class="form-control form-control-sm"
            placeholder="ИП / Адрес"
          />
        </div>

        <div class="mb-3">
          <label class="form-label small fw-bold">Телефон в чеке</label>
          <input
            v-model="sett.receipt_phone"
            type="text"
            class="form-control form-control-sm"
            placeholder="+996..."
          />
        </div>

        <div class="mb-3">
          <label class="form-label small fw-bold">Текст внизу (Подвал)</label>
          <textarea
            v-model="sett.receipt_footer"
            class="form-control form-control-sm"
            rows="3"
            placeholder="Спасибо за покупку!"
          ></textarea>
        </div>

        <div class="mb-0">
          <label class="form-label small fw-bold">Адрес сайта для QR на чеке</label>
          <input
            v-model="sett.receipt_public_url"
            type="url"
            class="form-control form-control-sm"
            placeholder="https://shop.kg"
          />
          <div class="form-text">
            Внизу чека печатается QR со ссылкой на электронную копию:
            <code>{{ (sett.receipt_public_url || "https://shop.kg").replace(/\/+$/, "") }}/receipt/…</code>.
            Пусто — QR не печатается.
          </div>
        </div>
      </div>

      <div v-show="activeTab === 'label-editor'" class="card border-0 shadow-sm rounded-4 p-0 overflow-hidden position-relative">
        <span
          class="rich-sync-dot"
          :class="{
            'is-unsaved': hasUnsavedLabelChanges,
            'is-saved': !hasUnsavedLabelChanges && settingsLoaded,
          }"
          :title="
            hasUnsavedLabelChanges
              ? 'Есть несохранённые изменения шаблонов — нажмите «Сохранить изменения» вверху страницы'
              : 'Шаблоны сохранены и применяются при печати'
          "
        ></span>
        <iframe
          ref="labelEditorFrame"
          src="/label-editor.html"
          title="Редактор этикеток"
          class="label-editor-frame"
          @load="onLabelEditorFrameLoad"
        ></iframe>
      </div>

      <div v-show="activeTab === 'printers'" class="card border-0 shadow-sm rounded-4 p-4" style="max-width: 760px;">
        <div class="d-flex justify-content-between align-items-start mb-3">
          <div>
            <h6 class="fw-bold mb-1">Принтеры этикеток</h6>
            <p class="text-muted small mb-0">
              Локальные настройки этого терминала — какой формат этикетки подставлять по
              умолчанию и ширина ленты для каждого принтера (чтобы предупреждать, если
              выбранный шаблон шире). Сохраняются сразу, отдельно от общей кнопки
              «Сохранить изменения» выше.
            </p>
          </div>
          <button type="button" class="btn btn-sm btn-outline-secondary rounded-pill text-nowrap" @click="loadPrinterSettings">
            <i class="bi bi-arrow-clockwise me-1"></i>Обновить
          </button>
        </div>

        <div class="mb-4">
          <label class="form-label small fw-bold">Формат по умолчанию (общий)</label>
          <select v-model="globalDefaultTemplateId" class="form-select rounded-3" @change="onGlobalDefaultChange">
            <option value="">— не задан —</option>
            <option v-for="t in availableTemplatesForPrinters" :key="t.id" :value="t.id">
              {{ t.name }} · {{ t.width }}×{{ t.height }} мм
            </option>
          </select>
          <small class="text-muted d-block mt-1">
            Используется на экране печати, если для подключённого принтера формат не указан отдельно ниже.
          </small>
        </div>

        <div v-if="!isElectronSettings" class="text-muted small">
          Список принтеров и привязка формата к конкретному принтеру доступны только в Electron-приложении кассы.
        </div>
        <div v-else-if="printerList.length === 0" class="text-muted small">
          Принтеры не найдены. Нажмите «Обновить».
        </div>
        <table v-else class="table align-middle mb-0">
          <thead class="bg-light">
            <tr style="font-size: 0.75rem; color: #64748b; text-transform: uppercase;">
              <th>Принтер</th>
              <th width="240">Формат по умолчанию</th>
              <th width="160">Ширина ленты, мм</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in printerList" :key="p">
              <td class="small font-monospace">{{ p }}</td>
              <td>
                <select
                  class="form-select form-select-sm rounded-3"
                  :value="printerConfig[p]?.templateId || ''"
                  @change="onPrinterTemplateChange(p, $event.target.value)"
                >
                  <option value="">— как общий дефолт —</option>
                  <option v-for="t in availableTemplatesForPrinters" :key="t.id" :value="t.id">
                    {{ t.name }} · {{ t.width }}×{{ t.height }} мм
                  </option>
                </select>
              </td>
              <td>
                <input
                  type="number"
                  min="0"
                  step="1"
                  class="form-control form-control-sm rounded-3"
                  :value="printerConfig[p]?.ribbonWidthMm || ''"
                  placeholder="напр. 58"
                  @change="onPrinterRibbonChange(p, $event.target.value)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings-tabs {
  display: flex;
  gap: 0.25rem;
  border-bottom: 1px solid #e2e8f0;
  overflow-x: auto;
}
.settings-tab {
  background: none;
  border: none;
  padding: 0.65rem 1.1rem;
  font-weight: 600;
  font-size: 0.875rem;
  color: #64748b;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  white-space: nowrap;
  transition: color 0.15s, border-color 0.15s;
}
.settings-tab:hover {
  color: #0f172a;
}
.settings-tab.active {
  color: #0ea5e9;
  border-bottom-color: #0ea5e9;
}

.label-editor-frame {
  width: 100%;
  height: calc(100vh - 230px);
  min-height: 560px;
  border: 0;
  display: block;
}

.rich-sync-dot {
  position: absolute;
  bottom: 10px;
  right: 14px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #cbd5e1;
  z-index: 5;
  transition: background-color 0.3s ease;
  cursor: default;
}
.rich-sync-dot.is-unsaved {
  background: #f59e0b;
  animation: rich-sync-pulse 1s ease-in-out infinite;
}
.rich-sync-dot.is-saved {
  background: #22c55e;
}
@keyframes rich-sync-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}
</style>
