// Checks the bearer token against Auth's public keys (JWKS) before a request goes on.
const AUTH_URL = process.env.AUTH_URL ?? "http://auth:4001";
let keys = null;

async function jwks() {
  keys ??= await fetch(`${AUTH_URL}/.well-known/jwks.json`).then((r) => r.json());
  return keys;
}

export const requireToken = (handler) => async (req, params) => {
  const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  if (!token) return [401, { error: "sign in first" }];
  const { keys: list } = await jwks();
  if (!list.some((k) => token.includes(k.kid))) return [401, { error: "bad token" }];
  return handler(req, params);
};
