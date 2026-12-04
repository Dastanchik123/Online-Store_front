import { Capacitor } from "@capacitor/core";

// FCM-токен этого устройства (сохраняет plugins/push.client.ts после регистрации)
export const PUSH_TOKEN_KEY = "push_token";

// Снять токен устройства с аккаунта — при выходе, чтобы уведомления о заказах
// прежнего покупателя не приходили на этот телефон. Ошибки не пробрасывает.
export const unregisterPushToken = async (apiFetch: (url: string, opts?: any) => Promise<any>) => {
  if (typeof window === "undefined" || !Capacitor.isNativePlatform()) return;
  const token = localStorage.getItem(PUSH_TOKEN_KEY);
  if (!token) return;
  try {
    await apiFetch("/push/token", { method: "DELETE", body: { token } });
  } catch (e) {
    console.warn("Push: не удалось снять токен", e);
  }
  localStorage.removeItem(PUSH_TOKEN_KEY);
};
