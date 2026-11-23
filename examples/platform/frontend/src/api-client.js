// Every call from the browser goes through the API gateway.
import { session } from "./session.js";

const API_URL = process.env.API_URL ?? "http://api:3000";

async function call(method, path, body) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(session.token ? { authorization: `Bearer ${session.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status}`);
  return res.json();
}

export const api = {
  products: (q) => call("GET", `/products${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  product: (id) => call("GET", `/products/${id}`),
  price: (id) => call("GET", `/prices/${id}`),
  login: (email, password) => call("POST", "/auth/login", { email, password }),
};
