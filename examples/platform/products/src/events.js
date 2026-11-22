// Publishes product changes for Pricing (and anyone else) to follow.
import amqp from "amqplib";

const BROKER_URL = process.env.BROKER_URL ?? "amqp://broker";
let channel = null;

export async function productChanged(product) {
  channel ??= await (await amqp.connect(BROKER_URL)).createChannel();
  await channel.assertExchange("products.changed", "fanout");
  channel.publish("products.changed", "", Buffer.from(JSON.stringify(product)));
}
