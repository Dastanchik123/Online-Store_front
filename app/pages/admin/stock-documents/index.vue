<script setup>
import { ref, onMounted, watch } from "vue";

const { getStockDocuments } = useAccounting();
const uiStore = useUiStore();

definePageMeta({
  layout: "admin",
  middleware: "permission",
  permission: "inventory.manage",
});

const TYPE_LABELS = {
  receipt: "Оприходование",
  write_off: "Списание",
};

const today = () => new Date().toLocaleDateString("en-CA");
const monthAgo = () => {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return d.toLocaleDateString("en-CA");
};

const filters = ref({
  type: "all", // all | receipt | write_off
  date_from: monthAgo(),
  date_to: today(),
  page: 1,
});

const documents = ref([]);
const pagination = ref({ current_page: 1, last_page: 1, total: 0 });
const loading = ref(false);

const fetchDocuments = async () => {
  loading.value = true;
  try {
    const res = await getStockDocuments({
      type: filters.value.type !== "all" ? filters.value.type : undefined,
      date_from: filters.value.date_from || undefined,
      date_to: filters.value.date_to || undefined,
      page: filters.value.page,
      per_page: 20,
    });
    documents.value = res.data || [];
    pagination.value = {
      current_page: res.current_page || 1,
      last_page: res.last_page || 1,
      total: res.total ?? documents.value.length,
    };
  } catch (e) {
    uiStore.error("Не удалось загрузить документы");
  } finally {
    loading.value = false;
  }
};

const applyFilters = () => {
  filters.value.page = 1;
  fetchDocuments();
};

const changePage = (page) => {
  if (page < 1 || page > pagination.value.last_page) return;
  filters.value.page = page;
  fetchDocuments();
};

watch(() => filters.value.type, applyFilters);

const formatDate = (value) =>
  value
    ? new Date(value).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "—";

const formatQty = (value) =>
  parseFloat(value || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 });

const typeLabel = (type) => TYPE_LABELS[type] || type;

onMounted(fetchDocuments);
</script>

<template>
  <div class="adm-page p-3 p-md-4 animate-fade-in">
    <div class="header-card glass-header text-white rounded-4 shadow-sm p-3 mb-3">
      <h1 class="h4 mb-0"><i class="bi bi-file-earmark-text me-2"></i>Оприходования и списания</h1>
      <p class="mb-0 opacity-75 small">Документы, которые создаёт инвентаризация</p>
    </div>

    <div class="card border-0 shadow-sm rounded-4 mb-3 p-3">
      <div class="row g-2 align-items-end">
        <div class="col-6 col-md-3">
          <label class="form-label small fw-bold">С даты</label>
          <input v-model="filters.date_from" type="date" class="form-control" @change="applyFilters" />
        </div>
        <div class="col-6 col-md-3">
          <label class="form-label small fw-bold">По дату</label>
          <input v-model="filters.date_to" type="date" class="form-control" @change="applyFilters" />
        </div>
        <div class="col-12 col-md-3">
          <label class="form-label small fw-bold">Тип</label>
          <select v-model="filters.type" class="form-select">
            <option value="all">Все</option>
            <option value="receipt">Оприходование</option>
            <option value="write_off">Списание</option>
          </select>
        </div>
        <div class="col-12 col-md-3">
          <button class="btn btn-primary w-100" :disabled="loading" @click="applyFilters">
            <i class="bi bi-arrow-clockwise me-1"></i>Показать
          </button>
        </div>
      </div>
    </div>

    <div class="card border-0 shadow-sm rounded-4 overflow-hidden">
      <div v-if="!loading && documents.length === 0" class="adm-empty p-4 text-center text-muted">
        Документов за выбранный период нет
      </div>

      <div v-for="doc in documents" :key="doc.id" class="p-3 border-bottom">
        <div class="d-flex justify-content-between align-items-center mb-1">
          <span>
            <span class="badge" :class="doc.type === 'write_off' ? 'bg-danger' : 'bg-success'">{{ typeLabel(doc.type) }}</span>
            <span class="small text-muted ms-2">№{{ doc.id }} · {{ formatDate(doc.created_at) }} · {{ doc.user?.name || "—" }}</span>
          </span>
          <span v-if="doc.inventory_count_id" class="small text-muted">из инвентаризации</span>
        </div>
        <div v-if="doc.notes" class="small fst-italic mb-1">{{ doc.notes }}</div>
        <div v-for="it in doc.items" :key="it.id" class="small d-flex justify-content-between">
          <span class="text-truncate me-2">{{ it.product?.name || "Удалённый товар" }}</span>
          <span class="font-monospace fw-bold flex-shrink-0">
            {{ doc.type === "write_off" ? "−" : "+" }}{{ formatQty(it.quantity) }} {{ it.product?.unit || "" }}
          </span>
        </div>
      </div>

      <div v-if="pagination.last_page > 1" class="d-flex justify-content-between align-items-center p-3">
        <button class="btn btn-outline-secondary btn-sm" :disabled="pagination.current_page <= 1" @click="changePage(pagination.current_page - 1)">Назад</button>
        <span class="small text-muted">{{ pagination.current_page }} / {{ pagination.last_page }}</span>
        <button class="btn btn-outline-secondary btn-sm" :disabled="pagination.current_page >= pagination.last_page" @click="changePage(pagination.current_page + 1)">Вперёд</button>
      </div>
    </div>
  </div>
</template>
