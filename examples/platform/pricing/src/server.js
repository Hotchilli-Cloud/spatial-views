// Pricing: the price of a product for a customer, and quotes for a basket.
import { createServer } from "node:http";
import { cached } from "./cache.js";
import { followProducts } from "./product-events.js";
import { priceFor, quote } from "./rules.js";

const routes = [];
const route = (method, pattern, handler) => {
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`);
  routes.push({ method, re, handler });
};

route("GET", "/prices/:productId", async ({ productId }) => [200, await cached(`price:${productId}`, () => priceFor(Number(productId)))]);
route("POST", "/quotes", async (_p, body) => [200, await quote(body.items ?? [])]);

createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const path = new URL(req.url, "http://localhost").pathname;
  let [status, body] = [404, { error: "not found" }];
  for (const r of routes) {
    const m = r.method === req.method && r.re.exec(path);
    if (m) {
      [status, body] = await r.handler(m.groups ?? {}, raw ? JSON.parse(raw) : {});
      break;
    }
  }
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}).listen(Number(process.env.PORT ?? 4003));

followProducts();
