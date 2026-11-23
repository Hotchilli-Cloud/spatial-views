// The storefront shell: routes the URL to a page and keeps the signed-in user.
import { renderProductList, renderProductPage } from "./pages/products.js";
import { renderSignIn } from "./pages/sign-in.js";
import { session } from "./session.js";

const routes = [
  [/^\/$/, () => renderProductList()],
  [/^\/products\/(\d+)$/, (id) => renderProductPage(Number(id))],
  [/^\/sign-in$/, () => renderSignIn()],
];

export function navigate(path) {
  for (const [re, page] of routes) {
    const m = re.exec(path);
    if (m) return page(...m.slice(1));
  }
  return renderProductList();
}

session.restore();
navigate(location.pathname);
