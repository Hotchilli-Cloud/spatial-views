const API = process.env.API_URL ?? "http://api:3000";

async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status}`);
  return res.json();
}

export const products = () => call("GET", "/products");
export const product = (id) => call("GET", `/products/${id}`);
export const placeOrder = (order) => call("POST", "/orders", order);
export const orderStatus = (id) => call("GET", `/orders/${id}`);
