import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/globals.css";
import { installGlobalErrorBuffer } from "./runtime/errorBuffer";
import { mountPluginHostGlobals } from "./runtime/pluginHostGlobals";
import { OverlayHostApp } from "./components/shell/OverlayHostApp";
import { DetachedPluginApp } from "./components/shell/DetachedPluginApp";
import { App } from "./App";

installGlobalErrorBuffer();
mountPluginHostGlobals();

const searchParams =
  typeof window !== "undefined"
    ? new URLSearchParams(window.location.search)
    : null;
const isOverlayMode = searchParams?.get("uoOverlay") === "1";
const isDetachedPluginMode = searchParams?.get("uoPluginWindow") === "1";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      {isOverlayMode ? (
        <OverlayHostApp />
      ) : isDetachedPluginMode ? (
        <DetachedPluginApp />
      ) : (
        <App />
      )}
    </StrictMode>
  );
}
