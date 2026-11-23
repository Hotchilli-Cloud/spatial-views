// A token bucket per client address: 60 requests a minute.
const buckets = new Map();
export function allow(req) {
  const key = req.socket.remoteAddress;
  const now = Date.now();
  const b = buckets.get(key) ?? { tokens: 60, at: now };
  b.tokens = Math.min(60, b.tokens + ((now - b.at) / 60000) * 60);
  b.at = now;
  buckets.set(key, b);
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}
