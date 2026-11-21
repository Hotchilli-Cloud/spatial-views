import amqp from "amqplib";

let channel;

async function open() {
  if (!channel) {
    const conn = await amqp.connect(process.env.AMQP_URL ?? "amqp://localhost");
    channel = await conn.createChannel();
    await channel.assertQueue("worker.orders", { durable: true });
  }
  return channel;
}

export async function orderCreated(order) {
  const ch = await open();
  ch.sendToQueue("worker.orders", Buffer.from(JSON.stringify(order)), { persistent: true });
}
