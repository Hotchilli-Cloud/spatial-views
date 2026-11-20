import type { IncomingMessage, ServerResponse } from "node:http";
import { ZodError } from "zod";
import { ViewSchema } from "./schema.js";
import { NotFoundError, type ViewStore } from "./storage.js";
import type { ViewWatcher } from "./watch.js";

/**
 * The canvas's local HTTP API over `.spatial/` (127.0.0.1 only):
 *   GET  /api/views         summaries
 *   GET  /api/views/:id     one View (JSON)
 *   PUT  /api/views/:id     save a View
 *   GET  /api/events        Server-Sent Events, one per change in .spatial/, from
 *                           MCP or anyone: `view` and `gap` ({id, removed}),
 *                           `pins`, and `open` (open_view asked to show a View)
 * Returns false for any other path, so the caller can serve the app.
 */
export function createApiHandler(store: ViewStore, watcher?: ViewWatcher) {
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    if (!path.startsWith("/api/")) return false;
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(body));
    };
    if (path === "/api/events" && req.method === "GET" && watcher) {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      res.write("retry: 1000\n: connected\n\n");
      const off = watcher.subscribe((e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
      const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
      req.on("close", () => (off(), clearInterval(ping)));
      return true;
    }
    try {
      const m = /^\/api\/views(?:\/([^/]+))?$/.exec(path);
      if (!m) return send(404, { error: "not found" }), true;
      const id = m[1] ? decodeURIComponent(m[1]) : undefined;
      if (req.method === "GET" && !id) return send(200, await store.list()), true;
      if (req.method === "GET" && id) return send(200, await store.get(id)), true;
      if (req.method === "PUT" && id) {
        const view = ViewSchema.parse(await readJson(req));
        if (view.id !== id) return send(400, { error: "the body's id must match the path" }), true;
        return send(200, await store.save(view)), true;
      }
      return send(405, { error: "method not allowed" }), true;
    } catch (err) {
      if (err instanceof NotFoundError) return send(404, { error: err.message }), true;
      if (err instanceof ZodError || err instanceof SyntaxError) return send(400, { error: String(err.message) }), true;
      return send(500, { error: "internal error" }), true;
    }
  };
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 5_000_000) throw new SyntaxError("body too large");
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
