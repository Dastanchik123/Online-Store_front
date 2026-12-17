// Фактическая ширина графика «Рейтинга продаж»: viewBox рисуется в пикселях
// блока, поэтому на телефоне подписи остаются читаемыми, а не уменьшаются.
export const useSrWidth = (el: Ref<HTMLElement | null>) => {
  const width = ref(800);
  let observer: ResizeObserver | null = null;
  watch(el, (node) => {
    observer?.disconnect();
    if (!node || typeof ResizeObserver === "undefined") return;
    observer = new ResizeObserver(([entry]) => {
      const w = Math.round(entry!.contentRect.width);
      if (w > 0) width.value = Math.max(260, w);
    });
    observer.observe(node);
  });
  onBeforeUnmount(() => observer?.disconnect());
  return width;
};
