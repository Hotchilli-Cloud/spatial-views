# Auth: SDD

| Part | File | Does |
|---|---|---|
| Login handler | `src/server.js` | `POST /login`, `POST /token/refresh` |
| Token service | `src/tokens.js` | issues and refreshes tokens, signed with the current key |
| JWKS endpoint | `src/server.js` | `GET /.well-known/jwks.json`: the public keys |
| Users store | `src/users.js` | Postgres `users` table; scrypt password hashes |
