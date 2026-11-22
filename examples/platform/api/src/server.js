// The API gateway: one front door for the frontend. It checks tokens, limits
// rates, and forwards each request to the service that owns it.
import { createServer } from "node:http";
import { requireToken } from "./auth-middleware.js";
import { forward } from "./proxy.js";
import { allow } from "./rate-limit.js";

const FRONTEND_URL = process.env.FRONTEND_URL ?? "http://frontend:8080";
const AUTH_URL = process.env.AUTH_URL ?? "http://auth:4001";
const PRODUCTS_URL = process.env.PRODUCTS_URL ?? "http://products:4002";
const PRICING_URL = process.env.PRICING_URL ?? "http://pricing:4003";

const routes = [];
const route = (method, pattern, handler) => {
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`);
  routes.push({ method, re, handler });
};

route("GET", "/health", async () => [200, { ok: true }]);
route("POST", "/auth/login", (req) => forward(req, AUTH_URL, "/login"));
route("GET", "/products", (req) => forward(req, PRODUCTS_URL, "/products"));
route("GET", "/products/:id", (req, { id }) => forward(req, PRODUCTS_URL, `/products/${id}`));
route("GET", "/prices/:productId", (req, { productId }) => forward(req, PRICING_URL, `/prices/${productId}`));
route("POST", "/quotes", requireToken((req) => forward(req, PRICING_URL, "/quotes")));

createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  let [status, body] = [404, { error: "not found" }];
  if (!allow(req)) [status, body] = [429, { error: "slow down" }];
  else
    for (const r of routes) {
      const m = r.method === req.method && r.re.exec(path);
      if (m) {
        [status, body] = await r.handler(req, m.groups ?? {});
        break;
      }
    }
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": FRONTEND_URL });
  res.end(JSON.stringify(body));
}).listen(Number(process.env.PORT ?? 3000));
