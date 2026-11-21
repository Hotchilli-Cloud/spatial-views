// Payments: one charge per order (the order id is the idempotency key).
export const idempotencyKey = (orderId: string) => `order-${orderId}`;
