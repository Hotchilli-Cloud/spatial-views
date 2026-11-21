# shop-api

The shop's HTTP API: products and orders. Node, no framework. Postgres for data, RabbitMQ for events.

```bash
npm install
DATABASE_URL=postgres://localhost/shop AMQP_URL=amqp://localhost npm start
```
