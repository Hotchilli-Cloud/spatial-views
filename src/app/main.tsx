import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import { Root } from "./Projects";
import { applyTheme, readPref, resolveTheme } from "./theme";

// Before the first paint, so there is no flash of the wrong theme.
applyTheme(resolveTheme(readPref()));

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
