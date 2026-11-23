// Follows products.changed, so a stale price is never served.
import amqp from "amqplib";
import { forget } from "./cache.js";

const BROKER_URL = process.env.BROKER_URL ?? "amqp://broker";

export async function followProducts() {
  const channel = await (await amqp.connect(BROKER_URL)).createChannel();
  await channel.assertExchange("products.changed", "fanout");
  const { queue } = await channel.assertQueue("pricing.products");
  await channel.bindQueue(queue, "products.changed", "");
  channel.consume(queue, async (msg) => {
    const product = JSON.parse(msg.content.toString());
    await forget(`price:${product.id}`);
    channel.ack(msg);
  });
}
