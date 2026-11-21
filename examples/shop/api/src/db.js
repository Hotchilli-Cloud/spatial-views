import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function listProducts() {
  const { rows } = await pool.query("SELECT id, name, price FROM products ORDER BY name");
  return rows;
}

export async function getProduct(id) {
  const { rows } = await pool.query("SELECT id, name, price, stock FROM products WHERE id = $1", [id]);
  return rows[0] ?? null;
}

export async function insertOrder(order) {
  const { rows } = await pool.query(
    "INSERT INTO orders (product_id, quantity, email, status) VALUES ($1, $2, $3, 'placed') RETURNING id",
    [order.productId, order.quantity, order.email],
  );
  return rows[0].id;
}
