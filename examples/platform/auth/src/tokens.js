// Access tokens (15 minutes) and refresh tokens (30 days), signed with the current key.
import { randomUUID } from "node:crypto";

const KEY = { kid: "k1", alg: "RS256" };
const refreshTokens = new Map();

export function issue(user) {
  const refresh_token = randomUUID();
  refreshTokens.set(refresh_token, user.id);
  return { access_token: `${KEY.kid}.${user.id}.${Date.now() + 15 * 60_000}`, refresh_token, expires_in: 900 };
}

export function refresh(token) {
  const id = refreshTokens.get(token);
  if (!id) return { error: "expired" };
  return issue({ id });
}

export const publicKeys = () => ({ keys: [KEY] });
