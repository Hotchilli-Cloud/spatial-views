# API gateway: SDD

Node, no framework. Each route forwards to the service that owns it.

| Route | Goes to |
|---|---|
| `POST /auth/login` | Auth `POST /login` |
| `GET /products`, `GET /products/:id` | Products |
| `GET /prices/:productId` | Pricing |
| `POST /quotes` (token needed) | Pricing |

- **Router** (`src/server.js`): the route table.
- **Auth middleware** (`src/auth-middleware.js`): checks the bearer token against Auth's JWKS.
- **Rate limiter** (`src/rate-limit.js`): a token bucket per client address.
- **Proxy** (`src/proxy.js`): forwards the request and returns the answer.
