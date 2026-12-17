<script setup>
import DebtQrModal from "~/components/profile/DebtQrModal.vue";

const { getUser, logout } = useAuth();
const authStore = useAuthStore();
const ui = useUiStore();
const config = useRuntimeConfig();
const api = useApi();

definePageMeta({
  middleware: "auth",
});

const user = ref(null);
const debts = ref([]);
const loading = ref(false);
const loadingDebts = ref(false);
const fileInput = ref(null);

const getOrderStatusRu = (status) => {
  const statuses = {
    pending: "Ожидает обработки",
    processing: "В обработке",
    shipped: "Отправлен",
    delivered: "Доставлен",
    cancelled: "Отменен",
    refunded: "Возвращен",
  };
  return statuses[status] || status;
};

const getPaymentMethodRu = (method) => {
  const methods = {
    cash: "Наличные",
    bank_transfer: "Банковский перевод",
    mbank: "MBank",
    debt: "В долг",
    qr: "QR-код",
    cod: "При получении",
  };
  return methods[method] || method;
};

const formatPrice = (price) => {
  if (price === null || price === undefined) return "0 сом";
  return (
    parseFloat(price).toLocaleString("ru-RU", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }) + " сом"
  );
};

const getImageUrl = (url) => {
  if (!url) return "";
  if (typeof url !== "string") return "";
  if (
    url.startsWith("http") &&
    !url.includes("localhost/storage") &&
    !url.includes("127.0.0.1/storage")
  ) {
    return url;
  }

  const config = useRuntimeConfig();
  const baseUrl = config.public.apiBase.replace(/\/api$/, "");

  let path = url;
  if (url.startsWith("http")) {
    const urlObj = new URL(url);
    path = urlObj.pathname;
  }

  if (!path.startsWith("/storage") && !path.startsWith("storage")) {
    path = "storage/" + (path.startsWith("/") ? path.substring(1) : path);
  }

  const finalPath = path.startsWith("/") ? path : "/" + path;
  return `${baseUrl}${finalPath}`;
};

const avatarUrl = computed(() => {
  if (user.value?.avatar_url) {
    return getImageUrl(user.value.avatar_url);
  }
  if (user.value?.avatar_path) {
    return getImageUrl(user.value.avatar_path);
  }
  return `https://ui-avatars.com/api/?name=${
    user.value?.name || "User"
  }&background=random&size=128`;
});

// Просмотр своего фото по клику на аватар (заглушка без фото не открывается)
const photoViewer = ref(false);
const hasRealPhoto = computed(() => !!(user.value?.avatar_url || user.value?.avatar_path));

const handleAvatarUpload = async (eventOrFile) => {
  const file = eventOrFile?.target ? eventOrFile.target.files[0] : eventOrFile;
  if (!file) return;

  const formData = new FormData();
  formData.append("avatar", file);
  formData.append("name", user.value.name || "");
  formData.append("email", user.value.email || "");

  try {
    const res = await api.apiFetch("/user/profile", {
      method: "POST",
      body: formData,
    });

    authStore.user = res.user;
    user.value = res.user;
    ui.addToast("Аватар обновлен", "success");
  } catch (e) {
    ui.addToast("Ошибка обновления фото", "error");
  }
};

const loadUser = async () => {
  loading.value = true;
  try {
    user.value = await getUser();
  } catch (error) {
    console.error("Error loading user:", error);
  } finally {
    loading.value = false;
  }
};

const fetchDebts = async () => {
  loadingDebts.value = true;
  try {
    const res = await api.apiFetch("/my-debts");
    debts.value = res;
  } catch (error) {
    console.error("Error fetching debts:", error);
  } finally {
    loadingDebts.value = false;
  }
};

const formatDate = (d) => (d ? new Date(d).toLocaleDateString("ru-RU") : "");

const handleLogout = async () => {
  await logout();
};

// ───── Погашение долга по QR ─────
const totalDebt = computed(() =>
  debts.value.reduce((sum, d) => sum + Number(d.remaining_amount || 0), 0),
);
const payingAll = ref(false);

const onDebtPaid = (payment) => {
  const wasAll = payingAll.value;
  payingAll.value = false;
  // При оплате «всего долга» остаток считаем по списку заказов после обновления
  if (wasAll) {
    ui.addToast(`Оплата получена: ${formatPrice(payment.amount)}`, "success", 6000);
    fetchDebts();
    return;
  }
  const left = Number(payment.debt?.remaining_amount || 0);
  ui.addToast(
    left > 0
      ? `Оплата получена: ${formatPrice(payment.amount)}. Остаток долга: ${formatPrice(left)}`
      : `Оплата получена: ${formatPrice(payment.amount)}. Долг погашен`,
    "success",
    6000,
  );
  fetchDebts();
};

onMounted(() => {
  loadUser();
  fetchDebts();
});
</script>

<template>
  <div class="pf">
    <div class="pf-wrap">
      <div v-if="loading" class="text-center py-5">
        <div class="spinner-border text-primary" role="status">
          <span class="visually-hidden">Загрузка...</span>
        </div>
      </div>

      <template v-else>
        <!-- Шапка профиля -->
        <section class="pf-hero">
          <div class="pf-avatar">
            <img
              :src="avatarUrl"
              alt="Фото профиля"
              :class="{ 'pf-avatar-zoom': hasRealPhoto }"
              :role="hasRealPhoto ? 'button' : undefined"
              :tabindex="hasRealPhoto ? 0 : undefined"
              :title="hasRealPhoto ? 'Открыть фото' : undefined"
              @click="hasRealPhoto && (photoViewer = true)"
              @keydown.enter="hasRealPhoto && (photoViewer = true)"
            />
            <button type="button" class="pf-avatar-edit" title="Изменить фото" aria-label="Изменить фото" @click="fileInput.click()">
              <i class="bi bi-camera-fill"></i>
            </button>
            <input ref="fileInput" type="file" class="d-none" accept="image/*" @change="handleAvatarUpload" />
          </div>
          <div class="pf-hero-info">
            <h1 class="pf-name">{{ user?.name }}</h1>
            <!-- Покупатели входят по номеру — email у них может не быть -->
            <div class="pf-contact">{{ user?.phone || user?.email }}</div>
            <div v-if="user?.created_at" class="pf-since">
              С нами с {{ new Date(user.created_at).toLocaleDateString("ru-RU", { month: "long", year: "numeric" }) }}
            </div>
            <div class="pf-photo-wrap">
              <CommonPhotoPicker
                :model-value="null"
                :size="0"
                compact
                class="pf-photo-picker"
                @update:model-value="handleAvatarUpload"
              />
            </div>
          </div>
          <div class="pf-hero-actions">
            <NuxtLink to="/profile/orders" class="pf-btn pf-btn--light">
              <i class="bi bi-bag"></i>Мои заказы
            </NuxtLink>
            <button type="button" class="pf-btn pf-btn--ghost" @click="handleLogout">
              <i class="bi bi-box-arrow-right"></i>Выйти
            </button>
          </div>
        </section>

        <!-- Долг -->
        <section v-if="debts.length > 0" class="pf-card">
          <div class="pf-debt-top">
            <div>
              <div class="pf-label">Ваш долг</div>
              <div class="pf-debt-sum">{{ formatPrice(totalDebt) }}</div>
              <div class="pf-sub">{{ debts.length }} {{ debts.length === 1 ? "заказ" : debts.length < 5 ? "заказа" : "заказов" }}</div>
            </div>
            <button
              v-if="debts.some((d) => d.order_id)"
              type="button"
              class="pf-btn pf-btn--primary"
              @click="payingAll = true"
            >
              <i class="bi bi-qr-code"></i>Погасить долг
            </button>
          </div>

          <div v-if="loadingDebts" class="text-center py-4">
            <span class="spinner-border spinner-border-sm text-danger" role="status"></span>
          </div>

          <ul v-else class="pf-orders">
            <li v-for="debt in debts" :key="debt.id" class="pf-order">
              <div class="pf-order-row">
                <div class="pf-order-main">
                  <NuxtLink v-if="debt.order_id" :to="`/profile/orders/${debt.order_id}`" class="pf-order-link">
                    Заказ №{{ debt.order?.order_number || debt.order_id }}
                    <i class="bi bi-chevron-right"></i>
                  </NuxtLink>
                  <span v-else class="pf-order-link pf-order-link--plain">Долг</span>
                  <div class="pf-sub">от {{ formatDate(debt.created_at) }}</div>
                </div>
                <div class="pf-order-sum">
                  <div class="pf-order-left" :class="{ 'is-zero': !(debt.remaining_amount > 0) }">
                    {{ formatPrice(debt.remaining_amount) }}
                  </div>
                  <div class="pf-sub">
                    из {{ formatPrice(debt.total_amount) }}<template v-if="Number(debt.paid_amount) > 0">, оплачено {{ formatPrice(debt.paid_amount) }}</template>
                  </div>
                </div>
              </div>
              <div class="pf-order-foot">
                <span class="pf-pill" :class="`pf-pill--${debt.status}`">
                  {{ debt.status === "paid" ? "Оплачен" : debt.status === "partial" ? "Частично оплачен" : "Не оплачен" }}
                </span>
                <details v-if="debt.payments?.length" class="pf-pay-history">
                  <summary>История платежей ({{ debt.payments.length }})</summary>
                  <ul>
                    <li v-for="payment in debt.payments" :key="payment.id">
                      <span>{{ formatDate(payment.created_at) }}</span>
                      <span class="text-muted">{{ getPaymentMethodRu(payment.payment_method) }}</span>
                      <b>+{{ formatPrice(payment.amount) }}</b>
                    </li>
                  </ul>
                </details>
              </div>
            </li>
          </ul>
        </section>

        <section v-else-if="!loadingDebts" class="pf-card pf-ok">
          <i class="bi bi-check-circle-fill"></i>
          <div>
            <div class="fw-bold">Долгов нет</div>
            <div class="pf-sub">Все ваши заказы оплачены</div>
          </div>
        </section>

        <NuxtLink to="/privacy" class="pf-privacy">Политика конфиденциальности</NuxtLink>
      </template>
    </div>

    <DebtQrModal
      v-if="payingAll"
      key="all"
      :client-total="totalDebt"
      :client-count="debts.length"
      @paid="onDebtPaid"
      @close="payingAll = false; fetchDebts()"
    />
      <CommonPhotoViewer
      :show="photoViewer && hasRealPhoto"
      :src="avatarUrl"
      :caption="user?.name"
      @close="photoViewer = false"
    />
</div>
</template>

<style scoped>
.pf-avatar-zoom { cursor: zoom-in; }
.pf-photo-picker :deep(.pp-thumb) { display: none; }
.pf-photo-wrap { margin-top: 10px; }
.pf {
  background: var(--ds-color-surface-2, #f1f5f9);
  min-height: 70vh;
  padding: 24px 12px 56px;
}
.pf-wrap {
  max-width: 820px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Шапка */
.pf-hero {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 20px;
  padding: 24px;
  border-radius: 20px;
  color: #fff;
  background: linear-gradient(135deg, #0f172a 0%, #1e3a5f 100%);
  box-shadow: var(--ds-shadow-md, 0 10px 30px rgba(2, 6, 23, 0.18));
}
.pf-avatar {
  position: relative;
  width: 96px;
  height: 96px;
}
.pf-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 50%;
  border: 3px solid rgba(255, 255, 255, 0.85);
}
.pf-avatar-edit {
  position: absolute;
  right: -4px;
  bottom: -4px;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 2px solid #fff;
  background: #3b82f6;
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 0.85rem;
}
.pf-hero-info {
  min-width: 0;
}
.pf-name {
  margin: 0;
  font-size: 1.5rem;
  font-weight: 700;
  overflow-wrap: anywhere;
}
.pf-contact {
  opacity: 0.85;
  overflow-wrap: anywhere;
}
.pf-since {
  margin-top: 2px;
  font-size: 0.85rem;
  opacity: 0.65;
}
.pf-hero-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* Кнопки */
.pf-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 20px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-weight: 600;
  font-size: 0.95rem;
  text-decoration: none;
  cursor: pointer;
  transition: background 0.2s, transform 0.1s;
  white-space: nowrap;
}
.pf-btn:active {
  transform: scale(0.98);
}
.pf-btn--light {
  background: #fff;
  color: #0f172a;
}
.pf-btn--light:hover {
  background: #e2e8f0;
}
.pf-btn--ghost {
  background: transparent;
  color: #fff;
  border-color: rgba(255, 255, 255, 0.4);
}
.pf-btn--ghost:hover {
  background: rgba(255, 255, 255, 0.12);
}
.pf-btn--primary {
  background: #2563eb;
  color: #fff;
}
.pf-btn--primary:hover {
  background: #1d4ed8;
}

/* Карточки */
.pf-card {
  background: #fff;
  border-radius: 20px;
  padding: 24px;
  box-shadow: var(--ds-shadow-sm, 0 2px 8px rgba(0, 0, 0, 0.06));
}
.pf-label {
  font-size: 0.8rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #64748b;
}
.pf-sub {
  font-size: 0.85rem;
  color: #64748b;
}
.pf-debt-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  padding-bottom: 20px;
  border-bottom: 1px solid #e2e8f0;
}
.pf-debt-sum {
  font-size: 2.1rem;
  font-weight: 800;
  line-height: 1.1;
  color: #dc2626;
}

/* Заказы в долге */
.pf-orders {
  list-style: none;
  margin: 0;
  padding: 0;
}
.pf-order {
  padding: 16px 0;
  border-bottom: 1px solid #e2e8f0;
}
.pf-order:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}
.pf-order-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}
.pf-order-main {
  min-width: 0;
}
.pf-order-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 700;
  color: #0f172a;
  text-decoration: none;
  overflow-wrap: anywhere;
}
a.pf-order-link:hover {
  color: #2563eb;
}
.pf-order-link .bi {
  font-size: 0.75rem;
  opacity: 0.5;
}
.pf-order-sum {
  text-align: right;
  flex-shrink: 0;
}
.pf-order-left {
  font-size: 1.15rem;
  font-weight: 800;
  color: #dc2626;
}
.pf-order-left.is-zero {
  color: #16a34a;
}
.pf-order-foot {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  margin-top: 10px;
  flex-wrap: wrap;
}
.pf-pill {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
  background: #fee2e2;
  color: #b91c1c;
}
.pf-pill--partial {
  background: #fef3c7;
  color: #92400e;
}
.pf-pill--paid {
  background: #dcfce7;
  color: #166534;
}

/* История платежей */
.pf-pay-history {
  font-size: 0.85rem;
  min-width: 220px;
}
.pf-pay-history summary {
  cursor: pointer;
  color: #2563eb;
  font-weight: 600;
  min-height: 28px;
}
.pf-pay-history ul {
  list-style: none;
  margin: 6px 0 0;
  padding: 0;
}
.pf-pay-history li {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  gap: 8px;
  padding: 4px 0;
}
.pf-pay-history b {
  color: #16a34a;
}

.pf-ok {
  display: flex;
  align-items: center;
  gap: 14px;
}
.pf-ok .bi {
  font-size: 1.8rem;
  color: #16a34a;
}
.pf-privacy {
  align-self: center;
  font-size: 0.85rem;
  color: #64748b;
  padding: 8px;
}

@media (max-width: 640px) {
  .pf {
    padding: 12px 8px 40px;
  }
  .pf-hero {
    grid-template-columns: auto 1fr;
    padding: 18px;
  }
  .pf-hero-actions {
    grid-column: 1 / -1;
    flex-direction: row;
  }
  .pf-hero-actions .pf-btn {
    flex: 1;
  }
  .pf-avatar {
    width: 72px;
    height: 72px;
  }
  .pf-name {
    font-size: 1.2rem;
  }
  .pf-card {
    padding: 18px;
  }
  .pf-debt-sum {
    font-size: 1.8rem;
  }
  .pf-debt-top .pf-btn {
    width: 100%;
  }
}
</style>
