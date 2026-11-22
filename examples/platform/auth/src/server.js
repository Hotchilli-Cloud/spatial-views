// Auth: signs users in and issues short-lived access tokens.
import { createServer } from "node:http";
import { findUser, checkPassword } from "./users.js";
import { issue, publicKeys, refresh } from "./tokens.js";

const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

route("POST", "/login", async (body) => {
  const user = await findUser(body.email);
  if (!user || !(await checkPassword(user, body.password))) return [401, { error: "wrong email or password" }];
  return [200, issue(user)];
});
route("POST", "/token/refresh", async (body) => [200, refresh(body.refresh_token)]);
route("GET", "/.well-known/jwks.json", async () => [200, publicKeys()]);

createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const r = routes.find((x) => x.method === req.method && x.pattern === new URL(req.url, "http://localhost").pathname);
  const [status, body] = r ? await r.handler(raw ? JSON.parse(raw) : {}) : [404, { error: "not found" }];
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}).listen(Number(process.env.PORT ?? 4001));
