import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/globals.css";
import { installGlobalErrorBuffer } from "./runtime/errorBuffer";
import { mountPluginHostGlobals } from "./runtime/pluginHostGlobals";
import { OverlayHostApp } from "./components/shell/OverlayHostApp";
import { App } from "./App";

installGlobalErrorBuffer();
mountPluginHostGlobals();

const isOverlayMode =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("uoOverlay") === "1";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>{isOverlayMode ? <OverlayHostApp /> : <App />}</StrictMode>
  );
}
