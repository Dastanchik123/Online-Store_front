<script setup>
// Оплата наличными одной суммой на все долги клиента. Сумма идёт на самые
// старые долги первыми: закрывает их по очереди, остаток — в частичную оплату
// следующего. Предпросмотр считается здесь, а само распределение — на сервере
// по остаткам под блокировкой.
const props = defineProps({
  show: { type: Boolean, default: false },
  client: { type: Object, default: null },
});
const emit = defineEmits(["close", "changed"]);

const uiStore = useUiStore();
const { payClientDebts, createClientQr, getDebtQrStatus, cancelDebtQr } = useAccounting();

const amount = ref(0);
// Только что принятая оплата: показываем её итог и печатаем квитанцию
const receiptId = ref(null);
const { printDebtReceipt } = usePrinter();
// Один способ на всю сумму: наличные сразу, QR — после подтверждения банка
const method = ref("cash");
const isBusy = ref(false);
// Один ключ на попытку: повтор после обрыва связи не спишет сумму дважды
let attemptKey = null;
const newKey = () => (attemptKey = crypto.randomUUID());

watch(
  () => [props.show, props.client?.user_id],
  () => {
    if (props.show && props.client) {
      amount.value = Number(props.client.total_remaining);
      method.value = "cash";
      receiptId.value = null;
      newKey();
    }
  },
  { immediate: true },
);
watch(amount, newKey);

const formatPrice = (v) => parseFloat(v || 0).toLocaleString("ru-RU") + " сом";
const formatDate = (d) =>
  d ? new Date(d).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }) : "без срока";

const methodName = (m) => ({ cash: "Наличные", qr: "QR", card: "Карта" })[m] || m || "";
const formatDateTime = (d) =>
  d
    ? new Date(d).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "—";

// История оплат по всем долгам клиента: новые сверху, с именем принявшего
const history = computed(() =>
  (props.client?.debts || [])
    .flatMap((d) => (d.payments || []).map((p) => ({ ...p, order_id: d.order_id })))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
);

// ── QR на общую сумму ──
const QR_POLL_MS = 3000;
const qr = ref(null);
const qrImage = ref("");
const qrSecondsLeft = ref(0);
let pollTimer = null;
let countdownTimer = null;
const stopTimers = () => {
  clearInterval(pollTimer);
  clearInterval(countdownTimer);
  pollTimer = countdownTimer = null;
};
const closeQr = () => {
  stopTimers();
  qr.value = null;
  qrImage.value = "";
};
onUnmounted(stopTimers);

// true — QR больше не ждёт оплаты
const applyQr = (data) => {
  if (!data || !qr.value) return false;
  if (data.status === "completed") {
    closeQr();
    uiStore.success(`Оплата по QR получена: ${formatPrice(data.amount)}`);
    receiptId.value = data.receipt_payment_id || null;
    emit("changed");
    if (!receiptId.value) emit("close");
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
const submitQr = async () => {
  if (!valid.value) return uiStore.error(amount.value > total.value ? "Сумма больше общего долга клиента" : "Введите сумму");
  isBusy.value = true;
  try {
    await showQr(await createClientQr(props.client.user_id, amount.value));
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось создать QR"));
  } finally {
    isBusy.value = false;
  }
};
const cancelQr = async () => {
  if (!qr.value) return true;
  isBusy.value = true;
  try {
    const data = await cancelDebtQr(qr.value.id);
    // Банк мог принять оплату перед самой отменой — тогда она проведена
    if (!applyQr(data)) closeQr();
    return true;
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Не удалось отменить QR"));
    return false;
  } finally {
    isBusy.value = false;
  }
};
const close = async () => {
  if (qr.value && !(await cancelQr())) return;
  emit("close");
};

const total = computed(() => Number(props.client?.total_remaining || 0));
const valid = computed(() => amount.value > 0 && Math.round(amount.value * 100) <= Math.round(total.value * 100));

const afterTotal = computed(() => Math.max(total.value - (Number(amount.value) || 0), 0));

const submit = async () => {
  if (!valid.value) {
    return uiStore.error(amount.value > total.value ? "Сумма больше общего долга клиента" : "Введите сумму");
  }
  isBusy.value = true;
  try {
    const res = await payClientDebts(props.client.user_id, amount.value, attemptKey);
    const closed = res.allocations.filter((a) => a.status === "paid").length;
    const partial = res.allocations.find((a) => a.status !== "paid");
    uiStore.success(
      `Принято ${formatPrice(res.paid)}` +
        (closed ? `, закрыто долгов: ${closed}` : "") +
        (partial ? `, частично: остаток ${formatPrice(partial.remaining)}` : "") +
        (res.remaining_total > 0 ? `. Общий долг: ${formatPrice(res.remaining_total)}` : ". Долг погашен полностью"),
    );
    newKey();
    receiptId.value = res.receipt_payment_id || null;
    emit("changed");
    if (!receiptId.value) emit("close");
  } catch (error) {
    uiStore.error(apiErrorMessage(error, "Ошибка при оплате"));
  } finally {
    isBusy.value = false;
  }
};
</script>

<template>
  <UiBaseModal :show="show" title="Оплата долга клиента" @close="close">
    <DebtsReceiptResult v-if="receiptId" :key="receiptId" :payment-id="receiptId" @done="close" />

    <div v-else-if="client">
      <div class="d-flex justify-content-between align-items-start gap-3 mb-3">
        <div>
          <div class="fw-bold fs-5">{{ client.user?.name || "Гость" }}</div>
          <div class="small text-muted">{{ client.user?.phone || "нет телефона" }} · долгов: {{ client.debts_count }}</div>
        </div>
        <div class="text-end">
          <div class="small text-muted">Общий долг</div>
          <div class="fs-4 fw-bold text-danger">{{ formatPrice(total) }}</div>
        </div>
      </div>

      <div class="btn-group w-100 mb-3" role="group">
        <button type="button" class="btn" :disabled="!!qr" :class="method === 'cash' ? 'btn-success' : 'btn-outline-success'" @click="method = 'cash'">
          <i class="bi bi-cash-coin me-1"></i>Наличные
        </button>
        <button type="button" class="btn" :disabled="!!qr" :class="method === 'qr' ? 'btn-primary' : 'btn-outline-primary'" @click="method = 'qr'">
          <i class="bi bi-qr-code me-1"></i>QR
        </button>
      </div>

      <div v-if="qr" class="text-center mb-3">
        <img v-if="qrImage" :src="qrImage" alt="QR для оплаты" class="mb-2" width="240" height="240" />
        <div v-else class="py-4"><span class="spinner-border"></span></div>
        <div class="fw-bold fs-5">{{ formatPrice(qr.amount) }}</div>
        <div class="small text-muted">
          Ждём оплату от банка…
          <template v-if="qrSecondsLeft > 0">осталось {{ qrSecondsLeft }} с</template>
          <template v-else>время QR вышло</template>
        </div>
        <div class="d-flex justify-content-center gap-2 mt-2">
          <button type="button" class="btn btn-outline-primary btn-sm rounded-pill" @click="poll(true)">Проверить оплату</button>
          <button type="button" class="btn btn-outline-danger btn-sm rounded-pill" :disabled="isBusy" @click="cancelQr">Отменить QR</button>
        </div>
      </div>

      <template v-if="!qr">
      <label class="form-label fw-bold small">
        {{ method === "qr" ? "На какую сумму выпустить QR" : "Сколько внёс клиент (наличные)" }}
      </label>
      <div class="input-group mb-1">
        <input
          v-model.number="amount"
          type="number"
          min="0"
          :max="total"
          class="form-control form-control-lg"
          placeholder="Сумма"
          @keydown.enter.prevent="method === 'qr' ? submitQr() : submit()"
        />
        <span class="input-group-text">сом</span>
        <button type="button" class="btn btn-outline-secondary" @click="amount = total">Весь долг</button>
      </div>
      <div class="form-text mb-3">
        Сумма пойдёт на самые старые долги первыми.
        <template v-if="method === 'qr'">Долги спишутся после подтверждения оплаты банком.</template>
      </div>

      <div class="d-flex justify-content-between align-items-center p-3 rounded-3 bg-light">
        <span class="text-muted">Общий долг после оплаты</span>
        <span class="fw-bold fs-5" :class="afterTotal <= 0 ? 'text-success' : 'text-danger'">
          {{ formatPrice(afterTotal) }}
        </span>
      </div>
      </template>

      <div class="fw-bold small text-uppercase text-muted mt-4 mb-2">История оплат</div>
      <div v-if="!history.length" class="text-muted small">Оплат пока не было</div>
      <div v-else class="list-group history-list">
        <div v-for="p in history" :key="p.id" class="list-group-item py-2 d-flex justify-content-between align-items-start gap-2">
          <div>
            <div class="fw-bold small">{{ formatPrice(p.amount) }}
              <span class="text-muted fw-normal">· {{ p.order_id ? `заказ #${p.order_id}` : "без заказа" }}</span>
            </div>
            <div class="text-muted small">{{ formatDateTime(p.created_at) }} • {{ methodName(p.payment_method) }}</div>
          </div>
          <div class="d-flex align-items-center gap-2">
            <div v-if="p.receiver" class="text-muted small text-end text-nowrap">
              <i class="bi bi-person-check me-1"></i>Принял: {{ p.receiver.name }}
            </div>
            <button
              type="button"
              class="btn btn-sm btn-outline-secondary rounded-pill"
              aria-label="Печать квитанции"
              title="Печать квитанции"
              @click="printDebtReceipt(p.id, { copy: true })"
            >
              <i class="bi bi-printer"></i>
            </button>
          </div>
        </div>
      </div>
    </div>

    <template v-if="!receiptId" #footer>
      <button type="button" class="btn btn-light rounded-pill px-4" :disabled="isBusy" @click="close">
        {{ qr ? "Закрыть" : "Отмена" }}
      </button>
      <button v-if="!qr && method === 'qr'" type="button" class="btn btn-primary rounded-pill px-4" :disabled="isBusy || !valid" @click="submitQr">
        <span v-if="isBusy" class="spinner-border spinner-border-sm me-1"></span>
        <i v-else class="bi bi-qr-code me-1"></i>Выпустить QR
      </button>
      <button v-else-if="!qr" type="button" class="btn btn-success rounded-pill px-4" :disabled="isBusy || !valid" @click="submit">
        <span v-if="isBusy" class="spinner-border spinner-border-sm me-1"></span>
        Принять {{ valid ? formatPrice(amount) : "" }}
      </button>
    </template>
  </UiBaseModal>
</template>

<style scoped>
.min-w-0 {
  min-width: 0;
}
.history-list {
  max-height: 240px;
  overflow-y: auto;
}
</style>
