<script setup lang="ts">
import { Capacitor } from "@capacitor/core";

// Полноэкранное «Нет подключения» в мобильном приложении. В браузере хватает
// баннера PwaOfflineIndicator, а в приложении пустые экраны без данных
// выглядят как поломка (и это частая причина отказа при проверке в сторах).
const isNative = Capacitor.isNativePlatform();
const { isOnline } = usePwa();
const checking = ref(false);

const retry = async () => {
  checking.value = true;
  await new Promise((r) => setTimeout(r, 600));
  checking.value = false;
  if (navigator.onLine) window.location.reload();
};
</script>

<template>
  <Transition name="pwa-fade">
    <div v-if="isNative && !isOnline" class="native-offline" role="alert">
      <i class="bi bi-wifi-off native-offline__icon" aria-hidden="true"></i>
      <h2 class="native-offline__title">Нет подключения</h2>
      <p class="native-offline__text">
        Проверьте Wi-Fi или мобильный интернет. Корзина и избранное сохранятся.
      </p>
      <button class="btn btn-primary rounded-pill px-4" :disabled="checking" @click="retry">
        <span v-if="checking" class="spinner-border spinner-border-sm me-2"></span>
        Повторить
      </button>
    </div>
  </Transition>
</template>

<style scoped>
.native-offline {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  padding: 2rem;
  text-align: center;
  background: #fff;
}
.native-offline__icon { font-size: 3.5rem; color: #94a3b8; }
.native-offline__title { font-size: 1.35rem; font-weight: 700; margin: 0; }
.native-offline__text { color: #64748b; max-width: 320px; margin: 0 0 0.5rem; }
</style>
