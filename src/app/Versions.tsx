import { useEffect, useState } from "react";
import type { VersionInfo } from "../core/versions.js";
import { api } from "./api.js";

/** "just now", "5 min ago", "3 h ago", then the date. */
export function ago(at: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/**
 * The History panel: a View's versions, newest first, with who, when, a
 * one-line summary and an optional name. Click one to preview it on the canvas.
 */
export function VersionsPanel(props: {
  viewId: string;
  /** Changes when the View may have a new version (a save, an AI change). */
  refresh: number;
  /** The version being previewed. */
  active: number | null;
  onPick: (n: number) => void;
}) {
  const [list, setList] = useState<VersionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [naming, setNaming] = useState<{ n: number; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    api.versions(props.viewId).then(
      (l) => live && (setList(l), setError(null)),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [props.viewId, props.refresh]);

  const saveName = async (n: number, text: string) => {
    setNaming(null);
    try {
      const v = await api.nameVersion(props.viewId, n, text.trim() || null);
      setList(
        (l) =>
          l?.map((x) => {
            if (x.n !== n) return x;
            const { name: _old, ...rest } = x;
            return v.name ? { ...rest, name: v.name } : rest;
          }) ?? l,
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (error) return <p className="sv-muted">{error}</p>;
  if (!list) return null;
  if (!list.length) return <p className="sv-muted">No versions yet.</p>;
  return (
    <ol className="sv-versions" data-testid="sv-versions">
      {list.map((v) => (
        <li key={v.n} className={`sv-version${props.active === v.n ? " is-active" : ""}`} data-testid={`sv-version-${v.n}`}>
          <button type="button" className="sv-version-pick" onClick={() => props.onPick(v.n)} aria-pressed={props.active === v.n}>
            <span className="sv-version-head">
              <strong>v{v.n}</strong>
              {v.name && <span className="sv-chip">{v.name}</span>}
              <span className="sv-muted">
                {v.by} · <time dateTime={v.at}>{ago(v.at)}</time>
              </span>
            </span>
            <span className="sv-version-sum">{v.summary}</span>
          </button>
          {naming?.n === v.n ? (
            <input
              className="sv-version-name"
              autoFocus
              aria-label={`Name v${v.n}`}
              maxLength={120}
              value={naming.text}
              onChange={(e) => setNaming({ n: v.n, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveName(v.n, naming.text);
                if (e.key === "Escape") setNaming(null);
              }}
              onBlur={() => void saveName(v.n, naming.text)}
            />
          ) : (
            <button type="button" className="sv-version-act" onClick={() => setNaming({ n: v.n, text: v.name ?? "" })} aria-label={`Name v${v.n}`}>
              {v.name ? "Rename" : "Name"}
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}
