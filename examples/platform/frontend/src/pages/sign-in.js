// Sign in with email and password; the API hands back an access token.
import { api } from "../api-client.js";
import { session } from "../session.js";

export function renderSignIn() {
  document.body.innerHTML = `<form><input name="email"><input name="password" type="password"><button>Sign in</button></form>`;
  document.querySelector("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const { access_token } = await api.login(f.get("email"), f.get("password"));
    session.save(access_token);
    location.assign("/");
  });
}
