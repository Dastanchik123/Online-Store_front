<script setup>
// Погашение своего долга по QR (GoPay). Долг уменьшает только сервер после
// подтверждения банка — окно лишь показывает QR и спрашивает статус.
const props = defineProps({
  debt: { type: Object, default: null },
  // Режим «весь долг»: сумма на все заказы сразу, распределяется сама
  clientTotal: { type: Number, default: null },
  clientCount: { type: Number, default: 0 },
});
// paid — оплата подтверждена; close — окно закрыто без оплаты
const emit = defineEmits(["paid", "close"]);

const api = useApi();
const POLL_MS = 3000;

const isAll = computed(() => props.clientTotal !== null && !props.debt);
const remaining = computed(() => (isAll.value ? props.clientTotal : Number(props.debt?.remaining_amount)) || 0);
const orderLabel = computed(() =>
  isAll.value ? `Все заказы (${props.clientCount})` : `Заказ №${props.debt?.order?.order_number || props.debt?.order_id}`,
);

const amount = ref(remaining.value);
const qr = ref(null);
const qrImage = ref("");
const secondsLeft = ref(0);
const expired = ref(false);
const busy = ref(false);
const error = ref("");
const notice = ref("");
// Отмена не прошла (нет связи с банком) — следующее «Закрыть» просто закрывает
const cancelFailed = ref(false);

let pollTimer = null;
let countdownTimer = null;
let polling = false;
let alive = true;

const formatMoney = (v) =>
  Number(v || 0).toLocaleString("ru-RU", { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + " сом";

const amountError = computed(() => {
  const value = Number(amount.value);
  if (!value || value <= 0) return "Введите сумму больше 0";
  if (Math.round(value * 100) > Math.round(remaining.value * 100)) {
    return `Не больше остатка: ${formatMoney(remaining.value)}`;
  }
  return "";
});

const timeLeft = computed(() => {
  const s = Math.max(secondsLeft.value, 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
});

// Ссылка на страницу оплаты GoPay — свой экран телефоном не отсканировать
const checkoutUrl = computed(() => {
  const url = qr.value?.checkout_url;
  return typeof url === "string" && url.startsWith("https://") ? url : "";
});

const stopTimers = () => {
  clearInterval(pollTimer);
  clearInterval(countdownTimer);
  pollTimer = null;
  countdownTimer = null;
};

const resetQr = () => {
  stopTimers();
  qr.value = null;
  qrImage.value = "";
  expired.value = false;
  cancelFailed.value = false;
};

const errorText = (e, fallback) =>
  e?.status === 429 ? "Слишком много попыток. Подождите минуту." : apiErrorMessage(e, fallback);

// true — оплата подтверждена или QR закрыт, ждать больше нечего
const applyStatus = (state) => {
  if (!alive || !qr.value || state?.id !== qr.value.id) return false;
  if (state.status === "completed") {
    stopTimers();
    qr.value = null;
    emit("paid", state);
    return true;
  }
  if (state.status === "failed") {
    resetQr();
    error.value = "QR закрыт без оплаты. Можно получить новый.";
    return true;
  }
  return false;
};

const poll = async () => {
  if (!qr.value || polling) return;
  polling = true;
  try {
    applyStatus(await api.apiFetch(`/my-debts/qr/${qr.value.id}`));
  } catch (e) {
    // сеть моргнула — спросим на следующем тике
  } finally {
    polling = false;
  }
};

// Спросить банк напрямую: уведомление об оплате может задерживаться
const checkPayment = async ({ silent = false } = {}) => {
  if (!qr.value) return;
  if (!silent) {
    busy.value = true;
    error.value = "";
    notice.value = "";
  }
  try {
    const state = await api.apiFetch(`/my-debts/qr/${qr.value.id}/check`, { method: "POST" });
    if (!applyStatus(state) && !silent) {
      notice.value = "Оплата пока не подтверждена. Если вы уже оплатили, подождите немного.";
    }
  } catch (e) {
    if (!silent) error.value = errorText(e, "Не удалось проверить оплату");
  } finally {
    if (!silent) busy.value = false;
  }
};

const startTimers = () => {
  stopTimers();
  const expiresAt = qr.value.expires_at ? new Date(qr.value.expires_at).getTime() : 0;
  if (expiresAt) {
    const tick = () => {
      secondsLeft.value = Math.ceil((expiresAt - Date.now()) / 1000);
      if (secondsLeft.value <= 0) {
        stopTimers();
        expired.value = true;
        // Могли оплатить в последнюю секунду
        checkPayment({ silent: true });
      }
    };
    tick();
    if (expired.value) return;
    countdownTimer = setInterval(tick, 1000);
  } else {
    secondsLeft.value = 0;
  }
  pollTimer = setInterval(poll, POLL_MS);
};

const createQr = async () => {
  if (amountError.value || busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    const created = await api.apiFetch(isAll.value ? "/my-debts/qr" : `/my-debts/${props.debt.id}/qr`, {
      method: "POST",
      body: { amount: Number(amount.value) },
    });
    const QRCode = (await import("qrcode")).default;
    const image = created.qr_value
      ? await QRCode.toDataURL(created.qr_value, { width: 260, margin: 1 })
      : "";
    if (!alive) return;
    resetQr();
    qr.value = created;
    qrImage.value = image;
    startTimers();
  } catch (e) {
    if (!alive) return;
    // Прежний QR уже оплачен — закрываемся, профиль покажет новый остаток
    if (e?.status === 409) {
      useUiStore().addToast(errorText(e, "Остаток долга изменился"), "info", 6000);
      emit("close");
      return;
    }
    error.value = errorText(e, "Не удалось создать QR для оплаты");
  } finally {
    busy.value = false;
  }
};

const cancelQr = async () => {
  if (!qr.value || busy.value) return false;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    const state = await api.apiFetch(`/my-debts/qr/${qr.value.id}/cancel`, { method: "POST" });
    // Банк мог принять оплату перед самой отменой — тогда она зачтена
    if (state.status === "completed") {
      applyStatus(state);
      return false;
    }
    resetQr();
    return true;
  } catch (e) {
    cancelFailed.value = true;
    error.value = errorText(e, "Не удалось отменить QR");
    return false;
  } finally {
    busy.value = false;
  }
};

const close = async () => {
  if (busy.value) return;
  if (!qr.value || expired.value || cancelFailed.value) {
    emit("close");
    return;
  }
  if (await cancelQr()) emit("close");
};

// Покупатель вернулся из приложения банка — сразу проверяем оплату
const onVisibility = () => {
  if (document.visibilityState === "visible" && qr.value) checkPayment({ silent: true });
};

const dialogEl = ref(null);
onMounted(() => {
  document.addEventListener("visibilitychange", onVisibility);
  // Фокус в окно: Esc и Tab работают сразу, скринридер читает заголовок
  dialogEl.value?.focus();
});

// Уход со страницы QR не отменяет: покупатель мог сохранить его и платить в
// приложении банка; оплату сервер зачтёт и без открытого окна
onUnmounted(() => {
  alive = false;
  stopTimers();
  document.removeEventListener("visibilitychange", onVisibility);
});
</script>

<template>
  <div
    ref="dialogEl"
    class="modal d-block"
    tabindex="-1"
    @keydown.esc="close"
    role="dialog"
    aria-modal="true"
    aria-labelledby="debt-qr-title"
    style="background: rgba(0, 0, 0, 0.5)"
  >
    <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
      <div class="modal-content border-0 rounded-4">
        <div class="modal-header border-0 pb-0">
          <div>
            <h5 id="debt-qr-title" class="modal-title fw-bold">Погашение долга</h5>
            <div class="small text-muted">{{ orderLabel }}</div>
          </div>
          <button type="button" class="btn-close" aria-label="Закрыть" :disabled="busy" @click="close"></button>
        </div>

        <div class="modal-body">
          <!-- Шаг 1: сумма -->
          <form v-if="!qr" id="debt-qr-form" novalidate @submit.prevent="createQr">
            <div class="d-flex justify-content-between mb-3">
              <span class="text-muted">{{ isAll ? "Ваш долг" : "Остаток долга" }}</span>
              <span class="fw-bold text-danger">{{ formatMoney(remaining) }}</span>
            </div>
            <label class="form-label" for="debt-qr-amount">Сумма оплаты, сом</label>
            <div class="input-group">
              <input
                id="debt-qr-amount"
                v-model="amount"
                type="number"
                inputmode="decimal"
                step="0.01"
                min="0.01"
                :max="remaining"
                class="form-control form-control-lg"
                :class="{ 'is-invalid': amountError }"
              />
              <button type="button" class="btn btn-outline-secondary" @click="amount = remaining">
                Вся сумма
              </button>
            </div>
            <div v-if="amountError" class="text-danger small mt-1">{{ amountError }}</div>
            <div v-else class="form-text">
              Можно оплатить весь долг или часть.
              <template v-if="isAll">Сумма сама спишется с самых старых заказов.</template>
            </div>
          </form>

          <!-- Шаг 2: QR и ожидание банка -->
          <div v-else class="text-center">
            <div class="fs-3 fw-bold">{{ formatMoney(qr.amount) }}</div>

            <template v-if="!expired">
              <img
                v-if="qrImage"
                :src="qrImage"
                alt="QR-код для оплаты долга"
                class="debt-qr-image my-2"
              />
              <div v-if="qr.expires_at" class="small text-muted">
                QR действует ещё <b>{{ timeLeft }}</b>
              </div>
              <div class="d-flex align-items-center justify-content-center gap-2 mt-2">
                <span class="spinner-border spinner-border-sm text-primary" role="status"></span>
                <span class="small">Ждём подтверждение банка…</span>
              </div>
              <p class="small text-muted mt-3 mb-0">
                Отсканируйте QR приложением банка. Платите с этого же телефона? Сделайте снимок экрана
                и откройте его в приложении банка<template v-if="checkoutUrl"> или перейдите на страницу оплаты</template>.
              </p>
              <a
                v-if="checkoutUrl"
                :href="checkoutUrl"
                target="_blank"
                rel="noopener"
                class="btn btn-outline-primary w-100 mt-3"
              >
                <i class="bi bi-box-arrow-up-right me-1"></i> Открыть страницу оплаты
              </a>
            </template>

            <div v-else class="alert alert-warning mt-3 mb-0">
              Время действия QR истекло. Если вы уже оплатили, нажмите «Проверить оплату».
            </div>
          </div>

          <div v-if="notice" class="alert alert-info small mt-3 mb-0" role="status">{{ notice }}</div>
          <div v-if="error" class="alert alert-danger small mt-3 mb-0" role="alert">{{ error }}</div>
        </div>

        <div class="modal-footer border-0 pt-0 flex-column align-items-stretch gap-2">
          <template v-if="!qr">
            <button
              type="submit"
              form="debt-qr-form"
              class="btn btn-primary btn-lg m-0"
              :disabled="busy || !!amountError"
            >
              <span v-if="busy" class="spinner-border spinner-border-sm me-1"></span>
              <i v-else class="bi bi-qr-code me-1"></i>
              Получить QR
            </button>
            <button type="button" class="btn btn-light m-0" :disabled="busy" @click="close">Закрыть</button>
          </template>
          <template v-else>
            <button type="button" class="btn btn-primary m-0" :disabled="busy" @click="checkPayment()">
              <span v-if="busy" class="spinner-border spinner-border-sm me-1"></span>
              Проверить оплату
            </button>
            <button v-if="expired" type="button" class="btn btn-outline-primary m-0" :disabled="busy" @click="resetQr">
              Получить новый QR
            </button>
            <button type="button" class="btn btn-light m-0" :disabled="busy" @click="close">
              {{ expired || cancelFailed ? "Закрыть" : "Отменить оплату" }}
            </button>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.debt-qr-image {
  width: min(260px, 100%);
  height: auto;
}
</style>
