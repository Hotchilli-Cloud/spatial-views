import amqp from "amqplib";

let channel;

async function open() {
  if (!channel) {
    const conn = await amqp.connect(process.env.AMQP_URL ?? "amqp://localhost");
    channel = await conn.createChannel();
    await channel.assertQueue("order.created", { durable: true });
  }
  return channel;
}

export async function orderCreated(order) {
  const ch = await open();
  ch.sendToQueue("order.created", Buffer.from(JSON.stringify(order)), { persistent: true });
}
