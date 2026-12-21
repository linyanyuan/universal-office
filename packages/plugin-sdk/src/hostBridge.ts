/**
 * Shared Host Bridge contract between the Universal Office host runtime
 * and externally loaded `.uop` ESM plugin bundles (`uplugin://`).
 *
 * External plugin builds alias `react`, `react-dom`, `react/jsx-runtime`,
 * and `@uoffice/plugin-sdk` to thin virtual ESM shims reading from
 * `globalThis[UOFFICE_SHARED_GLOBAL]` so plugins share the host's single
 * React & SDK instance without relying on dynamic import maps.
 */

export const UOFFICE_SHARED_GLOBAL = "__UOFFICE_SHARED__" as const;

export interface UOfficeSharedHostBridge {
  version: string;
  react: unknown;
  reactDom: unknown;
  jsxRuntime: unknown;
  pluginSdk: unknown;
}

/**
 * Safely retrieves the host-mounted shared module bridge from `globalThis`.
 * Returns `undefined` when running outside the Universal Office host runtime
 * (e.g., standalone unit tests).
 */
export function getHostSharedBridge(): UOfficeSharedHostBridge | undefined {
  const scope = globalThis as Record<string, unknown>;
  const bridge = scope[UOFFICE_SHARED_GLOBAL];
  if (!bridge || typeof bridge !== "object") {
    return undefined;
  }
  const candidate = bridge as Partial<UOfficeSharedHostBridge>;
  if (typeof candidate.version !== "string") {
    return undefined;
  }
  return candidate as UOfficeSharedHostBridge;
}
