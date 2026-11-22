// The catalogue in Postgres. Every change is announced on products.changed.
import pg from "pg";
import { productChanged } from "./events.js";

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://products@products-db/products" });

export async function listProducts() {
  const { rows } = await db.query("SELECT id, name, category FROM products ORDER BY name");
  return rows;
}

export async function getProduct(id) {
  const { rows } = await db.query("SELECT id, name, category, description FROM products WHERE id = $1", [id]);
  return rows[0] ?? null;
}

export async function updateProduct(id, patch) {
  await db.query("UPDATE products SET name = $2, category = $3 WHERE id = $1", [id, patch.name, patch.category]);
  await productChanged({ id, ...patch });
}
