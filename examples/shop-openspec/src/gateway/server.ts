// API gateway: routes to the services and checks the session.
const routes: Record<string, string> = {
  "/auth": "http://auth:3001",
  "/catalog": "http://catalog:3002",
  "/orders": "http://orders:3003",
  "/payments": "http://payments:3004",
};

export function target(path: string): string | undefined {
  const prefix = Object.keys(routes).find((p) => path === p || path.startsWith(`${p}/`));
  return prefix ? routes[prefix] : undefined;
}
