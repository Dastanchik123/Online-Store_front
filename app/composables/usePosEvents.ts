// Журнал действий на кассе (убрали позицию, очистили чек, отложили...).
// Работает молча: кассир ничего не видит, а сбой записи не мешает кассе.
// События копятся в localStorage и уходят на сервер, когда есть связь;
// читать журнал может только администратор.

export type PosEventType =
  | "line_removed"
  | "quantity_reduced"
  | "cart_cleared"
  | "qr_cancelled"
  | "receipt_held"
  | "receipt_restored"
  | "held_deleted";

export interface PosEventItem {
  name: string;
  sku: string;
  quantity: number;
  price: number;
  // Количество до уменьшения
  from?: number;
}

const QUEUE_KEY = "pos_event_queue";
const QUEUE_LIMIT = 2000;
const BATCH_SIZE = 50;
const RETRY_MS = 30_000;

let isSending = false;

export const usePosEvents = () => {
  const apiBase = useRuntimeConfig().public.apiBase as string;
  const authStore = useAuthStore();
  let timer: ReturnType<typeof setInterval> | null = null;

  const read = (): any[] => {
    try {
      const list = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };

  const write = (list: any[]) => {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(list.slice(-QUEUE_LIMIT)));
    } catch {}
  };

  // Напрямую через $fetch, а не useApi: тот показывает баннер «нет связи» и
  // разлогинивает на 401, а запись журнала не должна быть заметна
  const flush = async () => {
    if (isSending) return;
    const batch = read().slice(0, BATCH_SIZE);
    const token = localStorage.getItem("auth_token");
    if (batch.length === 0 || !token) return;

    isSending = true;
    let sent = 0;
    try {
      const res: any = await $fetch(`${apiBase}/pos/events`, {
        method: "POST",
        body: { events: batch },
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        retry: 0,
        timeout: 10_000,
      });
      const accepted = new Set<string>(res?.accepted || []);
      sent = accepted.size;
      // Очередь читаем заново: пока шёл запрос, могли добавиться события
      write(read().filter((event) => !accepted.has(event.uuid)));
    } catch {
      // Нет связи или сервер ещё не обновлён — повторим позже
    } finally {
      isSending = false;
    }
    if (sent > 0 && read().length > 0) await flush();
  };

  const record = (
    type: PosEventType,
    data: {
      items: PosEventItem[];
      amount: number;
      receiptUid?: string | null;
      receiptNumber?: number | null;
    },
  ) => {
    try {
      write([
        ...read(),
        {
          uuid: crypto.randomUUID(),
          type,
          register: "web",
          actor_id: authStore.user?.id ?? null,
          occurred_at: new Date().toISOString(),
          amount: Math.max(Math.round(data.amount * 100) / 100, 0),
          items: data.items,
          receipt_uid: data.receiptUid || null,
          receipt_number: data.receiptNumber ?? null,
        },
      ]);
      void flush();
    } catch {}
  };

  const start = () => {
    stop();
    void flush();
    timer = setInterval(() => void flush(), RETRY_MS);
  };

  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };

  return { record, flush, start, stop };
};
