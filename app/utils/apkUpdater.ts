// Установка нового APK из приложения (android/.../ApkUpdaterPlugin.java).
// Есть только в Android-сборке, которую раздаём сами, не через Google Play.
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

interface ApkUpdaterPluginIface {
  isSupported(): Promise<{ supported: boolean }>;
  downloadAndInstall(options: { url: string; sha256: string }): Promise<void>;
  addListener(event: "progress", cb: (e: { percent: number }) => void): Promise<PluginListenerHandle>;
}

export const ApkUpdater = registerPlugin<ApkUpdaterPluginIface>("ApkUpdater");

export const isApkUpdateSupported = async () =>
  Capacitor.isPluginAvailable("ApkUpdater") && (await ApkUpdater.isSupported()).supported;
