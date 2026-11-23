# Products: SDD

| Part | File | Does |
|---|---|---|
| Catalogue API | `src/server.js` | `GET /products`, `GET /products/:id` |
| Search | `src/search.js` | Postgres full-text search |
| Catalogue store | `src/catalog.js` | the `products` table |
| Change events | `src/events.js` | publishes each change on the `products.changed` exchange (fanout) |
