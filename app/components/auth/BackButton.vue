<script setup lang="ts">
// Кнопка «Назад» в левом верхнем углу страниц входа (тёмный фон).
// Без обработчика @back: на предыдущую страницу (см. useLeavePage).
// onBack объявлен как prop, чтобы знать, передан ли @back
const props = defineProps<{
  label?: string;
  fallback?: string;
  onBack?: () => void;
}>();
const leavePage = useLeavePage();

const goBack = () => {
  if (props.onBack) props.onBack();
  else leavePage(props.fallback || "/");
};

defineExpose({ goBack });
</script>

<template>
  <button type="button" class="auth-back" :aria-label="label || 'Назад'" @click="goBack">
    <i class="bi bi-arrow-left" aria-hidden="true"></i>
    <span>{{ label || "Назад" }}</span>
  </button>
</template>

<style scoped>
.auth-back {
  position: absolute;
  top: 1rem;
  left: 1rem;
  z-index: 20;
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 44px;
  padding: 0 1rem 0 0.85rem;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: rgba(255, 255, 255, 0.85);
  font-size: 0.95rem;
  font-weight: 600;
  transition: background 0.2s, color 0.2s, border-color 0.2s;
}
.auth-back i {
  font-size: 1.1rem;
  transition: transform 0.2s;
}
.auth-back:hover {
  background: rgba(255, 255, 255, 0.12);
  border-color: rgba(255, 255, 255, 0.22);
  color: #fff;
}
.auth-back:hover i {
  transform: translateX(-3px);
}
.auth-back:focus-visible {
  outline: 2px solid #60a5fa;
  outline-offset: 2px;
}
@media (min-width: 768px) {
  .auth-back {
    top: 1.5rem;
    left: 1.5rem;
  }
}
</style>
