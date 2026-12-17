import type { CapacitorConfig } from "@capacitor/cli";

// Интерфейс упакован ВНУТРЬ приложения (webDir) — без server.url. Раньше
// приложение просто открывало сайт kurulush-store.fly.dev во встроенном
// браузере: без интернета белый экран, а App Store/Google Play отклоняют
// такие «обёртки сайта». По сети теперь ходят только запросы к API.
//
// Режимы задаёт scripts/build-mobile.mjs через переменную CAP_MODE:
//   lan  — тест с телефона в той же Wi-Fi сети, что и компьютер с бэкендом.
//          Бэкенд по http, поэтому страница тоже http://localhost и
//          разрешён незашифрованный трафик. ТОЛЬКО для отладки.
//   prod — сборка для магазинов: https://localhost, только HTTPS-API.
const isLan = process.env.CAP_MODE === "lan";

// Адрес API, с которым собрано приложение (задаёт scripts/build-mobile.mjs):
// оттуда же приходят обновления. В lan-сборке и при ручном `cap sync` его нет,
// и обновления выключены — иначе отладочную версию заменил бы выпуск с сервера.
const apiBase = isLan ? "" : process.env.CAP_API_BASE || "";

const config: CapacitorConfig = {
  appId: "kg.kurulush.store",
  appName: "Kurulush Store",
  webDir: ".output/public",
  server: {
    androidScheme: isLan ? "http" : "https",
    cleartext: isLan,
  },
  android: {
    // http-запросы к API со страницы https — только в lan-режиме
    allowMixedContent: isLan,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 0,
      launchAutoHide: false, // скрываем сами, когда интерфейс готов (plugins/native.client.ts)
      backgroundColor: "#0f172a",
      showSpinner: false,
    },
    // Показывать системное уведомление и когда приложение открыто (по
    // умолчанию плагин в этом случае только шлёт событие в JS)
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
    // Обновление интерфейса без установки APK (plugins/app-update.client.ts,
    // сервер — MobileUpdateController). statsUrl и channelUrl пустые: иначе
    // плагин шлёт сведения о телефоне на серверы своего разработчика.
    CapacitorUpdater: {
      autoUpdate: apiBase ? "atBackground" : "off",
      updateUrl: apiBase ? `${apiBase}/mobile/update` : "",
      statsUrl: "",
      channelUrl: "",
      // Новая версия не запустилась за это время — телефон сам вернёт прежнюю.
      // С запасом: слабые телефоны открывают приложение дольше 10 секунд
      appReadyTimeout: 30000,
    },
    // Обновление самого APK: качать можно только с нашего сервера
    ApkUpdater: {
      allowedPrefix: apiBase ? `${apiBase.replace(/\/api$/, "")}/app-updates/` : "",
    },
    StatusBar: {
      backgroundColor: "#0f172a",
      style: "DARK",
      overlaysWebView: false,
    },
  },
};

export default config;
