import { useApi } from "./useApi";
import { useReportExport } from "./useReportExport";

export const useAccounting = () => {
  const api = useApi();
  const { runExport } = useReportExport();

  
  const getPurchases = async (params = {}) => {
    return await api.apiFetch("/purchases", { params });
  };

  const createPurchase = async (data: any) => {
    return await api.apiFetch("/purchases", {
      method: "POST",
      body: data,
    });
  };

  const updatePurchase = async (id: number | string, data: any) => {
    return await api.apiFetch(`/purchases/${id}`, {
      method: "PUT",
      body: data,
    });
  };

  const registerSupplierPayment = async (
    purchaseId: number | string,
    data: { amount: number; payment_method?: string }
  ) => {
    return await api.apiFetch(`/purchases/${purchaseId}/pay`, {
      method: "POST",
      body: data,
    });
  };

  const deletePurchase = async (id: number | string) => {
    try {
      return await api.apiFetch(`/purchases/${id}`, {
        method: "DELETE",
      });
    } catch (error) {
      throw error;
    }
  };

  
  const getAdjustments = async (params = {}) => {
    return await api.apiFetch("/inventory/adjustments", { params });
  };

  const createAdjustment = async (data: {
    product_id: number;
    new_quantity: number;
    reason: string;
  }) => {
    return await api.apiFetch("/inventory/adjustments", {
      method: "POST",
      body: data,
    });
  };

  const updateAdjustment = async (id: number | string, data: any) => {
    return await api.apiFetch(`/inventory/adjustments/${id}`, {
      method: "POST",
      body: { ...data, _method: "PUT" },
    });
  };

  const deleteAdjustment = async (id: number | string) => {
    try {
      return await api.apiFetch(`/inventory/adjustments/${id}`, {
        method: "DELETE",
      });
    } catch (error) {
      throw error;
    }
  };

  // Черновик инвентаризации: факт сохраняется по товарам, остатки меняются только в apply
  const getInventoryCount = async () => {
    return await api.apiFetch("/inventory/count");
  };

  const saveInventoryCountItem = async (
    productId: number | string,
    countedQuantity: number | null
  ) => {
    return await api.apiFetch("/inventory/count/items", {
      method: "PUT",
      body: { product_id: productId, counted_quantity: countedQuantity },
    });
  };

  const applyInventoryCount = async (notes: string) => {
    return await api.apiFetch("/inventory/count/apply", {
      method: "POST",
      body: { notes: notes || null },
    });
  };

  // Начальные остатки: количество, цена продажи и закупки одним действием
  const getOpeningBalance = async (params = {}) => {
    return await api.apiFetch("/inventory/opening-balance", { params });
  };

  const saveOpeningBalance = async (
    items: { product_id: number; unit_cost: number; quantity?: number; price?: number }[]
  ) => {
    return await api.apiFetch("/inventory/opening-balance", {
      method: "POST",
      body: { items },
    });
  };

  const getStockDocuments = async (params = {}) => {
    return await api.apiFetch("/stock-documents", { params });
  };

  
  const getDebts = async (params = {}) => {
    return await api.apiFetch("/accounting/debts", { params });
  };

  const payDebt = async (
    id: number | string,
    data: {
      amount: number;
      payment_method?: string;
    }
  ) => {
    return await api.apiFetch(`/accounting/debts/${id}/pay`, {
      method: "POST",
      body: data,
    });
  };

  // Погашение безналом: QR GoPay, в долг записывается после подтверждения банка
  const createDebtQr = async (id: number | string, amount: number) => {
    return await api.apiFetch(`/accounting/debts/${id}/qr`, {
      method: "POST",
      body: { amount },
    });
  };

  const getDebtQrStatus = async (paymentId: number | string, check = false) => {
    return await api.apiFetch(
      `/accounting/debts/qr/${paymentId}${check ? "?check=1" : ""}`,
    );
  };

  const cancelDebtQr = async (paymentId: number | string) => {
    return await api.apiFetch(`/accounting/debts/qr/${paymentId}/cancel`, {
      method: "POST",
    });
  };

  // Страница «Взыскание»: просрочка, журнал контактов, SMS-напоминания
  const getCollectorDebts = async (params: any = {}) => {
    return await api.apiFetch("/collector/debts", { params });
  };

  const getDebtContacts = async (id: number | string) => {
    return await api.apiFetch(`/collector/debts/${id}/contacts`);
  };

  const addDebtContact = async (id: number | string, data: any) => {
    return await api.apiFetch(`/collector/debts/${id}/contacts`, {
      method: "POST",
      body: data,
    });
  };

  const deleteDebtContact = async (id: number | string) => {
    return await api.apiFetch(`/collector/contacts/${id}`, { method: "DELETE" });
  };

  const sendDebtSms = async (id: number | string, text?: string) => {
    return await api.apiFetch(`/collector/debts/${id}/sms`, {
      method: "POST",
      body: text ? { text } : {},
    });
  };

  // idsKind: "debt" — id долгов (закрытые статусы), "client" — id клиентов (все их долги)
  const sendDebtSmsBulk = async (
    ids: number[],
    text?: string,
    idsKind: "debt" | "client" = "debt"
  ) => {
    return await api.apiFetch("/collector/sms-bulk", {
      method: "POST",
      body: {
        ...(idsKind === "client" ? { user_ids: ids } : { debt_ids: ids }),
        ...(text ? { text } : {}),
      },
    });
  };

  // ── Клиенты: одна строка на должника ──
  const getCollectorClients = async (params: any = {}) => {
    return await api.apiFetch("/collector/clients", { params });
  };

  // Наличные одной суммой: идёт на старые долги клиента первыми.
  // idempotencyKey — один на попытку: повтор после обрыва связи не спишет дважды
  const payClientDebts = async (
    clientId: number | string,
    amount: number,
    idempotencyKey?: string
  ) => {
    return await api.apiFetch(`/collector/clients/${clientId}/pay`, {
      method: "POST",
      body: { amount },
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    });
  };

  // QR на общую сумму клиента; статус/отмена — getDebtQrStatus / cancelDebtQr
  const createClientQr = async (clientId: number | string, amount: number) => {
    return await api.apiFetch(`/collector/clients/${clientId}/qr`, {
      method: "POST",
      body: { amount },
    });
  };

  const getClientContacts = async (clientId: number | string) => {
    return await api.apiFetch(`/collector/clients/${clientId}/contacts`);
  };

  const addClientContact = async (clientId: number | string, data: any) => {
    return await api.apiFetch(`/collector/clients/${clientId}/contacts`, {
      method: "POST",
      body: data,
    });
  };

  const sendClientSms = async (clientId: number | string, text?: string) => {
    return await api.apiFetch(`/collector/clients/${clientId}/sms`, {
      method: "POST",
      body: text ? { text } : {},
    });
  };

  // Напоминание уведомлением в приложении клиента: бесплатно, текст можно менять
  const sendDebtPush = async (id: number | string, text?: string) => {
    return await api.apiFetch(`/collector/debts/${id}/push`, {
      method: "POST",
      body: text ? { text } : {},
    });
  };

  // Есть ли у клиента приложение, куда можно отправить уведомление
  const getPushStatus = async (clientId: number | string) => {
    return await api.apiFetch(`/collector/clients/${clientId}/push-status`);
  };

  const sendClientPush = async (clientId: number | string, text?: string) => {
    return await api.apiFetch(`/collector/clients/${clientId}/push`, {
      method: "POST",
      body: text ? { text } : {},
    });
  };

  // Перенос срока оплаты: на все открытые долги клиента или на один (debtId)
  const postponeClientDue = async (
    clientId: number | string,
    data: { due_date: string; debt_id?: number | null; note?: string | null }
  ) => {
    return await api.apiFetch(`/collector/clients/${clientId}/due-date`, {
      method: "POST",
      body: data,
    });
  };

  const downloadCollectorCsv = async (params: any = {}) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        query.append(key, value as string);
      }
    });
    return await api.downloadFile(
      `/collector/export?${query.toString()}`,
      `Collector_${new Date().toISOString().split("T")[0]}.csv`
    );
  };

  // Квитанция об оплате долга: все цифры на момент оплаты считает сервер
  const getDebtReceipt = async (paymentId: number | string) => {
    return await api.apiFetch(`/accounting/debts/payments/${paymentId}/receipt`, { noCache: true });
  };

  const deleteDebtPayment = async (id: number | string) => {
    try {
      return await api.apiFetch(`/accounting/debts/payments/${id}`, {
        method: "DELETE",
      });
    } catch (error) {
      throw error;
    }
  };

  const deleteDebt = async (id: number | string) => {
    try {
      return await api.apiFetch(`/accounting/debts/${id}`, {
        method: "DELETE",
      });
    } catch (error) {
      throw error;
    }
  };

  
  const getAccountingReports = async (params = {}) => {
    return await api.apiFetch("/accounting/reports", { params });
  };

  const getDashboardStats = async (params = {}) => {
    return await api.apiFetch("/analytics/dashboard", { params });
  };


  const getReturns = async (params = {}) => {
    return await api.apiFetch("/returns", { params });
  };

  const getReturnsSummary = async (params = {}) => {
    return await api.apiFetch("/returns/summary", { params });
  };


  const getReturnableItems = async (purchaseId: number | string) => {
    return await api.apiFetch(`/purchases/${purchaseId}/returnable-items`);
  };

  const getSupplierReturns = async (params = {}) => {
    return await api.apiFetch("/supplier-returns", { params });
  };

  const getSupplierReturn = async (id: number | string) => {
    return await api.apiFetch(`/supplier-returns/${id}`);
  };

  const createSupplierReturn = async (data: any) => {
    return await api.apiFetch("/supplier-returns", {
      method: "POST",
      body: data,
    });
  };

  const updateSupplierReturn = async (id: number | string, data: any) => {
    return await api.apiFetch(`/supplier-returns/${id}`, {
      method: "PUT",
      body: data,
    });
  };

  const deleteSupplierReturn = async (id: number | string) => {
    try {
      return await api.apiFetch(`/supplier-returns/${id}`, {
        method: "DELETE",
      });
    } catch (error) {
      throw error;
    }
  };

  const confirmSupplierReturn = async (id: number | string) => {
    return await api.apiFetch(`/supplier-returns/${id}/confirm`, {
      method: "POST",
    });
  };

  const cancelSupplierReturn = async (id: number | string) => {
    return await api.apiFetch(`/supplier-returns/${id}/cancel`, {
      method: "POST",
    });
  };

  
  const getSuppliers = async (params = {}) => {
    return await api.apiFetch("/suppliers", { params });
  };

  const getSupplier = async (id: number | string) => {
    return await api.apiFetch(`/suppliers/${id}`);
  };

  const createSupplier = async (data: any) => {
    return await api.apiFetch("/suppliers", {
      method: "POST",
      body: data,
    });
  };

  const updateSupplier = async (id: number | string, data: any) => {
    return await api.apiFetch(`/suppliers/${id}`, {
      method: "POST",
      body: { ...data, _method: "PUT" },
    });
  };

  const deleteSupplier = async (id: number | string) => {
    try {
      return await api.apiFetch(`/suppliers/${id}`, {
        method: "DELETE",
      });
    } catch (error) {
      throw error;
    }
  };

  const downloadPurchaseInvoice = async (id: number | string) => {
    return await api.downloadFile(
      `/reports/purchase/${id}`,
      `Purchase_Invoice_${id}.pdf`
    );
  };

  const downloadReconciliationReport = async (
    supplierId: number | string,
    params: { date_from?: string; date_to?: string } = {}
  ) => {
    const queryParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value) queryParams.append(key, value);
    });
    const queryString = queryParams.toString();
    const endpoint = `/reports/reconciliation/${supplierId}${
      queryString ? `?${queryString}` : ""
    }`;
    return await api.downloadFile(
      endpoint,
      `Reconciliation_Supplier_${supplierId}.pdf`
    );
  };

  const downloadDebtsReport = async (params: any = {}) => {
    return await runExport(
      "debts_pdf",
      params,
      `Debts_Report_${new Date().toISOString().split("T")[0]}.pdf`
    );
  };

  const downloadDebtsExcel = async (params: any = {}) => {
    const queryParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        if (Array.isArray(value)) {
          value.forEach((v) => queryParams.append(`${key}[]`, v));
        } else {
          queryParams.append(key, value as string);
        }
      }
    });
    return await api.downloadFile(
      `/reports/debts-excel?${queryParams.toString()}`,
      `Debts_Report_${new Date().toISOString().split("T")[0]}.xlsx`
    );
  };

  return {
    getPurchases,
    createPurchase,
    updatePurchase,
    deletePurchase,
    registerSupplierPayment,
    getAdjustments,
    createAdjustment,
    updateAdjustment,
    deleteAdjustment,
    getInventoryCount,
    saveInventoryCountItem,
    applyInventoryCount,
    getStockDocuments,
    getOpeningBalance,
    saveOpeningBalance,
    getDebts,
    getCollectorDebts,
    getDebtContacts,
    addDebtContact,
    deleteDebtContact,
    sendDebtSms,
    sendDebtSmsBulk,
    getCollectorClients,
    payClientDebts,
    createClientQr,
    getClientContacts,
    addClientContact,
    sendClientSms,
    sendDebtPush,
    sendClientPush,
    getPushStatus,
    postponeClientDue,
    downloadCollectorCsv,
    payDebt,
    createDebtQr,
    getDebtQrStatus,
    getDebtReceipt,
    cancelDebtQr,
    deleteDebt,
    deleteDebtPayment,
    getAccountingReports,
    getDashboardStats,
    getSuppliers,
    getSupplier,
    createSupplier,
    updateSupplier,
    deleteSupplier,
    downloadPurchaseInvoice,
    downloadReconciliationReport,
    downloadDebtsReport,
    downloadDebtsExcel,
    getReturns,
    getReturnsSummary,
    getReturnableItems,
    getSupplierReturns,
    getSupplierReturn,
    createSupplierReturn,
    updateSupplierReturn,
    deleteSupplierReturn,
    confirmSupplierReturn,
    cancelSupplierReturn,
  };
};
