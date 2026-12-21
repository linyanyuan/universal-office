import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const SHARED_PREFIX = "\0uoffice-shared:";
const SHARED_TARGETS = new Set([
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "@uoffice/plugin-sdk",
]);

function buildSharedShim(target: string): string {
  const guard = `const __bridge = globalThis.__UOFFICE_SHARED__;
if (!__bridge) {
  throw new Error("[Universal Office Plugin] Host bridge globalThis.__UOFFICE_SHARED__ is unavailable.");
}`;
  if (target === "react") {
    return `${guard}
const R = __bridge.react;
export default R;
export const {
  Children, Component, Fragment, Profiler, PureComponent, StrictMode, Suspense,
  cloneElement, createContext, createElement, createRef, forwardRef, isValidElement,
  lazy, memo, startTransition, useCallback, useContext, useDebugValue, useDeferredValue,
  useEffect, useId, useImperativeHandle, useInsertionEffect, useLayoutEffect, useMemo,
  useReducer, useRef, useState, useSyncExternalStore, useTransition, version
} = R;`;
  }
  if (target === "react-dom" || target === "react-dom/client") {
    return `${guard}
const RD = __bridge.reactDom;
export default RD;
export const { createPortal, flushSync, version } = RD;`;
  }
  if (target === "react/jsx-runtime" || target === "react/jsx-dev-runtime") {
    return `${guard}
const J = __bridge.jsxRuntime;
export default J;
export const Fragment = J.Fragment;
export const jsx = J.jsx;
export const jsxs = J.jsxs;
export const jsxDEV = J.jsxDEV ?? J.jsx;`;
  }
  return `${guard}
const SDK = __bridge.pluginSdk;
export default SDK;
export const definePlugin = SDK.definePlugin ?? ((mod) => mod);`;
}

function uofficeSharedBridgePlugin(): Plugin {
  return {
    name: "uoffice-shared-bridge",
    enforce: "pre",
    resolveId(source) {
      return SHARED_TARGETS.has(source) ? `${SHARED_PREFIX}${source}` : null;
    },
    load(id) {
      return id.startsWith(SHARED_PREFIX) ? buildSharedShim(id.slice(SHARED_PREFIX.length)) : null;
    },
  };
}

export default defineConfig({
  plugins: [uofficeSharedBridgePlugin(), react()],
  server: {
    cors: true,
    headers: { "Access-Control-Allow-Origin": "*" },
  },
  build: {
    outDir: "ui",
    emptyOutDir: true,
    sourcemap: false,
    lib: {
      entry: "src/index.ts",
      formats: ["es"],
      fileName: () => "index.js",
    },
    rollupOptions: {
      output: {
        assetFileNames: (info) =>
          info.name && info.name.endsWith(".css") ? "style.css" : "assets/[name][extname]",
      },
    },
  },
});
