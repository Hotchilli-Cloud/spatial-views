import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Background, Controls, ReactFlow, useNodesState, type Edge } from "@xyflow/react";
import { UndoStack } from "../core/history.js";
import { linkModule, linkState, newSubView, unlinkModule } from "../core/links.js";
import type { View, ViewSummary } from "../core/schema.js";
import { api } from "./api.js";
import { LinkPicker } from "./LinkPicker.js";
import { ModuleNode, type ModuleNodeType } from "./ModuleNode.js";

const nodeTypes = { module: ModuleNode };

type Menu = { moduleId: string; x: number; y: number };
type Toast = { text: string; canUndo: boolean };

export function App() {
  const [views, setViews] = useState<ViewSummary[]>([]);
  const [trail, setTrail] = useState<string[]>([]);
  const [view, setView] = useState<View | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<ModuleNodeType>([]);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [loaded, setLoaded] = useState(false);
  const undo = useRef(new UndoStack<View>());

  const refreshViews = useCallback(async () => {
    const list = await api.list();
    setViews(list);
    return list;
  }, []);

  const show = useCallback((text: string, canUndo = false) => setToast({ text, canUndo }), []);

  const goTo = useCallback(
    async (nextTrail: string[]) => {
      const id = nextTrail[nextTrail.length - 1];
      if (!id) return;
      try {
        setView(await api.get(id));
        setTrail(nextTrail);
        setMenu(null);
      } catch {
        show("Linked view not found");
      }
    },
    [show],
  );

  // Open on the High Level View (or the first View there is).
  useEffect(() => {
    void refreshViews().then(async (list) => {
      const root = list.find((v) => v.type === "high-level") ?? list[0];
      if (root) await goTo([root.id]);
      setLoaded(true);
    });
  }, [refreshViews, goTo]);

  // Live: the server streams a `view` event whenever a View file changes (MCP,
  // git, an editor). Refresh the list, and reload the open View if it changed.
  const viewRef = useRef<View | null>(null);
  viewRef.current = view;
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource(api.eventsUrl);
    es.addEventListener("view", (msg) => {
      const e = JSON.parse((msg as MessageEvent<string>).data) as { id: string; removed: boolean };
      void (async () => {
        const list = await refreshViews().catch(() => null);
        const open = viewRef.current;
        if (!open) {
          // Nothing on screen yet: open the first View that turns up.
          const root = list?.find((v) => v.type === "high-level") ?? list?.[0];
          if (root) await goTo([root.id]);
          return;
        }
        if (e.id !== open.id) return;
        if (e.removed) return show("This view was removed from .spatial/");
        const fresh = await api.get(e.id).catch(() => null);
        if (fresh && viewRef.current?.id === fresh.id && JSON.stringify(fresh) !== JSON.stringify(viewRef.current)) {
          setView(fresh);
        }
      })();
    });
    // open_view (MCP): show the View it asked for, with breadcrumbs down to it.
    es.addEventListener("open_view", () => {
      void api
        .open()
        .then(async (o) => {
          await refreshViews();
          await goTo(o.trail.length ? o.trail : [o.view_id]);
        })
        .catch(() => undefined);
    });
    return () => es.close();
  }, [refreshViews, goTo, show]);

  useEffect(() => {
    if (!view) return setNodes([]);
    setNodes(
      view.modules.map((m) => ({
        id: m.id,
        type: "module",
        position: { x: m.x, y: m.y },
        data: { name: m.name, link: linkState(m, views) },
      })),
    );
  }, [view, views]);

  const edges: Edge[] = useMemo(
    () => (view?.connections ?? []).map((c) => ({ id: c.id, source: c.from, target: c.to, label: c.label })),
    [view],
  );

  /** Save a change to the current View, keeping the old one for undo. */
  const commit = useCallback(
    async (next: View, text?: string) => {
      if (!view) return;
      undo.current.push(view);
      setView(await api.save(next));
      await refreshViews();
      if (text) show(text, true);
    },
    [view, refreshViews, show],
  );

  const runUndo = useCallback(async () => {
    const before = undo.current.pop();
    if (!before) return;
    const saved = await api.save(before);
    if (saved.id === view?.id) setView(saved);
    await refreshViews();
    show("Undone");
  }, [view, refreshViews, show]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void runUndo();
      }
      if (e.key === "Escape") setMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [runUndo]);

  const moduleOf = (id: string | null | undefined) => view?.modules.find((m) => m.id === id);
  const menuModule = moduleOf(menu?.moduleId);
  const menuLink = menuModule ? linkState(menuModule, views) : null;
  const pickerModule = moduleOf(pickerFor);

  const link = async (moduleId: string, targetId: string) => {
    if (!view) return;
    setPickerFor(null);
    const target = views.find((v) => v.id === targetId);
    const was = moduleOf(moduleId)?.linked_view_id;
    await commit(linkModule(view, moduleId, targetId), `${was ? "Link changed" : "Linked"} to ${target?.name ?? targetId}`);
  };

  const newSub = async (moduleId: string) => {
    if (!view) return;
    setPickerFor(null);
    const { parent, child } = newSubView(view, moduleId, views.map((v) => v.id));
    await api.save(child);
    await commit(parent, `New sub-view “${child.name}” linked`);
  };

  const remove = async (moduleId: string) => {
    if (!view) return;
    setMenu(null);
    await commit(unlinkModule(view, moduleId), "Link removed");
  };

  const drill = (moduleId: string) => {
    const mod = moduleOf(moduleId);
    if (!mod?.linked_view_id) return;
    const state = linkState(mod, views);
    if (state.kind === "missing") return show("Linked view not found");
    void goTo([...trail, mod.linked_view_id]);
  };

  const nameOf = (id: string) => views.find((v) => v.id === id)?.name ?? id;

  return (
    <div className="sv-app">
      <header className="sv-header">
        <span className="sv-brand">Spatial Views</span>
        <nav className="sv-crumbs" aria-label="Breadcrumbs" data-testid="sv-crumbs">
          {trail.map((id, i) => (
            <span key={`${id}-${i}`} className="sv-crumb">
              {i > 0 && <span className="sv-crumb-sep">›</span>}
              {i < trail.length - 1 ? (
                <button type="button" onClick={() => void goTo(trail.slice(0, i + 1))}>
                  {nameOf(id)}
                </button>
              ) : (
                <span aria-current="page">{view?.name ?? nameOf(id)}</span>
              )}
            </span>
          ))}
        </nav>
      </header>
      <main className="sv-canvas" onContextMenu={(e) => e.preventDefault()}>
        {loaded && !view && <div className="sv-empty">No views in .spatial/ yet.</div>}
        <ReactFlow
          key={view?.id ?? "none"}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          zoomOnDoubleClick={false}
          onNodesChange={onNodesChange}
          onNodeDragStop={(_e, _n, dragged) => {
            if (!view) return;
            const pos = new Map(dragged.map((n) => [n.id, n.position]));
            void commit({
              ...view,
              modules: view.modules.map((m) => {
                const p = pos.get(m.id);
                return p ? { ...m, x: Math.round(p.x), y: Math.round(p.y) } : m;
              }),
            });
          }}
          onNodeContextMenu={(e, node) => {
            e.preventDefault();
            setMenu({ moduleId: node.id, x: e.clientX, y: e.clientY });
          }}
          onNodeDoubleClick={(_e, node) => drill(node.id)}
          onPaneClick={() => setMenu(null)}
          fitView
        >
          <Background />
          <Controls />
        </ReactFlow>
      </main>

      {menu && menuModule && menuLink && (
        <ul className="sv-menu" role="menu" style={{ left: menu.x, top: menu.y }} data-testid="sv-menu">
          {menuLink.kind === "none" && (
            <MenuItem label="Link to view…" onClick={() => (setMenu(null), setPickerFor(menu.moduleId))} />
          )}
          {menuLink.kind === "linked" && (
            <>
              <MenuItem label="Open linked view" onClick={() => drill(menu.moduleId)} />
              <MenuItem label="Change link…" onClick={() => (setMenu(null), setPickerFor(menu.moduleId))} />
              <MenuItem label="Remove link" onClick={() => void remove(menu.moduleId)} />
            </>
          )}
          {menuLink.kind === "missing" && (
            <>
              <li className="sv-menu-note">Linked view not found</li>
              <MenuItem label="Remove link" onClick={() => void remove(menu.moduleId)} />
              <MenuItem label="Change link…" onClick={() => (setMenu(null), setPickerFor(menu.moduleId))} />
            </>
          )}
        </ul>
      )}

      {pickerModule && view && (
        <LinkPicker
          moduleName={pickerModule.name}
          views={views}
          currentViewId={view.id}
          linkedViewId={pickerModule.linked_view_id}
          onPick={(id) => void link(pickerModule.id, id)}
          onNew={() => void newSub(pickerModule.id)}
          onClose={() => setPickerFor(null)}
        />
      )}

      {toast && (
        <div className="sv-toast" role="status">
          <span>{toast.text}</span>
          {toast.canUndo && undo.current.size > 0 && (
            <button type="button" onClick={() => (setToast(null), void runUndo())}>
              Undo
            </button>
          )}
          <button type="button" aria-label="Dismiss" onClick={() => setToast(null)}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}

function MenuItem(props: { label: string; onClick: () => void }) {
  return (
    <li role="menuitem" tabIndex={-1} className="sv-menu-item" onClick={props.onClick}>
      {props.label}
    </li>
  );
}
