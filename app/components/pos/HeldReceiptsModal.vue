<script setup>
const props = defineProps({
  show: { type: Boolean, default: false },
  receipts: { type: Array, default: () => [] },
});
const emit = defineEmits(["close", "restore", "remove"]);

const ui = useUiStore();
const selectedIndex = ref(0);

// Сканер «печатает» код и сразу жмёт Enter — быстрее, чем человек. Такой
// Enter не должен возвращать выбранный чек
const SCANNER_GAP_MS = 100;
let lastCharTime = 0;

const subtotal = (receipt) =>
  receipt.cart.reduce((sum, item) => sum + item.price * item.quantity, 0);

// Та же формула, что в кассе: купон и ручная скидка, не ниже нуля
const total = (receipt) => {
  const sum = subtotal(receipt);
  const value = Number(receipt.coupon?.value) || 0;
  const coupon = receipt.coupon
    ? Math.min(receipt.coupon.type === "percent" ? (sum * value) / 100 : value, sum)
    : 0;
  const discount = Math.min(coupon + (Number(receipt.manualDiscount) || 0), sum);
  return Math.round((sum - discount) * 100) / 100;
};

const describe = (receipt) =>
  receipt.cart.map((item) => `${item.name} × ${item.quantity}`).join(", ");

const formatTime = (iso) =>
  new Date(iso).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

const restoreSelected = () => {
  const receipt = props.receipts[selectedIndex.value];
  if (receipt) emit("restore", receipt.number);
};

const requestRemove = (number) => {
  // Фокус не должен остаться на кнопке: Enter нажал бы её ещё раз
  document.activeElement?.blur();
  emit("remove", number);
};

const onKeydown = (e) => {
  // Открыто подтверждение удаления — клавиши не для списка
  if (ui.confirm.isOpen) return;

  if (e.key === "Escape" || e.key === "F7") {
    e.preventDefault();
    emit("close");
  } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    const count = props.receipts.length;
    const delta = e.key === "ArrowUp" ? -1 : 1;
    selectedIndex.value = (selectedIndex.value + delta + count) % count;
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (e.repeat || Date.now() - lastCharTime < SCANNER_GAP_MS) return;
    restoreSelected();
  } else if (e.key === "Delete") {
    e.preventDefault();
    const receipt = props.receipts[selectedIndex.value];
    if (receipt) requestRemove(receipt.number);
  } else if (e.key.length === 1) {
    lastCharTime = Date.now();
  }
};

watch(
  () => props.show,
  (show) => {
    if (show) {
      selectedIndex.value = 0;
      lastCharTime = 0;
      window.addEventListener("keydown", onKeydown);
    } else {
      window.removeEventListener("keydown", onKeydown);
    }
  },
);

watch(
  () => props.receipts.length,
  (count) => {
    if (selectedIndex.value >= count) selectedIndex.value = Math.max(count - 1, 0);
  },
);

onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <template v-if="show">
    <div class="modal-backdrop fade show"></div>
    <div
      class="modal fade show d-block"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      aria-labelledby="heldReceiptsTitle"
      @click.self="emit('close')"
    >
      <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-lg">
        <div class="modal-content border-0 rounded-4 shadow-lg">
          <div class="modal-header border-0 p-4 pb-2">
            <h5 id="heldReceiptsTitle" class="modal-title fw-bold">
              <i class="bi bi-pause-circle me-2 text-primary"></i>Отложенные чеки
            </h5>
            <button type="button" class="btn-close" aria-label="Закрыть" @click="emit('close')"></button>
          </div>
          <div class="modal-body p-4 pt-2">
            <div class="d-flex flex-column gap-2">
              <div
                v-for="(receipt, index) in receipts"
                :key="receipt.number"
                class="held-row rounded-4 border p-3 d-flex align-items-center gap-3"
                :class="{ 'border-primary bg-primary bg-opacity-10': selectedIndex === index }"
                @mouseenter="selectedIndex = index"
                @click="emit('restore', receipt.number)"
              >
                <div class="flex-grow-1 min-w-0">
                  <div class="fw-bold">
                    Чек №{{ receipt.number }}
                    <span class="text-muted fw-normal small ms-2">{{ formatTime(receipt.heldAt) }}</span>
                  </div>
                  <div v-if="receipt.customer" class="small text-primary text-truncate">
                    <i class="bi bi-person me-1"></i>{{ receipt.customer.name }}
                  </div>
                  <div class="small text-muted text-truncate">{{ describe(receipt) }}</div>
                  <div v-if="receipt.pendingSale" class="small text-danger">
                    Оплата не подтверждена сервером — после возврата нажмите «Завершить»
                  </div>
                </div>
                <div class="fs-5 fw-bold text-nowrap">{{ total(receipt).toLocaleString() }} сом</div>
                <button type="button" class="btn btn-primary rounded-pill px-3">Вернуть</button>
                <button
                  type="button"
                  class="btn btn-outline-danger border-0 rounded-circle"
                  :aria-label="`Удалить отложенный чек №${receipt.number}`"
                  title="Удалить"
                  @click.stop="requestRemove(receipt.number)"
                >
                  <i class="bi bi-trash-fill"></i>
                </button>
              </div>
            </div>
          </div>
          <div class="modal-footer border-0 p-4 pt-0 justify-content-between">
            <small class="text-muted">↑ ↓ — выбор · Enter — вернуть · Del — удалить · Esc — закрыть</small>
            <button type="button" class="btn btn-light rounded-pill px-4" @click="emit('close')">
              Закрыть
            </button>
          </div>
        </div>
      </div>
    </div>
  </template>
</template>

<style scoped>
.held-row {
  cursor: pointer;
}
.min-w-0 {
  min-width: 0;
}
</style>
