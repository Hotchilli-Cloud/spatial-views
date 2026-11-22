// The product list (with search) and one product's page, with its price.
import { api } from "../api-client.js";

export async function renderProductList(q) {
  const products = await api.products(q);
  document.body.innerHTML = products.map((p) => `<a href="/products/${p.id}">${p.name}</a>`).join("");
}

export async function renderProductPage(id) {
  const [product, price] = await Promise.all([api.product(id), api.price(id)]);
  document.body.innerHTML = `<h1>${product.name}</h1><p>${price.amount} ${price.currency}</p>`;
}
