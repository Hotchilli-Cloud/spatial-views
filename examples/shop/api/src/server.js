import { createServer } from "node:http";
import { orderCreated } from "./bus.js";
import { getProduct, insertOrder, listProducts } from "./db.js";

// The shop's pages call this API from the browser too: only web may.
const WEB_URL = process.env.WEB_URL ?? "http://web:8080";

const routes = [];
const route = (method, pattern, handler) => {
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`);
  routes.push({ method, re, handler });
};

route("GET", "/health", async () => [200, { ok: true }]);

route("GET", "/products", async () => [200, await listProducts()]);

route("GET", "/products/:id", async ({ id }) => {
  const p = await getProduct(Number(id));
  return p ? [200, p] : [404, { error: "no such product" }];
});

route("POST", "/orders", async (_params, body) => {
  if (!body.productId || !body.quantity || !body.email) return [400, { error: "productId, quantity and email are needed" }];
  const id = await insertOrder(body);
  await orderCreated({ id, ...body });
  return [201, { id, status: "placed" }];
});

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  let status = 404;
  let body = { error: "not found" };
  try {
    for (const r of routes) {
      const m = r.method === req.method && r.re.exec(path);
      if (m) {
        [status, body] = await r.handler(m.groups ?? {}, await readBody(req));
        break;
      }
    }
  } catch (err) {
    [status, body] = [500, { error: err.message }];
  }
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": WEB_URL });
  res.end(JSON.stringify(body));
}).listen(Number(process.env.PORT ?? 3000));
