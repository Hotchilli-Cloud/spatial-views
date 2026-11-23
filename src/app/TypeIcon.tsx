import type { LucideIcon } from "lucide-react";
// One file per icon, so the canvas bundle holds only these; the rest load lazily.
import BookOpen from "lucide-react/icons/book-open";
import Box from "lucide-react/icons/box";
import Boxes from "lucide-react/icons/boxes";
import Cloud from "lucide-react/icons/cloud";
import CloudCog from "lucide-react/icons/cloud-cog";
import Cloudy from "lucide-react/icons/cloudy";
import ClipboardList from "lucide-react/icons/clipboard-list";
import FileCode from "lucide-react/icons/file-code";
import Cog from "lucide-react/icons/cog";
import Database from "lucide-react/icons/database";
import FileText from "lucide-react/icons/file-text";
import Globe from "lucide-react/icons/globe";
import Layers from "lucide-react/icons/layers";
import ListOrdered from "lucide-react/icons/list-ordered";
import MessageSquare from "lucide-react/icons/message-square";
import MonitorSmartphone from "lucide-react/icons/monitor-smartphone";
import Plug from "lucide-react/icons/plug";
import Puzzle from "lucide-react/icons/puzzle";
import Scale from "lucide-react/icons/scale";
import Router from "lucide-react/icons/router";
import Server from "lucide-react/icons/server";
import Shapes from "lucide-react/icons/shapes";
import ShieldCheck from "lucide-react/icons/shield-check";
import Users from "lucide-react/icons/users";
import { useEffect, useState } from "react";

/**
 * A type's or a toolbox's icon: `lucide:<name>` (or a bare lucide name, kebab-
 * or PascalCase), or an SVG file from the toolbox's folder (`src`, a data: URL
 * the server read). The common lucide icons are built in; any other is loaded
 * once, on first use, from one lazy chunk.
 */
const BUILT_IN: Record<string, LucideIcon> = {
  BookOpen,
  Box,
  Boxes,
  Cloud,
  CloudCog,
  Cloudy,
  ClipboardList,
  Cog,
  Database,
  FileCode,
  FileText,
  Globe,
  Layers,
  ListOrdered,
  MessageSquare,
  MonitorSmartphone,
  Plug,
  Puzzle,
  Scale,
  Router,
  Server,
  Shapes,
  ShieldCheck,
  Users,
};

export const pascal = (name: string) =>
  name
    .trim()
    .replace(/^lucide:/, "")
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");

let all: Record<string, LucideIcon> | null = null;
let loading: Promise<Record<string, LucideIcon>> | null = null;
const loadAll = () => (loading ??= import("lucide-react").then((m) => (all = m.icons as Record<string, LucideIcon>)));

export function TypeIcon(props: { name?: string; src?: string; size?: number; className?: string }) {
  const key = pascal(props.name && !props.name.startsWith("./") ? props.name : "box");
  const [, rerender] = useState(0);
  const Icon = BUILT_IN[key] ?? all?.[key];
  useEffect(() => {
    if (Icon || all) return;
    let live = true;
    void loadAll().then(() => live && rerender((n) => n + 1));
    return () => {
      live = false;
    };
  }, [Icon]);
  const size = props.size ?? 16;
  // An SVG file (./icons/x.svg): drawn as an image, so nothing in it runs.
  if (props.src) return <img src={props.src} width={size} height={size} className={props.className} alt="" aria-hidden draggable={false} />;
  const Shown = Icon ?? (all ? Box : null);
  if (!Shown) return <span className={props.className} style={{ display: "inline-block", width: size, height: size }} aria-hidden />;
  return <Shown size={size} strokeWidth={1.9} className={props.className} aria-hidden />;
}
