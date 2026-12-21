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
  act, cache, cloneElement, createContext, createElement, createRef, forwardRef,
  isValidElement, lazy, memo, startTransition, use, useActionState, useCallback,
  useContext, useDebugValue, useDeferredValue, useEffect, useId, useImperativeHandle,
  useInsertionEffect, useLayoutEffect, useMemo, useOptimistic, useReducer, useRef,
  useState, useSyncExternalStore, useTransition, version
} = R;
`;
  }

  if (target === "react-dom" || target === "react-dom/client") {
    return `${guard}
const RD = __bridge.reactDom;
export default RD;
export const {
  createPortal, flushSync, preconnect, prefetchDNS, preinit, preinitModule,
  preload, preloadModule, requestFormReset, useFormState, useFormStatus, version
} = RD;
`;
  }

  if (target === "react/jsx-runtime" || target === "react/jsx-dev-runtime") {
    return `${guard}
const J = __bridge.jsxRuntime;
export default J;
export const Fragment = J.Fragment;
export const jsx = J.jsx;
export const jsxs = J.jsxs;
export const jsxDEV = J.jsxDEV ?? J.jsx;
`;
  }

  // @uoffice/plugin-sdk
  return `${guard}
const SDK = __bridge.pluginSdk;
export default SDK;
export const definePlugin = SDK.definePlugin ?? ((mod) => mod);
export const UOFFICE_SHARED_GLOBAL = SDK.UOFFICE_SHARED_GLOBAL ?? "__UOFFICE_SHARED__";
export const getHostSharedBridge = SDK.getHostSharedBridge ?? (() => globalThis.__UOFFICE_SHARED__);
`;
}

/**
 * Rewrites React and `@uoffice/plugin-sdk` imports into thin ESM shims
 * backed by `window.__UOFFICE_SHARED__`, allowing built `.uop` bundles to
 * execute directly over `uplugin://` without dynamic import maps.
 */
function uofficeSharedBridgePlugin(): Plugin {
  return {
    name: "uoffice-shared-bridge",
    enforce: "pre",
    resolveId(source) {
      if (SHARED_TARGETS.has(source)) {
        return `${SHARED_PREFIX}${source}`;
      }
      return null;
    },
    load(id) {
      if (id.startsWith(SHARED_PREFIX)) {
        return buildSharedShim(id.slice(SHARED_PREFIX.length));
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [uofficeSharedBridgePlugin(), react()],
  server: {
    cors: true,
    headers: {
      "Access-Control-Allow-Origin": "*",
    },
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
        assetFileNames: (assetInfo) =>
          assetInfo.name && assetInfo.name.endsWith(".css")
            ? "style.css"
            : "assets/[name][extname]",
      },
    },
  },
});
