// Печать чека после оплаты — настройка этого компьютера (окно «Принтер»).
// По умолчанию чек печатается сразу, без вопроса.
export const getReceiptPrefs = () => ({
  print: localStorage.getItem("receipt_print_on_pay") !== "0",
  ask: localStorage.getItem("receipt_ask_before_print") === "1",
});

export const saveReceiptPrefs = (prefs: { print: boolean; ask: boolean }) => {
  localStorage.setItem("receipt_print_on_pay", prefs.print ? "1" : "0");
  localStorage.setItem("receipt_ask_before_print", prefs.ask ? "1" : "0");
};
