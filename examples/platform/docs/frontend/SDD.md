# Frontend: SDD

A single-page app. It only talks to the API gateway (`API_URL`).

| Part | File | Does |
|---|---|---|
| Shell and routing | `src/main.js` | maps the URL to a page |
| Product pages | `src/pages/products.js` | the list, search and one product with its price |
| Sign-in | `src/pages/sign-in.js` | the form; saves the access token |
| Session | `src/session.js` | the token, in `sessionStorage` |
| API client | `src/api-client.js` | every HTTP call, with the bearer token |

Calls: `GET /products`, `GET /products/:id`, `GET /prices/:id`, `POST /auth/login`.
