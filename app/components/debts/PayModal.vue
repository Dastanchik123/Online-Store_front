<script setup>
// Приём оплаты по долгу: наличные сразу, безнал — QR GoPay (выплата попадает в
// долг только после подтверждения банка). Та же логика, что на странице
// «Долги клиентов», вынесена в компонент для страницы «Взыскание».
const props = defineProps({
  show: { type: Boolean, default: false },
  debt: { type: Object, default: null },
  initialMethod: { type: String, default: "cash" },
});
const emit = defineEmits(["close", "changed"]);

const uiStore = useUiStore();
const { payDebt, createDebtQr, getDebtQrStatus, cancelDebtQr, deleteDebtPayment } = useAccounting();
const authStore = useAuthStore();
// Удаление платежа — отдельное право, как на сервере
const canDelete = computed(() => authStore.isAdmin || authStore.hasPermission("debts.manage"));

const current = ref(null);
// Только что принятая оплата: показываем её итог и печатаем квитанцию
const receiptId = ref(null);
const { printDebtReceipt } = usePrinter();
const method = ref("cash");
const amount = ref(0);
const isBusy = ref(false);

const QR_POLL_MS = 3000;
const qr = ref(null);
const qrImage = ref("");
const qrSecondsLeft = ref(0);
let pollTimer = null;
let countdownTimer = null;

const stopTimers = () => {
  clearInterval(pollTimer);
  clearInterval(countdownTimer);
  pollTimer = null;
  countdownTimer = null;
};

watch(
  () => [props.show, props.debt?.id],
  () => {
    if (props.show && props.debt) {
      current.value = props.debt;
      method.value = props.initialMethod === "qr" ? "qr" : "cash";
      amount.value = Number(props.debt.remaining_amount);
      qr.value = null;
      qrImage.value = "";
      receiptId.value = null;
    }
  },
  { immediate: true },
);

const formatPrice = (v) => parseFloat(v || 0).toLocaleString("ru-RU") + " сом";
const formatDateTime = (d) =>
  d
    ? new Date(d).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "-";

const timeLeft = computed(() => {
  const s = Math.max(qrSecondsLeft.value, 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
});

const methodName = (m) => ({ cash: "Наличные", qr: "QR-код" })[m] || m;

const showQr = async (data) => {
  qr.value = data;
  qrImage.value = "";
  if (data.qr_value) {
    const QRCode = (await import("qrcode")).default;
    qrImage.value = await QRCode.toDataURL(data.qr_value, { width: 240, margin: 1 });
  }
  stopTimers();
  const expiresAt = data.expires_at ? new Date(data.expires_at).getTime() : 0;
  const tick = () => {
    qrSecondsLeft.value = expiresAt ? Math.round((expiresAt - Date.now()) / 1000) : 0;
  };
  tick();
  countdownTimer = setInterval(tick, 1000);
  // Спрашиваем банк, а не только свою базу: вебхук может не дойти
  pollTimer = setInterval(() => poll(true, true), QR_POLL_MS);
};

const closeQr = () => {
  stopTimers();
  qr.value = null;
  qrImage.value = "";
};

// true — QR больше не ждёт оплаты
const applyQr = (data) => {
  if (!data || !qr.value) return false;
  if (data.status === "completed") {
    closeQr();
    uiStore.success(`Оплата по QR получена: ${formatPrice(data.amount)}`);
    receiptId.value = data.receipt_payment_id || null;
    if (data.debt) {
      current.value = data.debt;
      amount.value = Number(data.debt.remaining_amount);
    }
    emit("changed");
    return true;
  }
  if (data.status === "failed") {
    closeQr();
    uiStore.error("QR закрыт банком без оплаты: время истекло или он отменён");
    return true;
  }
  return false;
};

const poll = async (askProvider, silent = false) => {
  if (!qr.value) return;
  try {
    applyQr(await getDebtQrStatus(qr.value.id, askProvider));
  } catch (error) {
    if (askProvider && !silent) uiStore.error(apiErrorMessage(error, "Не удалось проверить оплату"));
  }
};

const cancelPendingQr = async () => {
  if (!qr.value) return;
  isBusy.value = true;
  try {
    const data = await cancelDebtQr(qr.value.id);
    // Банк мог принять оплату перед самой отменой — тогда она проведена
    if (!applyQr(data)) closeQr();
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось отменить QR"));
  } finally {
    isBusy.value = false;
  }
};

const close = async () => {
  if (qr.value) await cancelPendingQr();
  if (!qr.value) emit("close");
};

onUnmounted(stopTimers);

const submit = async () => {
  const max = Number(current.value?.remaining_amount || 0);
  if (!(amount.value > 0)) return uiStore.error("Сумма должна быть больше 0");
  if (amount.value > max) return uiStore.error("Сумма превышает остаток долга");

  isBusy.value = true;
  try {
    if (method.value === "qr") {
      await showQr(await createDebtQr(current.value.id, amount.value));
      return;
    }
    const updated = await payDebt(current.value.id, {
      amount: amount.value,
      payment_method: "cash",
    });
    uiStore.success("Оплата принята");
    current.value = updated;
    amount.value = Number(updated.remaining_amount);
    receiptId.value = updated.receipt_payment_id || null;
    emit("changed");
    // Долг закрыт и квитанцию показать не из чего — окно больше не нужно
    if (updated.status === "paid" && !receiptId.value) emit("close");
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Ошибка при оплате"));
  } finally {
    isBusy.value = false;
  }
};

const removePayment = async (id) => {
  const ok = await uiStore.showConfirm("Отмена платежа", "Вы уверены, что хотите отменить этот платеж?");
  if (!ok) return;
  isBusy.value = true;
  try {
    await deleteDebtPayment(id);
    uiStore.success("Платеж отменен");
    emit("changed");
    emit("close");
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Ошибка при удалении платежа"));
  } finally {
    isBusy.value = false;
  }
};

// Первый взнос на кассе хранится не отдельным платежом, а в paid_amount долга
const firstInstallment = computed(() => {
  const d = current.value;
  if (!d) return 0;
  const sum = (d.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
  return Math.max(Math.round((Number(d.paid_amount || 0) - sum) * 100) / 100, 0);
});
</script>

<template>
  <UiBaseModal :show="show" title="История и оплата долга" @close="close">
    <div v-if="current">
      <div class="row g-3">
        <div class="col-6">
          <div class="text-muted small">Клиент</div>
          <div class="fw-bold">{{ current.user?.name }}</div>
          <div class="small text-muted">
            {{ current.order_id ? `Заказ #${current.order_id}` : "Без заказа" }}
          </div>
        </div>
        <div class="col-6">
          <div class="text-muted small">Остаток долга</div>
          <div class="fs-5 fw-bold text-danger">{{ formatPrice(current.remaining_amount) }}</div>
        </div>
      </div>

      <hr />

      <DebtsReceiptResult v-if="receiptId" :key="receiptId" :payment-id="receiptId" @done="receiptId = null" />

      <div v-if="qr" class="text-center p-3 mb-3 rounded-4 pay-qr">
        <div class="small text-muted mb-1">Покажите QR покупателю</div>
        <div class="fs-4 fw-bold mb-2">{{ formatPrice(qr.amount) }}</div>
        <img
          v-if="qrImage"
          :src="qrImage"
          alt="QR-код для оплаты долга"
          width="240"
          height="240"
          class="rounded-3 bg-white p-2 border"
        />
        <div v-else class="py-5"><span class="spinner-border text-primary"></span></div>
        <div class="d-flex align-items-center justify-content-center gap-2 small mt-2">
          <span class="spinner-grow spinner-grow-sm text-primary"></span>
          <span v-if="qrSecondsLeft > 0">Ждём оплату · осталось {{ timeLeft }}</span>
          <span v-else class="text-danger">Время QR истекло</span>
        </div>
        <div class="d-flex gap-2 justify-content-center mt-3">
          <button
            type="button"
            class="btn btn-outline-primary btn-sm rounded-pill px-3"
            :disabled="isBusy"
            @click="poll(true)"
          >
            <i class="bi bi-arrow-repeat me-1"></i>Проверить оплату
          </button>
          <button
            type="button"
            class="btn btn-light btn-sm rounded-pill px-3"
            :disabled="isBusy"
            @click="cancelPendingQr"
          >
            Отменить QR
          </button>
        </div>
      </div>

      <div v-else-if="!receiptId && ['active', 'partial'].includes(current.status)" class="mb-3">
        <label class="form-label fw-bold small">Принять оплату</label>
        <div class="btn-group w-100 mb-2" role="radiogroup" aria-label="Способ оплаты">
          <input id="collector-pay-cash" v-model="method" type="radio" class="btn-check" value="cash" />
          <label class="btn btn-outline-success" for="collector-pay-cash">
            <i class="bi bi-cash-stack me-1"></i>Наличные
          </label>
          <input
            id="collector-pay-qr"
            v-model="method"
            type="radio"
            class="btn-check"
            value="qr"
            :disabled="!current.order_id"
          />
          <label class="btn btn-outline-primary" for="collector-pay-qr">
            <i class="bi bi-qr-code me-1"></i>Безнал (QR)
          </label>
        </div>
        <div class="input-group">
          <input
            v-model.number="amount"
            type="number"
            class="form-control"
            :max="current.remaining_amount"
            min="0"
            placeholder="Сумма"
            @keydown.enter.prevent="submit"
          />
          <span class="input-group-text">сом</span>
          <button
            type="button"
            class="btn"
            :class="method === 'qr' ? 'btn-primary' : 'btn-success'"
            :disabled="isBusy || !(amount > 0)"
            @click="submit"
          >
            <span v-if="isBusy" class="spinner-border spinner-border-sm"></span>
            <template v-else>{{ method === "qr" ? "Сгенерировать QR" : "Принять" }}</template>
          </button>
        </div>
        <div v-if="method === 'qr'" class="form-text">Выплата запишется в долг после подтверждения банка.</div>
      </div>
      <div v-else-if="!receiptId" class="alert alert-success py-2">Долг погашен.</div>

      <div v-if="current.payments?.length || current.deleted_payments?.length || firstInstallment > 0" class="mt-4 pt-3 border-top">
        <h6 class="fw-bold mb-2 small text-muted text-uppercase">История выплат</h6>
        <div class="list-group list-group-flush border rounded-3 overflow-hidden">
          <div v-if="firstInstallment > 0" class="list-group-item py-2">
            <div class="fw-bold small">
              {{ formatPrice(firstInstallment) }}
              <span class="badge bg-primary-subtle text-primary ms-1">Первый взнос</span>
            </div>
            <div class="text-muted small">{{ formatDateTime(current.created_at) }}</div>
          </div>
          <div
            v-for="pay in current.payments"
            :key="pay.id"
            class="list-group-item py-2 d-flex justify-content-between align-items-center"
          >
            <div>
              <div class="fw-bold small">{{ formatPrice(pay.amount) }}</div>
              <div class="text-muted small">
                {{ formatDateTime(pay.created_at) }} • {{ methodName(pay.payment_method) }}
              </div>
              <div v-if="pay.receiver" class="text-muted small">
                <i class="bi bi-person-check me-1"></i>Принял: {{ pay.receiver.name }}
              </div>
            </div>
            <div class="d-flex align-items-center gap-3">
              <button
                type="button"
                class="btn btn-sm btn-outline-secondary rounded-pill"
                aria-label="Печать квитанции"
                title="Печать квитанции"
                @click="printDebtReceipt(pay.id, { copy: true })"
              >
                <i class="bi bi-printer"></i>
              </button>
              <!-- QR-оплату подтвердил банк — её не удаляют -->
              <button
                v-if="canDelete && pay.payment_method !== 'qr'"
                type="button"
                class="btn btn-sm text-danger p-0"
                aria-label="Удалить платёж"
                :disabled="isBusy"
                @click="removePayment(pay.id)"
              >
                <i class="bi bi-trash"></i>
              </button>
            </div>
          </div>
          <!-- Удалённые оплаты остаются в истории: кто и когда удалил; всегда в самом низу -->
          <div
            v-for="pay in current.deleted_payments || []"
            :key="'deleted-' + pay.id"
            class="list-group-item py-2 deleted-payment"
          >
            <div class="fw-bold small text-decoration-line-through">{{ formatPrice(pay.amount) }}</div>
            <div class="text-muted small">
              {{ formatDateTime(pay.created_at) }} • {{ methodName(pay.payment_method) }}
            </div>
            <div class="small text-danger">
              Удалено {{ formatDateTime(pay.deleted_at) }}<template v-if="pay.deleted_by_user"> • {{ pay.deleted_by_user.name }}</template>
            </div>
          </div>
        </div>
      </div>
    </div>
  </UiBaseModal>
</template>

<style scoped>
.deleted-payment {
  opacity: 0.5;
}
.pay-qr {
  background: var(--bs-primary-bg-subtle);
}
</style>
