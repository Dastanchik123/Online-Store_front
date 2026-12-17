export interface PrintQueueItem {
  id: number | string;
  name: string;
  sku: string;
  price: number;
  sale_price?: number;
  unit?: string;
  qty: number;
}

// Ключ в localStorage этого браузера/устройства. В базу очередь НЕ пишется
const STORAGE_KEY = "print_label_queue_local_v1";

let hydrated = false;
let watcherAttached = false;

const readLocal = (): PrintQueueItem[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

// Очередь товаров для страницы пакетной печати этикеток/ценников
// (/admin/print-labels). Хранится только в localStorage этого устройства:
// переживает перезагрузку страницы, но не уходит на сервер и не видна с других
// касс. Раньше она писалась в БД (ключ настроек print_label_queue) — убрано
// по просьбе владельца: товары для этикеток в базе не сохраняем.
export const usePrintQueue = () => {
  const queue = useState<PrintQueueItem[]>("print_label_queue", () => []);

  if (import.meta.client) {
    if (!hydrated) {
      hydrated = true;
      // Если очередь уже заполнена в памяти (товар только что передали кнопкой
      // «Печать этикетки») — она новее сохранённой
      if (queue.value.length === 0) queue.value = readLocal();
    }
    if (!watcherAttached) {
      watcherAttached = true;
      // Отдельный scope: наблюдатель живёт всё время работы приложения, а не
      // только пока открыта страница, где очередь впервые запросили
      effectScope(true).run(() => {
        watch(
          queue,
          (val) => {
            try {
              if (val.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(val));
              else localStorage.removeItem(STORAGE_KEY);
            } catch {
              /* localStorage недоступен или переполнен — очередь останется только в памяти */
            }
          },
          { deep: true },
        );
      });
    }
  }

  const setQueue = (items: PrintQueueItem[]) => {
    queue.value = items.map((i) => ({ ...i }));
  };

  const clearQueue = () => {
    queue.value = [];
  };

  // Совместимость со страницей печати: очередь уже в памяти, грузить из БД нечего
  const reloadQueue = async () => {};
  const flushQueue = async () => {};

  return { queue, setQueue, clearQueue, reloadQueue, flushQueue };
};
