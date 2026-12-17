<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from "vue";

const { getOpeningBalance, saveOpeningBalance } = useAccounting();
const uiStore = useUiStore();

definePageMeta({
  layout: "admin",
  middleware: "permission",
  permission: "inventory.manage",
});

// Сервер принимает не больше 500 товаров за раз
const CHUNK = 500;

const route = useRoute();
// Возврат из создания товара: сразу найти только что созданный
const search = ref(typeof route.query.q === "string" ? route.query.q : "");
const mode = ref(route.query.all === "1" ? "all" : "need"); // need — без закупочной цены, all — все товары

// Новый товар: переносим то, что набрано в поиске
const newProductLink = computed(() => ({
  path: "/admin/products/create",
  query: { back: "opening-balance", ...(search.value.trim() ? { q: search.value.trim() } : {}) },
}));
const page = ref(1);
const pagination = ref({ current_page: 1, last_page: 1, total: 0 });
const rows = ref([]);
const loading = ref(false);
const saving = ref(false);

// Введённое по id товара: переживает поиск и смену страницы.
// Сохраняются только отмеченные товары (selected) — подставленные из карточки
// цены сами по себе ничего не записывают.
const drafts = ref({});

const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

const syncDraft = (p) => {
  const old = drafts.value[p.id];
  if (old?.selected) {
    // Количество не трогали — показываем свежий остаток, иначе оставляем введённое
    if (num(old.quantity) === old.stock) old.quantity = p.stock_quantity;
    old.stock = p.stock_quantity;
    old.has_batches = p.has_batches;
    old.unbatched = p.unbatched;
    return;
  }
  drafts.value[p.id] = {
    id: p.id,
    name: p.name,
    selected: false,
    has_batches: p.has_batches,
    stock: p.stock_quantity,
    unbatched: p.unbatched,
    quantity: p.stock_quantity,
    price: p.price > 0 ? p.price : null,
    unit_cost: p.purchase_price > 0 ? p.purchase_price : null,
  };
};

let requestId = 0;
const load = async () => {
  const current = ++requestId;
  loading.value = true;
  try {
    const res = await getOpeningBalance({
      search: search.value.trim() || undefined,
      mode: mode.value,
      page: page.value,
      per_page: 50,
    });
    if (current !== requestId) return;
    const data = res.data || [];
    data.forEach(syncDraft);
    rows.value = data;
    pagination.value = {
      current_page: res.current_page || 1,
      last_page: res.last_page || 1,
      total: res.total ?? data.length,
    };
  } catch (e) {
    if (current === requestId) uiStore.error(apiErrorMessage(e, "Не удалось загрузить товары"));
  } finally {
    if (current === requestId) loading.value = false;
  }
};

let timer;
watch(search, () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    page.value = 1;
    load();
  }, 350);
});
watch(mode, () => {
  page.value = 1;
  load();
});
onBeforeUnmount(() => clearTimeout(timer));

const listCard = ref(null);
const changePage = async (p) => {
  if (p < 1 || p > pagination.value.last_page) return;
  page.value = p;
  await load();
  // Кнопки страниц внизу списка — новую страницу показываем с начала
  listCard.value?.scrollIntoView({ block: "start" });
};

// Чего не хватает в строке; null — можно сохранять
const problem = (d) => {
  if (d.has_batches) {
    if (!(d.unbatched > 0)) return "У товара уже есть закупочная цена";
  } else if (!(num(d.quantity) > 0)) {
    return "Укажите количество";
  }
  if (!(num(d.unit_cost) > 0)) return "Укажите закупочную цену";
  if (num(d.price) !== null && !(num(d.price) > 0)) return "Цена продажи должна быть больше 0";
  return null;
};

const editable = (p) => !p.has_batches || p.unbatched > 0;

// Касса не продаёт дешевле закупочной цены — предупреждаем заранее.
// Продаёт она по акционной цене, если та есть и ниже обычной
const belowCost = (p) => {
  const d = drafts.value[p.id];
  const cost = num(d.unit_cost);
  const price = num(d.price);
  const promo = p.sale_price > 0 && p.sale_price < price ? p.sale_price : null;
  return cost > 0 && price > 0 && (promo ?? price) < cost;
};

const selected = computed(() => Object.values(drafts.value).filter((d) => d.selected));

const fillable = computed(() =>
  rows.value.filter((p) => editable(p) && drafts.value[p.id] && !problem(drafts.value[p.id])),
);
const allSelected = computed(
  () => fillable.value.length > 0 && fillable.value.every((p) => drafts.value[p.id].selected),
);
const toggleAll = () => {
  const value = !allSelected.value;
  fillable.value.forEach((p) => {
    drafts.value[p.id].selected = value;
  });
};

const save = async () => {
  const bad = selected.value.find(problem);
  if (bad) {
    uiStore.error(`«${bad.name}»: ${problem(bad)}`);
    return;
  }

  const items = selected.value.map((d) => {
    const item = { product_id: d.id, unit_cost: num(d.unit_cost) };
    const quantity = num(d.quantity);
    // Остаток меняем, только если ввели другое число. expected_stock — остаток,
    // который видел человек: если за это время товар продали, сервер откажет
    if (!d.has_batches && quantity !== d.stock) {
      item.quantity = quantity;
      item.expected_stock = d.stock;
    }
    const price = num(d.price);
    if (price > 0) item.price = price;
    return item;
  });
  if (!items.length) return;

  saving.value = true;
  let saved = 0;
  const promoReset = [];
  try {
    for (let i = 0; i < items.length; i += CHUNK) {
      const part = items.slice(i, i + CHUNK);
      const res = await saveOpeningBalance(part);
      // Не удаляем: строки ещё на экране. Неотмеченные обновит load()
      part.forEach((item) => {
        drafts.value[item.product_id].selected = false;
      });
      saved += part.length;
      promoReset.push(...(res?.promo_reset || []));
    }
    uiStore.success(`Сохранено товаров: ${saved}`);
  } catch (e) {
    const prefix = saved ? `Сохранено товаров: ${saved}. Остальные — нет. ` : "";
    uiStore.error(prefix + apiErrorMessage(e, "Не удалось сохранить начальные остатки"));
  } finally {
    saving.value = false;
  }
  if (promoReset.length) {
    uiStore.error(`Акция снята, цена продажи стала не выше акционной: ${promoReset.join(", ")}`);
  }
  await load();
  // Сохранили последнюю страницу целиком — она исчезла из списка
  if (!rows.value.length && page.value > 1) changePage(Math.min(page.value - 1, pagination.value.last_page));
};

const fmt = (v) => Number(v || 0).toLocaleString("ru-RU", { maximumFractionDigits: 3 });

onMounted(load);
</script>

<template>
  <div class="adm-page p-3 p-md-4 animate-fade-in">
    <div class="header-card glass-header text-white rounded-4 shadow-sm p-3 mb-3">
      <h1 class="h4 mb-0"><i class="bi bi-box-arrow-in-down me-2"></i>Начальные остатки</h1>
      <p class="mb-0 opacity-75 small">
        Сколько товара есть, почём купили и почём продаёте. По этой закупочной цене считается прибыль.
      </p>
    </div>

    <div class="card border-0 shadow-sm rounded-4 mb-3 p-3">
      <div class="row g-2 align-items-end">
        <div class="col-12 col-md">
          <label class="form-label small fw-bold d-none d-md-block" for="obSearch">Поиск</label>
          <div class="input-group">
            <input
              id="obSearch"
              v-model="search"
              type="search"
              enterkeyhint="search"
              class="form-control"
              placeholder="Название или артикул"
              aria-label="Поиск: название или артикул"
            />
            <CommonBarcodeCameraButton class="btn btn-primary px-3" @scan="(code) => (search = code)" />
          </div>
        </div>
        <div class="col-12 col-md">
          <label class="form-label small fw-bold d-none d-md-block" for="obMode">Показать</label>
          <select id="obMode" v-model="mode" class="form-select" aria-label="Какие товары показать">
            <option value="need">Без закупочной цены</option>
            <option value="all">Все товары</option>
          </select>
        </div>
        <div class="col-12 col-md-auto">
          <NuxtLink :to="newProductLink" class="btn btn-outline-primary w-100">
            <i class="bi bi-plus-lg me-1"></i>Новый товар
          </NuxtLink>
        </div>
        <div class="col-md-3 ob-save-top">
          <button class="btn btn-primary w-100" :disabled="saving || !selected.length" @click="save">
            <span v-if="saving" class="spinner-border spinner-border-sm me-1"></span>
            <i v-else class="bi bi-check2-circle me-1"></i>
            Сохранить ({{ selected.length }})
          </button>
        </div>
      </div>
      <div class="small text-muted mt-2">
        Сохраняются только отмеченные товары. Закупочная цена вводится один раз, проверьте её перед сохранением:
        новый товар по новой цене оформляйте через «Закупки». На уже пробитые чеки она не влияет.
      </div>
    </div>

    <div ref="listCard" class="card border-0 shadow-sm rounded-4 ob-card">
      <div v-if="loading && !rows.length" class="p-4 text-center text-muted">Загрузка…</div>
      <div v-else-if="rows.length === 0" class="adm-empty p-4 text-center text-muted">
        <template v-if="search.trim() && mode === 'need'">
          <div class="mb-2">Среди товаров без закупочной цены не найдено</div>
          <button type="button" class="btn btn-outline-primary" @click="mode = 'all'">Искать среди всех товаров</button>
        </template>
        <template v-else>
          <div :class="{ 'mb-2': search.trim() }">
            {{ search.trim() ? "Ничего не найдено" : mode === "need" ? "У всех товаров есть закупочная цена" : "Товаров нет" }}
          </div>
          <NuxtLink v-if="search.trim()" :to="newProductLink" class="btn btn-primary">
            <i class="bi bi-plus-lg me-1"></i>Создать новый товар «{{ search.trim() }}»
          </NuxtLink>
        </template>
      </div>
      <!-- Одна разметка на все экраны: на телефоне строка таблицы становится карточкой (стили внизу) -->
      <table v-else class="table align-middle mb-0 ob-table" :class="{ 'opacity-50': loading }">
        <thead>
          <tr>
            <th class="ob-c-check">
              <label class="ob-check" title="Отметить все заполненные на странице">
                <input
                  type="checkbox"
                  class="form-check-input"
                  aria-label="Отметить все заполненные на странице"
                  :checked="allSelected"
                  :disabled="!fillable.length"
                  @change="toggleAll"
                />
                <span class="d-md-none">Отметить все заполненные</span>
              </label>
            </th>
            <th>Товар</th>
            <th class="ob-c-stock text-end">Сейчас на складе</th>
            <th class="ob-c-input">Количество</th>
            <th class="ob-c-input">Закупочная цена</th>
            <th class="ob-c-input">Цена продажи</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in rows" :key="p.id" :class="{ 'table-success': drafts[p.id].selected && !problem(drafts[p.id]) }">
            <td class="ob-c-check">
              <label class="ob-check">
                <input
                  :id="`ob-${p.id}`"
                  v-model="drafts[p.id].selected"
                  type="checkbox"
                  class="form-check-input"
                  :aria-label="`Сохранить «${p.name}»`"
                  :disabled="!editable(p)"
                />
              </label>
            </td>
            <td class="ob-c-name">
              <label class="ob-title" :for="`ob-${p.id}`">
                <span class="d-block fw-semibold">{{ p.name }}</span>
                <span class="d-block small text-muted">
                  {{ p.sku }}<span class="ob-stock-inline"><template v-if="p.sku"> · </template>на складе {{ fmt(p.stock_quantity) }} {{ p.unit }}</span>
                </span>
              </label>
              <div v-if="drafts[p.id].selected && problem(drafts[p.id])" class="ob-msg small text-danger">
                {{ problem(drafts[p.id]) }}
              </div>
            </td>
            <td class="ob-c-stock text-end text-nowrap">{{ fmt(p.stock_quantity) }} {{ p.unit }}</td>
            <td class="ob-c-input">
              <label v-if="!p.has_batches" class="ob-field">
                <span class="ob-label">Количество</span>
                <input
                  v-model="drafts[p.id].quantity"
                  type="number" min="0" step="any" inputmode="decimal"
                  class="form-control"
                  :aria-label="`Количество: ${p.name}`"
                  @input="drafts[p.id].selected = true"
                />
              </label>
              <span v-else-if="p.unbatched > 0" class="small text-warning-emphasis">
                без цены: {{ fmt(p.unbatched) }} {{ p.unit }}
              </span>
              <span v-else class="small text-muted">цена уже есть</span>
            </td>
            <td class="ob-c-input">
              <label class="ob-field">
                <span class="ob-label">Закупка</span>
                <input
                  v-if="editable(p)"
                  v-model="drafts[p.id].unit_cost"
                  type="number" min="0" step="any" inputmode="decimal"
                  class="form-control"
                  :aria-label="`Закупочная цена: ${p.name}`"
                  @input="drafts[p.id].selected = true"
                />
                <span v-else class="text-muted">{{ p.purchase_price > 0 ? fmt(p.purchase_price) : "—" }}</span>
              </label>
            </td>
            <td class="ob-c-input ob-c-price">
              <label class="ob-field">
                <span class="ob-label">Продажа</span>
                <input
                  v-if="editable(p)"
                  v-model="drafts[p.id].price"
                  type="number" min="0" step="any" inputmode="decimal"
                  class="form-control"
                  :class="{ 'is-invalid': belowCost(p) }"
                  :aria-label="`Цена продажи: ${p.name}`"
                  @input="drafts[p.id].selected = true"
                />
                <span v-else class="text-muted">{{ fmt(p.price) }}</span>
              </label>
              <div v-if="editable(p) && belowCost(p)" class="ob-msg small text-danger">
                {{ p.sale_price > 0 && p.sale_price < num(drafts[p.id].price) ? `Акция ${fmt(p.sale_price)} ниже` : "Ниже" }}
                закупочной — касса не продаст
              </div>
            </td>
          </tr>
        </tbody>
      </table>

      <div v-if="pagination.last_page > 1" class="d-flex justify-content-between align-items-center gap-2 p-3">
        <button class="btn btn-light" :disabled="loading || pagination.current_page <= 1" @click="changePage(pagination.current_page - 1)">
          Назад
        </button>
        <span class="small text-muted text-center">
          <span class="text-nowrap">Страница {{ pagination.current_page }} из {{ pagination.last_page }}</span>
          <span class="d-none d-sm-inline"> · </span><br class="d-sm-none" />
          <span class="text-nowrap">товаров: {{ pagination.total }}</span>
        </span>
        <button class="btn btn-light" :disabled="loading || pagination.current_page >= pagination.last_page" @click="changePage(pagination.current_page + 1)">
          Дальше
        </button>
      </div>
    </div>

    <!-- Телефон и планшет: список длинный, поэтому сохранение всегда под рукой -->
    <div v-if="selected.length" class="ob-savebar">
      <button class="btn btn-primary w-100" :disabled="saving" @click="save">
        <span v-if="saving" class="spinner-border spinner-border-sm me-1"></span>
        <i v-else class="bi bi-check2-circle me-1"></i>
        Сохранить ({{ selected.length }})
      </button>
    </div>
  </div>
</template>

<style scoped>
/* Зона касания чекбокса — вся ячейка, а не сам квадратик 16px */
.ob-check {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: var(--ds-tap);
  margin: 0;
}
.ob-check .form-check-input {
  flex-shrink: 0;
  width: 1.25em;
  height: 1.25em;
  margin: 0;
}
.ob-title,
.ob-field {
  display: block;
  margin: 0;
  min-width: 0;
}
.ob-title {
  overflow-wrap: anywhere;
}
.ob-label {
  display: none;
}
.ob-msg.text-danger {
  color: #b91c1c !important;
}
/* Значок ошибки Bootstrap закрывает цифры в узком поле — хватает рамки и текста */
.ob-table .form-control.is-invalid {
  padding-right: 0.6rem;
  background-image: none;
}
/* clip, а не hidden: hidden отключил бы закреплённую шапку таблицы */
.ob-card {
  overflow: hidden;
  overflow: clip;
}

/* Закреплённая кнопка: до 992px и на любом сенсорном экране (планшет боком) */
.ob-savebar {
  display: none;
}
@media (max-width: 991.98px), (pointer: coarse) {
  .ob-save-top {
    display: none;
  }
  .ob-savebar {
    display: block;
    position: sticky;
    bottom: 0.5rem;
    z-index: 5;
    margin-top: 0.75rem;
    padding: 0.5rem;
    background: #fff;
    border: 1px solid var(--ds-color-border);
    border-radius: 1rem;
    box-shadow: var(--ds-shadow-md);
  }
  .ob-savebar .btn {
    min-height: var(--ds-tap);
    font-weight: 600;
  }
}

/* Планшет и компьютер: таблица занимает ровно ширину экрана, без прокрутки вбок */
@media (min-width: 768px) {
  .ob-table {
    table-layout: fixed;
  }
  .ob-table thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--ds-color-surface-2);
    font-size: 0.875rem;
    vertical-align: middle;
  }
  .ob-table th.ob-c-check {
    width: 52px;
  }
  .ob-table th.ob-c-input {
    width: 128px;
  }
  .ob-table th.ob-c-stock {
    width: 120px;
  }
}
/* До 1200px остаток показан под названием: отдельной колонке нет места */
@media (max-width: 1199.98px) {
  .ob-table .ob-c-stock {
    display: none;
  }
}
@media (min-width: 1200px) {
  .ob-stock-inline {
    display: none;
  }
  .ob-table th.ob-c-input {
    width: 160px;
  }
}

/* Телефон: строка таблицы — карточка. Отметка и название сверху, под ними три
   поля в ряд, сообщения — под полями, чтобы поля не прыгали во время ввода */
@media (max-width: 767.98px) {
  .ob-table,
  .ob-table thead,
  .ob-table tbody,
  .ob-table thead tr,
  .ob-table thead th.ob-c-check {
    display: block;
  }
  .ob-table thead th {
    display: none;
    padding: 0 0.75rem;
    background: var(--ds-color-surface-2);
  }
  .ob-table thead .ob-check {
    justify-content: flex-start;
    gap: 1.25rem; /* текст — на одной линии с названиями товаров */
    font-size: 0.875rem;
    font-weight: 600;
  }
  .ob-table thead .form-check-input {
    font-size: 1rem;
  }
  .ob-table tbody tr {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    column-gap: 0.5rem;
    padding: 0.5rem 0.75rem 0.75rem;
    border-bottom: 1px solid var(--ds-color-border);
    background: var(--bs-table-bg);
  }
  .ob-table tbody tr:last-child {
    border-bottom: 0;
  }
  .ob-table tbody td {
    padding: 0;
    border: 0;
  }
  .ob-table tbody td.ob-c-check {
    flex: 0 0 auto;
    align-self: flex-start;
  }
  .ob-table tbody .ob-check {
    justify-content: flex-start;
    width: 2rem;
  }
  .ob-table tbody td.ob-c-name,
  .ob-table tbody td.ob-c-price {
    display: contents;
  }
  .ob-title {
    flex: 1 1 calc(100% - 2.5rem);
    align-self: center;
    width: 0;
    padding: 0.35rem 0;
  }
  .ob-table tbody td.ob-c-input:not(.ob-c-price),
  .ob-c-price .ob-field {
    flex: 1 1 0;
    min-width: 0;
  }
  .ob-label {
    display: block;
    margin-bottom: 0.15rem;
    font-size: 0.75rem;
    color: #475569; /* читается и на зелёном фоне отмеченной карточки */
  }
  .ob-table .form-control {
    padding-left: 0.6rem;
    padding-right: 0.6rem;
  }
  .ob-msg {
    order: 1;
    flex: 0 0 100%;
    margin-top: 0.35rem;
  }
}
</style>
