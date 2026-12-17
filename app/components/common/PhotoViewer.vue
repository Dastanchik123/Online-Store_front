<script setup>
// Крупный просмотр фото человека: открывается по клику на миниатюру.
// Закрытие — крестик, клик вне фото или Esc.
const props = defineProps({
  show: { type: Boolean, default: false },
  src: { type: String, default: "" },
  caption: { type: String, default: "" },
});
const emit = defineEmits(["close"]);

const onKey = (e) => {
  if (e.key === "Escape") {
    e.stopPropagation();
    emit("close");
  }
};
watch(
  () => props.show,
  (open) => {
    if (open) window.addEventListener("keydown", onKey, true);
    else window.removeEventListener("keydown", onKey, true);
  },
  { immediate: true },
);
onBeforeUnmount(() => window.removeEventListener("keydown", onKey, true));
</script>

<template>
  <Teleport to="body">
    <Transition name="pv-fade">
      <div
        v-if="show && src"
        class="pv-back"
        role="dialog"
        aria-modal="true"
        :aria-label="caption ? `Фото: ${caption}` : 'Фото'"
        @click.self="emit('close')"
      >
        <button type="button" class="pv-close" aria-label="Закрыть" @click="emit('close')">
          <i class="bi bi-x-lg"></i>
        </button>
        <figure class="pv-fig">
          <img :src="src" :alt="caption" class="pv-img" />
          <figcaption v-if="caption" class="pv-cap">{{ caption }}</figcaption>
        </figure>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.pv-back { position: fixed; inset: 0; z-index: 3100; background: rgba(8,12,24,.88); display: flex; align-items: center; justify-content: center; padding: 16px; }
.pv-fig { margin: 0; max-width: min(92vw, 900px); text-align: center; }
.pv-img { max-width: 100%; max-height: 80vh; border-radius: 16px; object-fit: contain; box-shadow: 0 10px 40px rgba(0,0,0,.5); }
.pv-cap { color: #fff; font-weight: 700; margin-top: 12px; }
.pv-close { position: absolute; top: 14px; right: 14px; width: 44px; height: 44px; border-radius: 50%; border: 0; background: rgba(255,255,255,.15); color: #fff; font-size: 1.1rem; }
.pv-close:hover { background: rgba(255,255,255,.3); }
.pv-fade-enter-active, .pv-fade-leave-active { transition: opacity .18s ease; }
.pv-fade-enter-from, .pv-fade-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .pv-fade-enter-active, .pv-fade-leave-active { transition: none; } }
</style>
