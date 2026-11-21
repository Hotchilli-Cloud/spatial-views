# Shop architecture

## Request path

```mermaid
flowchart LR
  web[Web App] -->|https| gw(API Gateway)
  gw --> auth[Auth Service]
  gw --> catalog[Catalog]
  gw --> orders[Orders]
  orders -->|charge| payments[Payments]
  auth --> db[(Database)]
  orders --> db
```

## Notes
- The gateway is the only public service.
- Payments calls the provider with the order id as the idempotency key.
