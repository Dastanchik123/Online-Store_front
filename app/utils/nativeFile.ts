// Сохранение скачанного файла в Android-приложении: ссылка <a download> на
// blob в WebView ничего не делает, поэтому байты отдаём своему плагину
// (android/.../FileSaverPlugin.java).
import { Capacitor, registerPlugin } from "@capacitor/core";

interface FileSaverPluginIface {
  saveAndOpen(options: { data: string; fileName: string; mimeType: string }): Promise<{ saved: boolean }>;
}

const FileSaver = registerPlugin<FileSaverPluginIface>("FileSaver");

export const isNativeFileSaveSupported = () => Capacitor.getPlatform() === "android";

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** saved = true — файл лежит в «Загрузках» телефона. */
export const saveFileNatively = async (blob: Blob, fileName: string) =>
  FileSaver.saveAndOpen({
    data: await toBase64(blob),
    fileName,
    // тип из заголовка ответа без параметров: "text/csv; charset=utf-8" → "text/csv"
    mimeType: (blob.type.split(";")[0] || "").trim() || "application/octet-stream",
  });
