<script setup>
definePageMeta({
  layout: "admin",
  middleware: "admin",
});

const { getUsers, createUser } = useUsers();
const router = useRouter();
const uiStore = useUiStore();

const users = ref({
  data: [],
  current_page: 1,
  last_page: 1,
  total: 0,
  per_page: 15,
});

const isLoading = ref(false);
const isCreating = ref(false);
const showFilters = ref(false);

const filters = ref({
  search: "",
  role: "",
  page: 1,
});

const createModal = ref({
  isOpen: false,
  form: {
    name: "",
    email: "",
    password: "",
    role: "user",
    phone: "",
    terminal_id: "",
  },
});

let debounceTimer = null;

const viewMode = ref("customers"); // 'customers' or 'staff'

const fetchUsers = async () => {
  isLoading.value = true;
  try {
    let roleFilter = filters.value.role;
    
    // Если роль не выбрана вручную, фильтруем по текущей вкладке
    if (!roleFilter) {
      if (viewMode.value === "staff") {
        // Мы отфильтруем сотрудников позже в коде или через API если оно поддерживает массив ролей
      } else {
        roleFilter = "user";
      }
    }

    const data = await getUsers({
      ...filters.value,
      role: roleFilter || undefined,
    });

    // Если мы в режиме сотрудников и роль не выбрана специально, 
    // оставляем только тех, у кого роль НЕ 'user'
    if (viewMode.value === "staff" && !filters.value.role) {
      data.data = data.data.filter(u => u.role !== 'user');
    }

    users.value = data;
  } catch (error) {
    console.error(error);
  } finally {
    isLoading.value = false;
  }
};

const setViewMode = (mode) => {
  viewMode.value = mode;
  filters.value.role = ""; // Сбрасываем фильтр роли при смене вкладки
  filters.value.page = 1;
  fetchUsers();
};

const openCreateModal = () => {
  createModal.value.form = {
    name: "",
    email: "",
    password: "",
    role: "user",
    phone: "",
    terminal_id: "",
    avatar: null,
  };
  formErrors.value = {};
  shakeFields.value = [];
  hasSubmitted.value = false;
  createModal.value.isOpen = true;
};

// Для покупателя (role=user) нужен телефон; для сотрудников — email и пароль (от 8 символов).
// Совпадает с StoreUserRequest на бэкенде.
const isStaffRole = computed(() => createModal.value.form.role !== "user");

const requiredFields = computed(() => {
  const list = ["name"];
  if (isStaffRole.value) list.push("email", "password");
  else list.push("phone");
  return list;
});

const isRequired = (field) => requiredFields.value.includes(field);

const formErrors = ref({});
const shakeFields = ref([]);

const validateCreateForm = () => {
  const f = createModal.value.form;
  const e = {};

  if (!f.name?.trim()) e.name = "Введите имя";

  if (isStaffRole.value) {
    const email = f.email?.trim() || "";
    if (!email) e.email = "Введите email";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) e.email = "Некорректный email";

    if (!f.password) e.password = "Введите пароль";
    else if (f.password.length < 8) e.password = "Минимум 8 символов";
  } else {
    const digits = (f.phone || "").replace(/\D/g, "");
    if (!digits) e.phone = "Введите телефон";
    else if (digits.length < 9) e.phone = "Некорректный телефон";
  }

  return e;
};

const fieldClass = (field) => {
  const touched = formErrors.value[field];
  const valid = !touched && hasSubmitted.value && createModal.value.form[field];
  return {
    "is-invalid": !!touched,
    "is-valid": !!valid,
    "field-shake": shakeFields.value.includes(field),
  };
};

const hasSubmitted = ref(false);

const triggerShake = async (fields) => {
  shakeFields.value = [];
  await nextTick();
  shakeFields.value = fields;
  setTimeout(() => {
    shakeFields.value = [];
  }, 500);
};

const buildPayload = () => {
  const f = createModal.value.form;
  const payload = {
    name: f.name.trim(),
    role: f.role,
  };
  if (f.phone?.trim()) payload.phone = f.phone.trim();
  if (f.terminal_id?.trim()) payload.terminal_id = f.terminal_id.trim();
  if (isStaffRole.value) {
    payload.email = f.email.trim();
    payload.password = f.password;
  }
  // С фото — multipart (FormData), без фото — обычный JSON
  if (f.avatar) {
    const form = new FormData();
    Object.entries(payload).forEach(([k, v]) => form.append(k, v));
    form.append("avatar", f.avatar);
    return form;
  }
  return payload;
};

// Пока не было отправки, ошибки не показываем; после неё пересчитываем на каждое изменение
watch(
  () => ({ ...createModal.value.form }),
  () => {
    if (!hasSubmitted.value) return;
    formErrors.value = validateCreateForm();
  },
  { deep: true }
);

const submitCreateUser = async () => {
  hasSubmitted.value = true;
  const errs = validateCreateForm();
  formErrors.value = errs;

  if (Object.keys(errs).length) {
    triggerShake(Object.keys(errs));
    uiStore.error("Заполните обязательные поля");
    return;
  }

  isCreating.value = true;
  try {
    await createUser(buildPayload());
    uiStore.success("Пользователь создан");
    createModal.value.isOpen = false;
    fetchUsers();
  } catch (e) {
    console.error(e);
    const serverErrors = e.data?.errors;
    if (serverErrors) {
      // Подсвечиваем поля, которые вернул сервер (например, занятый email или телефон)
      const mapped = {};
      for (const [field, msgs] of Object.entries(serverErrors)) {
        mapped[field] = Array.isArray(msgs) ? msgs[0] : String(msgs);
      }
      formErrors.value = { ...formErrors.value, ...mapped };
      triggerShake(Object.keys(mapped));
      uiStore.error(Object.values(serverErrors).flat().join("\n"));
    } else {
      uiStore.error("Ошибка при создании пользователя");
    }
  } finally {
    isCreating.value = false;
  }
};

watch(
  () => filters.value.search,
  () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      filters.value.page = 1;
      fetchUsers();
    }, 500);
  }
);

const changePage = (page) => {
  if (page < 1 || page > users.value.last_page) return;
  filters.value.page = page;
  fetchUsers();
};

const goToUser = (id) => {
  router.push(`/admin/users/${id}`);
};

const { roleLabel } = useRoleLabels();

const getRoleBadge = (role) => {
  switch (role) {
    case "admin":
      return "badge bg-danger";
    case "manager":
      return "badge bg-primary";
    case "cashier":
      return "badge bg-warning text-dark";
    case "user":
      return "badge bg-info text-dark";
    default:
      return "badge bg-light text-dark";
  }
};

onMounted(() => {
  fetchUsers();
});
</script>

<template>
  <div class="users-page p-4 animate-fade-in">
    <div
      class="header-card mb-4 p-4 rounded-4 shadow-sm text-white glass-header"
    >
      <div class="row align-items-center">
        <div class="col-lg-6">
          <h1 class="h3 mb-1 fw-bold">Пользователи</h1>
          <p class="mb-0 opacity-75 small">
            Управление клиентами и сотрудниками
          </p>
        </div>
        <div class="col-lg-6 text-end">
          <button
            class="btn btn-light rounded-pill px-4 fw-bold text-primary"
            @click="openCreateModal"
          >
            <i class="bi bi-person-plus me-2"></i>Добавить
          </button>
        </div>
      </div>
    </div>

    <!-- Переключатель вкладок -->
    <div class="row g-3 mb-4">
      <div class="col-12">
        <div class="card border-0 shadow-sm rounded-4 p-2 bg-light">
          <div class="nav nav-pills nav-fill">
            <button 
              class="nav-link rounded-pill py-2 fw-bold" 
              :class="{ 'active bg-primary text-white': viewMode === 'customers' }"
              @click="setViewMode('customers')"
            >
              <i class="bi bi-people me-2"></i>Клиенты
            </button>
            <button 
              class="nav-link rounded-pill py-2 fw-bold" 
              :class="{ 'active bg-primary text-white': viewMode === 'staff' }"
              @click="setViewMode('staff')"
            >
              <i class="bi bi-shield-check me-2"></i>Сотрудники
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Фильтры -->
    <div class="card border-0 shadow-sm rounded-4 mb-4 p-3">
      <div class="row g-2 align-items-center">
        <div class="col-md-4">
          <div class="input-group">
            <span class="input-group-text bg-white border-end-0"
              ><i class="bi bi-search text-muted"></i
            ></span>
            <input
              v-model="filters.search"
              type="text"
              class="form-control border-start-0 ps-0"
              placeholder="Поиск по имени, email..."
            />
          </div>
        </div>
        <div class="col-md-3">
          <select
            v-model="filters.role"
            class="form-select"
            @change="fetchUsers"
          >
            <option value="">Все роли</option>
            <template v-if="viewMode === 'customers'">
              <option value="user">Пользователь</option>
            </template>
            <template v-else>
              <option value="admin">Администратор</option>
              <option value="manager">Менеджер</option>
              <option value="cashier">Кассир</option>
            </template>
          </select>
        </div>
        <div class="col-auto ms-auto">
          <button aria-label="Обновить" class="btn btn-light rounded-circle" @click="fetchUsers">
            <i class="bi bi-arrow-clockwise"></i>
          </button>
        </div>
      </div>
    </div>

    
    <div class="card border-0 shadow-sm rounded-4 overflow-hidden">
      <div v-if="isLoading" class="p-5 text-center">
        <div class="spinner-border text-primary" role="status"></div>
      </div>
      <div v-else class="table-responsive-cards" style="min-height: calc(100vh - 350px); max-height: calc(100vh - 350px); overflow-y: auto; background: #f8fafc;">
        <table class="table table-hover align-middle mb-0 custom-table">
          <thead
            class="bg-light small text-muted text-uppercase d-none d-lg-table-header-group"
          >
            <tr>
              <th class="ps-4">Имя</th>
              <th>Контакты</th>
              <th>Роль / Касса</th>
              <th>Дата регистрации</th>
              <th class="text-end pe-4">Действия</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="users.data.length === 0">
              <td colspan="5" class="text-center p-5 text-muted">
                Пользователей не найдено
              </td>
            </tr>
            <tr
              v-for="user in users.data"
              :key="user.id"
              class="cursor-pointer"
              @click="goToUser(user.id)"
            >
              <td class="ps-4" data-label="Имя">
                <div class="d-flex align-items-center">
                  <div
                    class="avatar-sm me-2 d-lg-none bg-primary text-white rounded-circle d-flex align-items-center justify-content-center fw-bold"
                  >
                    {{ user.name?.[0] || "?" }}
                  </div>
                  <div class="fw-bold">{{ user.name }}</div>
                </div>
              </td>
              <td data-label="Email / Тел">
                <div class="small">{{ user.email }}</div>
                <div class="small text-muted">{{ user.phone || "-" }}</div>
              </td>
              <td data-label="Роль / Касса">
                <span :class="getRoleBadge(user.role)">{{ roleLabel(user.role) }}</span>
                <span v-if="user.terminal_id" class="badge bg-secondary ms-1">{{ user.terminal_id }}</span>
              </td>
              <td data-label="Регистрация" class="text-muted small">
                {{ new Date(user.created_at).toLocaleDateString() }}
              </td>
              <td class="text-end pe-4 mobile-actions">
                <NuxtLink
                  :to="`/admin/debts?search=${user.name}`"
                  class="btn btn-sm btn-outline-danger shadow-sm p-1 px-2 border me-1"
                  title="Долги"
                  @click.stop
                >
                  <i class="bi bi-person-exclamation"></i>
                </NuxtLink>
                <button aria-label="Открыть" class="btn btn-sm btn-light rounded-circle shadow-sm">
                  <i class="bi bi-chevron-right"></i>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      
      <div v-if="users.last_page > 1" class="p-3 d-flex justify-content-end">
        <nav>
          <ul class="pagination mb-0">
            <li
              class="page-item"
              :class="{ disabled: users.current_page === 1 }"
            >
              <button
                class="page-link"
                @click="changePage(users.current_page - 1)"
              >
                Назад
              </button>
            </li>
            <li class="page-item active">
              <span class="page-link">{{ users.current_page }}</span>
            </li>
            <li
              class="page-item"
              :class="{ disabled: users.current_page === users.last_page }"
            >
              <button
                class="page-link"
                @click="changePage(users.current_page + 1)"
              >
                Вперед
              </button>
            </li>
          </ul>
        </nav>
      </div>
    </div>

    
    <UiBaseModal
      :show="createModal.isOpen"
      title="Новый пользователь"
      @close="createModal.isOpen = false"
      @submit="submitCreateUser"
    >
      <div class="mb-3">
        <label class="form-label">
          Имя<span v-if="isRequired('name')" class="req">*</span>
        </label>
        <input
          type="text"
          v-model="createModal.form.name"
          class="form-control"
          :class="fieldClass('name')"
          placeholder="Иван Иванов"
        />
        <div v-if="formErrors.name" class="field-error">{{ formErrors.name }}</div>
      </div>
      <div class="mb-3">
        <label class="form-label">
          Email<span v-if="isRequired('email')" class="req">*</span>
        </label>
        <input
          type="email"
          v-model="createModal.form.email"
          class="form-control"
          :class="fieldClass('email')"
          placeholder="user@example.com"
        />
        <div v-if="formErrors.email" class="field-error">{{ formErrors.email }}</div>
      </div>
      <div class="mb-3">
        <label class="form-label">
          Телефон<span v-if="isRequired('phone')" class="req">*</span>
        </label>
        <input
          type="text"
          v-model="createModal.form.phone"
          class="form-control"
          :class="fieldClass('phone')"
          placeholder="+996..."
        />
        <div v-if="formErrors.phone" class="field-error">{{ formErrors.phone }}</div>
      </div>
      <div class="mb-3">
        <label class="form-label">
          Пароль<span v-if="isRequired('password')" class="req">*</span>
        </label>
        <input
          type="text"
          v-model="createModal.form.password"
          class="form-control"
          :class="fieldClass('password')"
          placeholder="Минимум 8 символов"
        />
        <div v-if="formErrors.password" class="field-error">{{ formErrors.password }}</div>
      </div>
      <div class="mb-3">
        <label class="form-label">Фото</label>
        <CommonPhotoPicker v-model="createModal.form.avatar" :size="64" />
      </div>
      <div class="mb-3">
        <label class="form-label">Роль</label>
        <select v-model="createModal.form.role" class="form-select">
          <option value="user">Пользователь</option>
          <option value="manager">Менеджер</option>
          <option value="cashier">Кассир</option>
          <option value="admin">Администратор</option>
        </select>
      </div>
      <template #footer>
        <button
          type="button"
          class="btn btn-light rounded-pill px-4"
          @click="createModal.isOpen = false"
        >
          Отмена
        </button>
        <button
          type="submit"
          class="btn btn-primary rounded-pill px-4"
          :disabled="isCreating"
        >
          <span
            v-if="isCreating"
            class="spinner-border spinner-border-sm me-2"
            role="status"
            aria-hidden="true"
          ></span>
          {{ isCreating ? "Создание..." : "Создать" }}
        </button>
      </template>
    </UiBaseModal>
  </div>
</template>

<style scoped>
.glass-header {
  background: linear-gradient(135deg, #4f46e5 0%, #3730a3 100%);
}
.cursor-pointer {
  cursor: pointer;
}
.req {
  color: #dc3545;
  margin-left: 2px;
}
.field-error {
  color: #dc3545;
  font-size: 0.875rem;
  margin-top: 4px;
  animation: field-error-in 0.25s ease-out;
}
.field-shake {
  animation: field-shake 0.45s ease-in-out;
}
.form-control.is-invalid {
  border-color: #dc3545;
  background-image: none;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}
.form-control.is-valid {
  border-color: #198754;
  background-image: none;
  transition: border-color 0.2s ease;
}
@keyframes field-shake {
  10%,
  90% {
    transform: translateX(-1px);
  }
  20%,
  80% {
    transform: translateX(2px);
  }
  30%,
  50%,
  70% {
    transform: translateX(-4px);
  }
  40%,
  60% {
    transform: translateX(4px);
  }
}
@keyframes field-error-in {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
