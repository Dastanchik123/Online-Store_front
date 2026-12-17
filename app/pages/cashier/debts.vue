<script setup lang="ts">
// Долги на кассе: та же страница, что у администратора, но без админского меню.
// Адрес начинается с /cashier, поэтому принятые наличные идут в смену кассира.
import DebtsPage from "~/pages/admin/debts/index.vue";

definePageMeta({
  layout: false,
  middleware: ["cashier", "permission"],
  permission: "debts.view",
});

const { shift, refresh } = usePosShift();
const shiftChecked = ref(false);
const warningClosed = ref(false);

onMounted(async () => {
  try {
    await refresh();
    shiftChecked.value = true;
  } catch (e) {
    console.error(e);
  }
});
</script>

<template>
  <div class="cashier-debts">
    <div v-if="shiftChecked && !shift && !warningClosed" class="shift-warning alert alert-warning shadow mb-0" role="alert">
      <i class="bi bi-exclamation-triangle-fill fs-5"></i>
      <span>Смена не открыта: принятые наличные не попадут в отчёт смены. Сначала откройте смену в «POS Терминале».</span>
      <button type="button" class="btn-close flex-shrink-0" aria-label="Закрыть" @click="warningClosed = true"></button>
    </div>
    <DebtsPage>
      <template #back>
        <NuxtLink to="/cashier" class="btn btn-light rounded-pill px-4 fw-bold">
          <i class="bi bi-arrow-left me-1"></i> На кассу
        </NuxtLink>
      </template>
    </DebtsPage>
  </div>
</template>

<style scoped>
/* Поверх страницы, но под окнами оплаты (у них z-index выше) */
.shift-warning {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 1040;
  width: max-content;
  max-width: calc(100vw - 24px);
  display: flex;
  align-items: center;
  gap: 0.75rem;
}
.cashier-debts {
  min-height: 100vh;
  background: #f5f6f8;
}
</style>
