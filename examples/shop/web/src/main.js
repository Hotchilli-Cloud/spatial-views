import { createServer } from "node:http";
import { orderStatus, placeOrder, products } from "./api.js";

const page = (title, body) => `<!doctype html><title>${title}</title><h1>${title}</h1>${body}`;

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  res.setHeader("content-type", "text/html; charset=utf-8");
  if (url.pathname === "/") {
    const list = await products();
    return res.end(page("Shop", `<ul>${list.map((p) => `<li>${p.name}: ${p.price}</li>`).join("")}</ul>`));
  }
  if (url.pathname === "/checkout" && req.method === "POST") {
    const order = await placeOrder({ productId: 1, quantity: 1, email: url.searchParams.get("email") });
    res.writeHead(303, { location: `/orders/${order.id}` });
    return res.end();
  }
  const m = /^\/orders\/(\d+)$/.exec(url.pathname);
  if (m) {
    const o = await orderStatus(m[1]);
    return res.end(page(`Order ${m[1]}`, `<p>${o.status}</p>`));
  }
  res.statusCode = 404;
  res.end(page("Not found", ""));
}).listen(Number(process.env.PORT ?? 8080));
