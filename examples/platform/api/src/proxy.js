// Forwards a request to a service and hands its answer back.
export async function forward(req, base, path) {
  let body = "";
  for await (const chunk of req) body += chunk;
  const res = await fetch(`${base}${path}`, { method: req.method, headers: { "content-type": "application/json" }, body: body || undefined });
  return [res.status, await res.json()];
}
