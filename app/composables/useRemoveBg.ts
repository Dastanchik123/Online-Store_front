// «Удалить фон» у фото товара: бэкенд вырезает фон (локальная служба rembg) и
// отдаёт webp на белом фоне. Здесь результат превращается в File, который
// форма товара подставляет вместо старого фото — на диск оно попадёт только
// обычным «Сохранить», до тех пор оригинал можно вернуть.
export const useRemoveBg = () => {
  const api = useApi();

  // source: File (новое фото в форме) или строка-путь сохранённого фото ("products/...")
  const removeBackground = async (source: File | Blob | string): Promise<{ file: File; preview: string }> => {
    const fd = new FormData();
    if (typeof source === "string") {
      fd.append("path", source);
    } else {
      fd.append("image", source, (source as File).name || "photo.jpg");
    }
    const res: any = await api.apiFetch("/products/remove-background", {
      method: "POST",
      body: fd,
      headers: { "Content-Type": undefined } as any,
    });
    const blob = await (await fetch(res.image)).blob();
    return {
      file: new File([blob], `white-${Date.now()}.webp`, { type: "image/webp" }),
      preview: res.image,
    };
  };

  return { removeBackground };
};
