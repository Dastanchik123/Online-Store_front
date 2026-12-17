import { defineStore } from "pinia";

// Код применённого купона переживает обновление страницы: раньше он жил
// только в памяти вкладки, и после F5 скидка молча пропадала
const COUPON_KEY = "applied_coupon";

const saveCouponCode = (code: string | null) => {
  if (typeof window === "undefined") return;
  if (code) localStorage.setItem(COUPON_KEY, code);
  else localStorage.removeItem(COUPON_KEY);
};

export const useCartStore = defineStore("cart", {
  state: () => ({
    cart: null as any,
    total: "0.00",
    itemsCount: 0,
    discount: 0,
    appliedCoupon: null as string | null,
  }),

  getters: {
    getCart: (state) => state.cart,
    getTotal: (state) => state.total,
    getItemsCount: (state) => state.itemsCount,
    getItems: (state) => state.cart?.items || [],
    isEmpty: (state) => state.itemsCount === 0,
    getDiscount: (state) => state.discount,
    getAppliedCoupon: (state) => state.appliedCoupon,
    getFinalTotal(state): string {
      const total = parseFloat(state.total);
      if (state.discount > 0) {
        const final = total - state.discount;
        return final > 0 ? final.toFixed(2) : "0.00";
      }
      return state.total;
    },
  },

  actions: {
    setCart(cart: any) {
      this.cart = cart;
    },

    setTotal(total: string | number) {
      this.total = typeof total === "number" ? total.toFixed(2) : total;
    },

    setItemsCount(count: number) {
      this.itemsCount = count;
    },

    setDiscount(discount: number, code: string | null = null) {
      this.discount = discount;
      this.appliedCoupon = code;
      saveCouponCode(code);
    },

    /**
     * Пересчитать скидку по сохранённому купону от текущей суммы корзины
     * (после обновления страницы или смены количества). Сервер всё равно
     * считает скидку сам при оформлении — здесь только показ.
     */
    async refreshCoupon(apiFetch: (url: string, opts?: any) => Promise<any>) {
      const code =
        this.appliedCoupon ||
        (typeof window !== "undefined" ? localStorage.getItem(COUPON_KEY) : null);
      if (!code || this.itemsCount === 0) return;

      try {
        const res = await apiFetch("/coupons/validate", {
          method: "POST",
          body: { code, amount: this.total },
        });
        if (res?.valid) {
          const total = parseFloat(this.total);
          const value = parseFloat(res.value);
          const discount = res.type === "percent" ? (total * value) / 100 : Math.min(value, total);
          this.setDiscount(discount, res.code);
          return;
        }
      } catch (e: any) {
        // Нет связи — купон не трогаем; сервер ответил «недействителен» — снимаем
        const status = e?.status ?? e?.statusCode ?? 0;
        if (!(status >= 400 && status < 500)) return;
      }
      this.setDiscount(0, null);
    },

    clearCart() {
      this.cart = null;
      this.total = "0.00";
      this.itemsCount = 0;
      this.discount = 0;
      this.appliedCoupon = null;
      saveCouponCode(null);
    },
  },
});
