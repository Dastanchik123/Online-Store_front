<script setup lang="ts">
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { ApkUpdater, isApkUpdateSupported } from "~/utils/apkUpdater";

// «Новая версия» — новый APK. Бывает редко: обычные
// изменения приходят сами (plugins/app-update.client.ts). Установку Android
// разрешает только с подтверждением пользователя, поэтому здесь кнопка.
interface ApkRelease {
  version: string;
  url: string;
  sha256: string;
  size: number;
}

const CHECK_EVERY_MS = 60 * 60 * 1000;

const config = useRuntimeConfig();
const route = useRoute();
const release = ref<ApkRelease | null>(null);
const dismissed = ref(false);
const downloading = ref(false);
const percent = ref(0);
const error = ref("");

// Не посреди чека: касса и самообслуживание увидят на другой странице
const hiddenHere = computed(() => /^\/(self-service|cashier)(\/|$)/.test(route.path));

let checkedAt = 0;
let listeners: PluginListenerHandle[] = [];

const check = async () => {
  if (downloading.value || Date.now() - checkedAt < CHECK_EVERY_MS) return;
  checkedAt = Date.now();
  try {
    const { App } = await import("@capacitor/app");
    const { build } = await App.getInfo();
    const res = await $fetch<{ apk: ApkRelease | null }>(`${config.public.apiBase}/mobile/apk`, {
      query: { version_code: build },
    });
    release.value = res.apk;
  } catch (e) {
    checkedAt = 0; // нет сети — проверим при следующем открытии
    console.warn("Обновление: не удалось проверить APK", e);
  }
};

const install = async () => {
  if (!release.value) return;
  downloading.value = true;
  percent.value = 0;
  error.value = "";
  try {
    await ApkUpdater.downloadAndInstall({ url: release.value.url, sha256: release.value.sha256 });
  } catch (e) {
    console.warn("Обновление: APK не установлен", e);
    error.value = "Не скачалось, попробуйте ещё раз";
  } finally {
    downloading.value = false;
  }
};

onMounted(async () => {
  if (!Capacitor.isNativePlatform()) return;
  try {
    if (!(await isApkUpdateSupported())) return;
    const { App } = await import("@capacitor/app");
    listeners = [
      await ApkUpdater.addListener("progress", (e) => (percent.value = e.percent)),
      await App.addListener("appStateChange", ({ isActive }) => {
        if (isActive) check();
      }),
    ];
    await check();
  } catch (e) {
    console.warn("Обновление: проверка APK недоступна", e);
  }
});

onBeforeUnmount(() => listeners.forEach((l) => l.remove()));
</script>

<template>
  <Transition name="pwa-slide">
    <div v-if="release && !dismissed && !hiddenHere" class="pwa-toast" role="status" aria-live="polite">
      <i class="bi bi-phone pwa-toast-icon" aria-hidden="true"></i>
      <div class="pwa-toast-text">
        <strong>Новая версия</strong>
        <span v-if="downloading">Скачивается… {{ percent }}%</span>
        <span v-else-if="error">{{ error }}</span>
        <span v-else>Приложение, {{ Math.ceil(release.size / 1048576) }} МБ</span>
      </div>
      <button type="button" class="pwa-btn-primary" :disabled="downloading" @click="install">
        Обновить
      </button>
      <button
        v-if="!downloading"
        type="button"
        class="pwa-btn-close"
        aria-label="Позже"
        @click="dismissed = true"
      >
        <i class="bi bi-x-lg" aria-hidden="true"></i>
      </button>
    </div>
  </Transition>
</template>
