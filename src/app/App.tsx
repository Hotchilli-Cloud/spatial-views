import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  ConnectionMode,
  ControlButton,
  Controls,
  ReactFlow,
  useNodesState,
  ViewportPortal,
  type Edge,
  type NodeChange,
  type NodeChangeset,
  type ReactFlowInstance,
} from "@xyflow/react";
import { alignDrag, type Guide } from "./guides.js";
import { addFeature, addModule, connect, removeConnection, removeModule, uniqueName } from "../core/edit.js";
import type { ModuleType, Toolbox as ToolboxData } from "../core/types.js";
import { addBend, cleanBends, type XY } from "../core/route.js";
import { UndoStack } from "../core/history.js";
import { laneAt } from "../core/lanes.js";
import { linkModule, linkState, newSubView, unlinkModule } from "../core/links.js";
import type { Gap, Pin, Approval, ApprovalChange, Connection, Module, Settings, View, ViewSummary } from "../core/schema.js";
import { Properties } from "./Properties.js";
import { api, type DocsIndex } from "./api.js";
import { FeatureDialog, GapDialog } from "./Dialogs.js";
import { Lasso } from "./Lasso.js";
import { LinkPicker } from "./LinkPicker.js";
import { extraNodeTypes, laneNodes, PARTICIPANT_WIDTH, sequenceParts, type ExtraNode } from "./LaneNodes.js";
import { orthoEdges } from "./edges.js";
import { edgeTypes, GRID, type OrthoEdgeType } from "./OrthoEdge.js";
import { ModuleNode, type BadgeKind, type ModuleNodeType } from "./ModuleNode.js";
import { Toolbox, TYPE_MIME } from "./Toolbox.js";
import { ChangeView, DocsPanel, DocView, GapsPanel, ModulePanel, moduleInfo, type PanelState } from "./Panel.js";
import { ProjectSelect, SourcesPanel } from "./Projects.js";
import type { ProjectListing } from "./api.js";
import { DiffCanvas, ApprovalReview, SettingsDialog, useTheme, viewDiffOf } from "./Approvals.js";

const nodeTypes = { module: ModuleNode, ...extraNodeTypes };

type CanvasNode = ModuleNodeType | ExtraNode;

type Menu = { moduleId: string; x: number; y: number };
type PinStep = { pin: Pin; added: boolean };
const isPinStep = (s: View | PinStep): s is PinStep => "pin" in s;

/** A person arranged something: the positions are theirs now, and the AI's layout leaves them be. */
const byHand = (v: View): View => {
  const { auto_layout: _auto, ...rest } = v;
  return rest;
};
type Toast = { text: string; canUndo: boolean };

/** The breadcrumb trail lives in the URL hash (#/high-level/auth-service), so a reload keeps the place. */
const readHash = () =>
  location.hash
    .replace(/^#\/?/, "")
    .split("/")
    .filter(Boolean)
    .map(decodeURIComponent);
const writeHash = (trail: string[]) => {
  const h = `#/${trail.map(encodeURIComponent).join("/")}`;
  if (location.hash !== h) history.replaceState(null, "", h);
};

export interface AppProps {
  projects: ProjectListing[];
  /** The active project's slug. The canvas is remounted on a switch. */
  project: string;
  onSwitch: (slug: string) => void;
  onNew: () => void;
  /** Someone switched project (another tab): ask the server which one is active now. */
  onProjectChanged: () => void;
}

export function App(props: AppProps) {
  /** Bumped on every live change, so panels that read the project read it again. */
  const [changeCount, setChangeCount] = useState(0);
  /** SPATIAL_VIEWS_EXPERIMENTAL=1: swim lanes, Gaps, Features and the lasso. Off by default. */
  const [exp, setExp] = useState(false);
  /** The Properties panel on the right (always there for a flow View; it can be collapsed). */
  const [propsOpen, setPropsOpen] = useState(true);
  /** The Toolbox: module types from toolbox.yaml and types/*.yaml. */
  const [toolbox, setToolbox] = useState<ToolboxData | null>(null);
  const refreshToolbox = useCallback(() => void api.toolbox().then(setToolbox, () => undefined), []);
  const onProjectChanged = useRef(props.onProjectChanged);
  onProjectChanged.current = props.onProjectChanged;
  const [views, setViews] = useState<ViewSummary[]>([]);
  const [trail, setTrail] = useState<string[]>([]);
  const [view, setView] = useState<View | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>([]);
  /** Alignment guides while a module is dragged. */
  const [guides, setGuides] = useState<Guide[]>([]);
  const nodesRef = useRef<CanvasNode[]>([]);
  nodesRef.current = nodes;
  const onNodesChangeAligned = useCallback(
    (changes: NodeChangeset<CanvasNode>) => {
      const list = [...changes] as NodeChange[];
      // Within 8 screen pixels, whatever the zoom.
      const a = alignDrag(list, nodesRef.current, GRID, 8 / (flow.current?.getZoom() ?? 1));
      setGuides((g) => (g.length || a.guides.length ? a.guides : g));
      // Swap the dragged module's position change for the aligned one.
      a.changes.forEach((c, i) => {
        if (c === list[i]) return;
        changes.remove(list[i] as NodeChange<CanvasNode>);
        changes.add(c as NodeChange<CanvasNode>);
      });
      onNodesChange(changes);
    },
    [onNodesChange],
  );
  const [menu, setMenu] = useState<Menu | null>(null);
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [gaps, setGaps] = useState<Gap[]>([]);
  const [pins, setPins] = useState<Pin[]>([]);
  const [docs, setDocs] = useState<DocsIndex | null>(null);
  const [panel, setPanel] = useState<PanelState[]>([]);
  const [lasso, setLasso] = useState(false);
  const [dialog, setDialog] = useState<"feature" | "gap" | null>(null);
  const [highlight, setHighlight] = useState<Set<string>>(new Set());
  const [activeGap, setActiveGap] = useState<string | null>(null);
  const { setting: themeSetting, theme, set: setTheme } = useTheme();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  /** The Approvals tab, opened at an item (or the first pending one). */
  const [review, setReview] = useState<{ open: string | null } | null>(null);
  const [pending, setPending] = useState(0);
  /** Follow mode: the View the AI is changing, drawn as its picture diff. */
  const [preview, setPreview] = useState<{ approval: Approval; change: ApprovalChange } | null>(null);
  const settingsRef = useRef<Settings | null>(null);
  settingsRef.current = settings;
  const seenChange = useRef(new Map<string, string>());
  /** Undo steps: a View as it was, or a pin added or removed. */
  const undo = useRef(new UndoStack<View | PinStep>());
  /** The field being typed in (Properties): its edits are one undo step. */
  const editing = useRef<string | null>(null);
  const canvasRef = useRef<HTMLElement>(null);
  const flow = useRef<ReactFlowInstance<CanvasNode> | null>(null);

  const refreshViews = useCallback(async () => {
    const list = await api.list();
    setViews(list);
    return list;
  }, []);

  const refreshSide = useCallback(async () => {
    const [g, p, d] = await Promise.all([api.gaps(), api.pins(), api.docs()]);
    setGaps(g);
    setPins(p.pins);
    setDocs(d);
  }, []);

  const show = useCallback((text: string, canUndo = false) => setToast({ text, canUndo }), []);

  const refreshPending = useCallback(async () => {
    const l = await api.approvals();
    setPending(l.filter((p) => p.status === "pending").length);
  }, []);

  const goTo = useCallback(
    async (nextTrail: string[], keepHighlight = false) => {
      const id = nextTrail[nextTrail.length - 1];
      if (!id) return;
      try {
        setView(await api.get(id));
        setTrail(nextTrail);
        writeHash(nextTrail);
        setMenu(null);
        setPreview(null);
        if (!keepHighlight) (setHighlight(new Set()), setActiveGap(null));
      } catch {
        show("Linked view not found");
      }
    },
    [show],
  );

  // Open where the URL says, else on the High Level View (or the first View there is).
  useEffect(() => {
    void api.flags().then((f) => setExp(f.experimental), () => undefined);
    refreshToolbox();
    void refreshSide().catch(() => undefined);
    void api.settings().then(setSettings, () => undefined);
    void refreshPending().catch(() => undefined);
    void refreshViews().then(async (list) => {
      const fromHash = readHash().filter((id) => list.some((v) => v.id === id));
      const root = list.find((v) => v.type === "high-level") ?? list[0];
      if (fromHash.length) await goTo(fromHash);
      else if (root) await goTo([root.id]);
      setLoaded(true);
    });
  }, [refreshViews, refreshSide, refreshPending, goTo, refreshToolbox]);

  // Live: the server streams events whenever .spatial/ changes (MCP, git, an editor).
  const viewRef = useRef<View | null>(null);
  viewRef.current = view;
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource(api.eventsUrl);
    es.addEventListener("view", (msg) => {
      const e = JSON.parse((msg as MessageEvent<string>).data) as { id: string; removed: boolean };
      setChangeCount((n) => n + 1);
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
        if (e.removed) return show("This view was removed");
        const fresh = await api.get(e.id).catch(() => null);
        if (fresh && viewRef.current?.id === fresh.id && JSON.stringify(fresh) !== JSON.stringify(viewRef.current)) {
          setView(fresh);
        }
      })();
    });
    const side = () => void refreshSide().catch(() => undefined);
    es.addEventListener("project", () => onProjectChanged.current());
    es.addEventListener("types", () => refreshToolbox());
    es.addEventListener("gap", side);
    es.addEventListener("pins", side);
    es.addEventListener("settings", () => void api.settings().then(setSettings, () => undefined));
    // Follow mode: an AI write landed in Approvals. Show the View it changed, as it changes.
    es.addEventListener("approval", (msg) => {
      const e = JSON.parse((msg as MessageEvent<string>).data) as { id: string; removed: boolean };
      void refreshPending().catch(() => undefined);
      if (e.removed) return;
      void api
        .approval(e.id)
        .then((p) => {
          const live = p.status === "pending";
          setPreview((cur) => (cur?.approval.id === p.id && !live ? null : cur));
          if (!live) return;
          const last = [...p.changes].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))[0];
          if (!last) return;
          const stamp = `${last.id}@${last.at}`;
          if (seenChange.current.get(p.id) === stamp) return; // a decision, not a new change
          seenChange.current.set(p.id, stamp);
          if (settingsRef.current?.follow === false) return;
          if (last.target === "view") setPreview({ approval: p, change: last });
          show("Pending in Approvals");
        })
        .catch(() => undefined);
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
  }, [refreshViews, refreshSide, refreshPending, goTo, show, refreshToolbox]);

  const openPanel = useCallback((p: PanelState, replace = false) => {
    setPanel((stack) => {
      const top = stack[stack.length - 1];
      if (replace || (top && top.kind === p.kind && (p.kind === "gaps" || p.kind === "docs"))) return [p];
      return [...stack, p];
    });
  }, []);
  const togglePanel = (kind: "gaps" | "docs" | "sources") =>
    setPanel((stack) => (stack.length === 1 && stack[0]!.kind === kind ? [] : [{ kind }]));

  const onBadge = useCallback((moduleId: string, _kind: BadgeKind) => openPanel({ kind: "module", moduleId }, true), [openPanel]);

  const changes = useMemo(() => docs?.openspec?.changes ?? [], [docs]);
  /** Gaps are shown only with the experimental flag. */
  const shownGaps = useMemo(() => (exp ? gaps : []), [exp, gaps]);

  // The side panel takes width from the canvas: refit when it opens or closes.
  const panelOpen = panel.length > 0;
  const wasOpen = useRef(panelOpen);
  useEffect(() => {
    if (wasOpen.current === panelOpen) return;
    wasOpen.current = panelOpen;
    const t = setTimeout(() => void flow.current?.fitView({ duration: 150 }), 30);
    return () => clearTimeout(t);
  }, [panelOpen]);

  const seq = useMemo(() => (view?.kind === "sequence" ? sequenceParts(view) : null), [view]);

  useEffect(() => {
    if (!view) return setNodes([]);
    setNodes((prev) => {
      const selected = new Set(prev.filter((n) => n.selected).map((n) => n.id));
      const extras: ExtraNode[] = seq ? seq.nodes : exp ? laneNodes(view) : [];
      const typeOf = new Map((toolbox?.types ?? []).map((t) => [t.id, t]));
      const modules = view.modules.map((m): ModuleNodeType => {
        const t = m.type ? typeOf.get(m.type) : undefined;
        const info = moduleInfo(view, m, pins, shownGaps, changes);
        return {
          id: m.id,
          type: "module",
          position: seq?.positions.get(m.id) ?? { x: m.x, y: m.y },
          ...(seq ? { draggable: false, style: { width: PARTICIPANT_WIDTH } } : {}),
          selected: selected.has(m.id),
          data: {
            name: m.name,
            ...(t ? { kind: { name: t.name, icon: t.icon, color: t.color, w: t.size.w, h: t.size.h } } : {}),
            link: linkState(m, views),
            highlight: highlight.has(m.id),
            badges: { spec: info.specs.length, doc: info.docs.length, gap: info.gaps.length, history: info.history.length },
            onBadge,
          },
        };
      });
      return [...extras, ...modules];
    });
  }, [view, seq, views, pins, shownGaps, changes, highlight, onBadge, exp, toolbox]);

  /** A bend or segment being dragged: its edge is routed live from these bends until it is saved. */
  /** Edges are built from the View, so their selection is kept here. */
  const [selectedEdges, setSelectedEdges] = useState<Set<string>>(new Set());
  const [bendDraft, setBendDraft] = useState<{ id: string; bends: XY[] } | null>(null);
  const onDraft = useCallback((id: string, bends: XY[] | null) => setBendDraft(bends ? { id, bends } : null), []);
  const saveBends = useRef<(id: string, bends: XY[]) => void>(() => undefined);
  const onCommitBends = useCallback((id: string, bends: XY[]) => saveBends.current(id, bends), []);

  // Flow edges are routed from where the modules are now, so they follow a drag live.
  const edges: Edge[] = useMemo(
    () =>
      !view
        ? []
        : seq
          ? seq.edges
          : orthoEdges(view, nodes, { draft: bendDraft, editable: true, lanes: exp, onDraft, onCommit: onCommitBends }).map((e) =>
              selectedEdges.has(e.id) ? { ...e, selected: true } : e,
            ),
    [view, seq, exp, nodes, bendDraft, onDraft, onCommitBends, selectedEdges],
  );

  const selectedIds = nodes.filter((n) => n.selected && n.type === "module").map((n) => n.id);
  const select = (ids: string[]) => {
    const want = new Set(ids);
    setNodes((ns) => ns.map((n) => ({ ...n, selected: want.has(n.id) })));
  };

  /** Save a change to the current View, keeping the old one for undo. */
  const commit = useCallback(
    async (next: View, text?: string, field?: string) => {
      if (!view) return;
      // Typing in one field is one undo step: only its first edit keeps the View as it was.
      if (!field || editing.current !== field) undo.current.push(view);
      editing.current = field ?? null;
      setView(await api.save(next));
      await refreshViews();
      if (text) show(text, true);
    },
    [view, refreshViews, show],
  );

  saveBends.current = (id, bends) => {
    if (!view) return;
    const clean = cleanBends(bends);
    void commit({
      ...byHand(view),
      connections: view.connections.map((c) => {
        if (c.id !== id) return c;
        const { bends: _old, ...rest } = c;
        return clean.length ? { ...rest, bends: clean } : rest;
      }),
    });
  };

  /** Add a module of a type from the Toolbox, centred on a canvas point (the middle of the View when clicked). */
  const addTyped = (t: ModuleType, at?: { x: number; y: number }) => {
    if (!view || !flow.current) return;
    const rect = canvasRef.current?.getBoundingClientRect();
    const c = at ?? flow.current.screenToFlowPosition({ x: (rect?.left ?? 0) + (rect?.width ?? 0) / 2, y: (rect?.top ?? 0) + (rect?.height ?? 0) / 2 });
    const snap = (v: number) => Math.round(v / GRID) * GRID;
    const name = uniqueName(view, t.name);
    const { view: next, module } = addModule(view, { name, type: t.id, x: snap(c.x - t.size.w / 2), y: snap(c.y - t.size.h / 2) });
    void commit(byHand(next), `Added ${name}`).then(() => select([module.id]));
  };

  /** Tidy layout: a person asked, so every module may move. Undo puts them back. */
  const tidy = async () => {
    if (!view || view.kind === "sequence") return;
    const sizes = Object.fromEntries(
      nodes.filter((n) => n.type === "module" && n.measured?.width && n.measured.height).map((n) => [n.id, { w: n.measured!.width!, h: n.measured!.height! }]),
    );
    try {
      const laid = await api.layout(view.id, { sizes });
      undo.current.push(view);
      setView(laid);
      await refreshViews();
      show("Tidied", true);
      setTimeout(() => void flow.current?.fitView({ duration: 200 }), 60);
    } catch (e) {
      show((e as Error).message);
    }
  };

  /** Add or remove a pin (the Properties panel), as an undo step. */
  const setPin = useCallback(
    async (pin: Pin, add: boolean, record = true) => {
      await (add ? api.addPin(pin) : api.removePin(pin));
      if (record) {
        undo.current.push({ pin, added: add });
        editing.current = null;
      }
      await refreshSide();
    },
    [refreshSide],
  );

  const runRedo = useCallback(async () => {
    editing.current = null;
    const step = undo.current.popRedo();
    if (!step) return;
    if (isPinStep(step)) {
      await setPin(step.pin, step.added, false);
      undo.current.pushBack(step);
      return show("Redone");
    }
    const cur = viewRef.current;
    if (cur) undo.current.pushBack(cur);
    const saved = await api.save(step);
    if (saved.id === viewRef.current?.id) setView(saved);
    await refreshViews();
    show("Redone");
  }, [refreshViews, show, setPin]);

  const runUndo = useCallback(async () => {
    editing.current = null;
    const step = undo.current.pop();
    if (!step) return;
    if (isPinStep(step)) {
      await setPin(step.pin, !step.added, false);
      undo.current.pushRedo(step);
      return show("Undone");
    }
    const cur = viewRef.current;
    if (cur) undo.current.pushRedo(cur);
    const saved = await api.save(step);
    if (saved.id === viewRef.current?.id) setView(saved);
    await refreshViews();
    show("Undone");
  }, [refreshViews, show, setPin]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void runUndo();
      }
      if (mod && ((e.shiftKey && e.key.toLowerCase() === "z") || e.key.toLowerCase() === "y")) {
        e.preventDefault();
        void runRedo();
      }
      if (e.key === "Escape") (setMenu(null), setLasso(false));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [runUndo, runRedo]);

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

  const focusGap = async (g: Gap) => {
    if (g.view_id !== view?.id) await goTo(await api.trail(g.view_id).catch(() => [g.view_id]), true);
    setHighlight(new Set(g.module_ids));
    setActiveGap(g.id);
  };

  const makeFeature = async (name: string) => {
    if (!view) return;
    setDialog(null);
    const { view: next, feature } = addFeature(view, name, selectedIds);
    await commit(next, `Feature “${feature.name}” made`);
    select([]);
  };

  const makeGap = async (g: { title: string; intent: string; milestone: string }) => {
    if (!view) return;
    setDialog(null);
    try {
      const gap = await api.createGap({ ...g, milestone: g.milestone || undefined, view: view.id, modules: selectedIds });
      await refreshSide();
      select([]);
      setHighlight(new Set(gap.module_ids));
      setActiveGap(gap.id);
      openPanel({ kind: "gaps" }, true);
      show(`Gap “${gap.title}” made${gap.openspec_change ? `, with OpenSpec change ${gap.openspec_change}` : ""}`);
    } catch (e) {
      show((e as Error).message);
    }
  };

  const draft = useCallback(
    async (path: string, index: number) => {
      try {
        const v = await api.draftView(path, index);
        await refreshViews();
        await goTo([v.id]);
        show(`Draft View “${v.name}”`);
      } catch (e) {
        show((e as Error).message);
      }
    },
    [refreshViews, goTo, show],
  );

  const importFolder = async (path: string) => {
    try {
      const r = await api.importDocs(path);
      await refreshSide();
      show(`Imported ${r.docs.length} docs from ${r.source}/`);
    } catch (e) {
      show((e as Error).message);
    }
  };

  /** One module or one connection selected: the Properties panel shows it. */
  const selEdges = view ? view.connections.filter((c) => selectedEdges.has(c.id)) : [];
  const selMods = view ? view.modules.filter((m) => selectedIds.includes(m.id)) : [];
  const propsTarget: { module?: Module; connection?: Connection; many?: Module[] } =
    selMods.length === 1 && selEdges.length === 0
      ? { module: selMods[0]! }
      : selMods.length === 0 && selEdges.length === 1
        ? { connection: selEdges[0]! }
        : selMods.length > 1
          ? { many: selMods }
          : {};
  const docPaths = [
    ...(docs?.docs.flatMap((d) => d.files) ?? []),
    ...(docs?.openspec?.specs.map((x) => x.path) ?? []),
  ];

  const nameOf = (id: string) => views.find((v) => v.id === id)?.name ?? id;
  const milestones = [...new Set(gaps.map((g) => g.milestone).filter((m): m is string => !!m))].sort();
  const top = panel[panel.length - 1];
  const TITLES: Partial<Record<PanelState["kind"], string>> = { gaps: "Gaps", sources: "Sources", docs: "Docs" };
  const panelTitle = !top
    ? ""
    : (TITLES[top.kind] ??
      (top.kind === "doc"
        ? top.path.split("/").pop()
        : top.kind === "change"
          ? top.id
          : top.kind === "module"
            ? (moduleOf(top.moduleId)?.name ?? "Module")
            : ""));

  return (
    <div className="sv-app">
      <header className="sv-header">
        <ProjectSelect projects={props.projects} project={props.project} onSwitch={props.onSwitch} onNew={props.onNew} />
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
        {view?.draft && <span className="sv-chip sv-chip-draft">draft</span>}
        <div className="sv-tools">
          {exp && (
            <>
              <button
                type="button"
                className={`sv-tool${lasso ? " is-on" : ""}`}
                aria-pressed={lasso}
                onClick={() => setLasso((l) => !l)}
                disabled={!view}
              >
                Lasso
              </button>
              <button
                type="button"
                className={`sv-tool${top?.kind === "gaps" ? " is-on" : ""}`}
                aria-pressed={top?.kind === "gaps"}
                onClick={() => togglePanel("gaps")}
              >
                Gaps
              </button>
            </>
          )}
          <button
            type="button"
            className={`sv-tool${top?.kind === "docs" ? " is-on" : ""}`}
            aria-pressed={top?.kind === "docs"}
            onClick={() => togglePanel("docs")}
          >
            Docs
          </button>
          <button
            type="button"
            className={`sv-tool${top?.kind === "sources" ? " is-on" : ""}`}
            aria-pressed={top?.kind === "sources"}
            onClick={() => togglePanel("sources")}
          >
            Sources
          </button>
          <button
            type="button"
            className={`sv-tool${review ? " is-on" : ""}`}
            aria-pressed={!!review}
            onClick={() => setReview((r) => (r ? null : { open: null }))}
          >
            Approvals{pending > 0 && <span className="sv-count" data-testid="sv-pending" aria-label={`${pending} pending`}>{pending}</span>}
          </button>
          <button type="button" className="sv-tool" onClick={() => setShowSettings(true)}>
            Settings
          </button>
        </div>
      </header>
      {review && (
        <ApprovalReview
          views={views}
          theme={theme}
          open={review.open}
          onClose={() => setReview(null)}
          onApplied={() => {
            void refreshViews().catch(() => undefined);
            void refreshSide().catch(() => undefined);
            const id = viewRef.current?.id;
            if (id) void api.get(id).then(setView, () => undefined);
          }}
        />
      )}
      <div className="sv-body" hidden={!!review}>
        {view && <Toolbox toolbox={toolbox} onAdd={(t) => addTyped(t)} />}
        <main
          className="sv-canvas"
          ref={canvasRef}
          onContextMenu={(e) => e.preventDefault()}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(TYPE_MIME)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          onDrop={(e) => {
            const id = e.dataTransfer.getData(TYPE_MIME);
            const t = toolbox?.types.find((x) => x.id === id);
            if (!t || !flow.current) return;
            e.preventDefault();
            addTyped(t, flow.current.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
          }}
        >
          {loaded && !view && !preview && <div className="sv-empty">No views yet.</div>}
          {preview && (
            <div className="sv-follow" data-testid="sv-follow">
              <div className="sv-follow-bar">
                <span>
                  <strong>{preview.approval.title}</strong> ·{" "}
                  {(preview.change.after as View | null)?.name ?? (preview.change.before as View | null)?.name}
                </span>
                <button type="button" className="sv-btn" onClick={() => setReview({ open: preview.approval.id })}>
                  Review
                </button>
                <button type="button" className="sv-btn" aria-label="Back to the live View" onClick={() => setPreview(null)}>
                  Live
                </button>
              </div>
              <DiffCanvas
                key={`${preview.approval.id}-${preview.change.ref}`}
                diff={viewDiffOf(preview.change)}
                side="overlay"
                views={views}
                theme={theme}
                testId="sv-follow-canvas"
              />
            </div>
          )}
          <ReactFlow
            key={view?.id ?? "none"}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            zoomOnDoubleClick={false}
            connectionMode={ConnectionMode.Loose}
            deleteKeyCode={["Backspace", "Delete"]}
            onEdgesChange={(changes) =>
              setSelectedEdges((cur) => {
                const next = new Set(cur);
                for (const c of changes) if (c.type === "select") c.selected ? next.add(c.id) : next.delete(c.id);
                return next.size === cur.size && [...next].every((id) => cur.has(id)) ? cur : next;
              })
            }
            onConnect={(c) => {
              if (!view || view.kind === "sequence" || !c.source || !c.target) return;
              void commit(connect(view, c.source, c.target).view, "Connected");
            }}
            onConnectEnd={(e, state) => {
              // Dropped on a module's body rather than on a handle: connect to that module.
              if (state.isValid || !state.fromNode || !view || view.kind === "sequence") return;
              const pt = "changedTouches" in e ? e.changedTouches[0]! : e;
              const el = document.elementFromPoint(pt.clientX, pt.clientY)?.closest(".react-flow__node");
              const to = el?.getAttribute("data-id");
              if (!to || to === state.fromNode.id || !view.modules.some((m) => m.id === to)) return;
              void commit(connect(view, state.fromNode.id, to).view, "Connected");
            }}
            onDelete={({ nodes: gone, edges: cut }) => {
              if (!view) return;
              let next = view;
              for (const n of gone) if (n.type === "module" && next.modules.some((m) => m.id === n.id)) next = removeModule(next, n.id);
              for (const e of cut) if (next.connections.some((c) => c.id === e.id)) next = removeConnection(next, e.id);
              if (next !== view) void commit(next, "Deleted");
            }}
            onEdgeDoubleClick={(e, edge) => {
              if (edge.type !== "ortho" || !flow.current) return;
              const d = (edge as OrthoEdgeType).data!;
              const p = flow.current.screenToFlowPosition({ x: e.clientX, y: e.clientY });
              saveBends.current(edge.id, addBend(d.route, p));
            }}
            onNodesChange={onNodesChangeAligned}
            multiSelectionKeyCode={["Shift", "Meta", "Control"]}
            onNodeDragStop={(_e, _n, dragged) => {
              setGuides([]);
              if (!view) return;
              if (view.kind === "sequence") return;
              // Where they land: lined up with another module, or on the grid (as shown while dragging).
              const moved = dragged.filter((n) => n.type === "module");
              const landed = alignDrag(
                moved.map((n) => ({ type: "position", id: n.id, position: n.position, dragging: true }) as NodeChange),
                nodesRef.current,
                GRID,
                8 / (flow.current?.getZoom() ?? 1),
              ).changes;
              const pos = new Map(
                landed.flatMap((c) => (c.type === "position" && c.position ? [[c.id, c.position] as const] : [])),
              );
              const lanes = exp && (view.lanes ?? []).length > 0;
              void commit({
                ...byHand(view),
                modules: view.modules.map((m) => {
                  const p = pos.get(m.id);
                  if (!p) return m;
                  const moved = { ...m, x: Math.round(p.x), y: Math.round(p.y) };
                  if (!lanes) return moved;
                  // Dropping a module in a lane's band puts it in that lane.
                  const lane = laneAt(view, p.y + 20);
                  if (lane) return { ...moved, lane: lane.id };
                  const { lane: _out, ...rest } = moved;
                  return rest;
                }),
              });
            }}
            onNodeContextMenu={(e, node) => {
              e.preventDefault();
              if (node.type !== "module") return;
              setMenu({ moduleId: node.id, x: e.clientX, y: e.clientY });
            }}
            onNodeDoubleClick={(_e, node) => node.type === "module" && drill(node.id)}
            onInit={(i) => (flow.current = i)}
            onPaneClick={() => (setMenu(null), setHighlight(new Set()), setActiveGap(null))}
            fitView
          >
            <Background gap={GRID * 2} />
            {guides.length > 0 && (
              <ViewportPortal>
                {guides.map((g, i) => (
                  <div
                    key={i}
                    className="sv-guide"
                    data-testid="sv-guide"
                    style={
                      g.x !== undefined
                        ? { left: g.x, top: g.from, width: 0, height: g.to - g.from, borderLeftWidth: 1 }
                        : { left: g.from, top: g.y, height: 0, width: g.to - g.from, borderTopWidth: 1 }
                    }
                  />
                ))}
              </ViewportPortal>
            )}
            <Controls showInteractive={false}>
              {view && view.kind !== "sequence" && (
                <ControlButton onClick={() => void tidy()} title="Tidy layout" aria-label="Tidy layout" data-testid="sv-tidy">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <rect x="3" y="3" width="7" height="5" rx="1" />
                    <rect x="14" y="9" width="7" height="5" rx="1" />
                    <rect x="3" y="16" width="7" height="5" rx="1" />
                    <path d="M10 5.5h2v12h-2M12 11.5h2" />
                  </svg>
                </ControlButton>
              )}
            </Controls>
          </ReactFlow>
          {lasso && (
            <Lasso
              container={canvasRef.current}
              onSelect={(ids) => (select(ids), setLasso(false))}
              onCancel={() => setLasso(false)}
            />
          )}
          {exp && selectedIds.length > 0 && !lasso && !dialog && (
            <div className="sv-selbar" role="toolbar" aria-label="Selection" data-testid="sv-selbar">
              <span>{selectedIds.length} selected</span>
              <button type="button" className="sv-btn" onClick={() => setDialog("feature")}>
                Make Feature
              </button>
              <button type="button" className="sv-btn sv-btn-primary" onClick={() => setDialog("gap")}>
                Make Gap
              </button>
              <button type="button" className="sv-btn" aria-label="Clear selection" onClick={() => select([])}>
                ×
              </button>
            </div>
          )}
        </main>
        {view && !seq && !propsOpen && !top && (
          <aside className="sv-props is-closed" aria-label="Properties">
            <button type="button" className="sv-icon-btn" aria-label="Show properties" title="Properties" onClick={() => setPropsOpen(true)}>
              ‹
            </button>
          </aside>
        )}
        {/* Properties steps aside while Docs, Sources or another side panel is open. */}
        {view && !seq && propsOpen && !top && (
          <Properties
            key={`${view.id}:${propsTarget.module?.id ?? propsTarget.connection?.id ?? (propsTarget.many ? "many" : "view")}`}
            view={view}
            {...propsTarget}
            size={(id) => {
              const n = nodes.find((x) => x.id === id);
              return { w: n?.measured?.width ?? 160, h: n?.measured?.height ?? 44 };
            }}
            types={toolbox?.types ?? []}
            pins={pins}
            docPaths={docPaths}
            onChange={(next, field) => void commit(next, undefined, field)}
            onFieldDone={() => (editing.current = null)}
            onPin={(path, add) => {
              const m = propsTarget.module;
              if (m) void setPin({ path, kind: "module", view_id: view.id, module_id: m.id }, add).catch((e) => show((e as Error).message));
            }}
            onOpenDoc={(path) => openPanel({ kind: "doc", path })}
            onDeleteConnection={(id) => (setSelectedEdges(new Set()), void commit(removeConnection(view, id), "Deleted"))}
            onClose={() => setPropsOpen(false)}
          />
        )}
        {top && (
          <aside className="sv-panel" aria-label={panelTitle} data-testid="sv-panel">
            <div className="sv-panel-head">
              {panel.length > 1 && (
                <button type="button" className="sv-icon-btn" aria-label="Back" onClick={() => setPanel((s) => s.slice(0, -1))}>
                  ‹
                </button>
              )}
              <h2>{panelTitle}</h2>
              <button type="button" className="sv-icon-btn" aria-label="Close panel" onClick={() => setPanel([])}>
                ×
              </button>
            </div>
            <div className="sv-panel-body">
              {exp && top.kind === "gaps" && (
                <GapsPanel
                  gaps={gaps}
                  view={view}
                  nameOf={nameOf}
                  activeGap={activeGap}
                  onGap={(g) => void focusGap(g)}
                  onFeature={(ids) => (setHighlight(new Set(ids)), setActiveGap(null))}
                />
              )}
              {top.kind === "sources" && <SourcesPanel version={changeCount} />}
              {top.kind === "docs" && <DocsPanel index={docs} onOpen={(p) => openPanel(p)} onImport={importFolder} />}
              {top.kind === "doc" && <DocView path={top.path} onDraft={(p, i) => void draft(p, i)} />}
              {top.kind === "change" && <ChangeView id={top.id} />}
              {top.kind === "module" && view && moduleOf(top.moduleId) && (
                <ModulePanel
                  info={moduleInfo(view, moduleOf(top.moduleId)!, pins, shownGaps, changes)}
                  showGaps={exp}
                  onOpen={(p) => openPanel(p)}
                  onGap={(g) => void focusGap(g)}
                />
              )}
            </div>
          </aside>
        )}
      </div>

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

      {dialog === "feature" && (
        <FeatureDialog count={selectedIds.length} onClose={() => setDialog(null)} onCreate={(n) => void makeFeature(n)} />
      )}
      {dialog === "gap" && (
        <GapDialog
          count={selectedIds.length}
          milestones={milestones}
          onClose={() => setDialog(null)}
          onCreate={(g) => void makeGap(g)}
        />
      )}

      {showSettings && (
        <SettingsDialog
          settings={settings}
          theme={themeSetting}
          onTheme={setTheme}
          onChange={(patch) => void api.saveSettings(patch).then(setSettings, (e) => show((e as Error).message))}
          onClose={() => setShowSettings(false)}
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
