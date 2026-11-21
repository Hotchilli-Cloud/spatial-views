import { useCallback, useEffect, useState } from "react";

/** The user's choice. Light is the default; "system" follows the OS. */
export type ThemePref = "light" | "dark" | "system";
export type Theme = "light" | "dark";

const KEY = "sv-theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

export function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "dark" || v === "system" ? v : "light";
  } catch {
    return "light";
  }
}

export function resolveTheme(pref: ThemePref): Theme {
  if (pref !== "system") return pref;
  return typeof matchMedia === "function" && matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/** Put the theme on <html>: styles.css picks its token set from data-theme. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

/** The theme preference, the theme it resolves to, and a setter that saves it. */
export function useTheme() {
  const [pref, setPrefState] = useState<ThemePref>(readPref);
  const [theme, setTheme] = useState<Theme>(() => resolveTheme(pref));

  useEffect(() => {
    const update = () => setTheme(resolveTheme(pref));
    update();
    if (pref !== "system" || typeof matchMedia !== "function") return;
    const mq = matchMedia(DARK_QUERY);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [pref]);

  useEffect(() => applyTheme(theme), [theme]);

  const setPref = useCallback((p: ThemePref) => {
    try {
      localStorage.setItem(KEY, p);
    } catch {
      // storage off: the choice lasts for this page only
    }
    setPrefState(p);
  }, []);

  return { pref, theme, setPref };
}
