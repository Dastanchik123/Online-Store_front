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

/**
 * Отдать готовый файл пользователю: в приложении — через плагин, в браузере —
 * обычным скачиванием. Любой экспорт сохранять только этой функцией: saveAs,
 * pdfMake.download() и <a download> в приложении молча ничего не делают.
 */
export const downloadBlob = async (blob: Blob, fileName: string) => {
  if (isNativeFileSaveSupported()) {
    const { saved } = await saveFileNatively(blob, fileName);
    if (saved) useUiStore().addToast("Файл сохранён в «Загрузки»", "success");
    return;
  }
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", fileName);
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Не сразу: мобильный браузер начинает читать blob уже после клика
  setTimeout(() => window.URL.revokeObjectURL(url), 40_000);
};
