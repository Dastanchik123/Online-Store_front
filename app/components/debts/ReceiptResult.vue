<script setup>
// Итог принятой оплаты долга и печать квитанции. Цифры — с сервера, на момент
// оплаты: те же, что на бумаге.
import { getReceiptPrefs } from "~/utils/receiptPrefs";

const props = defineProps({
  paymentId: { type: Number, required: true },
});
const emit = defineEmits(["done"]);

const { getDebtReceipt } = useAccounting();
const { printDebtReceipt } = usePrinter();

const receipt = ref(null);
const error = ref("");
const isPrinting = ref(false);
let printed = false;

const formatPrice = (v) => parseFloat(v || 0).toLocaleString("ru-RU") + " сом";

// Как на квитанции: без разбивки по заказам, только итоги
const totals = computed(() => {
  const sum = (key) => (receipt.value?.lines || []).reduce((acc, l) => acc + (Number(l[key]) || 0), 0);
  const left = Math.round(sum("remaining") * 100) / 100;
  const clientLeft = Number(receipt.value?.client_remaining) || 0;
  return { order: sum("debt_total"), before: sum("paid_before"), left, clientLeft, hasOtherDebt: clientLeft - left > 0.005 };
});

const print = async () => {
  if (!receipt.value || isPrinting.value) return;
  isPrinting.value = true;
  try {
    await printDebtReceipt(props.paymentId, { receipt: receipt.value, copy: printed });
    printed = true;
  } finally {
    isPrinting.value = false;
  }
};

const load = async () => {
  error.value = "";
  try {
    receipt.value = await getDebtReceipt(props.paymentId);
  } catch (e) {
    error.value = apiErrorMessage(e, "Не удалось загрузить квитанцию");
    return;
  }
  // Как с чеком: настройка этого компьютера «печатать сразу без вопроса».
  // Иначе кассир сам нажимает кнопку
  const prefs = getReceiptPrefs();
  if (prefs.print && !prefs.ask) await print();
};

onMounted(load);
</script>

<template>
  <div class="receipt-result rounded-4 p-3 mb-3">
    <div class="d-flex align-items-center gap-2 fw-bold text-success mb-2">
      <i class="bi bi-check-circle-fill fs-5"></i>Оплата принята
    </div>

    <div v-if="error" class="small text-danger mb-2">
      {{ error }}
      <button type="button" class="btn btn-link btn-sm p-0 ms-1" @click="load">Повторить</button>
    </div>
    <div v-else-if="!receipt" class="text-center py-2"><span class="spinner-border spinner-border-sm"></span></div>
    <template v-else>
      <div class="d-flex justify-content-between small text-muted">
        <span>Квитанция № {{ receipt.number }}</span>
        <span>{{ receipt.customer?.name }}</span>
      </div>
      <hr class="my-2" />
      <div class="d-flex justify-content-between">
        <span>Сумма заказа</span>
        <span>{{ formatPrice(totals.order) }}</span>
      </div>
      <div class="d-flex justify-content-between">
        <span>Оплачено ранее</span>
        <span>{{ formatPrice(totals.before) }}</span>
      </div>
      <div class="d-flex justify-content-between">
        <span>Оплачено сейчас</span>
        <span class="fw-bold">{{ formatPrice(receipt.paid_total) }}</span>
      </div>
      <div class="d-flex justify-content-between">
        <span>{{ totals.left > 0 || totals.hasOtherDebt ? "Остаток долга" : "Долг погашен полностью" }}</span>
        <span class="fw-bold" :class="totals.left > 0 ? 'text-danger' : 'text-success'">
          {{ formatPrice(totals.left) }}
        </span>
      </div>
      <div v-if="totals.hasOtherDebt" class="d-flex justify-content-between small text-muted">
        <span>Всего долг клиента</span>
        <span>{{ formatPrice(totals.clientLeft) }}</span>
      </div>
    </template>

    <div class="d-flex gap-2 mt-3">
      <button type="button" class="btn btn-primary rounded-pill px-3" :disabled="!receipt || isPrinting" @click="print">
        <span v-if="isPrinting" class="spinner-border spinner-border-sm me-1"></span>
        <i v-else class="bi bi-printer me-1"></i>Печать квитанции
      </button>
      <button type="button" class="btn btn-light rounded-pill px-3" @click="emit('done')">Готово</button>
    </div>
  </div>
</template>

<style scoped>
.receipt-result {
  background: var(--bs-success-bg-subtle);
}
</style>
