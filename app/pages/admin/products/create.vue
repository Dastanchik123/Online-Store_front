<script setup>
definePageMeta({
  layout: "admin",
  middleware: "permission",
  permission: "products.edit",
});

const uiStore = useUiStore();
const productsStore = useProductsStore();
const { createProduct, getCategories, generateSku, generateAiDescription } = useProducts();
const router = useRouter();
const route = useRoute();

// Переход со страницы «Начальные остатки»: поиск превращается в артикул (если похож на код) или название
const fromOpening = route.query.back === "opening-balance";
const presetQ = typeof route.query.q === "string" ? route.query.q.trim() : "";
const presetIsCode = /^[A-Za-z0-9\-_.]{4,}$/.test(presetQ) && /\d/.test(presetQ);

const categories = ref([]);
const isLoading = ref(false);
const isGeneratingDescription = ref(false);
const errors = ref({});

const form = ref({
  name: presetQ && !presetIsCode ? presetQ : "",
  sku: presetQ && presetIsCode ? presetQ : "",
  price: "",
  sale_price: "",
  category_id: "",
  description: "",
  short_description: "",
  image: "",
  is_active: true,
  in_stock: true,
  dimensions: "",
  unit: "шт",
  package_unit: null,
  package_size: null,
  package_price: null,
});

const UNIT_OPTIONS = ["шт", "уп", "кг", "г", "л", "м", "м²", "м³", "пара", "компл", "рулон", "мешок", "бухта"];

const sellByPackage = ref(false);
watch(sellByPackage, (enabled) => {
  if (!enabled) {
    form.value.package_unit = null;
    form.value.package_size = null;
    form.value.package_price = null;
  } else {
    if (!form.value.package_unit) form.value.package_unit = "рулон";
    if (!form.value.package_size) form.value.package_size = 1;
  }
});

const selectedFile = ref(null);
const imagePreview = ref(null);
const gallery = ref([]);
const attributeList = ref([]);

const addAttribute = () => {
  attributeList.value.push({ key: "", value: "" });
};

const removeAttribute = (index) => {
  attributeList.value.splice(index, 1);
};

const preventEnterSubmit = (event) => {
  const tag = event.target.tagName;
  if (tag === "TEXTAREA" || tag === "BUTTON") return;
  event.preventDefault();
};

const fetchCategories = async () => {
  try {
    const response = await getCategories();
    categories.value = Array.isArray(response) ? response : response.data || [];
  } catch (error) {
    console.error("Error fetching categories", error);
  }
};

const handleGenerateSku = async () => {
  try {
    const res = await generateSku(form.value.sku);
    form.value.sku = res.sku;
  } catch (error) {
    console.error("Error generating SKU", error);
  }
};

const handleGenerateDescription = async () => {
  if (!form.value.name) {
    uiStore.error("Сначала введите название товара");
    return;
  }

  isGeneratingDescription.value = true;
  try {
    const res = await generateAiDescription(form.value.name, form.value.category_id);
    form.value.description = res.description;
    uiStore.success("Описание сгенерировано");
  } catch (error) {
    console.error("Error generating description", error);
    uiStore.error("Не удалось сгенерировать описание");
  } finally {
    isGeneratingDescription.value = false;
  }
};

const handleFileUpload = (event) => {
  const file = event.target.files[0];
  if (file) {
    selectedFile.value = file;
    mainOriginal.value = null;

    const reader = new FileReader();
    reader.onload = (e) => {
      imagePreview.value = e.target.result;
    };
    reader.readAsDataURL(file);
  } else {
    selectedFile.value = null;
    imagePreview.value = null;
  }
};

const handleGalleryUpload = (event) => {
  const files = Array.from(event.target.files);
  files.forEach(file => {
    const reader = new FileReader();
    reader.onload = (e) => {
      gallery.value.push({ type: 'new', file, preview: e.target.result });
    };
    reader.readAsDataURL(file);
  });
  event.target.value = '';
};

const removeGalleryImage = (index) => {
  gallery.value.splice(index, 1);
};

const draggedGalleryIndex = ref(null);

const startDrag = (event, index) => {
  draggedGalleryIndex.value = index;
  event.dataTransfer.effectAllowed = 'move';
};

const onDrop = (event, toIndex) => {
  const fromIndex = draggedGalleryIndex.value;
  if (fromIndex !== null && fromIndex !== toIndex) {
    const item = gallery.value.splice(fromIndex, 1)[0];
    gallery.value.splice(toIndex, 0, item);
// «Удалить фон»: результат подставляется вместо фото в форме, «Вернуть» отменяет
const { removeBackground } = useRemoveBg();
const mainOriginal = ref(null);
const bgBusy = ref(false);
const removeMainBg = async () => {
  if (!selectedFile.value || bgBusy.value) return;
  bgBusy.value = true;
  try {
    const before = { file: selectedFile.value, preview: imagePreview.value };
    const r = await removeBackground(selectedFile.value);
    mainOriginal.value = mainOriginal.value || before;
    selectedFile.value = r.file;
    imagePreview.value = r.preview;
  } catch (e) {
    uiStore.error(e?.data?.message || "Не удалось удалить фон");
  } finally {
    bgBusy.value = false;
  }
};
const restoreMain = () => {
  if (!mainOriginal.value) return;
  selectedFile.value = mainOriginal.value.file;
  imagePreview.value = mainOriginal.value.preview;
  mainOriginal.value = null;
};
const removeGalleryBg = async (item) => {
  if (item.busy) return;
  item.busy = true;
  try {
    const r = await removeBackground(item.file);
    if (!item.original) item.original = { file: item.file, preview: item.preview };
    item.file = r.file;
    item.preview = r.preview;
  } catch (e) {
    uiStore.error(e?.data?.message || "Не удалось удалить фон");
  } finally {
    item.busy = false;
  }
};
const restoreGalleryBg = (item) => {
  if (!item.original) return;
  Object.assign(item, item.original);
  item.original = null;
};

  }
  draggedGalleryIndex.value = null;
};

const handleSubmit = async () => {
  isLoading.value = true;
  errors.value = {};

  try {
    const formData = new FormData();

    
    Object.keys(form.value).forEach((key) => {
      let value = form.value[key];

      
      
      if (key === "image" && selectedFile.value) return;

      if (value === null || value === undefined) return;

      
      if (typeof value === "boolean") {
        value = value ? "1" : "0";
      }

      formData.append(key, value);
    });

    
    if (selectedFile.value) {
      formData.append("image", await compressImage(selectedFile.value));
    }

    if (gallery.value.length > 0) {
      let newFileIndex = 0;
      for (const item of gallery.value) {
        if (item.type === 'existing') {
          formData.append('gallery_order[]', `existing:${item.path}`);
        } else {
          formData.append('gallery_order[]', `new:${newFileIndex}`);
          formData.append('gallery_files[]', await compressImage(item.file));
          newFileIndex++;
        }
      }
    }

    attributeList.value.forEach((item) => {
      if (item.key) {
        formData.append(`attributes[${item.key}]`, item.value);
      }
    });

    await createProduct(formData);
    uiStore.success("Товар успешно создан");
    if (fromOpening) {
      const q = form.value.sku || form.value.name;
      router.push({ path: "/admin/opening-balance", query: { q, all: "1" } });
    } else {
      router.push("/admin/products");
    }
  } catch (error) {
    if (error.data && error.data.errors) {
      errors.value = error.data.errors;
      // Не у всех полей есть место под ошибку (sale_price, галерея) —
      // первую ошибку показываем тостом, иначе 422 выглядела как «ничего не произошло»
      uiStore.error(Object.values(error.data.errors).flat()[0] || "Проверьте поля формы");
    } else {
      console.error(error);
      uiStore.error("Ошибка при создании товара");
    }
  } finally {
    isLoading.value = false;
  }
};

onMounted(() => {
  fetchCategories();
  handleGenerateSku();
});
</script>

<template>
  <div class="container-fluid p-4">
    <div class="d-flex justify-content-between align-items-center mb-4">
      <h1 class="h3 text-gray-800">Создание нового товара</h1>
      <NuxtLink
        :to="fromOpening ? '/admin/opening-balance' : '/admin/products'"
        class="btn btn-link text-decoration-none"
      >
        &larr; {{ fromOpening ? "Назад к начальным остаткам" : "Назад к списку" }}
      </NuxtLink>
    </div>

    <div class="card shadow-sm">
      <div class="card-body">
        <form @submit.prevent="handleSubmit" @keydown.enter="preventEnterSubmit">
          
          <div class="row g-3 mb-4">
            <div class="col-md-6">
              <label class="form-label">Название товара *</label>
              <input
                v-model="form.name"
                type="text"
                class="form-control"
                :class="{ 'is-invalid': errors.name }"
                required
              />
              <div v-if="errors.name" class="invalid-feedback">
                {{ errors.name[0] }}
              </div>
            </div>

            <div class="col-md-6">
              <label class="form-label">SKU (Артикул) *</label>
              <div class="input-group">
                <input
                  v-model="form.sku"
                  type="text"
                  class="form-control"
                  :class="{ 'is-invalid': errors.sku }"
                  required
                />
                <CommonBarcodeCameraButton
                  class="btn btn-outline-primary"
                  @scan="(code) => (form.sku = code)"
                />
                <button
                  type="button"
                  class="btn btn-outline-secondary"
                  @click="handleGenerateSku"
                  title="Сгенерировать SKU"
                >
                  <i class="bi bi-magic"></i>
                </button>
                <div v-if="errors.sku" class="invalid-feedback">
                  {{ errors.sku[0] }}
                </div>
              </div>
            </div>
          </div>

          <div class="row g-3 mb-4">
            <div class="col-md-6">
              <label class="form-label">Категория *</label>
              <select
                v-model="form.category_id"
                class="form-select"
                :class="{ 'is-invalid': errors.category_id }"
                required
              >
                <option value="" disabled>Выберите категорию</option>
                <option v-for="cat in categories" :key="cat.id" :value="cat.id">
                  {{ cat.name }}
                </option>
              </select>
              <div v-if="errors.category_id" class="invalid-feedback">
                {{ errors.category_id[0] }}
              </div>
            </div>

            <div class="col-md-6">
              <label class="form-label">Статус</label>
              <div class="d-flex gap-3 mt-2">
                <div class="form-check">
                  <input
                    v-model="form.is_active"
                    type="checkbox"
                    class="form-check-input"
                    id="isActive"
                  />
                  <label class="form-check-label" for="isActive">Активен</label>
                  <div class="form-check">
                    <input
                      v-model="form.in_stock"
                      type="checkbox"
                      class="form-check-input"
                      id="inStock"
                    />
                    <label class="form-check-label" for="inStock"
                      >В наличии</label
                    >
                  </div>
                </div>
              </div>
            </div>
          </div>

          
          <div class="row g-3 mb-4">
            <div class="col-md-3">
              <label class="form-label">Цена продажи *</label>
              <div class="input-group">
                <input
                  v-model="form.price"
                  type="number"
                  step="0.01"
                  class="form-control"
                  :class="{ 'is-invalid': errors.price }"
                  required
                />
                <span class="input-group-text">сом</span>
              </div>
              <div v-if="errors.price" class="text-danger small">
                {{ errors.price[0] }}
              </div>
            </div>

            <div class="col-md-3">
              <label class="form-label">Цена по акции</label>
              <div class="input-group">
                <input
                  v-model.number="form.sale_price"
                  type="number"
                  step="0.01"
                  class="form-control"
                />
                <span class="input-group-text">сом</span>
              </div>
            </div>

            <div class="col-md-3">
              <label class="form-label">Единица измерения</label>
              <select v-model="form.unit" class="form-select">
                <option v-for="u in UNIT_OPTIONS" :key="u" :value="u">{{ u }}</option>
              </select>
              <div class="form-text text-muted" style="font-size: 0.75rem">
                Остаток — через начальные остатки, закупку или инвентаризацию
              </div>
            </div>
          </div>


          <div class="mb-4">
            <div class="form-check mb-2">
              <input
                id="sellByPackage"
                v-model="sellByPackage"
                type="checkbox"
                class="form-check-input"
              />
              <label class="form-check-label" for="sellByPackage">
                Продаётся упаковкой (рулон, мешок, бухта — вместе с продажей вразвес)
              </label>
            </div>
            <div v-if="sellByPackage" class="row g-3">
              <div class="col-md-6">
                <label class="form-label">Единица упаковки</label>
                <select v-model="form.package_unit" class="form-select">
                  <option v-for="u in UNIT_OPTIONS" :key="u" :value="u">{{ u }}</option>
                </select>
              </div>
              <div class="col-md-6">
                <label class="form-label">Размер упаковки ({{ form.unit }})</label>
                <input
                  v-model.number="form.package_size"
                  type="number"
                  step="0.001"
                  min="0.001"
                  class="form-control"
                  :class="{ 'is-invalid': errors.package_size }"
                  placeholder="Напр. 40"
                />
                <div v-if="errors.package_size" class="text-danger small">
                  {{ errors.package_size[0] }}
                </div>
                <div class="form-text text-muted" style="font-size: 0.75rem">
                  1 — упаковка равна одной штуке. Увеличьте, если в упаковке
                  несколько единиц (например, рулон = 40 м)
                </div>
              </div>
              <div class="col-md-6">
                <label class="form-label">Цена продажи за упаковку</label>
                <div class="input-group">
                  <input
                    v-model.number="form.package_price"
                    type="number"
                    step="0.01"
                    min="0"
                    class="form-control"
                    :class="{ 'is-invalid': errors.package_price }"
                    placeholder="Напр. 1800"
                  />
                  <span class="input-group-text">сом</span>
                </div>
                <div v-if="errors.package_price" class="text-danger small">
                  {{ errors.package_price[0] }}
                </div>
              </div>
            </div>
          </div>


          <div class="mb-4">
            <label class="form-label">Краткое описание</label>
            <textarea
              v-model="form.short_description"
              rows="2"
              class="form-control"
            ></textarea>
          </div>

          <div class="mb-4">
            <div class="d-flex justify-content-between align-items-center mb-2">
              <label class="form-label mb-0">Полное описание</label>
              <button 
                type="button" 
                class="btn btn-sm btn-outline-info"
                @click="handleGenerateDescription"
                :disabled="isGeneratingDescription"
              >
                <i class="bi" :class="isGeneratingDescription ? 'spinner-border spinner-border-sm' : 'bi-robot'"></i>
                {{ isGeneratingDescription ? 'Генерирую...' : 'Сгенерировать ИИ' }}
              </button>
            </div>
            <textarea
              v-model="form.description"
              rows="5"
              class="form-control"
            ></textarea>
          </div>

          
          <div class="mb-4">
            <label class="form-label">Изображение</label>

            <div class="input-group mb-2">
              <span class="input-group-text">URL</span>
              <input
                v-model="form.image"
                type="text"
                class="form-control"
                placeholder="https://example.com/image.jpg"
                :disabled="!!selectedFile"
              />
            </div>

            <div class="mb-2">
              <label class="form-label small text-muted"
                >Или загрузите файл:</label
              >
              <input
                @change="handleFileUpload"
                type="file"
                class="form-control"
                accept="image/*"
              />
              <button
                type="button"
                class="btn btn-outline-primary btn-sm mt-2"
                @click="$refs.mainCamera.click()"
              >
                <i class="bi bi-camera-fill me-1"></i>Сфотографировать
              </button>
              <input
                ref="mainCamera"
                @change="handleFileUpload"
                type="file"
                class="d-none"
                accept="image/*"
                capture="environment"
              />
            </div>

            <div v-if="imagePreview" class="mt-2">
              <div class="small text-muted mb-1">Предпросмотр:</div>
              <img
                :src="imagePreview"
                class="img-thumbnail"
                style="max-height: 150px"
              />
            </div>
          </div>

          <div class="mb-4">
            <label class="form-label">Дополнительные фото (Галерея)</label>
            <div class="mb-2">
              <input
                @change="handleGalleryUpload"
                type="file"
                class="form-control"
                accept="image/*"
                multiple
              />
              <button
                type="button"
                class="btn btn-outline-primary btn-sm mt-2"
                @click="$refs.galleryCamera.click()"
              >
                <i class="bi bi-camera-fill me-1"></i>Сфотографировать
              </button>
              <input
                ref="galleryCamera"
                @change="handleGalleryUpload"
                type="file"
                class="d-none"
                accept="image/*"
                capture="environment"
              />
            </div>
            
            <div v-if="gallery.length > 0" class="d-flex flex-wrap gap-2 mt-3">
              <div 
              <div class="mt-2 d-flex flex-wrap gap-2">
                <button type="button" class="btn btn-outline-success btn-sm" :disabled="bgBusy" @click="removeMainBg">
                  <span v-if="bgBusy" class="spinner-border spinner-border-sm me-1"></span>
                  <i v-else class="bi bi-magic me-1"></i>{{ bgBusy ? "Удаляю фон…" : "Удалить фон" }}
                </button>
                <button v-if="mainOriginal" type="button" class="btn btn-outline-secondary btn-sm" :disabled="bgBusy" @click="restoreMain">
                  <i class="bi bi-arrow-counterclockwise me-1"></i>Вернуть как было
                </button>
              </div>
                v-for="(item, index) in gallery" 
                :key="item.preview + index"
                class="position-relative border rounded p-1 bg-light d-flex flex-column align-items-center"
                style="width: 120px; cursor: grab; transition: transform 0.2s;"
                draggable="true"
                @dragstart="startDrag($event, index)"
                @drop="onDrop($event, index)"
                @dragover.prevent
                @dragenter.prevent
                @dragend="draggedGalleryIndex = null"
                :style="draggedGalleryIndex === index ? 'opacity: 0.5' : ''"
              >
                <img :src="item.preview" class="rounded" style="width: 100%; height: 100px; object-fit: cover;" draggable="false" />
                <button
                  type="button"
                  @click.prevent="removeGalleryImage(index)"
                  class="btn btn-sm btn-danger position-absolute top-0 end-0 m-1 p-0"
                  style="width: 24px; height: 24px; line-height: 22px; border-radius: 50%; opacity: 0.9;"
                  title="Удалить"
                ><i class="bi bi-x"></i></button>
                <div class="w-100 mt-2 text-center text-muted small user-select-none">
                  <i class="bi bi-arrows-move me-1"></i> {{ index + 1 }}
                </div>
              </div>
            </div>
          </div>

          
          <div class="row g-3 mb-4">
            <div class="col-md-6">
              <label class="form-label">Вес (кг)</label>
              <input
                v-model="form.weight"
                type="number"
                step="0.01"
                class="form-control"
              />
            </div>
            <div class="col-md-6">
              <label class="form-label">Габариты (LxWxH)</label>
              <input
                v-model="form.dimensions"
                type="text"
                placeholder="30x20x10 cm"
                class="form-control"
              />
            </div>
          </div>

          <div class="border-top pt-4">
            <label class="form-label mb-2">Характеристики</label>
            <div
              v-for="(attr, index) in attributeList"
              :key="index"
              class="input-group mb-2"
                <button
                  v-if="!item.original"
                  type="button"
                  class="btn btn-outline-success btn-sm w-100 mt-1 py-0"
                  :disabled="item.busy"
                  @click.prevent="removeGalleryBg(item)"
                >
                  <span v-if="item.busy" class="spinner-border spinner-border-sm"></span>
                  <template v-else><i class="bi bi-magic me-1"></i>Убрать фон</template>
                </button>
                <button v-else type="button" class="btn btn-outline-secondary btn-sm w-100 mt-1 py-0" @click.prevent="restoreGalleryBg(item)">
                  <i class="bi bi-arrow-counterclockwise me-1"></i>Вернуть
                </button>
            >
              <input
                v-model="attr.key"
                placeholder="Название (напр. Цвет)"
                class="form-control"
              />
              <input
                v-model="attr.value"
                placeholder="Значение (напр. Красный)"
                class="form-control"
              />
              <button
                type="button"
                @click.prevent="removeAttribute(index)"
                class="btn btn-outline-danger"
              >
                ✕
              </button>
            </div>
            <button
              type="button"
              @click.prevent="addAttribute"
              class="btn btn-sm btn-link text-decoration-none ps-0"
            >
              + Добавить характеристику
            </button>
          </div>

          <div class="d-flex justify-content-end gap-2 pt-3 border-top mt-3">
            <NuxtLink to="/admin/products" class="btn btn-outline-secondary">
              Отмена
            </NuxtLink>
            <button type="submit" :disabled="isLoading" class="btn btn-primary">
              {{ isLoading ? "Сохранение..." : "Создать товар" }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>
