import { create } from "zustand";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import {
  tauriBridge,
  type SyncConfigInput,
  type SyncConfigView,
  type SyncRunResult,
  type SyncStatusView,
  type SyncTestResult,
} from "@/services/tauriBridge";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const DEFAULT_SYNC_STATUS: SyncStatusView = {
  syncing: false,
  lastSyncAt: null,
  lastResult: null,
  history: [],
};

let autoSyncTimer: ReturnType<typeof setInterval> | null = null;
let initInFlight: Promise<void> | null = null;
let syncInFlight = false;

function extractErrorMessage(err: unknown): string {
  if (!err) return "未知错误";
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.detail === "string" && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
  }
  return String(err);
}

function clearAutoSyncTimer(): void {
  if (autoSyncTimer !== null) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
}

function configureAutoSyncTimer(config: SyncConfigView | null): void {
  clearAutoSyncTimer();
  if (
    typeof window === "undefined" ||
    !config ||
    !config.enabled ||
    config.provider === "none" ||
    !config.autoSync
  ) {
    return;
  }
  const intervalMs = Math.max(1, Math.round(config.intervalMins || 1)) * 60_000;
  autoSyncTimer = setInterval(() => {
    void useSyncStore.getState().syncNow(true);
  }, intervalMs);
}

interface SyncStoreState {
  config: SyncConfigView | null;
  status: SyncStatusView;
  loading: boolean;
  testing: boolean;
  initialized: boolean;
  lastError: string | null;

  init: () => Promise<void>;
  refresh: () => Promise<void>;
  saveConfig: (input: SyncConfigInput) => Promise<SyncConfigView>;
  testConnection: (input?: SyncConfigInput) => Promise<SyncTestResult>;
  syncNow: (silent?: boolean) => Promise<SyncRunResult | null>;
}

export const useSyncStore = create<SyncStoreState>((set, get) => ({
  config: null,
  status: { ...DEFAULT_SYNC_STATUS },
  loading: false,
  testing: false,
  initialized: false,
  lastError: null,

  async init() {
    if (get().initialized) return;
    if (initInFlight) return initInFlight;

    initInFlight = (async () => {
      set({ loading: true, lastError: null });
      try {
        const [config, status] = await Promise.all([
          tauriBridge.syncGetConfig(),
          tauriBridge.syncGetStatus(),
        ]);
        configureAutoSyncTimer(config);
        set({
          config,
          status: status ?? { ...DEFAULT_SYNC_STATUS },
          initialized: true,
          loading: false,
          lastError: null,
        });
      } catch (err) {
        const msg = extractErrorMessage(err);
        set({
          initialized: true,
          loading: false,
          lastError: msg,
        });
      } finally {
        initInFlight = null;
      }
    })();

    return initInFlight;
  },

  async refresh() {
    set({ loading: true, lastError: null });
    try {
      const [config, status] = await Promise.all([
        tauriBridge.syncGetConfig(),
        tauriBridge.syncGetStatus(),
      ]);
      configureAutoSyncTimer(config);
      set({
        config,
        status: status ?? { ...DEFAULT_SYNC_STATUS },
        initialized: true,
        loading: false,
        lastError: null,
      });
    } catch (err) {
      const msg = extractErrorMessage(err);
      set({ loading: false, lastError: msg });
    }
  },

  async saveConfig(input) {
    set({ loading: true, lastError: null });
    try {
      const saved = await tauriBridge.syncSaveConfig(input);
      configureAutoSyncTimer(saved);
      set({
        config: saved,
        initialized: true,
        loading: false,
        lastError: null,
      });
      return saved;
    } catch (err) {
      const msg = extractErrorMessage(err);
      set({ loading: false, lastError: msg });
      throw err;
    }
  },

  async testConnection(input) {
    set({ testing: true, lastError: null });
    try {
      const result = await tauriBridge.syncTestConnection(input);
      set({
        testing: false,
        lastError: result.ok ? null : result.message,
      });
      return result;
    } catch (err) {
      const msg = extractErrorMessage(err);
      set({ testing: false, lastError: msg });
      return {
        ok: false,
        latencyMs: 0,
        message: msg,
      };
    }
  },

  async syncNow(silent = false) {
    if (syncInFlight || get().status.syncing) {
      return null;
    }
    syncInFlight = true;
    set((s) => ({
      status: { ...s.status, syncing: true },
      lastError: null,
    }));

    try {
      const result = await tauriBridge.syncRunNow();
      let latestStatus: SyncStatusView;
      try {
        latestStatus = await tauriBridge.syncGetStatus();
      } catch {
        const prev = get().status;
        latestStatus = {
          syncing: false,
          lastSyncAt: result.timestamp,
          lastResult: result,
          history: [result, ...prev.history].slice(0, 20),
        };
      }

      set({
        status: {
          ...latestStatus,
          syncing: false,
          lastSyncAt: latestStatus.lastSyncAt ?? result.timestamp,
          lastResult: latestStatus.lastResult ?? result,
        },
        lastError: result.ok ? null : result.message,
      });

      if (
        result.ok &&
        (result.localChanged ||
          result.downloaded > 0 ||
          result.deleted > 0 ||
          result.conflicts > 0)
      ) {
        pluginRuntime.emitEvent("sync:completed", result);
      }

      const hasChanges =
        result.uploaded > 0 ||
        result.downloaded > 0 ||
        result.deleted > 0 ||
        result.conflicts > 0;
      const toast = useWorkspaceStore.getState().addToast;

      if (!result.ok) {
        toast(`同步失败：${result.message}`, "error");
      } else if (result.conflicts > 0) {
        toast(`同步完成，发现 ${result.conflicts} 处冲突已保留副本`, "warning");
      } else if (hasChanges) {
        const parts: string[] = [];
        if (result.uploaded > 0) parts.push(`上传 ${result.uploaded}`);
        if (result.downloaded > 0) parts.push(`下载 ${result.downloaded}`);
        if (result.deleted > 0) parts.push(`删除 ${result.deleted}`);
        toast(`同步完成：${parts.join(" · ")}`, "success");
      } else if (!silent) {
        toast(result.message || "同步完成，数据已是最新", "success");
      }

      return result;
    } catch (err) {
      const msg = extractErrorMessage(err);
      set((s) => ({
        status: { ...s.status, syncing: false },
        lastError: msg,
      }));
      if (!silent) {
        useWorkspaceStore.getState().addToast(`同步异常：${msg}`, "error");
      }
      return null;
    } finally {
      syncInFlight = false;
    }
  },
}));
