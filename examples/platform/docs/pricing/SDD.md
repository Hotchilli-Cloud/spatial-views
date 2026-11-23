# Pricing: SDD

| Part | File | Does |
|---|---|---|
| Price API | `src/server.js` | `GET /prices/:productId`, `POST /quotes` |
| Rules engine | `src/rules.js` | list prices by category, then the first matching discount |
| Price cache | `src/cache.js` | Redis, 5 minutes |
| Product events | `src/product-events.js` | follows `products.changed`; drops that product's cached price |
