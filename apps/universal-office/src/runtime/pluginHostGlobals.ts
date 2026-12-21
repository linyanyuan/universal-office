import React from "react";
import ReactDOM from "react-dom";
import * as jsxRuntime from "react/jsx-runtime";
import * as pluginSdk from "@uoffice/plugin-sdk";
import {
  UOFFICE_SHARED_GLOBAL,
  type UOfficeSharedHostBridge,
} from "@uoffice/plugin-sdk";

const HOST_SHARED_BRIDGE_VERSION = "0.1.0";

/**
 * Mounts the host's single React, ReactDOM, JSX runtime, and Plugin SDK instances
 * onto `globalThis[UOFFICE_SHARED_GLOBAL]` so externally loaded ESM plugins
 * (`uplugin://` or dev URLs) share one React runtime with the host.
 */
export function mountPluginHostGlobals(): Readonly<UOfficeSharedHostBridge> {
  const bridge: Readonly<UOfficeSharedHostBridge> = Object.freeze({
    version: HOST_SHARED_BRIDGE_VERSION,
    react: React,
    reactDom: ReactDOM,
    jsxRuntime,
    pluginSdk,
  });

  (globalThis as Record<string, unknown>)[UOFFICE_SHARED_GLOBAL] = bridge;
  return bridge;
}
