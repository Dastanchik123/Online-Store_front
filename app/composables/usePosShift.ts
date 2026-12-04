// Кассовая смена веб-кассы (сервер: PosShiftController). Смена принадлежит
// денежному ящику: на веб-кассе это сам кассир (вход паролем).
//
// Пока смена открыта, её номер уходит заголовком X-Pos-Shift во всех
// запросах со страниц /cashier* (см. useApi): по нему сервер относит к смене
// продажи и наличные операции (возврат, оплата долга).

// Модульная переменная, а не useState: useApi читает её в момент запроса,
// где контекста Nuxt уже может не быть
export const posShiftHeader: { id: number | null } = { id: null };

export const usePosShift = () => {
  const { apiFetch, getAuthToken, baseURL } = useApi();

  const shift = useState<any | null>("posShift", () => null);
  const suggestedOpeningCash = useState<number | null>("posShiftSuggested", () => null);
  // Окно смены открыто — касса не должна ловить Enter/сканер под ним
  const modalOpen = useState<boolean>("posShiftModalOpen", () => false);

  const setShift = (value: any | null) => {
    shift.value = value;
    posShiftHeader.id = value?.id ?? null;
  };

  const refresh = async () => {
    const res: any = await apiFetch("/pos/shift/current");
    setShift(res?.shift ?? null);
    suggestedOpeningCash.value = res?.suggested_opening_cash ?? null;
    return shift.value;
  };

  const open = async (openingCash: number) => {
    const res: any = await apiFetch("/pos/shift/open", {
      method: "POST",
      body: { opening_cash: openingCash, register: "web" },
    });
    setShift(res.shift);
    return res.shift;
  };

  const close = async (countedCash: number) => {
    const res: any = await apiFetch("/pos/shift/close", {
      method: "POST",
      body: { counted_cash: countedCash },
      headers: { "Idempotency-Key": crypto.randomUUID() },
    });
    setShift(null);
    suggestedOpeningCash.value = res.shift?.counted_cash ?? null;
    return res.shift;
  };

  const cashOperation = async (type: "deposit" | "withdrawal", amount: number, comment?: string) => {
    await apiFetch("/pos/shift/cash-operations", {
      method: "POST",
      body: { type, amount, comment: comment || null },
      headers: { "Idempotency-Key": crypto.randomUUID() },
    });
  };

  // Наличные в ящике по учёту сейчас (из X-отчёта)
  const expectedCash = async (): Promise<number> => {
    const report: any = await apiFetch("/pos/shift/x-report");
    return Number(report?.cash?.expected) || 0;
  };

  // X/Z-отчёт для ленты 80 мм — тот же, что печатает касса Windows
  const reportHtml = async (shiftId: number): Promise<string> => {
    const response = await fetch(`${baseURL}/pos/shifts/${shiftId}/report/html`, {
      headers: { Authorization: `Bearer ${getAuthToken()}`, Accept: "text/html" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  };

  // Сервер ответил «смена закрыта» (закрыли с другого компьютера)
  const isShiftClosedError = (e: any) => e?.data?.code === "shift_closed";
  const forget = () => setShift(null);

  return {
    shift,
    suggestedOpeningCash,
    modalOpen,
    refresh,
    open,
    close,
    cashOperation,
    expectedCash,
    reportHtml,
    isShiftClosedError,
    forget,
  };
};
