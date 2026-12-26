import { create } from "zustand";
import { getCurrentLocale, translate } from "@/i18n";
import {
  isTauriRuntime,
  tauriBridge,
  type InstallKind,
  type UpdateCheckResult,
  type UpdateDownloadProgress,
  type UpdateDownloadResult,
} from "@/services/tauriBridge";
import { extractErrorMessage } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export type UpdaterStatus =
  | "idle"
  | "checking"
  | "available"
  | "up_to_date"
  | "downloading"
  | "verifying"
  | "ready"
  | "error";

export interface UpdaterState {
  status: UpdaterStatus;
  checkResult: UpdateCheckResult | null;
  modalOpen: boolean;
  error: string | null;
  lastCheckedAt: number | null;
  downloadId: string | null;
  progress: UpdateDownloadProgress | null;
  downloaded: UpdateDownloadResult | null;
  applying: boolean;
  installKind: InstallKind;
  focusModeActive: boolean;

  init: () => () => void;
  setFocusModeActive: (active: boolean) => void;
  checkForUpdates: (options?: {
    manual?: boolean;
    silent?: boolean;
  }) => Promise<UpdateCheckResult | null>;
  handleChannelChange: () => Promise<void>;
  startDownload: () => Promise<void>;
  cancelDownload: () => Promise<void>;
  applyUpdate: () => Promise<void>;
  skipVersion: () => void;
  openModal: () => void;
  closeModal: () => void;
  dismissModalToBackground: () => void;
}

const PROGRESS_EVENT_NAME = "uoffice:update-download-progress";

let listenerRefCount = 0;
let listenerEpoch = 0;
let listenerState: "idle" | "attaching" | "attached" | "failed" = "idle";
let unlistenProgressFn: (() => void) | null = null;
let checkRequestEpoch = 0;
let activeDownloadPromise: Promise<void> | null = null;

function generateDownloadId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `upd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isCancelledErrorMessage(msg: string): boolean {
  const lower = msg.toLowerCase();
  return lower.includes("cancel") || msg.includes("取消");
}

export function isUpdateUnskipped(
  checkResult: UpdateCheckResult | null,
  skippedVersion: string
): boolean {
  if (!checkResult?.hasUpdate) return false;
  const skipped = skippedVersion.trim();
  if (!skipped) return true;
  return checkResult.latestVersion !== skipped;
}

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  status: "idle",
  checkResult: null,
  modalOpen: false,
  error: null,
  lastCheckedAt: null,
  downloadId: null,
  progress: null,
  downloaded: null,
  applying: false,
  installKind: "unknown",
  focusModeActive: false,

  init() {
    if (isTauriRuntime()) {
      void tauriBridge
        .updaterGetInstallKind()
        .then((kind) => {
          if (kind && kind !== "unknown") {
            set({ installKind: kind });
          }
        })
        .catch(() => {
          // Non-fatal fallback to unknown
        });
    }

    listenerRefCount += 1;
    if (
      isTauriRuntime() &&
      (listenerState === "idle" || listenerState === "failed")
    ) {
      listenerState = "attaching";
      const epoch = ++listenerEpoch;
      void import("@tauri-apps/api/event")
        .then(async ({ listen }) => {
          const unlisten = await listen<UpdateDownloadProgress>(
            PROGRESS_EVENT_NAME,
            (evt) => {
              const payload = evt.payload;
              if (!payload) return;
              const state = get();
              if (!state.downloadId || payload.downloadId !== state.downloadId) {
                return;
              }
              if (payload.phase === "downloading") {
                set({ status: "downloading", progress: payload, error: null });
              } else if (payload.phase === "verifying") {
                set({ status: "verifying", progress: payload, error: null });
              } else if (payload.phase === "ready") {
                set({ progress: payload });
              } else if (payload.phase === "cancelled") {
                set({
                  status: state.checkResult?.hasUpdate ? "available" : "idle",
                  progress: null,
                  downloadId: null,
                  error: null,
                });
              } else if (payload.phase === "error") {
                set({
                  status: "error",
                  progress: payload,
                  error: payload.message || state.error,
                });
              }
            }
          );
          if (listenerRefCount === 0 || epoch !== listenerEpoch) {
            unlisten();
          } else {
            unlistenProgressFn = unlisten;
            listenerState = "attached";
          }
        })
        .catch(() => {
          if (epoch === listenerEpoch) {
            listenerState = listenerRefCount === 0 ? "idle" : "failed";
          }
        });
    }

    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      listenerRefCount = Math.max(0, listenerRefCount - 1);
      if (listenerRefCount === 0) {
        listenerEpoch += 1;
        listenerState = "idle";
        unlistenProgressFn?.();
        unlistenProgressFn = null;
      }
    };
  },

  setFocusModeActive(active) {
    set({ focusModeActive: Boolean(active) });
  },

  async checkForUpdates(options) {
    const manual = Boolean(options?.manual);
    const silent = Boolean(options?.silent);
    const prev = get();

    if (prev.status === "downloading" || prev.status === "verifying") {
      if (manual) {
        set({ modalOpen: true });
      }
      return prev.checkResult;
    }

    if (prev.status === "checking") {
      return prev.checkResult;
    }

    if (prev.status === "ready" && !manual) {
      return prev.checkResult;
    }

    const { updateChannel, updateNotifyMode, skippedUpdateVersion } =
      useSettingsStore.getState().preferences;

    const reqEpoch = ++checkRequestEpoch;
    set({ status: "checking", error: null });

    try {
      const res = await tauriBridge.updaterCheck(updateChannel);
      if (reqEpoch !== checkRequestEpoch) {
        return null;
      }
      const checkedAt = res.checkedAt || Date.now();
      const nextInstallKind =
        res.installKind && res.installKind !== "unknown"
          ? res.installKind
          : get().installKind;

      if (res.hasUpdate) {
        const ws = useWorkspaceStore.getState();
        const isSkipped =
          Boolean(skippedUpdateVersion.trim()) &&
          res.latestVersion === skippedUpdateVersion.trim();
        const isUserBusy =
          get().focusModeActive ||
          ws.mobileImmersive ||
          ws.confirmDialog !== null ||
          ws.commandPaletteOpen;

        const shouldOpenModal = manual
          ? true
          : !isSkipped && updateNotifyMode === "modal" && !isUserBusy;

        const keepExistingDownload =
          prev.status === "ready" &&
          prev.downloaded &&
          prev.checkResult?.latestVersion === res.latestVersion;

        set({
          status: keepExistingDownload ? "ready" : "available",
          checkResult: res,
          lastCheckedAt: checkedAt,
          installKind: nextInstallKind,
          error: null,
          modalOpen: shouldOpenModal ? true : get().modalOpen,
          downloaded: keepExistingDownload ? prev.downloaded : null,
          progress: keepExistingDownload ? prev.progress : null,
          downloadId: keepExistingDownload ? prev.downloadId : null,
        });
      } else {
        set({
          status: "up_to_date",
          checkResult: res,
          lastCheckedAt: checkedAt,
          installKind: nextInstallKind,
          error: null,
          modalOpen: false,
          downloaded: null,
          progress: null,
          downloadId: null,
        });
        if (manual) {
          const locale = getCurrentLocale();
          useWorkspaceStore.getState().addToast(
            translate(locale, "updater.toastUpToDate", {
              version: res.currentVersion,
            }),
            "success"
          );
        }
      }

      return res;
    } catch (err) {
      if (reqEpoch !== checkRequestEpoch) {
        return null;
      }
      const locale = getCurrentLocale();
      const reason = extractErrorMessage(err, translate(locale, "common.unknownError"));

      if (silent && !manual) {
        // Restore prior meaningful state silently on background failure
        set({
          status:
            prev.status === "available" || prev.status === "ready"
              ? prev.status
              : prev.checkResult?.hasUpdate
              ? "available"
              : "idle",
          error: null,
        });
        return null;
      }

      set({
        status: "error",
        error: reason,
        lastCheckedAt: Date.now(),
      });

      if (manual) {
        useWorkspaceStore.getState().addToast(
          translate(locale, "updater.toastCheckFailed", { reason }),
          "error"
        );
      }
      return null;
    }
  },

  async handleChannelChange() {
    const state = get();
    if (
      state.status === "downloading" ||
      state.status === "verifying" ||
      state.applying
    ) {
      return;
    }
    checkRequestEpoch += 1;
    set({
      status: "idle",
      checkResult: null,
      downloaded: null,
      progress: null,
      downloadId: null,
      error: null,
      modalOpen: false,
    });
    if (isTauriRuntime()) {
      await get().checkForUpdates({ manual: false, silent: true });
    }
  },

  async startDownload() {
    const state = get();
    const asset = state.checkResult?.recommendedAsset;
    if (!asset || !asset.downloadUrl) {
      return;
    }
    if (state.status === "downloading" || state.status === "verifying") {
      return;
    }

    const downloadId = generateDownloadId();
    set({
      status: "downloading",
      downloadId,
      error: null,
      downloaded: null,
      progress: {
        downloadId,
        phase: "downloading",
        downloadedBytes: 0,
        totalBytes: asset.size || 0,
        speedBps: 0,
        message: null,
      },
    });

    const previousDownload = activeDownloadPromise;
    let currentPromise!: Promise<void>;
    currentPromise = (async () => {
      try {
        if (previousDownload) {
          await previousDownload.catch(() => {});
        }
        if (get().downloadId !== downloadId) {
          return;
        }
        const result = await tauriBridge.updaterDownload(
          downloadId,
          asset.downloadUrl,
          asset.name,
          asset.sha256 ?? null
        );
        if (get().downloadId !== downloadId) {
          return;
        }
        set({
          status: "ready",
          downloaded: result,
          error: null,
          progress: {
            downloadId,
            phase: "ready",
            downloadedBytes: result.bytes,
            totalBytes: result.bytes,
            speedBps: 0,
            message: null,
          },
        });
      } catch (err) {
        if (get().downloadId !== downloadId) {
          return;
        }
        const locale = getCurrentLocale();
        const reason = extractErrorMessage(err, translate(locale, "common.unknownError"));
        if (isCancelledErrorMessage(reason)) {
          set({
            status: get().checkResult?.hasUpdate ? "available" : "idle",
            progress: null,
            downloadId: null,
            error: null,
          });
          return;
        }
        const wasModalClosed = !get().modalOpen;
        set({
          status: "error",
          error: reason,
          downloadId: null,
        });
        if (wasModalClosed) {
          useWorkspaceStore.getState().addToast(
            locale === "en-US"
              ? `Update download failed: ${reason}`
              : `更新下载失败：${reason}`,
            "error"
          );
        }
      } finally {
        if (activeDownloadPromise === currentPromise) {
          activeDownloadPromise = null;
        }
      }
    })();

    activeDownloadPromise = currentPromise;
    await currentPromise;
  },

  async cancelDownload() {
    const { downloadId, checkResult } = get();
    if (!downloadId) return;
    set({
      downloadId: null,
      progress: null,
      error: null,
      status: checkResult?.hasUpdate ? "available" : "idle",
    });
    try {
      await tauriBridge.updaterCancelDownload(downloadId);
    } catch {
      // Ignore cancellation errors if download already finished
    }
  },

  async applyUpdate() {
    const { checkResult, downloaded, applying } = get();
    if (applying) return;

    if (!checkResult?.canInAppApply || !downloaded) {
      const url = checkResult?.releaseUrl?.trim() ?? "";
      if (/^https:\/\//i.test(url)) {
        try {
          await tauriBridge.systemOpenExternalUrl(url);
        } catch (err) {
          const locale = getCurrentLocale();
          useWorkspaceStore
            .getState()
            .addToast(
              extractErrorMessage(err, translate(locale, "common.unknownError")),
              "error"
            );
        }
      }
      return;
    }

    set({ applying: true, error: null });
    try {
      const result = await tauriBridge.updaterApplyUpdate(
        downloaded.filePath,
        downloaded.installKind
      );
      if (!result.ok) {
        const locale = getCurrentLocale();
        set({
          applying: false,
          status: "error",
          error: result.message || translate(locale, "updater.applyFailed"),
        });
        return;
      }
      if (result.message) {
        useWorkspaceStore.getState().addToast(result.message, "info");
      }
      if (result.shouldExit) {
        // Fallback release if the OS/app does not terminate immediately
        window.setTimeout(() => {
          if (get().applying) {
            set({ applying: false });
          }
        }, 5000);
      } else if (result.mode === "android_permission_required") {
        set({ applying: false });
      } else {
        set({ applying: false, modalOpen: false });
      }
    } catch (err) {
      const locale = getCurrentLocale();
      set({
        applying: false,
        status: "error",
        error: extractErrorMessage(err, translate(locale, "updater.applyFailed")),
      });
    }
  },

  skipVersion() {
    const version = get().checkResult?.latestVersion?.trim();
    if (version) {
      useSettingsStore.getState().updatePreferences({
        skippedUpdateVersion: version,
      });
    }
    set({ modalOpen: false });
  },

  openModal() {
    set({ modalOpen: true });
  },

  closeModal() {
    if (get().applying) return;
    set({ modalOpen: false });
  },

  dismissModalToBackground() {
    const state = get();
    set({ modalOpen: false });
    if (state.status === "downloading" || state.status === "verifying") {
      const locale = getCurrentLocale();
      useWorkspaceStore
        .getState()
        .addToast(translate(locale, "updater.toastBackgroundDownload"), "info");
    }
  },
}));
