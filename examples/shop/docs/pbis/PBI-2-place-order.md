# PBI-2: Place an order

As a buyer, I want to order a product with my email address, so it is sent to me.

## Acceptance criteria
- `POST /orders` with productId, quantity and email returns `201` and the order id.
- A missing field returns `400`.
- The order is confirmed and the buyer gets an email (`order.created`, handled by the worker).
