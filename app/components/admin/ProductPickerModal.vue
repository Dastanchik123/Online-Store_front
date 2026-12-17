<script setup>
const props = defineProps({
  show: Boolean,
  items: { type: Array, default: () => [] },
  // multiSelect — модалка остаётся открытой после выбора, можно накликать
  // сразу несколько товаров (напр. печать этикеток на партию); закрывается
  // только по «Готово». По умолчанию выключено — сохраняет старое поведение
  // (клик сразу добавляет в накладную и закрывает модалку).
  multiSelect: { type: Boolean, default: false },
});
const emit = defineEmits(["close", "select", "create-product"]);

const { getProducts } = useProducts();
const productsStore = useProductsStore();

const categories = computed(() => productsStore.categories);
const selectedCategoryId = ref("");
const searchQuery = ref("");
const products = ref([]);
const isLoading = ref(false);
const isLoadingMore = ref(false);
const page = ref(1);
const lastPage = ref(1);
const total = ref(0);

const quantityInCart = (productId) => {
  const item = props.items.find((i) => i.product_id === productId);
  return item ? item.quantity : 0;
};

// per_page=100 — каталог большой (1000+ товаров), догружаем следующие
// страницы по скроллу (см. onProductsScroll), а не одним запросом
const fetchProducts = async (reset = true) => {
  if (reset) {
    page.value = 1;
    isLoading.value = true;
  } else {
    isLoadingMore.value = true;
  }
  try {
    const query = searchQuery.value.trim();
    const res = await getProducts(
      {
        search: query || undefined,
        search_strict: query ? 1 : undefined,
        category_id: selectedCategoryId.value || undefined,
        per_page: 100,
        page: page.value,
        sort_by: "name",
        sort_order: "asc",
      },
      { noCache: true },
    );
    const data = Array.isArray(res) ? res : res?.data || [];
    lastPage.value = res?.last_page || 1;
    total.value = res?.total ?? data.length;
    products.value = reset ? data : [...products.value, ...data];
  } catch (e) {
    console.error("Failed to load products", e);
  } finally {
    isLoading.value = false;
    isLoadingMore.value = false;
  }
};

const loadMore = () => {
  if (isLoadingMore.value || isLoading.value || page.value >= lastPage.value) return;
  page.value++;
  fetchProducts(false);
};

const onProductsScroll = (e) => {
  const el = e.target;
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 150) {
    loadMore();
  }
};

let searchTimer = null;
watch(searchQuery, () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => fetchProducts(true), 350);
});

const selectCategory = (id) => {
  selectedCategoryId.value = id;
  fetchProducts(true);
};

watch(
  () => props.show,
  async (visible) => {
    if (!visible) return;
    if (categories.value.length === 0) await productsStore.fetchCategories();
    await fetchProducts(true);
  },
);

const formatPrice = (price) => {
  if (price === null || price === undefined) return "0 сом";
  return parseFloat(price).toLocaleString("ru-RU") + " сом";
};

// Клик по товару сразу добавляет его в накладную. В обычном режиме модалка
// тут же закрывается (не нужно отдельно жать «Готово»); в multiSelect —
// остаётся открытой, чтобы можно было накликать ещё товаров подряд.
const pickProduct = (product) => {
  emit("select", product);
  if (!props.multiSelect) emit("close");
};
</script>

<template>
  <UiBaseModal :show="show" title="Выбор товара" size="xxl" @close="emit('close')">
    <div class="picker-wrap">
      <div class="picker-columns">
        <div class="picker-categories">
          <button
            class="cat-btn"
            :class="{ active: !selectedCategoryId }"
            @click="selectCategory('')"
          >
            Все категории
          </button>
          <button
            v-for="cat in categories"
            :key="cat.id"
            class="cat-btn"
            :class="{ active: selectedCategoryId === cat.id }"
            @click="selectCategory(cat.id)"
          >
            {{ cat.name }}
          </button>
          <button class="cat-btn create-btn" @click="emit('create-product')">
            <i class="bi bi-plus-lg me-1"></i>Новый товар
          </button>
        </div>

        <div class="picker-products" @scroll="onProductsScroll">
          <div v-if="isLoading" class="text-center py-5">
            <div class="spinner-border text-primary" role="status"></div>
          </div>
          <template v-else>
            <table class="table table-hover align-middle mb-0 picker-table">
              <thead class="bg-light sticky-top">
                <!-- Телефон: без №, артикула (он под названием) и закупочной
                     цены — иначе таблица уезжала за край окна -->
                <tr>
                  <th class="ps-3 d-none d-md-table-cell" width="48">№</th>
                  <th class="d-none d-md-table-cell">Артикул</th>
                  <th class="ps-3 ps-md-2">Товар</th>
                  <th class="text-end d-none d-md-table-cell">Цена зак.</th>
                  <th class="text-end">Цена<span class="d-none d-md-inline"> продажи</span></th>
                  <th class="text-center">Остаток</th>
                  <th class="text-center d-none d-sm-table-cell" width="90"></th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(p, index) in products"
                  :key="p.id"
                  class="picker-row"
                  :class="{ 'picker-row-selected': multiSelect && quantityInCart(p.id) }"
                  @click="pickProduct(p)"
                >
                  <td class="ps-3 text-muted small d-none d-md-table-cell">{{ index + 1 }}</td>
                  <td class="text-muted font-monospace small d-none d-md-table-cell">{{ p.sku || "—" }}</td>
                  <td class="ps-3 ps-md-2">
                    <div class="fw-bold text-dark small">{{ p.name }}</div>
                    <div class="text-muted font-monospace d-md-none" style="font-size: 0.75rem">
                      {{ p.sku || "—" }}
                    </div>
                    <div v-if="p.package_unit" class="text-muted" style="font-size: 0.75rem">
                      {{ p.package_unit }} = {{ p.package_size }} {{ p.unit || "шт" }}
                    </div>
                    <span
                      v-if="quantityInCart(p.id)"
                      class="badge bg-primary-subtle text-primary d-sm-none mt-1"
                      style="font-size: 0.75rem"
                    >
                      {{ multiSelect ? "Добавлено" : "В приёме" }}: {{ quantityInCart(p.id) }}
                    </span>
                  </td>
                  <td class="text-end small d-none d-md-table-cell">{{ formatPrice(p.purchase_price) }}</td>
                  <td class="text-end small text-nowrap">{{ formatPrice(p.price) }}</td>
                  <td class="text-center">
                    <span
                      class="badge"
                      :class="p.stock_quantity < 5 ? 'bg-danger-subtle text-danger' : 'bg-success-subtle text-success'"
                    >
                      {{ formatQty(p.stock_quantity) }}
                    </span>
                  </td>
                  <td class="text-center d-none d-sm-table-cell">
                    <span
                      v-if="quantityInCart(p.id)"
                      class="badge bg-primary-subtle text-primary"
                      style="font-size: 0.75rem"
                    >
                      {{ multiSelect ? "Добавлено" : "В приёме" }}: {{ quantityInCart(p.id) }}
                    </span>
                  </td>
                </tr>
                <tr v-if="!products.length">
                  <td colspan="7" class="text-center py-5 text-muted small">
                    Товары не найдены
                  </td>
                </tr>
              </tbody>
            </table>
            <div v-if="isLoadingMore" class="text-center py-3 text-muted small">
              <span class="spinner-border spinner-border-sm me-2"></span>Загрузка...
            </div>
            <div
              v-else-if="products.length && products.length < total"
              class="text-center py-2 text-muted"
              style="font-size: 0.75rem"
            >
              Показано {{ products.length }} из {{ total }} — прокрутите вниз для ещё
            </div>
          </template>
        </div>
      </div>

      <div class="picker-search">
        <div class="input-group">
          <span class="input-group-text border-0 bg-light"
            ><i class="bi bi-search"></i
          ></span>
          <input
            v-model="searchQuery"
            type="text"
            class="form-control border-0 bg-light"
            placeholder="Поиск товара по названию или SKU..."
            enterkeyhint="search"
            autocomplete="off"
          />
        </div>
      </div>
    </div>

    <template #footer>
      <div class="d-flex justify-content-end w-100">
        <button
          class="btn btn-primary rounded-pill px-4 fw-bold"
          @click="emit('close')"
        >
          Готово
        </button>
      </div>
    </template>
  </UiBaseModal>
</template>

<style scoped>
.picker-wrap {
  display: flex;
  flex-direction: column;
  height: 65vh;
}

.picker-columns {
  display: flex;
  flex: 1;
  min-height: 0;
  gap: 1rem;
  overflow: hidden;
}

.picker-categories {
  width: 220px;
  flex-shrink: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-right: 8px;
  border-right: 1px solid #e2e8f0;
}

.cat-btn {
  /* Без этого при большом числе категорий flex-колонка сжимает кнопки
     (overflow: hidden разрешает им стать ниже текста) — названия обрезаются */
  flex-shrink: 0;
  text-align: left;
  border: none;
  background: transparent;
  padding: 0.5rem 0.75rem;
  border-radius: 10px;
  font-size: 0.875rem;
  font-weight: 600;
  color: #475569;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cat-btn:hover {
  background: #f1f5f9;
}

.cat-btn.active {
  background: #0ea5e9;
  color: white;
}

.create-btn {
  margin-top: auto;
  color: #0ea5e9;
  border-top: 1px solid #e2e8f0;
  border-radius: 0;
  padding-top: 0.75rem;
}

.picker-products {
  flex: 1;
  overflow-y: auto;
  min-width: 0;
}

.picker-table thead th {
  font-size: 0.75rem;
  text-transform: uppercase;
  color: #64748b;
  top: 0;
  z-index: 2;
}

.picker-row {
  cursor: pointer;
}

.picker-row:hover {
  background: #f1f5f9;
}

.picker-row-selected {
  background: #eff6ff;
}

.picker-row-selected:hover {
  background: #dbeafe;
}

.picker-search {
  border-top: 1px solid #e2e8f0;
  padding-top: 0.75rem;
  margin-top: 0.75rem;
}

.picker-search .form-control,
.picker-search .input-group-text {
  background: #f1f5f9;
}

/* Телефон: колонка категорий шириной 220px не оставляла места товарам —
   категории становятся горизонтальной лентой над списком */
@media (max-width: 767.98px) {
  .picker-wrap {
    height: 70vh;
    height: 70dvh;
  }
  /* Поиск — сверху: снизу его закрывала клавиатура, а список был виден
     на 2–3 строки */
  .picker-search {
    order: -1;
    border-top: none;
    margin-top: 0;
    padding-top: 0;
    margin-bottom: 0.5rem;
  }
  .picker-search .form-control {
    height: 44px;
    font-size: 1rem;
  }
  .picker-products {
    border-radius: 12px;
  }
  .picker-table .picker-row td {
    padding-top: 0.6rem;
    padding-bottom: 0.6rem;
  }
  .picker-table .picker-row .fw-bold {
    line-height: 1.25;
    font-size: 0.9rem;
  }
  .picker-columns {
    flex-direction: column;
    gap: 0.5rem;
  }
  .picker-categories {
    width: auto;
    flex-direction: row;
    overflow-x: auto;
    overflow-y: hidden;
    padding: 0 0 6px;
    border-right: none;
    border-bottom: 1px solid #e2e8f0;
    scrollbar-width: none;
  }
  .cat-btn {
    background: #f1f5f9;
    border-radius: 50px;
    padding: 0.35rem 0.85rem;
    font-size: 0.875rem;
  }
  .create-btn {
    margin-top: 0;
    border-top: none;
    border-radius: 50px;
    padding-top: 0.35rem;
  }
}
</style>
