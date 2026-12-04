<script setup lang="ts">
// Обёртка блока: скелетон при первой загрузке, ошибка с кнопкой «Повторить»,
// «приглушение» старых данных при обновлении.
const props = defineProps<{
  pending: boolean;
  error: string | null;
  hasData: boolean;
  skeleton?: "table" | "chart" | "list";
  rows?: number;
}>();
defineEmits<{ (e: "retry"): void }>();
const n = computed(() => props.rows ?? 5);
</script>

<template>
  <div role="region" :aria-busy="pending">
    <template v-if="!hasData && pending">
      <div v-if="skeleton === 'chart'" class="sr-skel" style="height: 280px" aria-label="Загрузка" />
      <div v-else style="display: grid; gap: 12px" aria-label="Загрузка">
        <div v-for="i in n" :key="i" class="sr-skel" :style="{ height: skeleton === 'list' ? '20px' : '36px' }" />
      </div>
    </template>

    <div v-else-if="!hasData && error" class="sr-state" role="alert">
      <strong>Не удалось загрузить блок</strong>
      {{ error }}
      <div><button type="button" class="sr-btn sr-btn--primary" @click="$emit('retry')">Повторить</button></div>
    </div>

    <template v-else>
      <div v-if="error" class="sr-alert" role="alert">
        {{ error }}
        <button type="button" class="sr-btn sr-btn--sm" style="margin-left: 12px" @click="$emit('retry')">Повторить</button>
      </div>
      <div :class="{ 'sr-dim': pending }"><slot /></div>
    </template>
  </div>
</template>
