// Users live in Postgres; passwords are stored as scrypt hashes.
import { scrypt, timingSafeEqual } from "node:crypto";
import pg from "pg";

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://auth@auth-db/auth" });

export async function findUser(email) {
  const { rows } = await db.query("SELECT id, email, password_hash, salt FROM users WHERE email = $1", [email]);
  return rows[0] ?? null;
}

export function checkPassword(user, password) {
  return new Promise((ok) =>
    scrypt(password, user.salt, 64, (err, key) => ok(!err && timingSafeEqual(key, Buffer.from(user.password_hash, "hex")))),
  );
}
