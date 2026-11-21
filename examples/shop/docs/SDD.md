# SDD: Shop system design

## Parts
| Part | Repo | What it does |
|---|---|---|
| Web | `web` | Server-rendered pages. Calls the API over HTTP (`API_URL`). |
| API | `api` | Products and orders over HTTP, open to web only (`WEB_URL`). Writes orders to Postgres and publishes `worker.orders`. |
| Worker | `worker` | Consumes `worker.orders`: reserves stock, confirms the order, sends the email. |
| Postgres | - | Tables `products` and `orders`. |
| RabbitMQ | - | The queue between the API and the worker. |
| Mail service | - | Sends email over HTTP (`MAIL_URL`). |

## API
| Method | Path | Returns |
|---|---|---|
| GET | `/health` | `{ ok: true }` |
| GET | `/products` | All products: id, name, price |
| GET | `/products/:id` | One product, with stock |
| POST | `/orders` | `201 { id, status: "placed" }`, then publishes `worker.orders` |
| GET | `/orders/:id` | The order's status: `placed` or `confirmed` |

## Queues
| Queue | Publisher | Consumer | Body |
|---|---|---|---|
| `worker.orders` | api | worker | `{ id, productId, quantity, email }` |

## Data
- `products (id, name, price, stock)`
- `orders (id, product_id, quantity, email, status)`

## Checkout flow
1. Web `POST /orders` to the API.
2. The API inserts the order (`placed`) and publishes `worker.orders`.
3. The worker reserves the stock, sets the order to `confirmed` and emails the buyer.
4. Web shows the order page, which calls `GET /orders/:id`.

## Work split
- Engineer A: web and api.
- Engineer B: worker and the queue.
