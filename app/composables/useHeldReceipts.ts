// Отложенные чеки POS: покупатель думает или ушёл за товаром, кассир
// обслуживает следующего. Хранятся только на этой кассе (localStorage) —
// на сервер не уходят и товар на складе не резервируют.

export interface HeldReceiptData {
  cart: any[];
  customer: any | null;
  coupon: any | null;
  manualDiscount: number;
  payment: { cash: number; qr: number; touched: boolean };
  // Продажа отправлялась, но ответ сервера не получен: ключ идемпотентности
  // уходит вместе с чеком, чтобы повтор не провёл вторую продажу
  pendingSale: { key: string; payload: string } | null;
}

export interface HeldReceipt extends HeldReceiptData {
  // Номер, который кассир называет покупателю
  number: number;
  // Неповторимый идентификатор для журнала действий (номера повторяются)
  uid: string;
  heldAt: string;
}

const STORAGE_KEY = "pos_held_receipts";

export const useHeldReceipts = () => {
  const receipts = ref<HeldReceipt[]>([]);

  const read = (): HeldReceipt[] => {
    try {
      const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return Array.isArray(list)
        ? list.filter((r) => Array.isArray(r?.cart) && r.cart.length > 0)
        : [];
    } catch {
      return [];
    }
  };

  // Бросает исключение, если браузер не смог сохранить: тогда вызывающий
  // оставляет чек в кассе, а не теряет его
  const write = (list: HeldReceipt[]) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    receipts.value = read();
  };

  const load = () => {
    receipts.value = read();
  };

  const append = (list: HeldReceipt[], data: HeldReceiptData): HeldReceipt => {
    const receipt: HeldReceipt = {
      ...data,
      number: Math.max(0, ...list.map((r) => r.number)) + 1,
      uid: crypto.randomUUID(),
      heldAt: new Date().toISOString(),
    };
    list.push(receipt);
    return receipt;
  };

  const hold = (data: HeldReceiptData): HeldReceipt => {
    const list = read();
    const receipt = append(list, data);
    write(list);
    return receipt;
  };

  // Забрать чек из списка. Если в кассе уже товар другого покупателя
  // (current), он откладывается той же записью — ничего не теряется
  const take = (number: number, current: HeldReceiptData | null) => {
    const list = read();
    const taken = list.find((r) => r.number === number);
    if (!taken) {
      receipts.value = list;
      return null;
    }
    // Номер новому присваиваем до удаления забираемого, чтобы не совпали
    const held = current ? append(list, current) : null;
    write(list.filter((r) => r.number !== number));
    return { taken, held };
  };

  const remove = (number: number) => {
    write(read().filter((r) => r.number !== number));
  };

  return { receipts, load, hold, take, remove };
};
