<script setup>
const { getOrders, cancelOrder, downloadOrderInvoice } = useOrders();
const { getImageUrl } = useImageUrl();
const authStore = useAuthStore();
const uiStore = useUiStore();

definePageMeta({
  middleware: "auth",
});

const PER_PAGE = 10;
const PREVIEW_ITEMS = 3;

const STATUS = {
  pending: { text: "Ожидает обработки", icon: "bi-hourglass-split" },
  processing: { text: "В обработке", icon: "bi-gear" },
  shipped: { text: "В пути", icon: "bi-truck" },
  delivered: { text: "Доставлен", icon: "bi-check-circle-fill" },
  cancelled: { text: "Отменён", icon: "bi-x-circle-fill" },
  refunded: { text: "Возвращён", icon: "bi-arrow-counterclockwise" },
};

const orders = ref([]);
const total = ref(0);
const page = ref(1);
const lastPage = ref(1);
const loading = ref(false);
const loadingMore = ref(false);
const error = ref(null);
const downloadingId = ref(null);
const cancellingId = ref(null);

const hasMore = computed(() => page.value < lastPage.value);

// Номер запроса: ответ на старый список не должен перезаписать новый
let requestSeq = 0;

const fetchPage = async (pageNumber) => {
  const params = { per_page: PER_PAGE, page: pageNumber };
  // Сотрудник с правом orders.view без user_id получил бы чужие заказы
  if (authStore.user?.id) params.user_id = authStore.user.id;
  return getOrders(params);
};

const loadOrders = async () => {
  const seq = ++requestSeq;
  loading.value = true;
  error.value = null;
  try {
    const res = await fetchPage(1);
    if (seq !== requestSeq) return;
    orders.value = res?.data || [];
    total.value = res?.total ?? orders.value.length;
    page.value = res?.current_page || 1;
    lastPage.value = res?.last_page || 1;
  } catch (err) {
    if (seq !== requestSeq) return;
    error.value = err.data?.message || "Не удалось загрузить заказы";
  } finally {
    if (seq === requestSeq) loading.value = false;
  }
};

const loadMore = async () => {
  if (loadingMore.value || !hasMore.value) return;
  const seq = requestSeq;
  loadingMore.value = true;
  try {
    const res = await fetchPage(page.value + 1);
    if (seq !== requestSeq) return;
    const known = new Set(orders.value.map((o) => o.id));
    orders.value.push(...(res?.data || []).filter((o) => !known.has(o.id)));
    page.value = res?.current_page || page.value + 1;
    lastPage.value = res?.last_page || page.value;
    total.value = res?.total ?? total.value;
  } catch (err) {
    uiStore.error(err.data?.message || "Не удалось загрузить заказы");
  } finally {
    loadingMore.value = false;
  }
};

const handleCancelOrder = async (order) => {
  const confirmed = await uiStore.showConfirm(
    "Отмена заказа",
    `Отменить заказ №${order.order_number}?`
  );
  if (!confirmed) return;

  cancellingId.value = order.id;
  try {
    await cancelOrder(order.id);
    uiStore.success("Заказ отменён");
    await loadOrders();
  } catch (err) {
    uiStore.error(err.data?.message || "Не удалось отменить заказ");
    // 409 — заказ только что оплатили: показать актуальное состояние
    if (err.status === 409) await loadOrders();
  } finally {
    cancellingId.value = null;
  }
};

const handleInvoice = async (order) => {
  downloadingId.value = order.id;
  try {
    await downloadOrderInvoice(order.id);
  } finally {
    downloadingId.value = null;
  }
};

const formatPrice = (price) =>
  Number(price || 0).toLocaleString("ru-RU", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) + " сом";

const formatDate = (value) => {
  const d = new Date(value);
  if (isNaN(d.getTime())) return "";
  const date = d.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `${date}, ${time}`;
};

const itemUnit = (item) => item.unit || item.product?.unit || "шт";
const itemImage = (item) => (item.product?.image ? getImageUrl(item.product.image) : "");

const statusOf = (order) =>
  STATUS[order.status] || { text: order.status, icon: "bi-circle" };

const paymentOf = (order) => {
  if (order.status === "cancelled") return null;
  if (order.payment_status === "paid") return { text: "Оплачен", tone: "paid" };
  if (order.payment_status === "partial") return { text: "Оплачен частично", tone: "partial" };
  return { text: "Не оплачен", tone: "unpaid" };
};

// QR-заказ, который ещё ждёт оплаты: без неё его отменит orders:expire-unpaid
const awaitsQrPayment = (order) =>
  order.payment_method === "mbank" &&
  order.status === "pending" &&
  order.payment_status !== "paid";

const channelText = (order) =>
  order.channel === "pos"
    ? "Покупка в магазине"
    : order.channel === "self_service"
      ? "Касса самообслуживания"
      : "Онлайн-заказ";

const itemsCountText = (n) => {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} товар`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} товара`;
  return `${n} товаров`;
};

const ordersCountText = computed(() => {
  const n = total.value;
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} заказ`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} заказа`;
  return `${n} заказов`;
});

onMounted(loadOrders);
</script>

<template>
  <div class="mo">
    <div class="mo-wrap">
      <!-- Шапка -->
      <header class="mo-head">
        <NuxtLink to="/profile" class="mo-back">
          <i class="bi bi-chevron-left"></i>Профиль
        </NuxtLink>
        <div class="mo-title-row">
          <h1 class="mo-title">Мои заказы</h1>
          <span v-if="!loading && total > 0" class="mo-count">{{ ordersCountText }}</span>
        </div>
      </header>

      <!-- Загрузка -->
      <div v-if="loading" class="mo-list" aria-busy="true">
        <div v-for="n in 3" :key="n" class="mo-card mo-skeleton">
          <div class="sk sk-line sk-w40"></div>
          <div class="sk sk-line sk-w25"></div>
          <div class="sk-thumbs">
            <div v-for="t in 3" :key="t" class="sk sk-thumb"></div>
          </div>
          <div class="sk sk-line sk-w60"></div>
        </div>
      </div>

      <!-- Ошибка -->
      <section v-else-if="error" class="mo-card mo-state">
        <i class="bi bi-wifi-off mo-state-icon is-danger"></i>
        <h2 class="mo-state-title">{{ error }}</h2>
        <p class="mo-sub">Проверьте связь и попробуйте ещё раз</p>
        <button type="button" class="mo-btn mo-btn--primary" @click="loadOrders">
          <i class="bi bi-arrow-clockwise"></i>Повторить
        </button>
      </section>

      <!-- Пусто -->
      <section v-else-if="orders.length === 0" class="mo-card mo-state">
        <i class="bi bi-bag mo-state-icon"></i>
        <h2 class="mo-state-title">Заказов пока нет</h2>
        <p class="mo-sub">Здесь появятся ваши покупки онлайн и в магазине</p>
        <NuxtLink to="/catalog" class="mo-btn mo-btn--primary">
          <i class="bi bi-grid"></i>Перейти в каталог
        </NuxtLink>
      </section>

      <!-- Список -->
      <template v-else>
        <ul class="mo-list">
          <li v-for="order in orders" :key="order.id">
            <article class="mo-card mo-order" :class="`is-${order.status}`">
              <!-- Верх карточки: номер, дата, статус -->
              <NuxtLink :to="`/profile/orders/${order.id}`" class="mo-order-top">
                <div class="mo-order-id">
                  <div class="mo-order-num">
                    Заказ №{{ order.order_number }}
                    <i class="bi bi-chevron-right"></i>
                  </div>
                  <div class="mo-sub">
                    {{ formatDate(order.created_at) }} · {{ channelText(order) }}
                  </div>
                </div>
                <span class="mo-status" :class="`mo-status--${order.status}`">
                  <i class="bi" :class="statusOf(order).icon"></i>
                  {{ statusOf(order).text }}
                </span>
              </NuxtLink>

              <!-- Ждёт QR-оплаты -->
              <NuxtLink
                v-if="awaitsQrPayment(order)"
                :to="`/profile/orders/${order.id}`"
                class="mo-alert"
              >
                <i class="bi bi-qr-code"></i>
                <span>Заказ ждёт оплаты по QR. Без оплаты он отменится автоматически.</span>
                <b>Оплатить</b>
              </NuxtLink>

              <!-- Товары -->
              <ul class="mo-items">
                <li
                  v-for="item in (order.items || []).slice(0, PREVIEW_ITEMS)"
                  :key="item.id"
                  class="mo-item"
                >
                  <div class="mo-thumb">
                    <img
                      v-if="itemImage(item)"
                      :src="itemImage(item)"
                      :alt="item.product_name"
                      loading="lazy"
                      @error="(e) => (e.target.style.display = 'none')"
                    />
                    <i class="bi bi-box-seam"></i>
                  </div>
                  <div class="mo-item-info">
                    <div class="mo-item-name">{{ item.product_name }}</div>
                    <div class="mo-item-row">
                      <span class="mo-sub">
                        {{ formatQty(item.quantity) }} {{ itemUnit(item) }} × {{ formatPrice(item.price) }}
                      </span>
                      <span class="mo-item-sum">{{ formatPrice(item.total) }}</span>
                    </div>
                  </div>
                </li>
              </ul>
              <NuxtLink
                v-if="(order.items?.length || 0) > PREVIEW_ITEMS"
                :to="`/profile/orders/${order.id}`"
                class="mo-more-items"
              >
                И ещё {{ itemsCountText(order.items.length - PREVIEW_ITEMS) }}
              </NuxtLink>

              <!-- Итог и действия -->
              <footer class="mo-order-foot">
                <div class="mo-total">
                  <div class="mo-total-label">
                    Итого<template v-if="order.items?.length"> · {{ itemsCountText(order.items.length) }}</template>
                  </div>
                  <div class="mo-total-sum">{{ formatPrice(order.total) }}</div>
                  <span
                    v-if="paymentOf(order)"
                    class="mo-pay"
                    :class="`mo-pay--${paymentOf(order).tone}`"
                  >
                    {{ paymentOf(order).text }}
                  </span>
                </div>

                <div class="mo-actions">
                  <button
                    v-if="order.status === 'pending'"
                    type="button"
                    class="mo-btn mo-btn--danger-ghost"
                    :disabled="cancellingId === order.id"
                    @click="handleCancelOrder(order)"
                  >
                    <span v-if="cancellingId === order.id" class="spinner-border spinner-border-sm"></span>
                    Отменить
                  </button>
                  <button
                    v-if="order.status === 'delivered'"
                    type="button"
                    class="mo-btn mo-btn--outline"
                    :disabled="downloadingId === order.id"
                    title="Скачать накладную (PDF)"
                    @click="handleInvoice(order)"
                  >
                    <span v-if="downloadingId === order.id" class="spinner-border spinner-border-sm"></span>
                    <i v-else class="bi bi-file-earmark-pdf"></i>
                    Накладная
                  </button>
                  <NuxtLink :to="`/profile/orders/${order.id}`" class="mo-btn mo-btn--primary">
                    Подробнее
                  </NuxtLink>
                </div>
              </footer>
            </article>
          </li>
        </ul>

        <button
          v-if="hasMore"
          type="button"
          class="mo-btn mo-btn--outline mo-load-more"
          :disabled="loadingMore"
          @click="loadMore"
        >
          <span v-if="loadingMore" class="spinner-border spinner-border-sm"></span>
          {{ loadingMore ? "Загрузка..." : "Показать ещё" }}
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.mo {
  background: var(--ds-color-surface-2, #f1f5f9);
  min-height: 70vh;
  padding: 24px 12px 56px;
}
.mo-wrap {
  max-width: 820px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Шапка */
.mo-back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  margin-left: -6px;
  padding: 0 6px;
  color: var(--ds-color-text-muted, #64748b);
  font-weight: 600;
  text-decoration: none;
}
.mo-back:hover {
  color: #2563eb;
}
.mo-title-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  flex-wrap: wrap;
}
.mo-title {
  margin: 0;
  font-size: 1.75rem;
  font-weight: 800;
  color: var(--ds-color-text, #0f172a);
}
.mo-count {
  font-size: 0.95rem;
  color: var(--ds-color-text-muted, #64748b);
}

/* Карточки */
.mo-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.mo-card {
  background: #fff;
  border-radius: 20px;
  padding: 20px;
  box-shadow: var(--ds-shadow-sm, 0 2px 8px rgba(0, 0, 0, 0.06));
}
.mo-sub {
  font-size: 0.85rem;
  color: var(--ds-color-text-muted, #64748b);
}

/* Заказ */
.mo-order.is-cancelled .mo-items,
.mo-order.is-cancelled .mo-total-sum {
  opacity: 0.55;
}
.mo-order-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  color: inherit;
  text-decoration: none;
}
.mo-order-id {
  min-width: 0;
}
.mo-order-num {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 1.1rem;
  font-weight: 800;
  color: var(--ds-color-text, #0f172a);
  overflow-wrap: anywhere;
}
.mo-order-num .bi {
  font-size: 0.75rem;
  opacity: 0.45;
}
.mo-order-top:hover .mo-order-num {
  color: #2563eb;
}

.mo-status {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 700;
  white-space: nowrap;
  background: #f1f5f9;
  color: #334155;
}
.mo-status--pending {
  background: #fef3c7;
  color: #92400e;
}
.mo-status--processing {
  background: #e0f2fe;
  color: #075985;
}
.mo-status--shipped {
  background: #dbeafe;
  color: #1e40af;
}
.mo-status--delivered {
  background: #dcfce7;
  color: #166534;
}
.mo-status--cancelled {
  background: #fee2e2;
  color: #b91c1c;
}

.mo-alert {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 14px;
  padding: 10px 14px;
  border-radius: 12px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  font-size: 0.85rem;
  text-decoration: none;
}
.mo-alert .bi {
  font-size: 1.2rem;
}
.mo-alert span {
  flex: 1;
}
.mo-alert b {
  white-space: nowrap;
  color: #b45309;
}

/* Товары */
.mo-items {
  list-style: none;
  margin: 16px 0 0;
  padding: 16px 0 0;
  border-top: 1px solid var(--ds-color-border, #e2e8f0);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.mo-item {
  display: grid;
  grid-template-columns: 52px 1fr;
  align-items: center;
  gap: 12px;
}
.mo-thumb {
  position: relative;
  width: 52px;
  height: 52px;
  border-radius: 12px;
  background: var(--ds-color-surface, #f8fafc);
  border: 1px solid var(--ds-color-border, #e2e8f0);
  display: grid;
  place-items: center;
  overflow: hidden;
  color: #94a3b8;
}
.mo-thumb img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #fff;
}
.mo-item-info {
  min-width: 0;
}
.mo-item-name {
  font-weight: 600;
  color: var(--ds-color-text, #0f172a);
  line-height: 1.3;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.mo-item-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
  margin-top: 2px;
}
.mo-item-sum {
  flex-shrink: 0;
  font-weight: 700;
  white-space: nowrap;
  color: var(--ds-color-text, #0f172a);
}
.mo-more-items {
  display: inline-block;
  margin-top: 10px;
  padding-left: 64px;
  font-size: 0.85rem;
  font-weight: 600;
  color: #2563eb;
  text-decoration: none;
}

/* Итог */
.mo-order-foot {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 16px;
  flex-wrap: wrap;
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--ds-color-border, #e2e8f0);
}
.mo-total-label {
  font-size: 0.8rem;
  color: var(--ds-color-text-muted, #64748b);
}
.mo-total-sum {
  font-size: 1.4rem;
  font-weight: 800;
  line-height: 1.2;
  color: var(--ds-color-text, #0f172a);
  white-space: nowrap;
}
.mo-pay {
  display: inline-block;
  margin-top: 4px;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
}
.mo-pay--paid {
  background: #dcfce7;
  color: #166534;
}
.mo-pay--partial {
  background: #fef3c7;
  color: #92400e;
}
.mo-pay--unpaid {
  background: #fee2e2;
  color: #b91c1c;
}
.mo-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

/* Кнопки */
.mo-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 18px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-weight: 600;
  font-size: 0.95rem;
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.2s, border-color 0.2s, transform 0.1s;
}
.mo-btn:active {
  transform: scale(0.98);
}
.mo-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.mo-btn--primary {
  background: #2563eb;
  color: #fff;
}
.mo-btn--primary:hover {
  background: #1d4ed8;
  color: #fff;
}
.mo-btn--outline {
  background: #fff;
  border-color: var(--ds-color-border, #e2e8f0);
  color: var(--ds-color-text, #0f172a);
}
.mo-btn--outline:hover {
  background: var(--ds-color-surface, #f8fafc);
  border-color: #cbd5e1;
}
.mo-btn--outline .bi-file-earmark-pdf {
  color: #dc2626;
}
.mo-btn--danger-ghost {
  background: transparent;
  color: #dc2626;
}
.mo-btn--danger-ghost:hover {
  background: #fef2f2;
}
.mo-load-more {
  align-self: center;
  min-width: 200px;
}

/* Пусто / ошибка */
.mo-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
  padding: 40px 20px;
}
.mo-state-icon {
  font-size: 2.5rem;
  color: #94a3b8;
}
.mo-state-icon.is-danger {
  color: #dc2626;
}
.mo-state-title {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 700;
}
.mo-state .mo-btn {
  margin-top: 8px;
}

/* Скелетон */
.mo-skeleton {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.sk {
  border-radius: 8px;
  background: linear-gradient(90deg, #f1f5f9 25%, #e2e8f0 50%, #f1f5f9 75%);
  background-size: 200% 100%;
  animation: mo-shimmer 1.4s infinite linear;
}
.sk-line {
  height: 14px;
}
.sk-w25 { width: 25%; }
.sk-w40 { width: 40%; height: 18px; }
.sk-w60 { width: 60%; }
.sk-thumbs {
  display: flex;
  gap: 8px;
}
.sk-thumb {
  width: 52px;
  height: 52px;
  border-radius: 12px;
}
@keyframes mo-shimmer {
  to { background-position: -200% 0; }
}
@media (prefers-reduced-motion: reduce) {
  .sk { animation: none; }
}

@media (max-width: 640px) {
  .mo {
    padding: 8px 8px 40px;
  }
  .mo-title {
    font-size: 1.5rem;
  }
  .mo-card {
    padding: 16px;
  }
  .mo-order-top {
    flex-direction: column;
    gap: 8px;
  }
  .mo-order-foot {
    flex-direction: column;
    align-items: stretch;
  }
  .mo-actions .mo-btn {
    flex: 1;
  }
}
</style>
