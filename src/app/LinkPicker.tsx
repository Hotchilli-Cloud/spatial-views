import { Plus } from "lucide-react";
import { Icon } from "./Icon.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { filterViews } from "../core/links.js";
import type { ViewSummary } from "../core/schema.js";

/** "Link to view…": a searchable list of the Views in .spatial/, plus "+ New sub-view". */
export function LinkPicker(props: {
  moduleName: string;
  views: ViewSummary[];
  currentViewId: string;
  linkedViewId?: string;
  onPick: (viewId: string) => void;
  onNew: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const rows = useMemo(
    () => filterViews(props.views, query, props.currentViewId),
    [props.views, query, props.currentViewId],
  );
  // Row 0 is "+ New sub-view"; rows 1.. are Views.
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const i = rows.findIndex((v) => v.id === props.linkedViewId);
    setActive(i >= 0 && !query ? i + 1 : rows.length > 0 && query ? 1 : 0);
  }, [rows, query, props.linkedViewId]);

  const choose = (i: number) => {
    if (i === 0) props.onNew();
    else if (rows[i - 1]) props.onPick(rows[i - 1]!.id);
  };

  return (
    <div className="sv-overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="sv-picker" role="dialog" aria-label={`Link ${props.moduleName} to a view`}>
        <div className="sv-picker-title">Link “{props.moduleName}” to a view</div>
        <input
          ref={input}
          className="sv-picker-search"
          placeholder="Search views"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") props.onClose();
            else if (e.key === "ArrowDown") (e.preventDefault(), setActive((a) => Math.min(a + 1, rows.length)));
            else if (e.key === "ArrowUp") (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
            else if (e.key === "Enter") (e.preventDefault(), choose(active));
          }}
        />
        <ul className="sv-picker-list" role="listbox">
          <li
            role="option"
            aria-selected={active === 0}
            className={`sv-picker-row sv-picker-new${active === 0 ? " is-active" : ""}`}
            onMouseEnter={() => setActive(0)}
            onClick={() => choose(0)}
          >
            <Icon icon={Plus} />
            New sub-view <span className="sv-muted">“{props.moduleName}”</span>
          </li>
          {rows.map((v, i) => (
            <li
              key={v.id}
              role="option"
              aria-selected={active === i + 1}
              className={`sv-picker-row${active === i + 1 ? " is-active" : ""}${v.id === props.linkedViewId ? " is-current" : ""}`}
              onMouseEnter={() => setActive(i + 1)}
              onClick={() => choose(i + 1)}
            >
              <span>{v.name}</span>
              <span className="sv-muted">
                {v.id === props.linkedViewId ? "linked · " : ""}
                {v.type}
              </span>
            </li>
          ))}
          {rows.length === 0 && <li className="sv-picker-empty">No views match</li>}
        </ul>
      </div>
    </div>
  );
}
