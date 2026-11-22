// Full-text search over names and descriptions.
import pg from "pg";

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://products@products-db/products" });

export async function search(q) {
  const { rows } = await db.query("SELECT id, name, category FROM products WHERE to_tsvector(name || ' ' || description) @@ plainto_tsquery($1)", [q]);
  return rows;
}
