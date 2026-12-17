import { Capacitor } from "@capacitor/core";

// Автообновление интерфейса мобильного приложения. Проверяет и скачивает
// новую версию сам плагин (@capgo/capacitor-updater, capacitor.config.ts), а
// здесь решаем, КОГДА её включить: включение перезагружает страницу.
//  - при запуске — пока видна заставка, пользователь ничего не замечает;
//  - при возвращении после долгого перерыва: приложение неделями живёт в
//    памяти и заново не запускается.
// Сам плагин включал бы её при любом сворачивании — то есть когда покупатель
// ушёл в банк оплатить QR или открыл камеру. Это отключает условие "kill".

// Дольше этого перерыва страницу можно перезагрузить
const IDLE_MS = 30 * 60 * 1000;
// Экраны, где работу могли не закончить (чек, оформление, документ, пересчёт)
const WORK_IDLE_MS = 6 * 60 * 60 * 1000;
const WORK_PAGES = /^\/(cashier|self-service|tsd|checkout|admin|purchaser|auth)(\/|$)/;

const TRIED_KEY = "app_update_tried";

export default defineNuxtPlugin({
  name: "app-update",
  // Первым: заменить версию нужно до того, как приложение начало работу
  enforce: "pre",
  async setup(nuxtApp) {
    if (!Capacitor.isPluginAvailable("CapacitorUpdater") || !Capacitor.isNativePlatform()) return;

    const { CapacitorUpdater } = await import("@capgo/capacitor-updater");

    // Интерфейс запустился — версия рабочая. Без этого вызова плагин через
    // appReadyTimeout вернёт прежнюю
    nuxtApp.hook("app:mounted", () => {
      CapacitorUpdater.notifyAppReady().catch((e) => console.warn("Обновление: notifyAppReady", e));
    });

    /** Включить скачанную версию (страница перезагрузится), если она есть. */
    const applyPending = async () => {
      const next = await CapacitorUpdater.getNextBundle();
      if (!next?.id) return "none";
      // Одну версию включаем сами один раз, чтобы не зациклиться на перезагрузках
      if (localStorage.getItem(TRIED_KEY) === next.id) return "tried";
      localStorage.setItem(TRIED_KEY, next.id);
      await CapacitorUpdater.reload();
      return "applied";
    };

    const start = async () => {
      // Уже пробовали, а версия всё ещё ждёт (приложение закрыли в тот самый
      // момент): условие не ставим — плагин включит её сам при сворачивании
      if ((await applyPending()) === "tried") return;
      await CapacitorUpdater.setMultiDelay({ delayConditions: [{ kind: "kill" }] });
    };

    // Сбой обновления не должен мешать приложению открыться
    await Promise.race([
      start().catch((e) => console.warn("Обновление: не удалось включить новую версию", e)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);

    const { App } = await import("@capacitor/app");
    let hiddenAt = 0;
    App.addListener("appStateChange", ({ isActive }) => {
      if (!isActive) {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt ? Date.now() - hiddenAt : 0;
      const limit = WORK_PAGES.test(window.location.pathname) ? WORK_IDLE_MS : IDLE_MS;
      if (away > limit) applyPending().catch((e) => console.warn("Обновление: не удалось включить", e));
    });
  },
});
