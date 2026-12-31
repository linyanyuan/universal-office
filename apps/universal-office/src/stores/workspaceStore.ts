import { create } from "zustand";
import { getCurrentLocale, translate } from "@/i18n";
import { detectIsMobileLayout } from "@/runtime/layoutDetect";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { useAiStore } from "@/stores/aiStore";
import type {
  CopilotStartupMode,
  StartupBehavior,
} from "@/stores/settingsStore";

function maybeStartFreshAiSession(): void {
  const ai = useAiStore.getState();
  if (ai.isStreaming) return;
  const active = ai.getActiveSession();
  const hasPendingConfirmation = Boolean(
    active?.messages.some((m) => m.confirmationCard?.status === "pending")
  );
  if (hasPendingConfirmation) return;
  ai.createNewSession();
}

export type SystemViewKind = "marketplace" | "settings" | "workspace";

type DetachedFocusHandler = (pluginId: string) => void | Promise<unknown>;
let detachedFocusHandler: DetachedFocusHandler | null = null;

export function registerDetachedFocusHandler(
  handler: DetachedFocusHandler | null
): void {
  detachedFocusHandler = handler;
}

export interface WorkspaceTab {
  id: string;
  title: string;
  kind: "plugin" | SystemViewKind;
  pluginId?: string;
  viewId?: string;
  icon: string;
  params?: Record<string, unknown>;
  pinned?: boolean;
}

export interface DetachedPluginWindowInfo {
  label: string;
  pluginId: string;
  viewId?: string;
  title?: string;
  icon?: string;
  wasPinned?: boolean;
}

export interface ToastItem {
  id: string;
  message: string;
  variant: "info" | "success" | "warning" | "error";
}

export interface ConfirmDialogState {
  title: string;
  description: string;
  destructive?: boolean;
  resolve: (confirmed: boolean) => void;
}

const LAST_TABS_LS_KEY = "uoffice:last_tabs_v1";

interface PersistedPluginTab {
  id: string;
  title: string;
  pluginId: string;
  viewId?: string;
  icon: string;
  pinned?: boolean;
}

function normalizeTabOrder(tabs: WorkspaceTab[]): WorkspaceTab[] {
  const pinned: WorkspaceTab[] = [];
  const unpinned: WorkspaceTab[] = [];
  for (const tab of tabs) {
    if (tab.pinned) {
      pinned.push(tab);
    } else {
      unpinned.push(tab);
    }
  }
  return [...pinned, ...unpinned];
}

interface PersistedTabsSnapshot {
  tabs: PersistedPluginTab[];
  activeTabId: string | null;
}

const LEGACY_SEED_NOTES_TAB_TITLE = "2026 Q4 预算与报销纪要";

const PLUGIN_DEFAULT_META: Record<string, { title: string; icon: string }> = {
  "com.uoffice.notes": { title: "笔记本", icon: "file-text" },
  "com.uoffice.ledger": { title: "记账本 Ledger", icon: "wallet" },
  "com.uoffice.official-doc": { title: "公文写作", icon: "file-badge" },
  "com.uoffice.kanban": { title: "轻量任务看板", icon: "kanban" },
  "com.uoffice.mindmap": { title: "结构化思维导图", icon: "git-branch" },
  "com.uoffice.ocr": { title: "离线发票识别", icon: "scan-text" },
};

const INITIAL_TABS: WorkspaceTab[] = [
  {
    id: "tab-com.uoffice.notes",
    title: PLUGIN_DEFAULT_META["com.uoffice.notes"].title,
    kind: "plugin",
    pluginId: "com.uoffice.notes",
    viewId: "notes.workspace",
    icon: "file-text",
  },
  {
    id: "tab-com.uoffice.ledger",
    title: PLUGIN_DEFAULT_META["com.uoffice.ledger"].title,
    kind: "plugin",
    pluginId: "com.uoffice.ledger",
    viewId: "ledger.workspace",
    icon: "wallet",
  },
];

function normalizeRestoredTabTitle(pluginId: string, rawTitle: unknown): string {
  const trimmed = typeof rawTitle === "string" ? rawTitle.trim() : "";
  if (!trimmed || trimmed === LEGACY_SEED_NOTES_TAB_TITLE) {
    const entry = pluginRuntime.getPlugin(pluginId);
    const firstView = entry?.manifest.contributes?.views?.[0];
    return (
      firstView?.title ??
      PLUGIN_DEFAULT_META[pluginId]?.title ??
      entry?.manifest.name ??
      pluginId
    );
  }
  return trimmed;
}

function getSystemViewTitle(view: SystemViewKind): string {
  const locale = getCurrentLocale();
  if (view === "marketplace") return translate(locale, "rail.pluginMarket");
  if (view === "workspace") return translate(locale, "mobile.tabWorkspace");
  return translate(locale, "rail.settings");
}

const MOBILE_RECENT_PLUGINS_KEY = "uoffice:mobile:recent_plugins_v1";

function loadRecentMobilePlugins(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(MOBILE_RECENT_PLUGINS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      .slice(0, 8);
  } catch {
    return [];
  }
}

function recordRecentMobilePlugin(prev: string[], pluginId: string): string[] {
  const next = [pluginId, ...prev.filter((id) => id !== pluginId)].slice(0, 8);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(MOBILE_RECENT_PLUGINS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

function buildDefaultPluginTab(pluginId: string): WorkspaceTab {
  const entry = pluginRuntime.getPlugin(pluginId);
  const firstView = entry?.manifest.contributes?.views?.[0];
  const fallback = PLUGIN_DEFAULT_META[pluginId];
  return {
    id: `tab-${pluginId}`,
    title: entry?.manifest.name ?? fallback?.title ?? pluginId,
    kind: "plugin",
    pluginId,
    viewId: firstView?.id,
    icon: firstView?.icon ?? fallback?.icon ?? "puzzle",
  };
}

function persistTabsSnapshot(openTabs: WorkspaceTab[], activeTabId: string): void {
  if (typeof window === "undefined") return;
  try {
    const pluginTabs: PersistedPluginTab[] = openTabs
      .filter((t): t is WorkspaceTab & { pluginId: string } => t.kind === "plugin" && Boolean(t.pluginId))
      .map((t) => ({
        id: t.id,
        title: t.title,
        pluginId: t.pluginId,
        viewId: t.viewId,
        icon: t.icon,
        ...(t.pinned ? { pinned: true } : {}),
      }));
    const activeIsPlugin = pluginTabs.some((t) => t.id === activeTabId);
    const snapshot: PersistedTabsSnapshot = {
      tabs: pluginTabs,
      activeTabId: activeIsPlugin ? activeTabId : pluginTabs[0]?.id ?? null,
    };
    window.localStorage.setItem(LAST_TABS_LS_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors
  }
}

function readPersistedTabsSnapshot(): PersistedTabsSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LAST_TABS_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedTabsSnapshot>;
    if (!parsed || !Array.isArray(parsed.tabs)) return null;
    const tabs: PersistedPluginTab[] = parsed.tabs
      .filter(
        (t): t is PersistedPluginTab =>
          Boolean(t) &&
          typeof t.id === "string" &&
          typeof t.pluginId === "string" &&
          t.pluginId.trim().length > 0
      )
      .map((t) => ({
        id: t.id,
        title: normalizeRestoredTabTitle(t.pluginId, t.title),
        pluginId: t.pluginId,
        viewId: typeof t.viewId === "string" ? t.viewId : undefined,
        icon: typeof t.icon === "string" && t.icon.trim() ? t.icon : "puzzle",
        ...(t.pinned === true ? { pinned: true } : {}),
      }));
    return {
      tabs,
      activeTabId: typeof parsed.activeTabId === "string" ? parsed.activeTabId : null,
    };
  } catch {
    return null;
  }
}

export interface WorkspaceState {
  openTabs: WorkspaceTab[];
  activeTabId: string;
  activeView: "plugin" | SystemViewKind;
  activePluginId: string | null;
  activeViewId: string | null;
  activeViewParams: Record<string, unknown> | undefined;
  detachedPlugins: Record<string, DetachedPluginWindowInfo>;
  copilotOpen: boolean;
  copilotWidth: number;
  commandPaletteOpen: boolean;
  mobileImmersive: boolean;
  mobileSettingsSection: string | null;
  recentMobilePluginIds: string[];
  mobileMarketplaceReturnView: "settings" | "workspace";
  toasts: ToastItem[];
  confirmDialog: ConfirmDialogState | null;
  statusHint: string;

  applyStartupWorkspace: (
    prefs: {
      startupBehavior: StartupBehavior;
      startupPluginId: string;
      copilotStartup: CopilotStartupMode;
    },
    enabledPluginIds: string[],
    options?: { isMobile?: boolean }
  ) => void;
  openPluginView: (
    pluginId: string,
    viewId?: string,
    params?: Record<string, unknown>,
    meta?: { title?: string; icon?: string; openNewTab?: boolean }
  ) => void;
  openSystemView: (view: SystemViewKind) => void;
  syncSystemTabTitles: () => void;
  selectTab: (tabId: string) => void;
  togglePinTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
  closeOtherTabs: (tabId: string) => void;
  closeTabsToRight: (tabId: string) => void;
  markPluginDetached: (info: DetachedPluginWindowInfo) => void;
  markPluginAttached: (
    pluginId: string,
    options?: { restoreTab?: boolean; focusTab?: boolean }
  ) => void;
  setDetachedPluginsSnapshot: (
    items: Array<{
      label: string;
      pluginId: string;
      viewId?: string;
      title?: string;
      icon?: string | null;
    }>
  ) => void;
  addNewNoteTab: () => void;
  updatePluginTabTitle: (pluginId: string, title: string) => void;
  setCopilotOpen: (open: boolean, options?: { preserveSession?: boolean }) => void;
  toggleCopilot: () => void;
  setCopilotWidth: (width: number) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  setMobileImmersive: (immersive: boolean) => void;
  setMobileSettingsSection: (section: string | null) => void;
  addToast: (message: string, variant?: ToastItem["variant"]) => void;
  dismissToast: (id: string) => void;
  requestConfirm: (options: {
    title: string;
    description: string;
    destructive?: boolean;
  }) => Promise<boolean>;
  resolveConfirm: (confirmed: boolean) => void;
  setStatusHint: (hint: string) => void;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  openTabs: INITIAL_TABS,
  activeTabId: INITIAL_TABS[0].id,
  activeView: "plugin",
  activePluginId: "com.uoffice.notes",
  activeViewId: "notes.workspace",
  activeViewParams: undefined,
  detachedPlugins: {},
  copilotOpen:
    typeof window !== "undefined"
      ? !detectIsMobileLayout() && window.innerWidth >= 1280
      : true,
  copilotWidth: 360,
  commandPaletteOpen: false,
  mobileImmersive: false,
  mobileSettingsSection: null,
  recentMobilePluginIds: loadRecentMobilePlugins(),
  mobileMarketplaceReturnView: "settings",
  toasts: [],
  confirmDialog: null,
  statusHint: translate(getCurrentLocale(), "statusbar.localReady"),

  applyStartupWorkspace(prefs, enabledPluginIds, options) {
    const isMobile = options?.isMobile ?? detectIsMobileLayout();
    const nextCopilotOpen = isMobile
      ? false
      : prefs.copilotStartup === "open"
      ? true
      : prefs.copilotStartup === "closed"
      ? false
      : typeof window !== "undefined"
      ? window.innerWidth >= 1280
      : true;

    const { detachedPlugins } = get();
    const nonDetachedEnabledIds = enabledPluginIds.filter(
      (id) => !detachedPlugins[id]
    );
    const candidatePluginIds =
      nonDetachedEnabledIds.length > 0 ? nonDetachedEnabledIds : enabledPluginIds;
    const enabledSet = new Set(candidatePluginIds);

    if (candidatePluginIds.length === 0) {
      const marketTab: WorkspaceTab = {
        id: "tab-marketplace",
        title: getSystemViewTitle("marketplace"),
        kind: "marketplace",
        icon: "blocks",
      };
      set({
        copilotOpen: nextCopilotOpen,
        mobileImmersive: false,
        openTabs: [marketTab],
        activeTabId: marketTab.id,
        activeView: "marketplace",
        activePluginId: null,
        activeViewId: null,
        activeViewParams: undefined,
      });
      return;
    }

    let nextTabs: WorkspaceTab[] = [];
    let nextActiveTab: WorkspaceTab | undefined;

    if (prefs.startupBehavior === "restore") {
      const snapshot = readPersistedTabsSnapshot();
      if (snapshot && snapshot.tabs.length > 0) {
        const seenIds = new Set<string>();
        for (const saved of snapshot.tabs) {
          if (!enabledSet.has(saved.pluginId)) continue;
          if (seenIds.has(saved.id)) continue;
          seenIds.add(saved.id);
          const entry = pluginRuntime.getPlugin(saved.pluginId);
          const defaultView = entry?.manifest.contributes?.views?.[0];
          nextTabs.push({
            id: saved.id,
            title: saved.title,
            kind: "plugin",
            pluginId: saved.pluginId,
            viewId: saved.viewId ?? defaultView?.id,
            icon: saved.icon || defaultView?.icon || "puzzle",
            ...(saved.pinned ? { pinned: true } : {}),
          });
        }
        if (nextTabs.length > 0) {
          nextTabs = normalizeTabOrder(nextTabs);
          nextActiveTab =
            nextTabs.find((t) => t.id === snapshot.activeTabId) ?? nextTabs[0];
        }
      }
      if (nextTabs.length === 0) {
        const fallbackTab = buildDefaultPluginTab(candidatePluginIds[0]);
        nextTabs = [fallbackTab];
        nextActiveTab = fallbackTab;
      }
    } else {
      const targetId = enabledSet.has(prefs.startupPluginId)
        ? prefs.startupPluginId
        : candidatePluginIds[0];
      const targetTab = buildDefaultPluginTab(targetId);
      nextTabs = [targetTab];
      nextActiveTab = targetTab;
    }

    const activeTab = nextActiveTab ?? nextTabs[0];
    set({
      copilotOpen: nextCopilotOpen,
      mobileImmersive: false,
      openTabs: nextTabs,
      activeTabId: activeTab.id,
      activeView: "plugin",
      activePluginId: activeTab.pluginId ?? null,
      activeViewId: activeTab.viewId ?? null,
      activeViewParams: undefined,
    });
    persistTabsSnapshot(nextTabs, activeTab.id);
  },

  openPluginView(pluginId, viewId, params, meta) {
    const { openTabs, detachedPlugins } = get();
    if (detachedPlugins[pluginId]) {
      if (detachedFocusHandler) {
        void detachedFocusHandler(pluginId);
      }
      return;
    }
    const defaults = PLUGIN_DEFAULT_META[pluginId] ?? { title: pluginId, icon: "puzzle" };
    const existing = !meta?.openNewTab
      ? openTabs.find((t) => t.kind === "plugin" && t.pluginId === pluginId)
      : undefined;

    if (existing) {
      const updatedTabs = openTabs.map((t) =>
        t.id === existing.id
          ? {
              ...t,
              viewId: viewId ?? t.viewId,
              params: params ?? t.params,
              title: meta?.title ?? t.title,
              icon: meta?.icon ?? t.icon,
            }
          : t
      );
      const nextRecent = recordRecentMobilePlugin(get().recentMobilePluginIds, pluginId);
      set({
        openTabs: updatedTabs,
        activeTabId: existing.id,
        activeView: "plugin",
        activePluginId: pluginId,
        activeViewId: viewId ?? existing.viewId ?? null,
        activeViewParams: params ?? existing.params,
        mobileImmersive: false,
        recentMobilePluginIds: nextRecent,
      });
      persistTabsSnapshot(updatedTabs, existing.id);
      return;
    }

    const newTab: WorkspaceTab = {
      id: `tab-${pluginId}-${Date.now().toString(36)}`,
      title: meta?.title ?? defaults.title,
      kind: "plugin",
      pluginId,
      viewId,
      icon: meta?.icon ?? defaults.icon,
      params,
    };

    const nextTabs = normalizeTabOrder([...openTabs, newTab]);
    const nextRecent = recordRecentMobilePlugin(get().recentMobilePluginIds, pluginId);
    set({
      openTabs: nextTabs,
      activeTabId: newTab.id,
      activeView: "plugin",
      activePluginId: pluginId,
      activeViewId: viewId ?? null,
      activeViewParams: params,
      mobileImmersive: false,
      recentMobilePluginIds: nextRecent,
    });
    persistTabsSnapshot(nextTabs, newTab.id);
  },

  openSystemView(view) {
    const { openTabs, activeView } = get();
    const localizedTitle = getSystemViewTitle(view);
    const nextMarketplaceReturnView =
      view === "marketplace"
        ? activeView === "workspace"
          ? "workspace"
          : "settings"
        : get().mobileMarketplaceReturnView;

    if (view === "workspace") {
      set({
        activeView: "workspace",
        activePluginId: null,
        activeViewId: null,
        activeViewParams: undefined,
        mobileImmersive: false,
      });
      return;
    }

    const existing = openTabs.find((t) => t.kind === view);
    if (existing) {
      const updatedTabs =
        existing.title === localizedTitle
          ? openTabs
          : openTabs.map((t) =>
              t.id === existing.id ? { ...t, title: localizedTitle } : t
            );
      set({
        openTabs: updatedTabs,
        activeTabId: existing.id,
        activeView: view,
        activePluginId: null,
        activeViewId: null,
        activeViewParams: undefined,
        mobileImmersive: false,
        mobileMarketplaceReturnView: nextMarketplaceReturnView,
      });
      return;
    }
    const newTab: WorkspaceTab =
      view === "marketplace"
        ? { id: "tab-marketplace", title: localizedTitle, kind: "marketplace", icon: "blocks" }
        : { id: "tab-settings", title: localizedTitle, kind: "settings", icon: "settings" };

    set({
      openTabs: normalizeTabOrder([...openTabs, newTab]),
      activeTabId: newTab.id,
      activeView: view,
      activePluginId: null,
      activeViewId: null,
      activeViewParams: undefined,
      mobileImmersive: false,
      mobileMarketplaceReturnView: nextMarketplaceReturnView,
    });
  },

  syncSystemTabTitles() {
    set((s) => ({
      openTabs: s.openTabs.map((t) =>
        t.kind === "marketplace" || t.kind === "settings"
          ? { ...t, title: getSystemViewTitle(t.kind) }
          : t
      ),
    }));
  },

  selectTab(tabId) {
    const { openTabs } = get();
    const tab = openTabs.find((t) => t.id === tabId);
    if (!tab) return;
    if (tab.kind === "plugin") {
      set({
        activeTabId: tab.id,
        activeView: "plugin",
        activePluginId: tab.pluginId ?? null,
        activeViewId: tab.viewId ?? null,
        activeViewParams: tab.params,
        mobileImmersive: false,
      });
      persistTabsSnapshot(openTabs, tab.id);
    } else {
      set({
        activeTabId: tab.id,
        activeView: tab.kind,
        activePluginId: null,
        activeViewId: null,
        activeViewParams: undefined,
        mobileImmersive: false,
      });
    }
  },

  togglePinTab(tabId) {
    const { openTabs, activeTabId } = get();
    if (!openTabs.some((t) => t.id === tabId)) return;
    const nextTabs = normalizeTabOrder(
      openTabs.map((t) =>
        t.id === tabId ? { ...t, pinned: !t.pinned } : t
      )
    );
    set({ openTabs: nextTabs });
    persistTabsSnapshot(nextTabs, activeTabId);
  },

  closeTab(tabId) {
    const { openTabs, activeTabId } = get();
    if (openTabs.length <= 1) return;
    const idx = openTabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    if (openTabs[idx].pinned) return;
    const nextTabs = openTabs.filter((t) => t.id !== tabId);
    if (activeTabId !== tabId) {
      set({ openTabs: nextTabs });
      persistTabsSnapshot(nextTabs, activeTabId);
      return;
    }
    const fallback = nextTabs[Math.max(0, idx - 1)] ?? nextTabs[0];
    set({
      openTabs: nextTabs,
      activeTabId: fallback.id,
      activeView: fallback.kind,
      activePluginId: fallback.kind === "plugin" ? fallback.pluginId ?? null : null,
      activeViewId: fallback.kind === "plugin" ? fallback.viewId ?? null : null,
      activeViewParams: fallback.kind === "plugin" ? fallback.params : undefined,
    });
    persistTabsSnapshot(nextTabs, fallback.id);
  },

  closeOtherTabs(tabId) {
    const { openTabs, activeTabId } = get();
    const target = openTabs.find((t) => t.id === tabId);
    if (!target) return;
    const nextTabs = openTabs.filter((t) => t.id === tabId || t.pinned === true);
    if (nextTabs.length === openTabs.length) return;
    const activeStillExists = nextTabs.some((t) => t.id === activeTabId);
    if (activeStillExists) {
      set({ openTabs: nextTabs });
      persistTabsSnapshot(nextTabs, activeTabId);
      return;
    }
    set({
      openTabs: nextTabs,
      activeTabId: target.id,
      activeView: target.kind,
      activePluginId: target.kind === "plugin" ? target.pluginId ?? null : null,
      activeViewId: target.kind === "plugin" ? target.viewId ?? null : null,
      activeViewParams: target.kind === "plugin" ? target.params : undefined,
      mobileImmersive: false,
    });
    persistTabsSnapshot(nextTabs, target.id);
  },

  closeTabsToRight(tabId) {
    const { openTabs, activeTabId } = get();
    const idx = openTabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const target = openTabs[idx];
    const nextTabs = openTabs.filter((t, i) => i <= idx || t.pinned === true);
    if (nextTabs.length === openTabs.length) return;
    const activeStillExists = nextTabs.some((t) => t.id === activeTabId);
    if (activeStillExists) {
      set({ openTabs: nextTabs });
      persistTabsSnapshot(nextTabs, activeTabId);
      return;
    }
    set({
      openTabs: nextTabs,
      activeTabId: target.id,
      activeView: target.kind,
      activePluginId: target.kind === "plugin" ? target.pluginId ?? null : null,
      activeViewId: target.kind === "plugin" ? target.viewId ?? null : null,
      activeViewParams: target.kind === "plugin" ? target.params : undefined,
      mobileImmersive: false,
    });
    persistTabsSnapshot(nextTabs, target.id);
  },

  markPluginDetached(info) {
    const { openTabs, activeTabId, detachedPlugins } = get();
    const existingIdx = openTabs.findIndex(
      (t) => t.kind === "plugin" && t.pluginId === info.pluginId
    );
    const existingTab = existingIdx >= 0 ? openTabs[existingIdx] : undefined;
    const prevDetached = detachedPlugins[info.pluginId];
    const wasPinned = Boolean(
      existingTab?.pinned ?? info.wasPinned ?? prevDetached?.wasPinned
    );

    const nextDetached: Record<string, DetachedPluginWindowInfo> = {
      ...detachedPlugins,
      [info.pluginId]: {
        label: info.label,
        pluginId: info.pluginId,
        viewId: info.viewId ?? existingTab?.viewId ?? prevDetached?.viewId,
        title: info.title ?? existingTab?.title ?? prevDetached?.title,
        icon: info.icon ?? existingTab?.icon ?? prevDetached?.icon,
        wasPinned,
      },
    };

    if (existingTab && openTabs.length > 1) {
      const nextTabs = openTabs.filter((t) => t.id !== existingTab.id);
      if (activeTabId === existingTab.id) {
        const fallback = nextTabs[Math.max(0, existingIdx - 1)] ?? nextTabs[0];
        set({
          detachedPlugins: nextDetached,
          openTabs: nextTabs,
          activeTabId: fallback.id,
          activeView: fallback.kind,
          activePluginId:
            fallback.kind === "plugin" ? fallback.pluginId ?? null : null,
          activeViewId:
            fallback.kind === "plugin" ? fallback.viewId ?? null : null,
          activeViewParams:
            fallback.kind === "plugin" ? fallback.params : undefined,
          mobileImmersive: false,
        });
        persistTabsSnapshot(nextTabs, fallback.id);
      } else {
        set({
          detachedPlugins: nextDetached,
          openTabs: nextTabs,
        });
        persistTabsSnapshot(nextTabs, activeTabId);
      }
      return;
    }

    set({ detachedPlugins: nextDetached });
  },

  markPluginAttached(pluginId, options) {
    const { openTabs, activeTabId, detachedPlugins } = get();
    const prev = detachedPlugins[pluginId];
    const nextDetached = { ...detachedPlugins };
    delete nextDetached[pluginId];

    if (!options?.restoreTab) {
      set({ detachedPlugins: nextDetached });
      return;
    }

    const shouldFocus = options.focusTab !== false;
    const existing = openTabs.find(
      (t) => t.kind === "plugin" && t.pluginId === pluginId
    );

    if (existing) {
      const restoredPinned = Boolean(prev?.wasPinned || existing.pinned);
      const nextTabs = normalizeTabOrder(
        openTabs.map((t) =>
          t.id === existing.id
            ? { ...t, pinned: restoredPinned ? true : undefined }
            : t
        )
      );
      if (shouldFocus) {
        set({
          detachedPlugins: nextDetached,
          openTabs: nextTabs,
          activeTabId: existing.id,
          activeView: "plugin",
          activePluginId: pluginId,
          activeViewId: existing.viewId ?? prev?.viewId ?? null,
          activeViewParams: existing.params,
          mobileImmersive: false,
        });
        persistTabsSnapshot(nextTabs, existing.id);
      } else {
        set({
          detachedPlugins: nextDetached,
          openTabs: nextTabs,
        });
        persistTabsSnapshot(nextTabs, activeTabId);
      }
      return;
    }

    const baseTab = buildDefaultPluginTab(pluginId);
    const uniqueId = openTabs.some((t) => t.id === baseTab.id)
      ? `${baseTab.id}-${Date.now().toString(36)}`
      : baseTab.id;
    const restoredTab: WorkspaceTab = {
      ...baseTab,
      id: uniqueId,
      title: prev?.title?.trim() || baseTab.title,
      icon: prev?.icon?.trim() || baseTab.icon,
      viewId: prev?.viewId ?? baseTab.viewId,
      ...(prev?.wasPinned ? { pinned: true } : {}),
    };
    const nextTabs = normalizeTabOrder([...openTabs, restoredTab]);

    if (shouldFocus) {
      set({
        detachedPlugins: nextDetached,
        openTabs: nextTabs,
        activeTabId: restoredTab.id,
        activeView: "plugin",
        activePluginId: pluginId,
        activeViewId: restoredTab.viewId ?? null,
        activeViewParams: restoredTab.params,
        mobileImmersive: false,
      });
      persistTabsSnapshot(nextTabs, restoredTab.id);
    } else {
      set({
        detachedPlugins: nextDetached,
        openTabs: nextTabs,
      });
      persistTabsSnapshot(nextTabs, activeTabId);
    }
  },

  setDetachedPluginsSnapshot(items) {
    const prev = get().detachedPlugins;
    const next: Record<string, DetachedPluginWindowInfo> = {};
    for (const item of items) {
      const existing = prev[item.pluginId];
      next[item.pluginId] = {
        label: item.label,
        pluginId: item.pluginId,
        viewId: item.viewId ?? existing?.viewId,
        title: item.title ?? existing?.title,
        icon: item.icon ?? existing?.icon ?? undefined,
        wasPinned: existing?.wasPinned,
      };
    }
    set({ detachedPlugins: next });
  },

  addNewNoteTab() {
    const id = `note-${Date.now().toString(36)}`;
    const newTab: WorkspaceTab = {
      id: `tab-${id}`,
      title: translate(getCurrentLocale(), "commandPalette.newNote"),
      kind: "plugin",
      pluginId: "com.uoffice.notes",
      viewId: "notes.workspace",
      icon: "file-text",
      params: { action: "create-note", nonce: Date.now() },
    };
    const nextTabs = normalizeTabOrder([...get().openTabs, newTab]);
    set({
      openTabs: nextTabs,
      activeTabId: newTab.id,
      activeView: "plugin",
      activePluginId: "com.uoffice.notes",
      activeViewId: "notes.workspace",
      activeViewParams: newTab.params,
    });
    persistTabsSnapshot(nextTabs, newTab.id);
  },

  updatePluginTabTitle(pluginId, title) {
    const { openTabs, activeTabId } = get();
    const nextTabs = openTabs.map((t) =>
      t.id === activeTabId && t.pluginId === pluginId ? { ...t, title } : t
    );
    set({ openTabs: nextTabs });
    persistTabsSnapshot(nextTabs, activeTabId);
  },

  setCopilotOpen(open, options) {
    const wasOpen = get().copilotOpen;
    if (open && !wasOpen && !options?.preserveSession) {
      maybeStartFreshAiSession();
    }
    set({ copilotOpen: open });
  },

  toggleCopilot() {
    const nextOpen = !get().copilotOpen;
    if (nextOpen) {
      maybeStartFreshAiSession();
    }
    set({ copilotOpen: nextOpen });
  },

  setCopilotWidth(width) {
    const clamped = Math.max(300, Math.min(520, Math.round(width)));
    set({ copilotWidth: clamped });
  },

  setCommandPaletteOpen(open) {
    set({ commandPaletteOpen: open });
  },

  toggleCommandPalette() {
    set((s) => ({ commandPaletteOpen: !s.commandPaletteOpen }));
  },

  setMobileImmersive(immersive) {
    set({ mobileImmersive: immersive });
  },

  setMobileSettingsSection(section) {
    set({ mobileSettingsSection: section });
  },

  addToast(message, variant = "success") {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({
      toasts: [...s.toasts.slice(-3), { id, message, variant }],
    }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 3400);
  },

  dismissToast(id) {
    set((s) => ({
      toasts: s.toasts.filter((t) => t.id !== id),
    }));
  },

  requestConfirm(options) {
    return new Promise<boolean>((resolve) => {
      set({
        confirmDialog: {
          title: options.title,
          description: options.description,
          destructive: options.destructive,
          resolve,
        },
      });
    });
  },

  resolveConfirm(confirmed) {
    const current = get().confirmDialog;
    if (current) {
      current.resolve(confirmed);
    }
    set({ confirmDialog: null });
  },

  setStatusHint(hint) {
    set({ statusHint: hint });
  },
}));
