import type { LucideIcon } from "lucide-react";
// One file per icon, so the canvas bundle holds only these; the rest load lazily.
import Box from "lucide-react/icons/box";
import Cog from "lucide-react/icons/cog";
import Database from "lucide-react/icons/database";
import FileText from "lucide-react/icons/file-text";
import Globe from "lucide-react/icons/globe";
import ListOrdered from "lucide-react/icons/list-ordered";
import MonitorSmartphone from "lucide-react/icons/monitor-smartphone";
import Plug from "lucide-react/icons/plug";
import Router from "lucide-react/icons/router";
import Server from "lucide-react/icons/server";
import ShieldCheck from "lucide-react/icons/shield-check";
import Users from "lucide-react/icons/users";
import { useEffect, useState } from "react";

/**
 * A module type's lucide icon, by name (kebab-case as in types/*.yaml, or
 * PascalCase). The default types' icons are built in; any other lucide icon is
 * loaded once, on first use, from one lazy chunk.
 */
const BUILT_IN: Record<string, LucideIcon> = {
  Box,
  Cog,
  Database,
  FileText,
  Globe,
  ListOrdered,
  MonitorSmartphone,
  Plug,
  Router,
  Server,
  ShieldCheck,
  Users,
};

export const pascal = (name: string) =>
  name
    .trim()
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");

let all: Record<string, LucideIcon> | null = null;
let loading: Promise<Record<string, LucideIcon>> | null = null;
const loadAll = () => (loading ??= import("lucide-react").then((m) => (all = m.icons as Record<string, LucideIcon>)));

export function TypeIcon(props: { name?: string; size?: number; className?: string }) {
  const key = pascal(props.name ?? "box");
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
  const Shown = Icon ?? (all ? Box : null);
  const size = props.size ?? 16;
  if (!Shown) return <span className={props.className} style={{ display: "inline-block", width: size, height: size }} aria-hidden />;
  return <Shown size={size} strokeWidth={1.9} className={props.className} aria-hidden />;
}
