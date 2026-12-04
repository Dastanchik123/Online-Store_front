import { Capacitor } from "@capacitor/core";
import { PUSH_TOKEN_KEY } from "~/utils/pushToken";

// Должен совпадать с FcmClient::CHANNEL_ID на бэкенде и default_notification_channel_id в AndroidManifest
const ORDERS_CHANNEL_ID = "orders_v2";

// Push-уведомления в мобильном приложении (FCM): статус заказа покупателю,
// события со страницы «Уведомления» персоналу.
//  - после входа спрашиваем разрешение и регистрируем устройство,
//    токен уходит на бэкенд (POST /push/token);
//  - нажатие на уведомление открывает заказ (data.url);
//  - при выходе токен снимается (useAuth.logout → unregisterPushToken).
// Работает только в нативном приложении и только когда сборка включила push
// (runtimeConfig.public.pushEnabled — есть google-services.json).
export default defineNuxtPlugin(() => {
  const config = useRuntimeConfig();
  if (!Capacitor.isNativePlatform() || !config.public.pushEnabled) return;

  const authStore = useAuthStore();
  const router = useRouter();
  const api = useApi();
  let listenersReady = false;

  const setupListeners = async () => {
    if (listenersReady) return;
    listenersReady = true;
    const { PushNotifications } = await import("@capacitor/push-notifications");

    await PushNotifications.addListener("registration", async ({ value }) => {
      localStorage.setItem(PUSH_TOKEN_KEY, value);
      try {
        await api.apiFetch("/push/token", {
          method: "POST",
          body: { token: value, platform: Capacitor.getPlatform() === "ios" ? "ios" : "android" },
        });
      } catch (e) {
        console.warn("Push: не удалось сохранить токен", e);
      }
    });

    await PushNotifications.addListener("registrationError", (err) => {
      console.warn("Push: регистрация не удалась", err);
    });

    // Нажатие на уведомление — открыть заказ или «Уведомления» (data.url)
    await PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
      const url = notification?.data?.url;
      if (typeof url === "string" && url.startsWith("/")) router.push(url);
    });

    // Пришло, пока приложение открыто: системное уведомление покажет сам
    // плагин (presentationOptions в capacitor.config.ts), а список заказов
    // на экране обновим
    await PushNotifications.addListener("pushNotificationReceived", (notification) => {
      if (notification?.data?.type === "order_status") {
        window.dispatchEvent(new CustomEvent("push:order-status", { detail: notification.data }));
      }
    });

    if (Capacitor.getPlatform() === "android") {
      // Без параметра sound: плагин понимает его как файл res/raw/<имя>, и
      // "default" давал каналу несуществующий звук. Настройки канала Android
      // запоминает навсегда — поэтому id новый, старый удаляем.
      await PushNotifications.deleteChannel({ id: "orders" }).catch(() => {});
      await PushNotifications.createChannel({
        id: ORDERS_CHANNEL_ID,
        name: "Заказы и уведомления",
        description: "Статус заказов и уведомления магазина",
        importance: 4, // HIGH — всплывающее уведомление со звуком
        visibility: 1,
        vibration: true,
      });
    }
  };

  const register = async () => {
    try {
      // Регистрируется любой вошедший: кому что отправлять, решает сервер
      // (покупателю — его заказы, администратору — «Уведомления»)
      const { PushNotifications } = await import("@capacitor/push-notifications");
      await setupListeners();

      let perm = await PushNotifications.checkPermissions();
      if (perm.receive === "prompt" || perm.receive === "prompt-with-rationale") {
        perm = await PushNotifications.requestPermissions();
      }
      if (perm.receive !== "granted") return;

      await PushNotifications.register();
    } catch (e) {
      console.warn("Push: ошибка инициализации", e);
    }
  };

  // Следим за токеном входа, а не за флагом «вошёл»: смена аккаунта без выхода
  // и повторный вход после истёкшей сессии должны заново привязать устройство,
  // иначе уведомления остаются у прежнего пользователя или не приходят вовсе
  watch(
    () => (authStore.isAuthenticated && authStore.user ? authStore.token : null),
    (token) => {
      if (token) register();
    },
    { immediate: true },
  );
});
