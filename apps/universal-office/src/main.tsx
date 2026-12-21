import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/globals.css";
import { mountPluginHostGlobals } from "./runtime/pluginHostGlobals";
import { App } from "./App";

mountPluginHostGlobals();

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
