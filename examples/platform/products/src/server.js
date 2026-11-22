// Products: the catalogue. Lists, searches and serves products, and tells
// others when one changes.
import { createServer } from "node:http";
import { getProduct, listProducts } from "./catalog.js";
import { search } from "./search.js";

const routes = [];
const route = (method, pattern, handler) => {
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`);
  routes.push({ method, re, handler });
};

route("GET", "/products", async (_p, url) => [200, url.searchParams.get("q") ? await search(url.searchParams.get("q")) : await listProducts()]);
route("GET", "/products/:id", async ({ id }) => {
  const p = await getProduct(Number(id));
  return p ? [200, p] : [404, { error: "no such product" }];
});

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  let [status, body] = [404, { error: "not found" }];
  for (const r of routes) {
    const m = r.method === req.method && r.re.exec(url.pathname);
    if (m) {
      [status, body] = await r.handler(m.groups ?? {}, url);
      break;
    }
  }
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}).listen(Number(process.env.PORT ?? 4002));
