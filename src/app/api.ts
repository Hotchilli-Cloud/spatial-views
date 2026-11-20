import type { View, ViewSummary } from "../core/schema.js";

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
  return (await res.json()) as T;
}

export const api = {
  /** Server-Sent Events: `view` events when a View file changes on disk. */
  eventsUrl: "/api/events",
  list: () => fetch("/api/views").then((r) => json<ViewSummary[]>(r)),
  /** The View open_view asked for, with the breadcrumb trail down to it. */
  open: () => fetch("/api/open").then((r) => json<{ view_id: string; trail: string[] }>(r)),
  get: (id: string) => fetch(`/api/views/${encodeURIComponent(id)}`).then((r) => json<View>(r)),
  save: (view: View) =>
    fetch(`/api/views/${encodeURIComponent(view.id)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(view),
    }).then((r) => json<View>(r)),
};
