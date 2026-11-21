# PBI-3: Order status

As a buyer, I want to open my order's link and see its status, so I know it is on its way.

## Acceptance criteria
- `GET /orders/:id` returns the order's status: `placed` or `confirmed`.
- The order page in web shows that status.
