<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "permission",
  permission: "finances.view",
});

const authStore = useAuthStore();
const {
  getTransactions,
  createTransaction,
  deleteTransaction,
  expenseCategories,
  getCategoryLabel,
  updateTransaction,
  getTransactionHistory,
  getBalances,
} = useFinance();
const { getStaff } = usePos();
const uiStore = useUiStore();

// null — не загрузились: показываем «—», а не «0 сом», будто касса пуста
const balances = ref<{ cash: number | null; bank: number | null }>({ cash: null, bank: null });
const balancesError = ref(false);

const transactions = ref<any[]>([]);
const pageInfo = ref({ current_page: 1, last_page: 1, per_page: 20, total: 0 });
// Итоги по всему отфильтрованному списку (все страницы) — считает сервер
const listTotals = ref({ income: 0, expense: 0 });
const loading = ref(true);
const submitting = ref(false);
const showModal = ref(false);
const isEditing = ref(false);
const editId = ref<number | null>(null);

// ГГГГ-ММ-ДД по местному времени: toISOString() дал бы дату по UTC и ночные
// операции уезжали бы на день назад
const toDateInput = (value: string | Date = new Date()) => {
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const defaultFilters = () => ({
  type: "expense",
  category: "",
  payment_method: "",
  user_id: "",
  // По умолчанию — сегодняшний день
  date_from: toDateInput(),
  date_to: toDateInput(),
  include_deleted: false,
  page: 1,
});

const filters = ref(defaultFilters());

// Причина правки/удаления и окна для них
const editReason = ref("");
const deleteTargetId = ref<number | null>(null);
const deleteReason = ref("");
const deleting = ref(false);
const historyOpen = ref(false);
const historyTitle = ref("");
const historyItems = ref<any[]>([]);
const historyLoading = ref(false);

const staffList = ref<any[]>([]);

const lockedTitle =
  "Создана автоматически (продажа, оплата долга, закупка) — изменить и удалить нельзя";

const fetchStaff = async () => {
  try {
    const data: any = await getStaff();
    staffList.value = data;
  } catch (error) {
    console.error("Staff fetch error:", error);
  }
};

const form = ref({
  type: "expense",
  amount: "",
  payment_method: "cash",
  category: "other",
  description: "",
  created_at: toDateInput(),
});
// Запись до изменения — чтобы переспросить, что именно меняется
const original = ref<typeof form.value | null>(null);

let requestNo = 0;

const fetchTransactions = async () => {
  const current = ++requestNo;
  loading.value = true;
  try {
    const response: any = await getTransactions(filters.value);
    // Пока ждали ответ, фильтр или страницу уже сменили
    if (current !== requestNo) return;
    // Удалили последнюю запись на последней странице — уходим на предыдущую
    if (filters.value.page > response.last_page) {
      filters.value.page = response.last_page;
      return;
    }
    transactions.value = response.data || [];
    pageInfo.value = {
      current_page: response.current_page,
      last_page: response.last_page,
      per_page: response.per_page,
      total: response.total,
    };
    listTotals.value = response.totals || { income: 0, expense: 0 };
  } catch (error) {
    if (current === requestNo) uiStore.error("Ошибка при загрузке транзакций");
  } finally {
    if (current === requestNo) loading.value = false;
  }
};

const changePage = (page: number) => {
  if (page < 1 || page > pageInfo.value.last_page) return;
  filters.value.page = page;
};

const fetchBalances = async () => {
  try {
    const data: any = await getBalances();
    balances.value.cash = Number(data.cash_balance);
    balances.value.bank = Number(data.bank_balance);
    balancesError.value = false;
  } catch (error) {
    balances.value = { cash: null, bank: null };
    balancesError.value = true;
  }
};

const handleEdit = (item: any) => {
  isEditing.value = true;
  editId.value = item.id;
  form.value = {
    type: item.type,
    amount: item.amount,
    payment_method: item.payment_method || "cash",
    category: item.category,
    description: item.description,
    created_at: toDateInput(item.created_at || new Date()),
  };
  original.value = { ...form.value };
  editReason.value = "";
  showModal.value = true;
};

const paymentLabel = (method: string) => (method === "cash" ? "Наличные" : "Безнал");

// «Сумма: 500 сом → 5 000 сом» по каждому изменённому полю
const describeChanges = () => {
  const before = original.value;
  if (!before) return [];
  const fields: [keyof typeof form.value, string, (v: any) => string][] = [
    ["type", "Тип", (v) => (v === "expense" ? "Расход" : "Доход")],
    ["amount", "Сумма", formatPrice],
    ["payment_method", "Оплата", paymentLabel],
    ["category", "Категория", getCategoryLabel],
    ["created_at", "Дата", (v) => v.split("-").reverse().join(".")],
    ["description", "Описание", (v) => v || "—"],
  ];
  return fields
    .filter(([key]) =>
      key === "amount"
        ? Number(before[key]) !== Number(form.value[key])
        : (before[key] || "") !== (form.value[key] || ""),
    )
    .map(([key, label, show]) => `${label}: ${show(before[key])} → ${show(form.value[key])}`);
};

const handleSubmit = async () => {
  if (isEditing.value) {
    const changes = describeChanges();
    if (!changes.length) {
      showModal.value = false;
      return;
    }
    if (editReason.value.trim().length < 3) {
      uiStore.error("Укажите причину изменения (не короче 3 символов)");
      return;
    }
    const confirmed = await uiStore.showConfirm(
      "Сохранить изменения?",
      changes.join("\n"),
    );
    if (!confirmed) return;
  }

  submitting.value = true;
  try {
    if (isEditing.value && editId.value) {
      await updateTransaction(editId.value, {
        ...form.value,
        reason: editReason.value.trim(),
      });
      uiStore.success("Запись обновлена");
    } else {
      await createTransaction(form.value);
      uiStore.success("Запись добавлена");
    }
    showModal.value = false;
    resetForm();
    fetchTransactions();
    fetchBalances();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Ошибка при сохранении"));
  } finally {
    submitting.value = false;
  }
};

// Удаление — через окно с обязательной причиной; запись остаётся в журнале
const handleDelete = (id: number) => {
  deleteTargetId.value = id;
  deleteReason.value = "";
};

const confirmDelete = async () => {
  const id = deleteTargetId.value;
  const reason = deleteReason.value.trim();
  if (!id) return;
  if (reason.length < 3) {
    uiStore.error("Укажите причину удаления (не короче 3 символов)");
    return;
  }

  deleting.value = true;
  try {
    await deleteTransaction(id, reason);
    deleteTargetId.value = null;
    uiStore.success("Запись удалена");
    fetchTransactions();
    fetchBalances();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Ошибка при удалении"));
  } finally {
    deleting.value = false;
  }
};

const openHistory = async (item: any) => {
  historyTitle.value = `${getCategoryLabel(item.category)} · ${formatPrice(item.amount)}`;
  historyItems.value = [];
  historyOpen.value = true;
  historyLoading.value = true;
  try {
    historyItems.value = (await getTransactionHistory(item.id)) as any[];
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось загрузить историю"));
  } finally {
    historyLoading.value = false;
  }
};

const historyFieldLabels: Record<string, string> = {
  type: "Тип",
  amount: "Сумма",
  payment_method: "Оплата",
  category: "Категория",
  description: "Описание",
  created_at: "Дата",
};

const historyValue = (field: string, value: any) => {
  if (value === null || value === undefined || value === "") return "—";
  if (field === "amount") return formatPrice(value);
  if (field === "payment_method") return paymentLabel(value);
  if (field === "category") return getCategoryLabel(value);
  if (field === "type") return value === "expense" ? "Расход" : "Доход";
  if (field === "created_at") return formatDate(value);
  return String(value);
};

// Строки журнала: что было → что стало, либо удаление, с причиной
const historyLines = (h: any) => {
  const reason = h.new_values?.reason ?? null;
  if (h.action === "finance.deleted") {
    return { title: "Удалена", lines: [], reason };
  }
  const fields = Object.keys(h.new_values || {}).filter((k) => k !== "reason");
  return {
    title: "Изменена",
    lines: fields.map(
      (f) =>
        `${historyFieldLabels[f] || f}: ${historyValue(f, h.old_values?.[f])} → ${historyValue(f, h.new_values[f])}`,
    ),
    reason,
  };
};

const resetForm = () => {
  isEditing.value = false;
  editId.value = null;
  original.value = null;
  editReason.value = "";
  form.value = {
    type: "expense",
    amount: "",
    payment_method: "cash",
    category: "other",
    description: "",
    created_at: toDateInput(),
  };
};

const resetFilters = () => {
  filters.value = defaultFilters();
};

const formatPrice = (price: any) => {
  return parseFloat(price || 0).toLocaleString("ru-RU") + " сом";
};

const formatDate = (dateStr: any) => {
  return new Date(dateStr).toLocaleDateString("ru-RU");
};

// Ровно 00:00:00 — старая ручная запись, у которой сохранена только дата
const formatTime = (dateStr: any) => {
  const d = new Date(dateStr);
  if (!d.getHours() && !d.getMinutes() && !d.getSeconds()) return "";
  return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
};

onMounted(() => {
  fetchTransactions();
  fetchBalances();
  fetchStaff();
});
// Новый фильтр — снова с первой страницы. Этот watch должен идти первым,
// тогда список запросится один раз и уже с page = 1
watch(
  () => JSON.stringify({ ...filters.value, page: undefined }),
  () => (filters.value.page = 1),
);
watch(filters, fetchTransactions, { deep: true });
</script>

<template>
  <div class="adm-page p-3 p-md-4 animate-fade-in">
    <div class="adm-head">
      <div class="adm-head-title">
        <h1 class="h3">Учёт расходов и доходов</h1>
        <p class="text-muted small mb-0">
          Операционные затраты: налоги, интернет и пр.
        </p>
      </div>
      <div class="adm-head-actions">
        <button
          v-if="authStore.isAdmin"
          class="btn btn-primary rounded-pill px-4 shadow-sm fw-bold"
          @click="resetForm(); showModal = true"
        >
          <i class="bi bi-plus-lg me-1"></i> Добавить операцию
        </button>
      </div>
    </div>

    <div class="adm-stats">
      <div class="adm-stat">
        <div class="adm-stat-ico bg-success-subtle text-success">
          <i class="bi bi-cash-stack"></i>
        </div>
        <div class="min-w-0">
          <div class="adm-stat-label">Наличные</div>
          <div class="adm-stat-value">
            {{ balances.cash === null ? "—" : formatPrice(balances.cash) }}
          </div>
          <button v-if="balancesError" type="button" class="btn btn-link btn-sm p-0 small" @click="fetchBalances">
            Не загрузилось — повторить
          </button>
        </div>
      </div>
      <div class="adm-stat">
        <div class="adm-stat-ico bg-primary-subtle text-primary">
          <i class="bi bi-bank"></i>
        </div>
        <div class="min-w-0">
          <div class="adm-stat-label">На счету</div>
          <div class="adm-stat-value">
            {{ balances.bank === null ? "—" : formatPrice(balances.bank) }}
          </div>
        </div>
      </div>
      <div class="adm-stat">
        <div class="adm-stat-ico bg-danger-subtle text-danger">
          <i class="bi bi-arrow-down-right"></i>
        </div>
        <div class="min-w-0">
          <div class="adm-stat-label">Расходы по фильтру</div>
          <div class="adm-stat-value text-danger">{{ formatPrice(listTotals.expense) }}</div>
        </div>
      </div>
      <div class="adm-stat">
        <div class="adm-stat-ico bg-success-subtle text-success">
          <i class="bi bi-arrow-up-right"></i>
        </div>
        <div class="min-w-0">
          <div class="adm-stat-label">Доходы по фильтру</div>
          <div class="adm-stat-value text-success">{{ formatPrice(listTotals.income) }}</div>
        </div>
      </div>
    </div>

    <div class="card border-0 shadow-sm rounded-4 p-3 mb-3">
      <div class="fin-filters">
        <div class="fin-f">
          <label class="form-label">Тип</label>
          <select
            v-model="filters.type"
            class="form-select border-0 bg-light rounded-3"
          >
            <option value="">Все типы</option>
            <option value="expense">Расходы</option>
            <option value="income">Прочие доходы</option>
          </select>
        </div>
        <div class="fin-f">
          <label class="form-label">Категория</label>
          <select
            v-model="filters.category"
            class="form-select border-0 bg-light rounded-3"
          >
            <option value="">Все категории</option>
            <option
              v-for="cat in expenseCategories"
              :key="cat.value"
              :value="cat.value"
            >
              {{ cat.label }}
            </option>
          </select>
        </div>
        <div class="fin-f">
          <label class="form-label">Оплата</label>
          <select
            v-model="filters.payment_method"
            class="form-select border-0 bg-light rounded-3"
          >
            <option value="">Все</option>
            <option value="cash">Наличные</option>
            <option value="bank">Безнал</option>
          </select>
        </div>
        <div class="fin-f">
          <label class="form-label">Сотрудник</label>
          <select
            v-model="filters.user_id"
            class="form-select border-0 bg-light rounded-3"
          >
            <option value="">Все</option>
            <option
              v-for="staff in staffList"
              :key="staff.id"
              :value="staff.id"
            >
              {{ staff.name }}
            </option>
          </select>
        </div>
        <div class="fin-f fin-date">
          <label class="form-label">С даты</label>
          <input
            v-model="filters.date_from"
            type="date"
            class="form-control border-0 bg-light rounded-3"
          />
        </div>
        <div class="fin-f fin-date">
          <label class="form-label">По дату</label>
          <input
            v-model="filters.date_to"
            type="date"
            class="form-control border-0 bg-light rounded-3"
          />
        </div>
        <div class="fin-switch form-check form-switch">
          <input
            id="show-deleted"
            v-model="filters.include_deleted"
            class="form-check-input"
            type="checkbox"
          />
          <label class="form-check-label small text-nowrap" for="show-deleted">Показать удалённые</label>
        </div>
        <button class="btn btn-light rounded-3 fin-reset" @click="resetFilters">
          <i class="bi bi-x-circle me-1"></i>Сбросить
        </button>
      </div>
    </div>

    <div class="card border-0 shadow-sm rounded-4 overflow-hidden">
      <div v-if="loading" class="adm-empty">
        <div class="spinner-border text-primary"></div>
      </div>
      <div v-else-if="transactions.length === 0" class="adm-empty">
        <i class="bi bi-wallet2 fs-1 d-block mb-2 opacity-50"></i>
        Операций не найдено
      </div>
      <template v-else>
        <!-- Телефон: карточки -->
        <div class="adm-mlist d-md-none">
          <div
            v-for="t in transactions"
            :key="t.id"
            class="adm-mcard"
            :class="{ 'opacity-50': t.deleted_at }"
          >
            <div class="adm-mline">
              <span class="adm-mtitle">{{ getCategoryLabel(t.category) }}</span>
              <span
                class="adm-mval"
                :class="t.type === 'expense' ? 'text-danger' : 'text-success'"
              >
                {{ t.type === "expense" ? "−" : "+" }}{{ formatPrice(t.amount) }}
              </span>
            </div>
            <div v-if="t.description" class="adm-msub text-wrap">{{ t.description }}</div>
            <div class="adm-mline">
              <span class="adm-msub">
                {{ formatDate(t.created_at) }} {{ formatTime(t.created_at) }} ·
                {{ paymentLabel(t.payment_method) }}
                <template v-if="t.user"> · {{ t.user.name }}</template>
              </span>
              <div class="adm-mactions">
                <button class="adm-ico" title="История" @click="openHistory(t)">
                  <i class="bi bi-clock-history"></i>
                </button>
                <span v-if="t.deleted_at" class="badge bg-secondary-subtle text-secondary">Удалено</span>
                <span v-else-if="t.trackable_id" class="text-muted small" :title="lockedTitle">
                  <i class="bi bi-lock-fill me-1"></i>Авто
                </span>
                <template v-else-if="authStore.isAdmin">
                  <button class="adm-ico primary" title="Изменить" @click="handleEdit(t)">
                    <i class="bi bi-pencil"></i>
                  </button>
                  <button class="adm-ico danger" title="Удалить" @click="handleDelete(t.id)">
                    <i class="bi bi-trash"></i>
                  </button>
                </template>
              </div>
            </div>
          </div>
        </div>

        <!-- Планшет и десктоп: плотная таблица -->
        <div class="adm-table-wrap d-none d-md-block" style="max-height: calc(100vh - 380px); min-height: 240px;">
          <table class="adm-table">
            <thead>
              <tr>
                <th class="adm-num">#</th>
                <th>Дата</th>
                <th>Категория</th>
                <th>Описание</th>
                <th>Сотрудник</th>
                <th>Оплата</th>
                <th class="text-end">Сумма</th>
                <th class="text-end" style="width: 80px;"></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(t, i) in transactions" :key="t.id" :class="{ 'opacity-50': t.deleted_at }">
                <td class="adm-num">
                  {{ (pageInfo.current_page - 1) * pageInfo.per_page + i + 1 }}
                </td>
                <td class="adm-nowrap">
                  {{ formatDate(t.created_at) }}
                  <span class="text-muted small ms-1">{{ formatTime(t.created_at) }}</span>
                </td>
                <td class="adm-nowrap">
                  <span
                    class="badge rounded-pill px-2"
                    :class="
                      t.type === 'expense'
                        ? 'bg-danger-subtle text-danger'
                        : 'bg-success-subtle text-success'
                    "
                  >
                    {{ getCategoryLabel(t.category) }}
                  </span>
                </td>
                <td class="adm-clip text-muted" :title="t.description">{{ t.description || "—" }}</td>
                <td class="adm-nowrap">{{ t.user?.name || "—" }}</td>
                <td class="adm-nowrap text-muted">
                  {{ paymentLabel(t.payment_method) }}
                </td>
                <td
                  class="adm-nowrap text-end fw-bold"
                  :class="t.type === 'expense' ? 'text-danger' : 'text-success'"
                >
                  {{ t.type === "expense" ? "−" : "+" }}{{ formatPrice(t.amount) }}
                </td>
                <td class="adm-nowrap text-end">
                  <div class="d-inline-flex gap-1 align-items-center">
                    <button class="adm-ico" title="История" @click="openHistory(t)">
                      <i class="bi bi-clock-history"></i>
                    </button>
                    <span v-if="t.deleted_at" class="badge bg-secondary-subtle text-secondary">Удалено</span>
                    <span v-else-if="t.trackable_id" class="text-muted small" :title="lockedTitle">
                      <i class="bi bi-lock-fill me-1"></i>Авто
                    </span>
                    <template v-else-if="authStore.isAdmin">
                      <button class="adm-ico primary" title="Изменить" @click="handleEdit(t)">
                        <i class="bi bi-pencil"></i>
                      </button>
                      <button class="adm-ico danger" title="Удалить" @click="handleDelete(t.id)">
                        <i class="bi bi-trash"></i>
                      </button>
                    </template>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>

    <div
      v-if="pageInfo.last_page > 1"
      class="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-3 px-1"
    >
      <span class="small text-muted">Всего операций: {{ pageInfo.total }}</span>
      <div class="d-flex align-items-center gap-2">
        <button
          class="btn btn-sm btn-light rounded-pill px-3"
          :disabled="filters.page <= 1 || loading"
          @click="changePage(filters.page - 1)"
        >
          <i class="bi bi-chevron-left"></i> Назад
        </button>
        <span class="small fw-bold">{{ filters.page }} / {{ pageInfo.last_page }}</span>
        <button
          class="btn btn-sm btn-light rounded-pill px-3"
          :disabled="filters.page >= pageInfo.last_page || loading"
          @click="changePage(filters.page + 1)"
        >
          Вперёд <i class="bi bi-chevron-right"></i>
        </button>
      </div>
    </div>

    
    <div v-if="showModal" class="modal-backdrop fade show"></div>
    <div v-if="showModal" class="modal fade show d-block" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content border-0 shadow-lg rounded-4">
          <div class="modal-header border-0 p-4">
            <h5 class="modal-title fw-black">
              {{ isEditing ? "Редактирование операции" : "Новая операция" }}
            </h5>
            <button
              type="button"
              class="btn-close"
              @click="showModal = false"
            ></button>
          </div>
          <form @submit.prevent="handleSubmit">
            <div class="modal-body p-4 pt-0">
              <div class="mb-3">
                <label class="form-label small fw-bold">Тип операции</label>
                <div class="d-flex gap-2">
                  <input
                    type="radio"
                    v-model="form.type"
                    value="expense"
                    class="btn-check"
                    id="typeExp"
                  />
                  <label
                    class="btn btn-outline-danger w-100 rounded-3"
                    for="typeExp"
                    >Расход</label
                  >

                  <input
                    type="radio"
                    v-model="form.type"
                    value="income"
                    class="btn-check"
                    id="typeInc"
                  />
                  <label
                    class="btn btn-outline-success w-100 rounded-3"
                    for="typeInc"
                    >Прочий доход</label
                  >
                </div>
              </div>

              <div class="row g-3">
                <div class="col-md-6">
                  <label class="form-label small fw-bold">Сумма (сом) *</label>
                  <input
                    v-model="form.amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    class="form-control rounded-3"
                    @wheel="($event.target as HTMLInputElement).blur()"
                    required
                    placeholder="0.00"
                  />
                </div>
                <div class="col-md-6">
                  <label class="form-label small fw-bold"
                    >Способ оплаты *</label
                  >
                  <select
                    v-model="form.payment_method"
                    class="form-select rounded-3"
                    required
                  >
                    <option value="cash">Наличные</option>
                    <option value="bank">Безнал (Карта / MBank)</option>
                  </select>
                </div>
                <div class="col-md-6">
                  <label class="form-label small fw-bold">Дата *</label>
                  <input
                    v-model="form.created_at"
                    type="date"
                    class="form-control rounded-3"
                    required
                  />
                </div>
                <div class="col-12">
                  <label class="form-label small fw-bold">Категория *</label>
                  <select
                    v-model="form.category"
                    class="form-select rounded-3"
                    required
                  >
                    <option
                      v-for="cat in expenseCategories"
                      :key="cat.value"
                      :value="cat.value"
                    >
                      {{ cat.label }}
                    </option>
                  </select>
                </div>
                <div class="col-12">
                  <label class="form-label small fw-bold"
                    >Описание / Примечание</label
                  >
                  <textarea
                    v-model="form.description"
                    class="form-control rounded-3"
                    rows="3"
                    placeholder="Например: За интернет за декабрь"
                  ></textarea>
                </div>
                <div v-if="isEditing" class="col-12">
                  <label class="form-label small fw-bold">Причина изменения *</label>
                  <input
                    v-model="editReason"
                    type="text"
                    maxlength="500"
                    class="form-control rounded-3"
                    placeholder="Например: Ошибочно ввели 300 вместо 30"
                    required
                  />
                  <div class="form-text">Причина сохраняется в журнале вместе с тем, что было изменено.</div>
                </div>
              </div>
            </div>
            <div class="modal-footer border-0 p-4">
              <button
                type="button"
                class="btn btn-light rounded-pill px-4"
                @click="showModal = false"
              >
                Отмена
              </button>
              <button
                type="submit"
                class="btn btn-primary rounded-pill px-4 fw-bold"
                :disabled="submitting"
              >
                <span
                  v-if="submitting"
                  class="spinner-border spinner-border-sm me-2"
                ></span>
                Сохранить
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>

    <!-- Причина удаления -->
    <div v-if="deleteTargetId" class="modal-backdrop fade show"></div>
    <div v-if="deleteTargetId" class="modal fade show d-block" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content border-0 shadow-lg rounded-4">
          <div class="modal-header border-0 p-4">
            <h5 class="modal-title fw-black">Удаление записи</h5>
            <button type="button" class="btn-close" @click="deleteTargetId = null"></button>
          </div>
          <div class="modal-body p-4 pt-0">
            <p class="small text-muted">
              Запись не пропадёт совсем: она скроется из списка, но останется в журнале с вашей причиной.
            </p>
            <label class="form-label small fw-bold">Причина удаления *</label>
            <textarea
              v-model="deleteReason"
              class="form-control rounded-3"
              rows="3"
              maxlength="500"
              placeholder="Например: Дубль, внесли дважды"
            ></textarea>
          </div>
          <div class="modal-footer border-0 p-4">
            <button type="button" class="btn btn-light rounded-pill px-4" @click="deleteTargetId = null">
              Отмена
            </button>
            <button
              type="button"
              class="btn btn-danger rounded-pill px-4 fw-bold"
              :disabled="deleting"
              @click="confirmDelete"
            >
              <span v-if="deleting" class="spinner-border spinner-border-sm me-2"></span>
              Удалить
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- История операции -->
    <div v-if="historyOpen" class="modal-backdrop fade show"></div>
    <div v-if="historyOpen" class="modal fade show d-block" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
        <div class="modal-content border-0 shadow-lg rounded-4">
          <div class="modal-header border-0 p-4">
            <div>
              <h5 class="modal-title fw-black mb-1">История операции</h5>
              <div class="small text-muted">{{ historyTitle }}</div>
            </div>
            <button type="button" class="btn-close" @click="historyOpen = false"></button>
          </div>
          <div class="modal-body p-4 pt-0">
            <div v-if="historyLoading" class="text-center py-3">
              <div class="spinner-border text-primary"></div>
            </div>
            <div v-else-if="historyItems.length === 0" class="text-muted small">
              Правок и удалений пока не было.
            </div>
            <template v-else>
              <div v-for="h in historyItems" :key="h.id" class="border-bottom py-2">
                <div class="d-flex justify-content-between small">
                  <span class="fw-bold">{{ historyLines(h).title }}</span>
                  <span class="text-muted">
                    {{ formatDate(h.created_at) }} {{ formatTime(h.created_at) }}
                    · {{ h.user?.name || "—" }}
                  </span>
                </div>
                <ul v-if="historyLines(h).lines.length" class="small mb-1 ps-3">
                  <li v-for="line in historyLines(h).lines" :key="line">{{ line }}</li>
                </ul>
                <div v-if="historyLines(h).reason" class="small">
                  <span class="text-muted">Причина:</span> {{ historyLines(h).reason }}
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.min-w-0 {
  min-width: 0;
}

/* Фильтры в одну строку; на узком экране переносятся, не наезжая друг на друга */
.fin-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.6rem 0.75rem;
}
.fin-f {
  flex: 1 1 130px;
  min-width: 0;
}
.fin-date {
  flex-basis: 150px;
}
.fin-f :deep(.form-label) {
  font-size: 0.75rem;
  font-weight: 700;
  color: #64748b;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  margin-bottom: 0.2rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fin-f .form-select,
.fin-f .form-control {
  width: 100%;
  min-width: 0;
  text-overflow: ellipsis;
}
.fin-switch {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-height: 2.4rem;
  margin: 0;
  padding: 0 0 0 0.25rem;
}
.fin-reset {
  flex: 0 0 auto;
  white-space: nowrap;
  min-height: 2.4rem;
}
@media (max-width: 575.98px) {
  .fin-f,
  .fin-date {
    flex-basis: calc(50% - 0.375rem);
  }
  .fin-switch,
  .fin-reset {
    flex: 1 1 calc(50% - 0.375rem);
    justify-content: center;
  }
}
.fw-black {
  font-weight: 900;
}
.btn-light-danger {
  color: #dc3545;
  background-color: #fff5f5;
  border: none;
}
.btn-light-danger:hover {
  background-color: #dc3545;
  color: white;
}
.modal-backdrop {
  z-index: 1050;
}
.modal {
  z-index: 1060;
}
</style>
