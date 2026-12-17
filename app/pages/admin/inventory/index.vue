<script setup>
import { ref, onMounted, computed, watch } from "vue";
const {
  getInventoryCount,
  saveInventoryCountItem,
  applyInventoryCount,
  getStockDocuments,
} = useAccounting();
const { getProducts } = useProducts();
const uiStore = useUiStore();

definePageMeta({
  layout: "admin",
  middleware: "permission",
  permission: "inventory.manage",
});

const products = ref([]);
const searchProductQuery = ref("");
const selectedProduct = ref(null);
// Фактический остаток выбранного товара; null — товар ещё не посчитан
const newQuantity = ref(null);
const isSearching = ref(false);

// Черновик инвентаризации
const count = ref({ id: null, items: [] });
const countSaving = ref(false);
const applyNotes = ref("");
const applying = ref(false);
const saveTimers = {};
const documents = ref([]);

const countItems = computed(() =>
  [...count.value.items].sort((a, b) =>
    (a.product?.name || "").localeCompare(b.product?.name || "", "ru")
  )
);
const countedIds = computed(() => new Set(count.value.items.map((i) => i.product_id)));

// Разница с округлением до 2 знаков: без него JS даёт 28.299999999999997
// Остаток бывает с 3 знаками (кг, м)
const round2 = (n) => Math.round(Number(n) * 1000) / 1000;
const diffOf = (item) => round2(Number(item.counted_quantity) - Number(item.product?.stock_quantity || 0));

const loadCount = async () => {
  try {
    count.value = await getInventoryCount();
  } catch (e) {
    uiStore.error("Не удалось загрузить черновик инвентаризации");
  }
};

const loadDocuments = async () => {
  try {
    const res = await getStockDocuments({ per_page: 20 });
    documents.value = res.data || res;
  } catch (e) {
    console.error("Stock documents error:", e);
  }
};

// Автосохранение: каждое изменение факта уходит на сервер через 400 мс.
// Несохранённые значения лежат в pendingCounts, чтобы «Применить» их не потерял
const pendingCounts = {};

const flushCounted = async () => {
  const ids = Object.keys(pendingCounts);
  for (const id of ids) {
    clearTimeout(saveTimers[id]);
    const value = pendingCounts[id];
    delete pendingCounts[id];
    countSaving.value = true;
    try {
      count.value = await saveInventoryCountItem(Number(id), value);
    } finally {
      countSaving.value = false;
    }
  }
};

const saveCounted = (productId, value) => {
  pendingCounts[productId] = value;
  clearTimeout(saveTimers[productId]);
  saveTimers[productId] = setTimeout(async () => {
    try {
      await flushCounted();
    } catch (e) {
      uiStore.error(apiErrorMessage(e, "Не удалось сохранить количество"));
      await loadCount();
    }
  }, 400);
};

watch(newQuantity, (value) => {
  if (!selectedProduct.value || value === null || value === "") return;
  const num = Number(value);
  if (Number.isNaN(num) || num < 0) return;
  const saved = count.value.items.find((i) => i.product_id === selectedProduct.value.id);
  if (saved && Number(saved.counted_quantity) === num && !pendingCounts[selectedProduct.value.id]) return;
  saveCounted(selectedProduct.value.id, num);
});

const removeFromCount = async (productId) => {
  clearTimeout(saveTimers[productId]);
  delete pendingCounts[productId];
  try {
    count.value = await saveInventoryCountItem(productId, null);
    if (selectedProduct.value?.id === productId) newQuantity.value = null;
  } catch (e) {
    uiStore.error(apiErrorMessage(e, "Не удалось удалить позицию"));
  }
};

const applyCount = async () => {
  if (count.value.items.length === 0) {
    uiStore.error("Сначала введите фактические остатки товаров");
    return;
  }
  const confirmed = await uiStore.showConfirm(
    "Применить инвентаризацию?",
    `Остатки ${count.value.items.length} поз. будут заменены фактическими. Расхождения оформятся списанием и приходом. После применения изменить черновик нельзя.`
  );
  if (!confirmed) return;

  applying.value = true;
  try {
    // Сначала сохранить все отложенные изменения, иначе применятся старые значения
    await flushCounted();

    const res = await applyInventoryCount(applyNotes.value);
    uiStore.success(res.message || "Инвентаризация применена");
    applyNotes.value = "";
    selectedProduct.value = null;
    newQuantity.value = null;
    await Promise.all([loadCount(), loadDocuments(), loadProducts()]);
  } catch (e) {
    uiStore.error(apiErrorMessage(e, "Не удалось применить инвентаризацию"));
    await loadCount();
  } finally {
    applying.value = false;
  }
};

const docTypeLabel = (type) =>
  type === "write_off" ? "Списание" : "Оприходование";

const loadProducts = async () => {
  try {
    const prodResponse = await getProducts({ per_page: 500 });
    products.value = prodResponse.data || prodResponse;
  } catch (error) {
    console.error("Error loading products:", error);
  }
};

const filteredProducts = computed(() => {
  
  if (!isSearching.value && !searchProductQuery.value) return [];

  if (!searchProductQuery.value) return products.value.slice(0, 20);
  const q = normalizeSearchText(searchProductQuery.value);
  const direct = products.value.filter(
    (p) => normalizeSearchText(p.name).includes(q) || normalizeSearchText(p.sku).includes(q),
  );
  // Точного нет — показываем похожие названия (опечатка, не тот регистр)
  return (direct.length ? direct : fuzzyFilter(products.value, q)).slice(0, 100);
});


watch(searchProductQuery, async (newQuery) => {
  if (newQuery && newQuery.length > 1) {
    try {
      const res = await getProducts({ search: newQuery, per_page: 50 });
      const newItems = res.data || res;
      
      newItems.forEach((item) => {
        if (!products.value.find((p) => p.id === item.id)) {
          products.value.push(item);
        }
      });
    } catch (e) {
      console.error("Search error:", e);
    }
  }
});

const selectProduct = (p) => {
  selectedProduct.value = p;
  // Если товар уже посчитан в черновике — показываем введённый факт, иначе пусто
  const existing = count.value.items.find((i) => i.product_id === p.id);
  newQuantity.value = existing ? Number(existing.counted_quantity) : null;
  searchProductQuery.value = "";
  isSearching.value = false;
};

const isBarcodeLookup = ref(false);

// Сканер штрихкода эмулирует клавиатуру: печатает код в фокусированное поле
// и шлёт Enter — по нему ищем точное совпадение SKU/штрихкода
const handleCameraScan = (code) => {
  searchProductQuery.value = code;
  handleSearchEnter();
};

const handleSearchEnter = async () => {
  const query = searchProductQuery.value.trim();
  if (!query) return;

  const exactLocal = products.value.find(
    (p) => String(p.sku || "").toLowerCase() === query.toLowerCase()
  );
  if (exactLocal) {
    selectProduct(exactLocal);
    return;
  }

  isBarcodeLookup.value = true;
  try {
    const res = await getProducts({
      search: query,
      search_strict: true,
      per_page: 10,
    });
    const items = res.data || res;
    const exact = items.find(
      (p) => String(p.sku || "").toLowerCase() === query.toLowerCase()
    );
    const match = exact || (items.length === 1 ? items[0] : null);

    if (match) {
      selectProduct(match);
    } else if (items.length > 1) {
      isSearching.value = true;
    } else {
      uiStore.error("Товар с таким штрихкодом/SKU не найден");
    }
  } catch (e) {
    console.error("Barcode search error:", e);
    uiStore.error("Ошибка поиска товара");
  } finally {
    isBarcodeLookup.value = false;
  }
};


const closeSearch = () => {
  setTimeout(() => {
    isSearching.value = false;
  }, 200);
};

const clearSelection = () => {
  selectedProduct.value = null;
  newQuantity.value = null;
};

const formatAdjDate = (value) =>
  new Date(value).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

onMounted(async () => {
  const route = useRoute();
  await Promise.all([loadProducts(), loadCount(), loadDocuments()]);

  if (route.query.product_id) {
    const prod = products.value.find((p) => p.id == route.query.product_id);
    if (prod) {
      selectProduct(prod);
    }
  }
});
</script>

<template>
  <div class="adm-page inventory-page p-3 p-md-4">
    <div class="adm-head header-card rounded-4 shadow-sm text-white p-3">
      <div class="header-icon-box bg-white text-info shadow-sm d-none d-sm-flex">
        <i class="bi bi-box-seam fs-5"></i>
      </div>
      <div class="adm-head-title">
        <h1 class="h4 mb-0">Склад: инвентаризация</h1>
        <p class="mb-0 text-white-50 small">Контроль и корректировка остатков</p>
      </div>
      <div class="adm-head-actions">
        <NuxtLink to="/admin/stock" class="btn btn-light rounded-pill fw-bold">
          <i class="bi bi-layers me-1"></i>Остатки
        </NuxtLink>
      </div>
    </div>

    <div class="row g-3 g-md-4 animate-slide-up">
      
      <div class="col-lg-4">
        <div class="card border-0 shadow-sm rounded-4 h-100 adjustment-form-card">
          <div class="p-4 bg-light border-bottom d-flex justify-content-between align-items-center">
            <h5 class="fw-bold mb-0">Черновик инвентаризации</h5>
            <span class="small text-muted">
              <span v-if="countSaving" class="spinner-border spinner-border-sm me-1"></span>
              <span v-else>Сохраняется само</span>
            </span>
          </div>

          <div class="p-4">
            <div class="mb-4 position-relative">
              <label class="form-label small text-muted fw-bold">ВЫБОР ТОВАРА</label>
              <div class="input-group search-pill overflow-hidden">
                <span class="input-group-text border-0 ps-3"
                  ><span
                    v-if="isBarcodeLookup"
                    class="spinner-border spinner-border-sm text-secondary"
                  ></span
                  ><i v-else class="bi bi-upc-scan"></i
                ></span>
                <input
                  v-model="searchProductQuery"
                  type="text"
                  class="form-control border-0"
                  placeholder="Название, SKU или скан штрихкода..."
                  @focus="isSearching = true"
                  @blur="closeSearch"
                  @keydown.enter.prevent="handleSearchEnter"
                />
                <CommonBarcodeCameraButton class="btn btn-primary border-0 px-3" @scan="handleCameraScan" />
              </div>

              <div
                v-if="isSearching && filteredProducts.length > 0"
                class="search-results-dropdown shadow-lg rounded-4 mt-2 border animate-fade-in"
              >
                <div
                  v-for="p in filteredProducts"
                  :key="p.id"
                  class="search-item p-3 border-bottom"
                  @click="selectProduct(p)"
                >
                  <div class="fw-bold text-dark small">{{ p.name }}</div>
                  <div class="d-flex justify-content-between align-items-center mt-1">
                    <span class="text-muted" style="font-size: 0.75rem">SKU: {{ p.sku || "N/A" }}</span>
                    <span class="badge bg-light text-primary rounded-pill">
                      В системе: {{ formatQty(p.stock_quantity) }}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div
              v-if="selectedProduct"
              class="selected-product-box p-3 rounded-4 mb-4 border animate-scale-in"
            >
              <div class="d-flex align-items-center mb-3">
                <div class="product-blob me-3"></div>
                <div class="fw-bold text-dark small line-clamp-2">
                  {{ selectedProduct.name }}
                </div>
              </div>

              <div class="mb-3">
                <div class="d-flex justify-content-between mb-2">
                  <span class="text-muted small">В системе сейчас:</span>
                  <span class="fw-bold text-primary">{{ formatQty(selectedProduct.stock_quantity) }} шт.</span>
                </div>
                <label class="form-label small text-muted fw-bold">ФАКТИЧЕСКИЙ ОСТАТОК</label>
                <div class="quantity-input-wrapper d-flex align-items-center bg-light rounded-pill p-1">
                  <button type="button" class="btn btn-qty" @click="newQuantity > 0 ? newQuantity-- : null">
                    <i class="bi bi-dash"></i>
                  </button>
                  <input
                    v-model.number="newQuantity"
                    type="number"
                    class="form-control text-center border-0 bg-transparent font-monospace fw-bold"
                    min="0"
                    placeholder="не введено"
                  />
                  <button aria-label="Увеличить количество" type="button" class="btn btn-qty" @click="newQuantity = (Number(newQuantity) || 0) + 1">
                    <i class="bi bi-plus"></i>
                  </button>
                </div>
                <div v-if="newQuantity !== null && newQuantity !== ''" class="mt-2 text-center">
                  <span
                    class="small py-1 px-3 rounded-pill"
                    :class="Number(newQuantity) < Number(selectedProduct.stock_quantity) ? 'bg-danger-subtle text-danger' : 'bg-success-subtle text-success'"
                  >
                    Разница: {{ round2(Number(newQuantity) - Number(selectedProduct.stock_quantity)) > 0 ? "+" : "" }}{{ formatQty(round2(Number(newQuantity) - Number(selectedProduct.stock_quantity))) }} шт.
                  </span>
                </div>
              </div>

              <div class="d-flex justify-content-end">
                <button class="btn btn-sm btn-link text-secondary" @click="clearSelection">Закрыть</button>
              </div>
            </div>

            <div class="mb-4">
              <div class="form-label small text-muted fw-bold mb-2">ПОСЧИТАНО: {{ countItems.length }}</div>
              <div v-if="countItems.length === 0" class="small text-muted">Пока ничего не посчитано</div>
              <div
                v-for="item in countItems"
                :key="item.product_id"
                class="d-flex align-items-center justify-content-between border-bottom py-2 gap-2"
              >
                <div class="small" style="min-width: 0">
                  <div class="fw-bold text-truncate">{{ item.product?.name || "Удалённый товар" }}</div>
                  <div class="text-muted">
                    в системе {{ formatQty(item.product?.stock_quantity) }} → факт {{ formatQty(item.counted_quantity) }}
                  </div>
                </div>
                <div class="d-flex align-items-center gap-2 flex-shrink-0">
                  <span
                    class="badge rounded-pill"
                    :class="diffOf(item) < 0 ? 'bg-danger-subtle text-danger' : diffOf(item) > 0 ? 'bg-success-subtle text-success' : 'bg-light text-muted'"
                  >
                    {{ diffOf(item) > 0 ? "+" : "" }}{{ formatQty(diffOf(item)) }}
                  </span>
                  <button class="adm-ico danger" title="Убрать из инвентаризации" @click="removeFromCount(item.product_id)">
                    <i class="bi bi-x-lg"></i>
                  </button>
                </div>
              </div>
            </div>

            <div class="mb-3">
              <label class="form-label small text-muted fw-bold">ОПИСАНИЕ (для списания и прихода)</label>
              <textarea
                v-model="applyNotes"
                class="form-control bg-light border-0 rounded-3"
                rows="2"
                placeholder="Например: инвентаризация склада 05.12"
              ></textarea>
            </div>

            <button
              class="btn btn-save-adj w-100 py-3 rounded-pill"
              :disabled="applying || countItems.length === 0"
              @click="applyCount"
            >
              <span v-if="applying" class="spinner-border spinner-border-sm me-2"></span>
              Применить инвентаризацию
            </button>
            <div class="small text-muted mt-2 text-center">
              Остатки изменятся только после этой кнопки. Недостача → списание, излишек → приход.
            </div>
          </div>
        </div>
      </div>

      
      <div class="col-lg-8">
        <div class="card border-0 shadow-sm rounded-4 overflow-hidden mt-3">
          <div class="p-3 border-bottom bg-white">
            <h5 class="fw-bold mb-0">Документы: списания и оприходования</h5>
            <div class="small text-muted">Создаются при применении инвентаризации. Полный журнал — в разделе «Оприходования и списания»</div>
          </div>
          <div v-if="documents.length === 0" class="adm-empty">Документов пока нет</div>
          <div v-for="doc in documents" :key="doc.id" class="p-3 border-bottom">
            <div class="d-flex justify-content-between align-items-center mb-1">
              <span>
                <span class="badge-type" :class="doc.type === 'write_off' ? 'negative' : 'positive'">{{ docTypeLabel(doc.type) }}</span>
                <span class="small text-muted ms-2">№{{ doc.id }} · {{ formatAdjDate(doc.created_at) }} · {{ doc.user?.name || "—" }}</span>
              </span>
            </div>
            <div v-if="doc.notes" class="small fst-italic mb-1">{{ doc.notes }}</div>
            <div v-for="it in doc.items" :key="it.id" class="small d-flex justify-content-between">
              <span class="text-truncate me-2">{{ it.product?.name || "Удалённый товар" }}</span>
              <span class="font-monospace fw-bold flex-shrink-0">{{ doc.type === "write_off" ? "−" : "+" }}{{ formatQty(it.quantity) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.adm-head .header-icon-box {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.header-card {
  background: linear-gradient(135deg, #0891b2 0%, #155e75 100%);
  border: 1px solid rgba(255, 255, 255, 0.05);
}

.header-icon-box {
  width: 56px;
  height: 56px;
  border-radius: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.search-pill {
  background: #f1f5f9;
  border-radius: 50px;
}

.search-results-dropdown {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  background: white;
  z-index: 2000;
  max-height: 380px;
  overflow-y: auto;
  box-shadow: 0 15px 40px rgba(0, 0, 0, 0.2);
  border: 1px solid #e2e8f0;
  scrollbar-width: thin;
}

.search-item {
  cursor: pointer;
  transition: 0.2s; transition-property: background, background-color, border-color, border-left-color, box-shadow, color, opacity, transform;
  border-left: 3px solid transparent;
}

.search-item:hover {
  background: #f8fafc;
  border-left-color: #0891b2;
}

.selected-product-box {
  background: #fff;
}

.product-blob {
  width: 8px;
  height: 24px;
  background: #0891b2;
  border-radius: 10px;
}

.quantity-input-wrapper {
  border: 1px solid #e2e8f0;
}

.btn-qty {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: none;
  background: white;
  color: #334155;
  transition: 0.2s; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 2;
  position: relative;
}

.btn-qty:hover {
  background: #0891b2;
  color: white;
}

.btn-save-adj {
  background: #0891b2;
  color: white;
  border: none;
  font-weight: 700;
  transition: 0.3s; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}

.btn-save-adj:hover:not(:disabled) {
  background: #0e7490;
  transform: translateY(-2px);
  box-shadow: 0 10px 15px -3px rgba(8, 145, 178, 0.3);
}

.btn-save-adj:disabled {
  background: #cbd5e1;
}

thead th {
  background: #f8fafc;
  color: #64748b;
  font-size: 0.75rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  padding: 1rem;
}

.adj-row:hover {
  background-color: #f1f5f9;
}

.badge-type {
  padding: 0.4rem 1rem;
  border-radius: 50px;
  font-size: 0.75rem;
  font-weight: 700;
}

.badge-type.positive {
  background: rgba(34, 197, 94, 0.1);
  color: #16a34a;
}
.badge-type.negative {
  background: rgba(239, 68, 68, 0.1);
  color: #dc2626;
}

.italic-reason {
  font-style: italic;
  opacity: 0.7;
}

.btn-refresh-circle {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: 1px solid #f1f5f9;
  background: white;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: 0.3s; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}

.btn-refresh-circle:hover {
  background: #f1f5f9;
  transform: rotate(180deg);
}

.animate-slide-up {
  animation: slideUp 0.4s ease-out;
}
.animate-fade-in {
  animation: fadeIn 0.3s ease-out;
}
.animate-scale-in {
  animation: scaleIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}


.pagination-premium {
  display: flex;
  list-style: none;
  gap: 6px;
  padding: 0;
}
.pagination-premium li button {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  background: white;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: 0.2s; transition-property: background-color, border-color, box-shadow, color, opacity, transform;
  font-size: 0.875rem;
}
.pagination-premium li.active button {
  background: #0891b2;
  color: white;
  border-color: #0891b2;
  box-shadow: 0 4px 12px rgba(8, 145, 178, 0.25);
}
.pagination-premium li.disabled button {
  opacity: 0.5;
  cursor: not-allowed;
}

@keyframes slideUp {
  from {
    transform: translateY(20px);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}
@keyframes fadeIn {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@keyframes scaleIn {
  from {
    transform: scale(0.95);
    opacity: 0;
  }
  to {
    transform: scale(1);
    opacity: 1;
  }
}

.line-clamp-2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
