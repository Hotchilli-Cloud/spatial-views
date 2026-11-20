// Orders: baskets become orders; payments charges them.
export type OrderState = "pending_payment" | "paid" | "cancelled";
