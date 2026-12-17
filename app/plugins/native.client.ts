import { Capacitor } from "@capacitor/core";
import { runBackHandler } from "~/composables/useBackHandler";

// Поведение нативного приложения (Android/iOS через Capacitor). В браузере и
// Electron плагин ничего не делает.
//  - splash-экран скрываем, когда интерфейс смонтирован (не раньше — иначе
//    мелькает белый экран);
//  - тёмный статус-бар под цвет шапки;
//  - аппаратная кнопка «Назад» Android: сначала закрывает открытое модальное
//    окно, потом идёт назад по истории, на главной — сворачивает приложение
//    (а не закрывает его посреди оформления заказа).
export default defineNuxtPlugin((nuxtApp) => {
  if (!Capacitor.isNativePlatform()) return;

  document.documentElement.classList.add("is-native-app");

  nuxtApp.hook("app:mounted", async () => {
    try {
      const { SplashScreen } = await import("@capacitor/splash-screen");
      await SplashScreen.hide({ fadeOutDuration: 200 });
    } catch (e) {
      console.warn("SplashScreen.hide failed", e);
    }
  });

  (async () => {
    try {
      const { StatusBar, Style } = await import("@capacitor/status-bar");
      await StatusBar.setStyle({ style: Style.Dark });
      if (Capacitor.getPlatform() === "android") {
        await StatusBar.setBackgroundColor({ color: "#0f172a" });
      }
    } catch (e) {
      console.warn("StatusBar setup failed", e);
    }
  })();

  (async () => {
    const { App } = await import("@capacitor/app");
    const router = useRouter();

    App.addListener("backButton", ({ canGoBack }) => {
      // Открытая модалка (Bootstrap или своя с классом .modal.d-block) —
      // кнопка «Назад» закрывает её
      const modalClose = document.querySelector<HTMLElement>(
        ".modal.show .btn-close, .modal.d-block .btn-close, .offcanvas.show .btn-close",
      );
      if (modalClose) {
        modalClose.click();
        return;
      }

      // Страница с шагами (вход: код → номер) обрабатывает «Назад» сама
      if (runBackHandler()) return;

      const path = router.currentRoute.value.path;
      if (canGoBack && path !== "/") {
        router.back();
      } else if (path !== "/") {
        router.replace("/");
      } else {
        App.minimizeApp();
      }
    });
  })();
});
