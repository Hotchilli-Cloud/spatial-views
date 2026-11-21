import amqp from "amqplib";
import pg from "pg";
import { sendEmail } from "./email.js";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const conn = await amqp.connect(process.env.AMQP_URL ?? "amqp://localhost");
const channel = await conn.createChannel();
await channel.assertQueue("order.created", { durable: true });
await channel.assertQueue("stock.low", { durable: true });

// An order was placed: reserve the stock, confirm it, and tell the buyer.
channel.consume("order.created", async (msg) => {
  const order = JSON.parse(msg.content.toString());
  const { rows } = await pool.query("UPDATE products SET stock = stock - $1 WHERE id = $2 RETURNING stock", [order.quantity, order.productId]);
  await pool.query("UPDATE orders SET status = 'confirmed' WHERE id = $1", [order.id]);
  await sendEmail(order.email, `Order ${order.id} confirmed`);
  if (rows[0] && rows[0].stock < 5) channel.sendToQueue("stock.low", Buffer.from(JSON.stringify({ productId: order.productId })));
  channel.ack(msg);
});

// Stock is running out: tell the shop owner.
channel.consume("stock.low", async (msg) => {
  const { productId } = JSON.parse(msg.content.toString());
  await sendEmail(process.env.OWNER_EMAIL, `Product ${productId} is low on stock`);
  channel.ack(msg);
});
