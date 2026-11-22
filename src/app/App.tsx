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
import { summarize } from "../core/schema.js";
import type { Gap, Pin, Approval, ApprovalChange, Connection, Module, Settings, View, ViewSummary } from "../core/schema.js";
import { Properties } from "./Properties.js";
import { api, type DocsIndex } from "./api.js";
import { FeatureDialog, GapDialog, LeaveDialog } from "./Dialogs.js";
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
import { ago, VersionsPanel } from "./Versions.js";
import { RightBar, type BarPanel } from "./RightBar.js";
import { DiagramsTree } from "./DiagramsTree.js";
import { DocsTree } from "./DocsTree.js";
import { DocEditor } from "./DocEditor.js";
import type { ProjectTree, TreeItem } from "./api.js";
import { diffView } from "../core/diff.js";
import type { Version } from "../core/versions.js";
import { addChild, arrived, discard, edit, isDirty, openDraft, pinOp, pinsWith, same, type Draft } from "./draft.js";
import { docName, fetchHome, homeOf, isNavState, navKey, parseHash, routeHash, type NavState, type OpenDoc } from "./nav.js";
import ArrowLeft from "lucide-react/icons/arrow-left";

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

/** How a move is written to the browser's history: a new entry, over this one, or not at all (back/forward). */
type NavMode = "push" | "replace" | "none";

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
  /** The panel the right-hand icon bar has open (Properties by default), and whether the bar is collapsed. */
  const [bar, setBar] = useState<BarPanel | null>("properties");
  const [barCollapsed, setBarCollapsed] = useState(false);
  const propsOpen = bar === "properties";
  const setPropsOpen = (open: boolean) => setBar(open ? "properties" : null);
  /** The Project panel's tree, and the project doc open beside the canvas. */
  const [tree, setTree] = useState<ProjectTree | null>(null);
  const [openDoc, setOpenDoc] = useState<OpenDoc | null>(null);
  const openDocRef = useRef<OpenDoc | null>(null);
  openDocRef.current = openDoc;
  /** This tab's place in its history, and a step we are taking back ourselves (a cancelled leave). */
  const navIdx = useRef(isNavState(history.state) ? history.state.idx : 0);
  const reverting = useRef(false);
  /** The Toolbox: module types from toolbox.yaml and types/*.yaml. */
  const [toolbox, setToolbox] = useState<ToolboxData | null>(null);
  const refreshToolbox = useCallback(() => void api.toolbox().then(setToolbox, () => undefined), []);
  const onProjectChanged = useRef(props.onProjectChanged);
  onProjectChanged.current = props.onProjectChanged;
  const [views, setViews] = useState<ViewSummary[]>([]);
  const [trail, setTrail] = useState<string[]>([]);
  /** The open View as a local draft: human edits stay here until Save (AI changes save at once, over MCP). */
  const [draft, setDraftState] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  /** Change the draft now: the ref is current at once, so Save (Ctrl+S) right after an edit saves it. */
  const update = useCallback((fn: (d: Draft | null) => Draft | null) => {
    const next = fn(draftRef.current);
    draftRef.current = next;
    setDraftState(next);
  }, []);
  const view = draft?.view ?? null;
  const dirty = isDirty(draft);
  /** A Save in flight: the store's echo of it is not an AI change. */
  const saving = useRef(false);
  /** Leaving with unsaved changes: what to do after Save or Don't save. */
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);
  /** A module just added: select it once it is drawn. */
  const selectNext = useRef<Set<string> | null>(null);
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
  /** A past version of the open View, shown read-only over the canvas with its diff against now. */
  const [past, setPast] = useState<Version<View> | null>(null);
  /** The View menu, under the View's name in the breadcrumb. */
  const [viewMenu, setViewMenu] = useState<{ x: number; y: number } | null>(null);
  /** Bumped by our own restores, so the History list reloads. */
  const [restores, setRestores] = useState(0);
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
  const refreshTree = useCallback(async () => {
    setTree(await api.tree());
  }, []);

  const refreshPending = useCallback(async () => {
    const l = await api.approvals();
    setPending(l.filter((p) => p.status === "pending").length);
  }, []);

  const trailRef = useRef<string[]>([]);
  trailRef.current = trail;
  /** Counts View opens, so a late breadcrumb refresh never overwrites a newer place. */
  const navSeq = useRef(0);

  /** Write where we are to the browser's history (#/view/<id> or #/doc/<path>). */
  const writeRoute = useCallback((nextTrail: string[], doc: OpenDoc | null, mode: NavMode, overView = false) => {
    if (mode === "none") return;
    if (mode === "push") navIdx.current += 1;
    const state: NavState = { sv: 1, idx: navIdx.current, trail: nextTrail, doc, ...(overView ? { overView } : {}) };
    if (mode === "push") history.pushState(state, "", routeHash(nextTrail, doc));
    else history.replaceState(state, "", routeHash(nextTrail, doc));
  }, []);

  /**
   * Open a View (closing any Doc, unless one is given to open over it). Only the last id counts:
   * the breadcrumb is worked out from the data (the modules that link down to the View), never
   * from click history, so a reload, a pasted link, a Doc or a save cannot lose the way up.
   */
  const goTo = useCallback(
    async (wanted: string[], opts: { keepHighlight?: boolean; mode?: NavMode; doc?: OpenDoc | null } = {}) => {
      const id = wanted[wanted.length - 1];
      if (!id) return;
      navSeq.current += 1;
      const doc = opts.doc ?? null;
      try {
        const nextTrail = await api.trail(id).then((t) => (t[t.length - 1] === id ? t : [id]), () => [id]);
        // The View already open (a Doc opened or closed over it): its draft stays as it is.
        if (draftRef.current?.view.id !== id) {
          const v = await api.get(id);
          update(() => openDraft(v));
          // Undo is per View and per session.
          undo.current = new UndoStack<View | PinStep>();
          editing.current = null;
        }
        setTrail(nextTrail);
        setOpenDoc(doc);
        const top = trailRef.current[trailRef.current.length - 1];
        // Opening the View already on screen again is not a new place.
        const mode = opts.mode === "push" || opts.mode === undefined ? (top === id && !openDocRef.current && !doc ? "replace" : "push") : opts.mode;
        writeRoute(nextTrail, doc, mode);
        setMenu(null);
        setPreview(null);
        if (!opts.keepHighlight) (setHighlight(new Set()), setActiveGap(null));
      } catch {
        show("Linked view not found");
      }
    },
    [show, update, writeRoute],
  );

  /** Open a Doc over the View: a new place in history. */
  const openDocAt = useCallback(
    (doc: OpenDoc) => {
      const cur = openDocRef.current;
      if (cur?.path === doc.path) return setOpenDoc(doc);
      setOpenDoc(doc);
      writeRoute(trailRef.current, doc, "push", !cur);
    },
    [writeRoute],
  );

  /** Back to the View under the Doc: a step back when that is where we came from, else a new place. */
  const closeDoc = useCallback(() => {
    if (!openDocRef.current) return;
    const st = history.state as unknown;
    if (isNavState(st) && st.overView && st.doc && st.idx > 0) return history.back();
    setOpenDoc(null);
    writeRoute(trailRef.current, null, "push");
  }, [writeRoute]);

  /** Leave the open View (another View, a project, drill down): with unsaved changes, ask first. */
  const leave = useCallback((go: () => void) => {
    if (isDirty(draftRef.current)) setLeaving({ go });
    else go();
  }, []);

  /** Where a history entry (or a pasted URL) points: the trail down to its View, and its Doc. */
  const resolve = useCallback(async (st: unknown, hash: string, list: ViewSummary[]) => {
    const known = (ids: string[]) => ids.filter((id) => list.some((v) => v.id === id));
    const home = homeOf(list, await fetchHome(api.home));
    const homeTrail = home ? [home.id] : [];
    if (isNavState(st)) {
      const t = known(st.trail);
      return { trail: t.length ? t : homeTrail, doc: st.doc };
    }
    const p = parseHash(hash);
    if (!p) return { trail: homeTrail, doc: null };
    if ("view" in p) {
      const doc = p.doc ? { path: p.doc, name: docName(p.doc) } : null;
      if (!list.some((v) => v.id === p.view)) return { trail: homeTrail, doc };
      return { trail: [p.view], doc };
    }
    if ("doc" in p) return { trail: trailRef.current.length ? trailRef.current : homeTrail, doc: { path: p.doc, name: docName(p.doc) } };
    const t = known(p.trail);
    return { trail: t.length ? t : homeTrail, doc: null };
  }, []);

  // Open where the URL says, else on the project's System Overview (or the first View there is).
  useEffect(() => {
    void api.flags().then((f) => setExp(f.experimental), () => undefined);
    refreshToolbox();
    void refreshSide().catch(() => undefined);
    void api.settings().then(setSettings, () => undefined);
    void refreshPending().catch(() => undefined);
    void refreshViews().then(async (list) => {
      const at = await resolve(history.state, location.hash, list);
      if (at.trail.length) await goTo(at.trail, { mode: "replace", doc: at.doc });
      setLoaded(true);
    });
  }, [refreshViews, refreshSide, refreshPending, goTo, refreshToolbox, resolve]);

  // Browser back and forward: go where the entry says. Leaving a View with unsaved changes asks first;
  // the step is undone while it asks, and taken again on Save or Don't save.
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      if (reverting.current) return void (reverting.current = false);
      const to = isNavState(e.state) ? e.state.idx : navIdx.current + 1;
      const apply = async () => {
        const list = await refreshViews().catch(() => views);
        const at = await resolve(e.state, location.hash, list);
        navIdx.current = to;
        if (!isNavState(e.state)) writeRoute(at.trail, at.doc, "replace");
        if (at.trail.length) await goTo(at.trail, { mode: "none", doc: at.doc });
      };
      const st = e.state as unknown;
      const target = isNavState(st) ? st.trail[st.trail.length - 1] : undefined;
      const leavingView = target !== draftRef.current?.view.id;
      const delta = to - navIdx.current;
      if (leavingView && isDirty(draftRef.current) && isNavState(st) && delta !== 0) {
        reverting.current = true;
        history.go(-delta);
        setLeaving({ go: () => history.go(delta) });
        return;
      }
      void apply();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [goTo, resolve, refreshViews, writeRoute, views]);

  /** Back: a step back in this tab's history; at its start, out of the Doc, then up the trail. */
  const canBack = navIdx.current > 0 || !!openDoc || trail.length > 1;
  const back = useCallback(() => {
    if (navIdx.current > 0) return history.back();
    if (openDocRef.current) return closeDoc();
    const t = trailRef.current;
    if (t.length > 1) leave(() => void goTo(t.slice(0, -1)));
  }, [closeDoc, goTo, leave]);
  const goHome = useCallback(() => {
    void fetchHome(api.home).then((rootId) => {
      const home = homeOf(views, rootId);
      if (home) leave(() => void goTo([home.id]));
    });
  }, [views, goTo, leave]);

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
          const root = list ? homeOf(list, await fetchHome(api.home)) : undefined;
          if (root) await goTo([root.id], { mode: "replace" });
          return;
        }
        // Any View's links may move the way up to this one: work the breadcrumb out again.
        const seq = navSeq.current;
        void api.trail(open.id).then((t) => {
          // Not if the person has gone somewhere since.
          if (seq !== navSeq.current || trailRef.current[trailRef.current.length - 1] !== open.id) return;
          if (t[t.length - 1] === open.id && t.join("/") !== trailRef.current.join("/")) setTrail(t);
        }, () => undefined);
        if (e.id !== open.id) return;
        if (e.removed) return show("This view was removed");
        // Our own Save coming back: Save checks the store again when it is done.
        if (saving.current) return;
        const fresh = await api.get(e.id).catch(() => null);
        // With a draft open, an AI change is held (View changed by AI), never merged.
        if (fresh && !saving.current) update((d) => d && arrived(d, fresh));
      })();
    });
    const side = () => void refreshSide().catch(() => undefined);
    es.addEventListener("project", () => onProjectChanged.current());
    es.addEventListener("types", () => refreshToolbox());
    es.addEventListener("gap", side);
    es.addEventListener("pins", side);
    // A doc written (by the AI over MCP, or a person): the Docs panel reads the tree again.
    es.addEventListener("doc", () => setChangeCount((n) => n + 1));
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
          leave(() => void goTo(o.trail.length ? o.trail : [o.view_id]));
        })
        .catch(() => undefined);
    });
    return () => es.close();
  }, [refreshViews, refreshSide, refreshPending, goTo, show, refreshToolbox, update, leave]);

  // The bar's panels and an open doc take width from the canvas too: fit the View to it again.
  const sideLayout = `${bar}|${barCollapsed}|${openDoc ? 1 : 0}`;
  const firstLayout = useRef(true);
  useEffect(() => {
    if (firstLayout.current) return void (firstLayout.current = false);
    const t = setTimeout(() => void flow.current?.fitView({ duration: 150 }), 200);
    return () => clearTimeout(t);
  }, [sideLayout]);

  // The tree (the Project panel, and the Toolbox's Docs in the project's spec format): read again on every live change.
  const specFormat = settings?.spec_format;
  useEffect(() => {
    void refreshTree().catch(() => undefined);
  }, [bar, changeCount, specFormat, refreshTree]);

  // Closing the tab or reloading with unsaved changes: the browser asks.
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [dirty]);

  const openPanel = useCallback((p: PanelState, replace = false) => {
    setPanel((stack) => {
      const top = stack[stack.length - 1];
      if (replace || (top && top.kind === p.kind && (p.kind === "gaps" || p.kind === "docs"))) return [p];
      return [...stack, p];
    });
  }, []);
  const togglePanel = (kind: "gaps" | "docs" | "sources" | "versions") =>
    setPanel((stack) => (stack.length === 1 && stack[0]!.kind === kind ? [] : [{ kind }]));

  const onBadge = useCallback((moduleId: string, _kind: BadgeKind) => openPanel({ kind: "module", moduleId }, true), [openPanel]);

  const changes = useMemo(() => docs?.openspec?.changes ?? [], [docs]);
  /** The store's pins with the draft's adds and removes. */
  const draftPins = draft?.pins;
  const shownPins = useMemo(() => pinsWith(pins, draftPins ?? []), [pins, draftPins]);
  /** The Views there are, with Sub Views made in the draft (saved with it). */
  const draftChildren = draft?.children;
  const allViews = useMemo(
    () => [...views, ...(draftChildren ?? []).filter((c) => !views.some((v) => v.id === c.id)).map(summarize)],
    [views, draftChildren],
  );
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
      const selected = selectNext.current ?? new Set(prev.filter((n) => n.selected).map((n) => n.id));
      selectNext.current = null;
      const extras: ExtraNode[] = seq ? seq.nodes : exp ? laneNodes(view) : [];
      const typeOf = new Map((toolbox?.types ?? []).map((t) => [t.id, t]));
      const modules = view.modules.map((m): ModuleNodeType => {
        const t = m.type ? typeOf.get(m.type) : undefined;
        const info = moduleInfo(view, m, shownPins, shownGaps, changes);
        return {
          id: m.id,
          type: "module",
          position: seq?.positions.get(m.id) ?? { x: m.x, y: m.y },
          ...(seq ? { draggable: false, style: { width: PARTICIPANT_WIDTH } } : {}),
          selected: selected.has(m.id),
          data: {
            name: m.name,
            ...(t ? { kind: { name: t.name, icon: t.icon, color: t.color, w: t.size.w, h: t.size.h } } : {}),
            link: linkState(m, allViews),
            highlight: highlight.has(m.id),
            badges: { spec: info.specs.length, doc: info.docs.length, gap: info.gaps.length, history: info.history.length },
            onBadge,
          },
        };
      });
      return [...extras, ...modules];
    });
  }, [view, seq, allViews, shownPins, shownGaps, changes, highlight, onBadge, exp, toolbox]);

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

  /** A person's change to the open View: it goes in the draft (not the store), keeping the old one for undo. */
  const commit = useCallback(
    (next: View, text?: string, field?: string) => {
      const d = draftRef.current;
      if (!d || same(next, d.view)) return;
      // Typing in one field is one undo step: only its first edit keeps the View as it was.
      if (!field || editing.current !== field) undo.current.push(d.view);
      editing.current = field ?? null;
      update((cur) => cur && edit(cur, next));
      if (text) show(text, true);
    },
    [update, show],
  );

  /** Save: the draft goes to the store as one version. Over an AI change only when asked (`over`). */
  const saveDraft = useCallback(
    async (over = false): Promise<boolean> => {
      const d = draftRef.current;
      if (!d || !isDirty(d)) return true;
      if (d.remote && !over) {
        show("View changed by AI: reload it, or save over it");
        return false;
      }
      saving.current = true;
      try {
        for (const c of d.children) await api.save(c);
        for (const op of d.pins) await (op.add ? api.addPin(op.pin) : api.removePin(op.pin));
        const stored = same(d.view, d.saved) && !d.remote ? d.saved : await api.save(d.view);
        await Promise.all([refreshViews(), refreshSide()]).catch(() => undefined);
        // An AI change that landed while we saved.
        const fresh = await api.get(stored.id).catch(() => null);
        update((cur) => {
          if (!cur) return cur;
          // Edits made while saving stay in the draft.
          const next = cur.view !== d.view ? { ...openDraft(stored), view: cur.view } : openDraft(stored);
          return fresh ? arrived(next, fresh) : next;
        });
        editing.current = null;
        show("Saved");
        return true;
      } catch (e) {
        show((e as Error).message);
        return false;
      } finally {
        saving.current = false;
      }
    },
    [update, refreshViews, refreshSide, show],
  );

  /** Discard / Don't save: the draft goes and nothing reaches the store. */
  const discardDraft = useCallback(() => {
    update((d) => d && discard(d));
    undo.current = new UndoStack<View | PinStep>();
    editing.current = null;
  }, [update]);

  /** History: preview a version read-only (click it again to go back to the live View). */
  const pickVersion = useCallback(
    async (n: number) => {
      const id = viewRef.current?.id;
      if (!id) return;
      if (past?.n === n && past.data.id === id) return setPast(null);
      try {
        setPast(await api.version(id, n));
      } catch (e) {
        show((e as Error).message);
      }
    },
    [past, show],
  );

  /** Restore: the version is written as a new one; nothing is deleted. Unsaved edits are asked about first. */
  const restoreVersion = (n: number) =>
    leave(() => {
      const id = viewRef.current?.id;
      if (!id) return;
      void api.restoreVersion(id, n).then(
        (fresh) => {
          update((d) => d && arrived(d, fresh));
          setPast(null);
          setRestores((r) => r + 1);
          show(`Restored v${n}`);
        },
        (e: Error) => show(e.message),
      );
    });

  // A preview belongs to one View.
  useEffect(() => setPast(null), [view?.id]);
  // The View menu closes on a click anywhere else.
  useEffect(() => {
    if (!viewMenu) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest?.('[data-testid="sv-view-menu"], [data-testid="sv-view-menu-btn"]')) setViewMenu(null);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [viewMenu]);

  saveBends.current = (id, bends) => {
    if (!view) return;
    const clean = cleanBends(bends);
    commit({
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
    selectNext.current = new Set([module.id]);
    commit(byHand(next), `Added ${name}`);
  };

  /** Tidy layout: a person asked, so every module may move. Undo puts them back. */
  const tidy = async () => {
    if (!view || view.kind === "sequence") return;
    const sizes = Object.fromEntries(
      nodes.filter((n) => n.type === "module" && n.measured?.width && n.measured.height).map((n) => [n.id, { w: n.measured!.width!, h: n.measured!.height! }]),
    );
    try {
      // Laid out on the server (ELK), kept in the draft.
      const laid = await api.layout(view.id, { sizes, view, save: false });
      commit(laid, "Tidied");
      setTimeout(() => void flow.current?.fitView({ duration: 200 }), 60);
    } catch (e) {
      show((e as Error).message);
    }
  };

  /** Add or remove a pin (the Properties panel), in the draft, as an undo step. */
  const setPin = useCallback(
    (pin: Pin, add: boolean, record = true) => {
      update((d) => d && pinOp(d, { pin, add }));
      if (record) {
        undo.current.push({ pin, added: add });
        editing.current = null;
      }
    },
    [update],
  );

  // Undo and redo change the draft. After a Save they still work (this session); the next Save keeps the result.
  const runRedo = useCallback(() => {
    editing.current = null;
    const step = undo.current.popRedo();
    if (!step) return;
    if (isPinStep(step)) {
      setPin(step.pin, step.added, false);
      undo.current.pushBack(step);
      return show("Redone");
    }
    const cur = draftRef.current;
    if (cur) undo.current.pushBack(cur.view);
    if (step.id === cur?.view.id) update((d) => d && edit(d, step));
    show("Redone");
  }, [show, setPin, update]);

  const runUndo = useCallback(() => {
    editing.current = null;
    const step = undo.current.pop();
    if (!step) return;
    if (isPinStep(step)) {
      setPin(step.pin, !step.added, false);
      undo.current.pushRedo(step);
      return show("Undone");
    }
    const cur = draftRef.current;
    if (cur) undo.current.pushRedo(cur.view);
    if (step.id === cur?.view.id) update((d) => d && edit(d, step));
    show("Undone");
  }, [show, setPin, update]);

  const backRef = useRef(back);
  backRef.current = back;
  /** Backspace is not Back while something is selected (it deletes) or a dialog or menu is open. */
  const navBlocked = useRef<(key: string) => boolean>(() => false);
  navBlocked.current = (key: string) =>
    !!leaving ||
    !!pickerFor ||
    !!dialog ||
    !!menu ||
    showSettings ||
    (key === "Backspace" && (nodesRef.current.some((n) => n.selected) || selectedEdges.size > 0));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const mod0 = e.ctrlKey || e.metaKey;
      // Ctrl/Cmd+S saves, from anywhere (a field being typed in is applied first).
      if (mod0 && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) el.blur();
        void saveDraft();
        return;
      }
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      // Back and forward. Backspace with modules or connections selected deletes them instead.
      const nav = navKey(e);
      if (nav && !navBlocked.current(e.key)) {
        e.preventDefault();
        if (nav === "back") backRef.current();
        else history.forward();
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        runUndo();
      }
      if (mod && ((e.shiftKey && e.key.toLowerCase() === "z") || e.key.toLowerCase() === "y")) {
        e.preventDefault();
        runRedo();
      }
      if (e.key === "Escape") (setMenu(null), setViewMenu(null), setLasso(false));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [runUndo, runRedo, saveDraft]);

  const moduleOf = (id: string | null | undefined) => view?.modules.find((m) => m.id === id);
  const menuModule = moduleOf(menu?.moduleId);
  const menuLink = menuModule ? linkState(menuModule, allViews) : null;
  const pickerModule = moduleOf(pickerFor);

  const link = async (moduleId: string, targetId: string) => {
    if (!view) return;
    setPickerFor(null);
    const target = allViews.find((v) => v.id === targetId);
    const was = moduleOf(moduleId)?.linked_view_id;
    commit(linkModule(view, moduleId, targetId), `${was ? "Link changed" : "Linked"} to ${target?.name ?? targetId}`);
  };

  const newSub = async (moduleId: string) => {
    if (!view) return;
    setPickerFor(null);
    const { parent, child } = newSubView(view, moduleId, allViews.map((v) => v.id));
    // The Sub View is saved with this View, on Save.
    update((d) => d && addChild(d, child));
    commit(parent, `New sub-view “${child.name}” linked`);
  };

  const remove = async (moduleId: string) => {
    if (!view) return;
    setMenu(null);
    commit(unlinkModule(view, moduleId), "Link removed");
  };

  const drill = (moduleId: string) => {
    const mod = moduleOf(moduleId);
    if (!mod?.linked_view_id) return;
    const state = linkState(mod, allViews);
    if (state.kind === "missing") return show("Linked view not found");
    const to = mod.linked_view_id;
    leave(() => void goTo([...trail, to]));
  };

  const focusGap = (g: Gap) => {
    const mark = () => (setHighlight(new Set(g.module_ids)), setActiveGap(g.id));
    if (g.view_id === view?.id) return mark();
    leave(() => void (async () => (await goTo(await api.trail(g.view_id).catch(() => [g.view_id]), { keepHighlight: true }), mark()))());
  };

  const makeFeature = async (name: string) => {
    if (!view) return;
    setDialog(null);
    const { view: next, feature } = addFeature(view, name, selectedIds);
    commit(next, `Feature “${feature.name}” made`);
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

  const draftFromDoc = useCallback(
    (path: string, index: number) =>
      leave(() =>
        void (async () => {
          try {
            const v = await api.draftView(path, index);
            await refreshViews();
            await goTo([v.id]);
            show(`Draft View “${v.name}”`);
          } catch (e) {
            show((e as Error).message);
          }
        })(),
      ),
    [refreshViews, goTo, show, leave],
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
  const projectName = props.projects.find((p) => p.slug === props.project)?.name ?? props.project;
  const milestones = [...new Set(gaps.map((g) => g.milestone).filter((m): m is string => !!m))].sort();
  const top = panel[panel.length - 1];
  const TITLES: Partial<Record<PanelState["kind"], string>> = { gaps: "Gaps", sources: "Sources", docs: "Docs", versions: "History" };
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
        <ProjectSelect
          projects={props.projects}
          project={props.project}
          onSwitch={(slug) => leave(() => props.onSwitch(slug))}
          onNew={() => leave(props.onNew)}
        />
        <div className="sv-nav" data-testid="sv-nav">
          <button
            type="button"
            className="sv-icon-btn sv-nav-back"
            aria-label="Back"
            title="Back (Alt+Left)"
            data-testid="sv-back"
            disabled={!canBack}
            onClick={back}
          >
            <ArrowLeft size={16} aria-hidden />
          </button>
          <span className="sv-crumb">
            <button type="button" data-testid="sv-crumb-project" title="System Overview" onClick={goHome}>
              {projectName}
            </button>
            <span className="sv-crumb-sep">›</span>
          </span>
        <nav className="sv-crumbs" aria-label="Breadcrumbs" data-testid="sv-crumbs">
          {trail.map((id, i) => (
            <span key={`${id}-${i}`} className="sv-crumb">
              {i > 0 && <span className="sv-crumb-sep">›</span>}
              {i < trail.length - 1 ? (
                <button type="button" onClick={() => leave(() => void goTo(trail.slice(0, i + 1)))}>
                  {nameOf(id)}
                </button>
              ) : openDoc ? (
                <button type="button" onClick={closeDoc}>
                  {view?.name ?? nameOf(id)}
                </button>
              ) : view ? (
                <button
                  type="button"
                  className="sv-crumb-current"
                  aria-current="page"
                  aria-haspopup="menu"
                  aria-expanded={!!viewMenu}
                  data-testid="sv-view-menu-btn"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setViewMenu((m) => (m ? null : { x: r.left, y: r.bottom + 4 }));
                  }}
                >
                  {view.name}
                </button>
              ) : (
                <span aria-current="page">{nameOf(id)}</span>
              )}
            </span>
          ))}
          {openDoc && (
            <span className="sv-crumb">
              <span className="sv-crumb-sep">›</span>
              <span aria-current="page" data-testid="sv-crumb-doc">
                {openDoc.name}
              </span>
            </span>
          )}
        </nav>
        </div>
        {view?.draft && <span className="sv-chip sv-chip-draft">draft</span>}
        {dirty && (
          <div className="sv-save" role="group" aria-label="Unsaved changes" data-testid="sv-unsaved">
            <span className="sv-save-note">Unsaved changes</span>
            <button type="button" className="sv-btn" onClick={discardDraft} data-testid="sv-discard">
              Discard
            </button>
            <button
              type="button"
              className="sv-btn sv-btn-primary"
              onClick={() => void saveDraft()}
              title="Save (Ctrl+S)"
              data-testid="sv-save"
            >
              Save
            </button>
          </div>
        )}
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
        </div>
      </header>
      <div className="sv-main">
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
              if (id) void api.get(id).then((fresh) => update((d) => d && arrived(d, fresh)), () => undefined);
            }}
          />
        )}
        <div className="sv-body" hidden={!!review}>
          {view && (
          <Toolbox
            toolbox={toolbox}
            onAdd={(t) => addTyped(t)}
            {...(tree ? { docTypes: tree.doc_types } : {})}
            onNewDoc={(type) =>
              void api.newDoc(type).then(
                (item) => (openDocAt({ path: item.ref, name: item.group ? `${item.group} / ${item.name}` : item.name }), void refreshTree().catch(() => undefined)),
                (e: Error) => show(e.message),
              )
            }
          />
        )}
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
            {draft?.remote && (
              <div className="sv-conflict" role="alert" data-testid="sv-conflict">
                <span>
                  <strong>View changed by AI.</strong> Reload loses your changes; Save over it replaces the AI's.
                </span>
                <button type="button" className="sv-btn" onClick={discardDraft} data-testid="sv-conflict-reload">
                  Reload
                </button>
                <button type="button" className="sv-btn sv-btn-danger" onClick={() => void saveDraft(true)} data-testid="sv-conflict-save">
                  Save over it
                </button>
              </div>
            )}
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
                  views={allViews}
                  theme={theme}
                  testId="sv-follow-canvas"
                />
              </div>
            )}
            {past && view && past.data.id === view.id && (
              <div className="sv-follow" data-testid="sv-version-preview">
                <div className="sv-follow-bar">
                  <span>
                    <strong>v{past.n}</strong>
                    {past.name ? ` · ${past.name}` : ""} · {past.by} · {ago(past.at)}
                  </span>
                  <button type="button" className="sv-btn sv-btn-primary" onClick={() => restoreVersion(past.n)} data-testid="sv-version-restore">
                    Restore
                  </button>
                  <button type="button" className="sv-btn" aria-label="Back to the live View" onClick={() => setPast(null)}>
                    Live
                  </button>
                </div>
                <DiffCanvas
                  key={`${past.data.id}-v${past.n}`}
                  diff={diffView(view, past.data)}
                  side="overlay"
                  views={allViews}
                  theme={theme}
                  testId="sv-version-canvas"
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
                commit(connect(view, c.source, c.target).view, "Connected");
              }}
              onConnectEnd={(e, state) => {
                // Dropped on a module's body rather than on a handle: connect to that module.
                if (state.isValid || !state.fromNode || !view || view.kind === "sequence") return;
                const pt = "changedTouches" in e ? e.changedTouches[0]! : e;
                const el = document.elementFromPoint(pt.clientX, pt.clientY)?.closest(".react-flow__node");
                const to = el?.getAttribute("data-id");
                if (!to || to === state.fromNode.id || !view.modules.some((m) => m.id === to)) return;
                commit(connect(view, state.fromNode.id, to).view, "Connected");
              }}
              onDelete={({ nodes: gone, edges: cut }) => {
                if (!view) return;
                let next = view;
                for (const n of gone) if (n.type === "module" && next.modules.some((m) => m.id === n.id)) next = removeModule(next, n.id);
                for (const e of cut) if (next.connections.some((c) => c.id === e.id)) next = removeConnection(next, e.id);
                if (next !== view) commit(next, "Deleted");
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
                commit({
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
              onPaneClick={() => (setMenu(null), setViewMenu(null), setHighlight(new Set()), setActiveGap(null))}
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
          {openDoc && (
            <DocEditor
              key={openDoc.path}
              path={openDoc.path}
              name={openDoc.name}
              backTo={view?.name ?? "the View"}
              onClose={closeDoc}
              onSaved={() => void refreshTree().catch(() => undefined)}
              onError={show}
            />
          )}
          {/* Properties steps aside while Docs, Sources or another side panel is open. */}
          {view && !seq && propsOpen && !top && !barCollapsed && (
            <Properties
              key={`${view.id}:${propsTarget.module?.id ?? propsTarget.connection?.id ?? (propsTarget.many ? "many" : "view")}`}
              view={view}
              {...propsTarget}
              size={(id) => {
                const n = nodes.find((x) => x.id === id);
                return { w: n?.measured?.width ?? 160, h: n?.measured?.height ?? 44 };
              }}
              types={toolbox?.types ?? []}
              pins={shownPins}
              docPaths={docPaths}
              onChange={(next, field) => commit(next, undefined, field)}
              onFieldDone={() => (editing.current = null)}
              onPin={(path, add) => {
                const m = propsTarget.module;
                if (m) setPin({ path, kind: "module", view_id: view.id, module_id: m.id }, add);
              }}
              onOpenDoc={(path) => openPanel({ kind: "doc", path })}
              onHistory={() => openPanel({ kind: "versions" }, true)}
              onDeleteConnection={(id) => (setSelectedEdges(new Set()), commit(removeConnection(view, id), "Deleted"))}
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
                    onGap={(g) => focusGap(g)}
                    onFeature={(ids) => (setHighlight(new Set(ids)), setActiveGap(null))}
                  />
                )}
                {top.kind === "sources" && <SourcesPanel version={changeCount} />}
                {top.kind === "versions" && view && (
                  <VersionsPanel viewId={view.id} refresh={changeCount + restores} active={past?.n ?? null} onPick={(n) => void pickVersion(n)} />
                )}
                {top.kind === "docs" && <DocsPanel index={docs} onOpen={(p) => openPanel(p)} onImport={importFolder} />}
                {top.kind === "doc" && <DocView path={top.path} onDraft={(p, i) => draftFromDoc(p, i)} />}
                {top.kind === "change" && <ChangeView id={top.id} />}
                {top.kind === "module" && view && moduleOf(top.moduleId) && (
                  <ModulePanel
                    info={moduleInfo(view, moduleOf(top.moduleId)!, shownPins, shownGaps, changes)}
                    showGaps={exp}
                    onOpen={(p) => openPanel(p)}
                    onGap={(g) => focusGap(g)}
                  />
                )}
              </div>
            </aside>
          )}
          {bar === "diagrams" && !top && !barCollapsed && (
            <DiagramsTree
              project={props.project}
              tree={tree}
              activeView={view?.id ?? null}
              onOpenView={(id) => leave(() => void api.trail(id).then((t) => goTo(t), () => goTo([id])))}
              onChanged={async () => {
                await Promise.all([refreshTree(), refreshViews()]);
              }}
              onDeleted={(i: TreeItem) => {
                // The open View went: back to the System Overview (or what is left).
                if (view?.id === i.ref)
                  void Promise.all([refreshViews(), fetchHome(api.home)]).then(([list, rootId]) => {
                    const next = homeOf(list.filter((v) => v.id !== i.ref), rootId);
                    if (next) void goTo([next.id], { mode: "replace" });
                    else update(() => null);
                  });
                show(`Deleted ${i.name}`);
              }}
              onError={show}
              onClose={() => setBar(null)}
            />
          )}
          {bar === "docs" && !top && !barCollapsed && (
            <DocsTree
              project={props.project}
              tree={tree}
              activeDoc={openDoc?.path ?? null}
              onOpenDoc={(i: TreeItem) => openDocAt({ path: i.ref, name: i.group ? `${i.group} / ${i.name}` : i.name })}
              onChanged={refreshTree}
              onRenamed={(i: TreeItem, name) => setOpenDoc((d) => (d && d.path === i.ref ? { ...d, name } : d))}
              onDeleted={(i: TreeItem) => {
                if (openDoc?.path === i.ref) (setOpenDoc(null), writeRoute(trail, null, "replace"));
                show(`Deleted ${i.name}`);
              }}
              onError={show}
              onClose={() => setBar(null)}
            />
          )}
        </div>
        <RightBar
          open={review || top ? null : bar}
          collapsed={barCollapsed}
          onOpen={(p) => (setReview(null), setPanel([]), setBar(p))}
          onSettings={() => setShowSettings(true)}
          onHome={() => (setReview(null), goHome())}
          onCollapse={setBarCollapsed}
        />
      </div>

      {viewMenu && view && (
        <ul className="sv-menu" role="menu" style={{ left: viewMenu.x, top: viewMenu.y }} data-testid="sv-view-menu">
          <MenuItem label="Version history" onClick={() => (setViewMenu(null), openPanel({ kind: "versions" }, true))} />
        </ul>
      )}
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
          views={allViews}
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

      {leaving && (
        <LeaveDialog
          name={view?.name ?? "this View"}
          onSave={() =>
            void saveDraft().then((ok) => {
              if (!ok) return;
              const go = leaving.go;
              setLeaving(null);
              go();
            })
          }
          onDontSave={() => {
            const go = leaving.go;
            discardDraft();
            setLeaving(null);
            go();
          }}
          onCancel={() => setLeaving(null)}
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
            <button type="button" onClick={() => (setToast(null), runUndo())}>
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
