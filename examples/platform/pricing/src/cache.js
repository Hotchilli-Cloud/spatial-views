// Prices are cached in Redis for 5 minutes, and dropped when a product changes.
import { createClient } from "redis";

const redis = createClient({ url: process.env.REDIS_URL ?? "redis://pricing-cache:6379" });
const ready = redis.connect();

export async function cached(key, make) {
  await ready;
  const hit = await redis.get(key);
  if (hit) return JSON.parse(hit);
  const value = await make();
  await redis.set(key, JSON.stringify(value), { EX: 300 });
  return value;
}

export async function forget(key) {
  await ready;
  await redis.del(key);
}
