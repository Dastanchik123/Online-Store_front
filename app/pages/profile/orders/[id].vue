<script setup>
import DebtQrModal from "~/components/profile/DebtQrModal.vue";

const route = useRoute();
const { getOrder, cancelOrder, downloadOrderInvoice, generatePaymentQr } =
  useOrders();
const { getPayments } = usePayments();
const { settings, fetchPublicSettings } = useSettings();
const uiStore = useUiStore();

definePageMeta({

});

const order = ref(null);
const payments = ref([]);
const loading = ref(false);
const error = ref(null);

// ───── Динамический QR оплаты (GoPay) для payment_method === 'mbank' ─────
const qrDataUrl = ref("");
const qrExpiresAt = ref(null);
const qrExpired = ref(false);
const qrRegenerating = ref(false);
const qrCountdown = ref("");
let qrPollTimer = null;
let qrCountdownTimer = null;

// Самый новый QR-платёж — по id, а не по позиции: /payments отдаёт список
// от новых к старым, и обход с конца брал самый старый (истёкший) платёж —
// после «Получить новый QR» страница продолжала писать «QR истёк»
const latestMbankPayment = computed(() => {
  let latest = null;
  for (const p of payments.value || []) {
    if (p.payment_method === "mbank" && (!latest || Number(p.id) > Number(latest.id))) {
      latest = p;
    }
  }
  return latest;
});

const showMbankQr = computed(
  () =>
    order.value?.status !== "delivered" &&
    order.value?.payment_method === "mbank" &&
    order.value?.payment_status !== "paid" &&
    order.value?.status !== "cancelled"
);

// Срок оплаты QR-заказа (payment_deadline с бэкенда): после него заказ
// отменяет orders:expire-unpaid
const paymentDeadlineText = computed(() => {
  const raw = order.value?.payment_deadline;
  if (!raw) return "";
  const d = new Date(raw);
  return isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
});

const stopQrCountdown = () => {
  if (qrCountdownTimer) {
    clearInterval(qrCountdownTimer);
    qrCountdownTimer = null;
  }
};

const startQrCountdown = () => {
  stopQrCountdown();
  qrCountdownTimer = setInterval(() => {
    if (!qrExpiresAt.value) {
      qrCountdown.value = "";
      return;
    }
    const diff = qrExpiresAt.value.getTime() - Date.now();
    if (diff <= 0) {
      qrExpired.value = true;
      qrCountdown.value = "00:00";
      stopQrCountdown();
      return;
    }
    const m = Math.floor(diff / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    qrCountdown.value = `${String(m).padStart(2, "0")}:${String(s).padStart(
      2,
      "0"
    )}`;
  }, 1000);
};

const applyMbankPayment = async (payment) => {
  if (!payment) {
    qrDataUrl.value = "";
    qrExpiresAt.value = null;
    qrExpired.value = false;
    stopQrCountdown();
    return;
  }

  let details = {};
  try {
    details = JSON.parse(payment.payment_details || "{}");
  } catch (e) {
    details = {};
  }

  const expiresAt = details.expires_at ? new Date(details.expires_at) : null;
  qrExpiresAt.value = expiresAt;

  if (payment.status === "failed" || (expiresAt && Date.now() > expiresAt.getTime())) {
    qrExpired.value = true;
    qrDataUrl.value = "";
    stopQrCountdown();
    return;
  }

  qrExpired.value = false;

  if (details.qr_value) {
    const QRCode = (await import("qrcode")).default;
    qrDataUrl.value = await QRCode.toDataURL(details.qr_value, {
      width: 220,
      margin: 1,
    });
  }

  startQrCountdown();
};

const stopQrPolling = () => {
  if (qrPollTimer) {
    clearInterval(qrPollTimer);
    qrPollTimer = null;
  }
};

const startQrPolling = () => {
  stopQrPolling();
  qrPollTimer = setInterval(async () => {
    if (!order.value || !showMbankQr.value) {
      stopQrPolling();
      return;
    }
    try {
      order.value = await getOrder(route.params.id);
      const paymentsData = await getPayments({ order_id: order.value.id });
      payments.value = paymentsData.data || paymentsData || [];
      if (order.value.payment_status === "paid" || order.value.status === "cancelled") {
        stopQrPolling();
      }
    } catch (err) {
      // сеть моргнула — попробуем на следующем тике
    }
  }, 3000);
};

const regenerateQr = async () => {
  if (!order.value) return;
  qrRegenerating.value = true;
  try {
    const res = await generatePaymentQr(order.value.id);
    order.value = res.order || order.value;
    const paymentsData = await getPayments({ order_id: order.value.id });
    payments.value = paymentsData.data || paymentsData || [];
    startQrPolling();
  } catch (err) {
    uiStore.error(err.data?.message || "Не удалось создать QR для оплаты");
    // 409 — заказ уже оплачен по предыдущему QR, 400 — уже оплачен или
    // отменён (истёк срок оплаты, пока страница была открыта): показать
    // актуальное состояние вместо устаревшего QR-блока
    if (err.status === 409 || err.status === 400) await loadOrder();
  } finally {
    qrRegenerating.value = false;
  }
};

watch(
  latestMbankPayment,
  (payment) => {
    if (showMbankQr.value) {
      applyMbankPayment(payment);
    }
  },
  { immediate: true }
);



const loadOrder = async () => {
  loading.value = true;
  error.value = null;

  try {
    order.value = await getOrder(route.params.id);

    
    if (order.value) {
      try {
        const paymentsData = await getPayments({ order_id: order.value.id });
        payments.value = paymentsData.data || paymentsData || [];
      } catch (err) {

        console.error("Error loading payments:", err);
      }

      await loadDebt();

      if (showMbankQr.value) {
        startQrPolling();
      }
    }
  } catch (err) {
    error.value = err.data?.message || "Ошибка загрузки заказа";
  } finally {
    loading.value = false;
  }
};


const handleCancelOrder = async () => {
  const confirmed = await uiStore.showConfirm(
    "Отмена заказа",
    "Вы уверены, что хотите отменить заказ?"
  );

  if (!confirmed) return;

  try {
    await cancelOrder(route.params.id);
    uiStore.success("Заказ отменен");
    await loadOrder();
  } catch (err) {
    uiStore.error(err.data?.message || "Ошибка отмены заказа");
    // 409 — заказ только что оплатили: показать актуальное состояние
    if (err.status === 409) await loadOrder();
  }
};


const formatPrice = (price) => {
  return parseFloat(price).toLocaleString("ru-RU", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};


const STATUS = {
  pending: { text: "Ожидает обработки", icon: "bi-hourglass-split" },
  processing: { text: "В обработке", icon: "bi-gear" },
  shipped: { text: "В пути", icon: "bi-truck" },
  delivered: { text: "Доставлен", icon: "bi-check-circle-fill" },
  cancelled: { text: "Отменён", icon: "bi-x-circle-fill" },
  refunded: { text: "Возвращён", icon: "bi-arrow-counterclockwise" },
};
const statusOf = (o) => STATUS[o.status] || { text: o.status, icon: "bi-circle" };

const paymentOf = (o) => {
  if (o.payment_status === "paid") return { text: "Оплачен", tone: "paid" };
  if (o.payment_status === "partial") return { text: "Оплачен частично", tone: "partial" };
  return { text: "Не оплачен", tone: "unpaid" };
};

const formatDate = (value) => {
  const d = new Date(value);
  return isNaN(d.getTime())
    ? ""
    : d.toLocaleString("ru-RU", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

const { getImageUrl } = useImageUrl();
// Выданный, но не оплаченный заказ — это долг: сервер принимает за него
// только погашение долга (QR на весь заказ он отклоняет)
const api = useApi();
const debt = ref(null);
const payingDebt = ref(false);
const loadDebt = async () => {
  const current = order.value;
  if (!current || current.payment_status === "paid") {
    debt.value = null;
    return;
  }
  try {
    const list = await api.apiFetch("/my-debts");
    const found = (list || []).find((d) => Number(d.order_id) === Number(current.id));
    debt.value = found && Number(found.remaining_amount) > 0 ? found : null;
  } catch (err) {
    console.error("Error loading debt:", err);
  }
};

const closeDebtQr = () => {
  payingDebt.value = false;
  loadOrder();
};

const onDebtPaid = () => {
  uiStore.success("Оплата получена");
  closeDebtQr();
};

const downloading = ref(false);
const handleInvoice = async () => {
  downloading.value = true;
  try {
    await downloadOrderInvoice(order.value.id);
  } finally {
    downloading.value = false;
  }
};

const translatePaymentStatus = (status) => {
  const translations = {
    pending: "Ожидает",
    completed: "Завершен",
    failed: "Ошибка",
    refunded: "Возвращен",
  };
  return translations[status] || status;
};

const translatePaymentMethod = (method) => {
  const translations = {
    mbank: "MBank",
    transfer: "Перевод",
    cash: "Оплата при получении",
    card: "Картой",
    qr: "QR-код",
  };
  return translations[method] || method;
};

onMounted(() => {
  loadOrder();
  fetchPublicSettings();
});

onUnmounted(() => {
  stopQrPolling();
  stopQrCountdown();
});
</script>

<template>
  <div class="od">
    <div class="od-wrap">
      <NuxtLink to="/profile/orders" class="od-back">
        <i class="bi bi-chevron-left"></i>Мои заказы
      </NuxtLink>

      <div v-if="loading" class="od-card od-state">
        <div class="spinner-border text-primary" role="status">
          <span class="visually-hidden">Загрузка...</span>
        </div>
      </div>

      <section v-else-if="error" class="od-card od-state">
        <i class="bi bi-exclamation-circle od-state-icon"></i>
        <h2 class="od-h2">{{ error }}</h2>
        <button type="button" class="od-btn od-btn--primary" @click="loadOrder">
          <i class="bi bi-arrow-clockwise"></i>Повторить
        </button>
      </section>

      <template v-else-if="order">
        <!-- Номер, дата, статус -->
        <header class="od-card">
          <h1 class="od-num">Заказ №{{ order.order_number }}</h1>
          <div class="od-sub">{{ formatDate(order.created_at) }}</div>
          <div class="od-pills">
            <span class="od-pill" :class="`od-pill--${order.status}`">
              <i class="bi" :class="statusOf(order).icon"></i>
              {{ statusOf(order).text }}
            </span>
            <span
              v-if="order.status !== 'cancelled'"
              class="od-pill"
              :class="`od-pill--${paymentOf(order).tone}`"
            >
              {{ paymentOf(order).text }}
            </span>
          </div>
        </header>

        <!-- Долг по выданному заказу -->
        <section v-if="debt" class="od-card od-qr">
          <div class="od-sub">Осталось оплатить</div>
          <div class="od-qr-sum">{{ formatPrice(debt.remaining_amount) }} сом</div>
          <button type="button" class="od-btn od-btn--primary" @click="payingDebt = true">
            <i class="bi bi-qr-code"></i>Оплатить по QR
          </button>
        </section>

        <!-- Оплата по QR -->
        <section v-if="showMbankQr" class="od-card od-qr">
          <h2 class="od-h2">Оплата по QR (MBank)</h2>
          <div v-if="paymentDeadlineText" class="od-alert">
            Оплатите до {{ paymentDeadlineText }} — иначе заказ отменится
            автоматически и товар вернётся в продажу.
          </div>

          <template v-if="qrExpired">
            <div class="od-sub od-danger">Время действия QR-кода истекло.</div>
            <button type="button" class="od-btn od-btn--primary" :disabled="qrRegenerating" @click="regenerateQr">
              <span v-if="qrRegenerating" class="spinner-border spinner-border-sm"></span>
              {{ qrRegenerating ? "Создание..." : "Получить новый QR" }}
            </button>
          </template>

          <template v-else-if="qrDataUrl">
            <img :src="qrDataUrl" alt="QR для оплаты" class="od-qr-img" />
            <div class="od-qr-sum">{{ formatPrice(order.total) }} сом</div>
            <div class="od-sub">Отсканируйте QR в приложении банка</div>
            <div class="od-sub">QR действует: <b>{{ qrCountdown }}</b></div>
            <div class="od-sub">Статус оплаты обновится автоматически после перевода.</div>
          </template>

          <template v-else>
            <div class="od-sub">QR для оплаты ещё не создан.</div>
            <button type="button" class="od-btn od-btn--primary" :disabled="qrRegenerating" @click="regenerateQr">
              <span v-if="qrRegenerating" class="spinner-border spinner-border-sm"></span>
              {{ qrRegenerating ? "Создание..." : "Получить QR" }}
            </button>
          </template>
        </section>

        <!-- Банковский перевод -->
        <section
          v-if="order.payment_method === 'transfer' && order.payment_status !== 'paid' && order.status !== 'cancelled'"
          class="od-card od-qr"
        >
          <h2 class="od-h2">Банковский перевод</h2>
          <div class="od-sub">Реквизиты для перевода:</div>
          <div class="od-qr-sum">
            {{ settings?.payment_contact || settings?.contact_phone || "+996 XXX XXX XXX" }}
          </div>
          <div v-if="settings?.payment_recipient" class="od-sub">
            Получатель: {{ settings.payment_recipient }}
          </div>
        </section>

        <!-- Товары и сумма -->
        <section class="od-card">
          <h2 class="od-h2">Товары</h2>
          <ul class="od-items">
            <li v-for="item in order.items" :key="item.id" class="od-item">
              <div class="od-thumb">
                <i class="bi bi-box-seam"></i>
                <img
                  v-if="item.product?.image"
                  :src="getImageUrl(item.product.image)"
                  :alt="item.product_name"
                  loading="lazy"
                  @error="(e) => (e.target.style.display = 'none')"
                />
              </div>
              <div class="od-item-info">
                <div class="od-item-name">{{ item.product_name }}</div>
                <div class="od-row">
                  <span class="od-sub">
                    {{ formatQty(item.quantity) }} {{ item.unit || item.product?.unit || "шт" }} × {{ formatPrice(item.price) }} сом
                  </span>
                  <b class="od-nowrap">{{ formatPrice(item.total) }} сом</b>
                </div>
              </div>
            </li>
          </ul>

          <div class="od-totals">
            <div class="od-row">
              <span class="od-sub">Товары</span>
              <span>{{ formatPrice(order.subtotal) }} сом</span>
            </div>
            <div v-if="Number(order.shipping_cost) > 0" class="od-row">
              <span class="od-sub">Доставка</span>
              <span>Договорная</span>
            </div>
            <div v-if="Number(order.discount) > 0" class="od-row od-success">
              <span>Скидка</span>
              <span>−{{ formatPrice(order.discount) }} сом</span>
            </div>
            <div class="od-row od-total">
              <span>Итого</span>
              <span class="od-nowrap">{{ formatPrice(order.total) }} сом</span>
            </div>
          </div>
        </section>

        <!-- Оплата -->
        <section class="od-card">
          <h2 class="od-h2">Оплата</h2>
          <div class="od-row">
            <span class="od-sub">Способ оплаты</span>
            <span>{{ translatePaymentMethod(order.payment_method) || "Не указан" }}</span>
          </div>
          <ul v-if="payments.length" class="od-payments">
            <li v-for="payment in payments" :key="payment.id" class="od-row">
              <span>
                {{ translatePaymentMethod(payment.payment_method) }}
                <span class="od-sub d-block">{{ formatDate(payment.created_at) }}</span>
              </span>
              <span class="od-payment-right">
                <b class="od-nowrap">{{ formatPrice(payment.amount) }} сом</b>
                <span class="od-pill od-pill--small" :class="`od-pill--${payment.status}`">
                  {{ translatePaymentStatus(payment.status) }}
                </span>
              </span>
            </li>
          </ul>
        </section>

        <!-- Адрес -->
        <section v-if="order.shipping_address" class="od-card">
          <h2 class="od-h2">Адрес доставки</h2>
          <div class="fw-bold">
            {{ order.shipping_address.first_name }} {{ order.shipping_address.last_name }}
          </div>
          <div>{{ order.shipping_address.address_line_1 }}</div>
          <div v-if="order.shipping_address.address_line_2">{{ order.shipping_address.address_line_2 }}</div>
          <div>
            {{ [order.shipping_address.city, order.shipping_address.postal_code].filter(Boolean).join(", ") }}
          </div>
          <div class="od-sub">{{ order.shipping_address.phone }}</div>
        </section>

        <section v-if="order.notes" class="od-card">
          <h2 class="od-h2">Примечания</h2>
          <div class="od-notes">{{ order.notes }}</div>
        </section>

        <button
          v-if="order.status === 'delivered'"
          type="button"
          class="od-btn od-btn--outline"
          :disabled="downloading"
          @click="handleInvoice"
        >
          <span v-if="downloading" class="spinner-border spinner-border-sm"></span>
          <i v-else class="bi bi-file-earmark-pdf"></i>
          Скачать накладную (PDF)
        </button>
        <button
          v-if="order.status === 'pending'"
          type="button"
          class="od-btn od-btn--danger"
          @click="handleCancelOrder"
        >
          Отменить заказ
        </button>
      </template>
    </div>

    <DebtQrModal v-if="payingDebt && debt" :debt="debt" @paid="onDebtPaid" @close="closeDebtQr" />
  </div>
</template>

<style scoped>
.od {
  background: var(--ds-color-surface-2, #f1f5f9);
  min-height: 70vh;
  padding: 24px 12px 56px;
}
.od-wrap {
  max-width: 820px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.od-back {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  color: var(--ds-color-text-muted, #64748b);
  font-weight: 600;
  text-decoration: none;
}
.od-card {
  background: #fff;
  border-radius: 20px;
  padding: 20px;
  box-shadow: var(--ds-shadow-sm, 0 2px 8px rgba(0, 0, 0, 0.06));
}
.od-num {
  margin: 0;
  font-size: 1.3rem;
  font-weight: 800;
  overflow-wrap: anywhere;
}
.od-h2 {
  margin: 0 0 12px;
  font-size: 1.05rem;
  font-weight: 700;
}
.od-sub {
  font-size: 0.85rem;
  color: var(--ds-color-text-muted, #64748b);
}
.od-nowrap {
  white-space: nowrap;
}
.od-danger {
  color: #dc2626;
}
.od-success {
  color: #16a34a;
}
.od-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
}

/* Статусы */
.od-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
.od-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 700;
  background: #f1f5f9;
  color: #334155;
}
.od-pill--small {
  padding: 2px 8px;
  font-size: 0.72rem;
}
.od-pill--pending,
.od-pill--partial {
  background: #fef3c7;
  color: #92400e;
}
.od-pill--processing {
  background: #e0f2fe;
  color: #075985;
}
.od-pill--shipped {
  background: #dbeafe;
  color: #1e40af;
}
.od-pill--delivered,
.od-pill--paid,
.od-pill--completed {
  background: #dcfce7;
  color: #166534;
}
.od-pill--cancelled,
.od-pill--unpaid,
.od-pill--failed {
  background: #fee2e2;
  color: #b91c1c;
}

/* QR и перевод */
.od-qr {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
  border: 2px solid #bfdbfe;
}
.od-qr .od-h2 {
  margin: 0;
}
.od-qr-img {
  width: 100%;
  max-width: 220px;
  border-radius: 12px;
}
.od-qr-sum {
  font-size: 1.3rem;
  font-weight: 800;
  color: #2563eb;
}
.od-alert {
  padding: 10px 14px;
  border-radius: 12px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  font-size: 0.85rem;
}

/* Товары */
.od-items,
.od-payments {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.od-item {
  display: grid;
  grid-template-columns: 52px 1fr;
  align-items: center;
  gap: 12px;
}
.od-thumb {
  position: relative;
  width: 52px;
  height: 52px;
  border-radius: 12px;
  border: 1px solid var(--ds-color-border, #e2e8f0);
  background: var(--ds-color-surface, #f8fafc);
  display: grid;
  place-items: center;
  overflow: hidden;
  color: #94a3b8;
}
.od-thumb img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #fff;
}
.od-item-info {
  min-width: 0;
}
.od-item-name {
  font-weight: 600;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.od-totals {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--ds-color-border, #e2e8f0);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.od-total {
  margin-top: 4px;
  font-size: 1.35rem;
  font-weight: 800;
}
.od-payments {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--ds-color-border, #e2e8f0);
}
.od-payment-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}
.od-notes {
  white-space: pre-line;
  overflow-wrap: anywhere;
}

/* Кнопки */
.od-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 48px;
  padding: 0 20px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-weight: 600;
  cursor: pointer;
}
.od-btn:disabled {
  opacity: 0.6;
}
.od-btn--primary {
  background: #2563eb;
  color: #fff;
}
.od-btn--outline {
  background: #fff;
  border-color: var(--ds-color-border, #e2e8f0);
  color: var(--ds-color-text, #0f172a);
}
.od-btn--outline .bi {
  color: #dc2626;
}
.od-btn--danger {
  background: #fff;
  border-color: #fecaca;
  color: #dc2626;
}

/* Загрузка и ошибка */
.od-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
  padding: 40px 20px;
}
.od-state-icon {
  font-size: 2.5rem;
  color: #dc2626;
}

@media (max-width: 640px) {
  .od {
    padding: 8px 8px 40px;
  }
  .od-card {
    padding: 16px;
  }
}
</style>
