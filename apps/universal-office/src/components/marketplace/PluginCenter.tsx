import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Compass,
  Download,
  FileCode2,
  FolderInput,
  Globe,
  LayoutGrid,
  Link2,
  Loader2,
  PackageCheck,
  PackagePlus,
  Palette,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import {
  DeveloperHubPanel,
  type DevMode,
} from "@/components/marketplace/DeveloperHubPanel";
import {
  MarketplaceIcon,
  PluginCard,
  PluginListRow,
  getCategoryDotClass,
  getCategoryLabel,
} from "@/components/marketplace/PluginCard";
import { PluginDetailDrawer } from "@/components/marketplace/PluginDetailDrawer";
import { PublishPluginModal } from "@/components/marketplace/PublishPluginModal";
import { RegistrySourcesModal } from "@/components/marketplace/RegistrySourcesModal";
import {
  PLUGIN_CATEGORIES,
  SKILL_CATEGORIES,
  THEME_CATEGORIES,
} from "@/components/marketplace/marketplaceConstants";
import { useIsAndroid, useLayoutMode } from "@/hooks/useLayoutMode";
import { useT } from "@/i18n";
import {
  BUNDLED_PLUGIN_CATALOG,
  pluginRuntime,
} from "@/runtime/pluginRuntime";
import { isSafeColorLiteral } from "@/runtime/themeLoader";
import {
  isNativeTauriRuntime,
  tauriBridge,
  type PluginInstallPreview,
  type PreparedPublishPackage,
  type PublishPreflightCheck,
} from "@/services/tauriBridge";
import {
  extractErrorMessage,
  formatBytesCompact,
  usePluginStore,
  type CatalogPluginItem,
} from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  DEFAULT_SYNC_SCOPE,
  isPluginDataSyncEnabled,
  useSyncStore,
} from "@/stores/syncStore";
import { useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import {
  describePermission,
  getPermissionBadgeClasses,
} from "@/utils/permissionLabels";

type NavView = "all" | "plugins" | "skills" | "themes" | "installed" | "import" | "dev";
type InstalledKind = "all" | "plugin" | "skill" | "theme";
type SortMode = "recommended" | "downloads" | "rating" | "newest";

const MOBILE_NAV_ORDER: NavView[] = [
  "all",
  "plugins",
  "skills",
  "themes",
  "installed",
  "import",
  "dev",
];

interface MarketplaceDeepLinkTarget {
  nav: "themes" | "dev" | "installed";
  devMode?: DevMode;
  detailPluginId?: string;
}

const VALID_DEEPLINK_NAVS = new Set<MarketplaceDeepLinkTarget["nav"]>([
  "themes",
  "dev",
  "installed",
]);
const VALID_DEEPLINK_DEV_MODES = new Set<DevMode>([
  "plugin",
  "skill",
  "theme",
  "published",
]);

function normalizeMarketplaceTarget(raw: unknown): MarketplaceDeepLinkTarget | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as {
    nav?: unknown;
    devMode?: unknown;
    detailPluginId?: unknown;
  };
  if (
    typeof obj.nav !== "string" ||
    !VALID_DEEPLINK_NAVS.has(obj.nav as MarketplaceDeepLinkTarget["nav"])
  ) {
    return null;
  }
  const target: MarketplaceDeepLinkTarget = {
    nav: obj.nav as MarketplaceDeepLinkTarget["nav"],
  };
  if (
    typeof obj.devMode === "string" &&
    VALID_DEEPLINK_DEV_MODES.has(obj.devMode as DevMode)
  ) {
    target.devMode = obj.devMode as DevMode;
  }
  if (typeof obj.detailPluginId === "string" && obj.detailPluginId.trim()) {
    target.detailPluginId = obj.detailPluginId.trim();
  }
  return target;
}

function peekPendingMarketplaceTarget(): MarketplaceDeepLinkTarget | null {
  if (typeof window === "undefined") return null;
  const win = window as Window & {
    __uofficePendingMarketplaceTarget?: unknown;
  };
  return normalizeMarketplaceTarget(win.__uofficePendingMarketplaceTarget);
}

function compareByTrending(a: CatalogPluginItem, b: CatalogPluginItem): number {
  const aYanked = a.status === "yanked" || a.healthStatus === "yanked" ? 1 : 0;
  const bYanked = b.status === "yanked" || b.healthStatus === "yanked" ? 1 : 0;
  if (aYanked !== bYanked) return aYanked - bYanked;
  const dlDiff = (b.downloads || 0) - (a.downloads || 0);
  if (dlDiff !== 0) return dlDiff;
  const ratingDiff = (b.ratingAvg ?? -1) - (a.ratingAvg ?? -1);
  if (ratingDiff !== 0) return ratingDiff;
  const officialDiff =
    (b.trustTier === "official" ? 1 : 0) - (a.trustTier === "official" ? 1 : 0);
  if (officialDiff !== 0) return officialDiff;
  return (b.ratingCount || 0) - (a.ratingCount || 0);
}

function compareByQuality(a: CatalogPluginItem, b: CatalogPluginItem): number {
  const aYanked = a.status === "yanked" || a.healthStatus === "yanked" ? 1 : 0;
  const bYanked = b.status === "yanked" || b.healthStatus === "yanked" ? 1 : 0;
  if (aYanked !== bYanked) return aYanked - bYanked;
  const ratingDiff = (b.ratingAvg ?? -1) - (a.ratingAvg ?? -1);
  if (ratingDiff !== 0) return ratingDiff;
  const dlDiff = (b.downloads || 0) - (a.downloads || 0);
  if (dlDiff !== 0) return dlDiff;
  const officialDiff =
    (b.trustTier === "official" ? 1 : 0) - (a.trustTier === "official" ? 1 : 0);
  if (officialDiff !== 0) return officialDiff;
  return (b.ratingCount || 0) - (a.ratingCount || 0);
}

function pickCategoryShowcase(
  items: CatalogPluginItem[],
  trendingIds: Set<string>,
  totalCatalogSize: number
): CatalogPluginItem[] {
  if (items.length === 0 || totalCatalogSize <= 6) return [];
  const sorted = [...items].sort(compareByQuality);
  const fresh = sorted.filter((item) => !trendingIds.has(item.id));
  if (fresh.length === 0) return [];
  return fresh.slice(0, 4);
}

export function PluginCenter({ isActive = true }: { isActive?: boolean }) {
  const { t, locale } = useT();
  const layoutMode = useLayoutMode();
  const isMobile = layoutMode === "mobile";
  const isAndroid = useIsAndroid();

  const plugins = usePluginStore((s) => s.plugins);
  const sources = usePluginStore((s) => s.sources);
  const registryLoading = usePluginStore((s) => s.registryLoading);
  const registryFromCache = usePluginStore((s) => s.registryFromCache);
  const registryErrors = usePluginStore((s) => s.registryErrors);
  const initMarketplace = usePluginStore((s) => s.initMarketplace);
  const refreshAdminStatus = usePluginStore((s) => s.refreshAdminStatus);
  const refreshMarketplace = usePluginStore((s) => s.refreshMarketplace);
  const prepareRemoteInstall = usePluginStore((s) => s.prepareRemoteInstall);
  const togglePluginEnabled = usePluginStore((s) => s.togglePluginEnabled);
  const installCatalogPlugin = usePluginStore((s) => s.installCatalogPlugin);
  const registerImportedPlugin = usePluginStore((s) => s.registerImportedPlugin);
  const recordDevTestedPackage = usePluginStore((s) => s.recordDevTestedPackage);
  const recordInstallMetric = usePluginStore((s) => s.recordInstallMetric);
  const trySkillInCopilot = usePluginStore((s) => s.trySkillInCopilot);
  const applyThemeExtension = usePluginStore((s) => s.applyThemeExtension);
  const activeThemePluginId = useSettingsStore(
    (s) => s.preferences.activeThemeRef?.pluginId ?? null
  );
  const clearCustomTheme = useSettingsStore((s) => s.clearCustomTheme);
  const reloadPlugin = usePluginStore((s) => s.reloadPlugin);
  const uninstallPlugin = usePluginStore((s) => s.uninstallPlugin);

  const openPluginView = useWorkspaceStore((s) => s.openPluginView);
  const mobileMarketplaceReturnView = useWorkspaceStore(
    (s) => s.mobileMarketplaceReturnView
  );
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const setMobileSettingsSection = useWorkspaceStore((s) => s.setMobileSettingsSection);
  const addToast = useWorkspaceStore((s) => s.addToast);
  const requestConfirm = useWorkspaceStore((s) => s.requestConfirm);

  const [initialMarketplaceTarget] = useState<MarketplaceDeepLinkTarget | null>(
    peekPendingMarketplaceTarget
  );
  const devModeNonceRef = useRef(
    initialMarketplaceTarget?.nav === "dev" && initialMarketplaceTarget.devMode
      ? 1
      : 0
  );

  const [activeNav, setActiveNav] = useState<NavView>(
    initialMarketplaceTarget?.nav ?? "all"
  );
  const [tabSlideDir, setTabSlideDir] = useState<"left" | "right" | null>(null);
  const [tabSlideNonce, setTabSlideNonce] = useState(0);
  const [installedKind, setInstalledKind] = useState<InstalledKind>("all");
  const [category, setCategory] = useState<string>("all");
  const [officialOnly, setOfficialOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("downloads");
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [drawerPluginId, setDrawerPluginId] = useState<string | null>(
    initialMarketplaceTarget?.detailPluginId ?? null
  );
  const [devModeRequest, setDevModeRequest] = useState<{
    mode: DevMode;
    nonce: number;
  } | null>(() =>
    initialMarketplaceTarget?.nav === "dev" && initialMarketplaceTarget.devMode
      ? { mode: initialMarketplaceTarget.devMode, nonce: 1 }
      : null
  );
  const [recentThemeFeedback, setRecentThemeFeedback] = useState<{
    pluginId: string;
    name: string;
  } | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishInitialPrepared, setPublishInitialPrepared] =
    useState<PreparedPublishPackage | null>(null);

  const [importPreview, setImportPreview] = useState<PluginInstallPreview | null>(null);
  const [selectedPerms, setSelectedPerms] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [downloadingPluginId, setDownloadingPluginId] = useState<string | null>(null);
  const [reloadingId, setReloadingId] = useState<string | null>(null);
  const [showTechCodes, setShowTechCodes] = useState(false);
  const [urlInstallInput, setUrlInstallInput] = useState("");
  const [dragOverlayKind, setDragOverlayKind] = useState<"uop" | "md" | null>(null);
  const [devTestTab, setDevTestTab] = useState<"dir" | "uop">("dir");
  const [importContext, setImportContext] = useState<"import" | "dev-test">("import");
  const [pendingDevTestMeta, setPendingDevTestMeta] = useState<{
    filePath: string;
    fileName: string;
    ready: boolean;
    checks: PublishPreflightCheck[];
  } | null>(null);

  const sidebarSearchRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchRef = useRef<HTMLInputElement | null>(null);
  const mobileNavBtnRefs = useRef<Partial<Record<NavView, HTMLButtonElement | null>>>({});
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const tabCanvasRef = useRef<HTMLDivElement | null>(null);
  const suppressSwipeClickUntilRef = useRef<number>(0);
  const tabSwipeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    lockedHorizontal: boolean;
    aborted: boolean;
  } | null>(null);
  const uopFileInputRef = useRef<HTMLInputElement | null>(null);
  const skillMdFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFileInputModeRef = useRef<"import" | "dev-test">("import");
  const activeNavRef = useRef<NavView>(activeNav);

  useEffect(() => {
    activeNavRef.current = activeNav;
  }, [activeNav]);

  useEffect(() => {
    void initMarketplace();
    void refreshAdminStatus();
  }, [initMarketplace, refreshAdminStatus]);

  // Clear transient overlays/menus/portals when switching away from the Marketplace tab
  useEffect(() => {
    if (!isActive) {
      tabSwipeRef.current = null;
      setSortMenuOpen(false);
      setDragOverlayKind(null);
      setRecentThemeFeedback(null);
      setSourcesOpen(false);
      setPublishOpen(false);
      setPublishInitialPrepared(null);
      setImportPreview((prev) => {
        if (prev?.stagingId) {
          void tauriBridge.pluginCancelStaging(prev.stagingId);
        }
        return null;
      });
      setSelectedPerms([]);
      setImportContext("import");
      setPendingDevTestMeta(null);
    }
  }, [isActive]);

  // Scroll canvas to top when switching nav or opening/changing detail plugin
  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [activeNav, drawerPluginId]);

  // Keep active mobile top tab centered in the horizontal nav strip
  useEffect(() => {
    if (!isMobile || drawerPluginId !== null) return;
    mobileNavBtnRefs.current[activeNav]?.scrollIntoView({
      behavior: "smooth",
      inline: "center",
      block: "nearest",
    });
  }, [isMobile, activeNav, drawerPluginId]);

  // Play lightweight directional slide animation without remounting the shared tab canvas
  useEffect(() => {
    if (!tabSlideDir) return;
    if (drawerPluginId !== null) {
      setTabSlideDir(null);
      return;
    }
    const el = tabCanvasRef.current;
    const reduceMotion =
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("uo-reduce-motion");
    if (el && !reduceMotion && typeof el.animate === "function") {
      const fromX = tabSlideDir === "left" ? 18 : -18;
      el.animate(
        [
          { opacity: 0.45, transform: `translateX(${fromX}px)` },
          { opacity: 1, transform: "translateX(0px)" },
        ],
        { duration: 190, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }
      );
    }
    const timer = window.setTimeout(() => {
      setTabSlideDir(null);
    }, 210);
    return () => window.clearTimeout(timer);
  }, [tabSlideDir, tabSlideNonce, drawerPluginId]);

  const applyMarketplaceTarget = useCallback((target: MarketplaceDeepLinkTarget) => {
    setActiveNav(target.nav);
    setCategory("all");
    setQuery("");
    setSortMenuOpen(false);
    if (target.nav === "themes") {
      setOfficialOnly(false);
      setDevModeRequest(null);
    } else if (target.nav === "dev") {
      if (target.devMode) {
        devModeNonceRef.current += 1;
        setDevModeRequest({
          mode: target.devMode,
          nonce: devModeNonceRef.current,
        });
      }
    } else {
      setDevModeRequest(null);
    }
    setDrawerPluginId(target.detailPluginId ?? null);
  }, []);

  // Consume initial pending marketplace deep-link & listen for live cross-page deep-links
  useEffect(() => {
    const win = window as Window & {
      __uofficePendingMarketplaceTarget?: unknown;
    };
    const pending = normalizeMarketplaceTarget(
      win.__uofficePendingMarketplaceTarget
    );
    if (pending) {
      delete win.__uofficePendingMarketplaceTarget;
      const sameAsInitial =
        initialMarketplaceTarget &&
        pending.nav === initialMarketplaceTarget.nav &&
        pending.devMode === initialMarketplaceTarget.devMode &&
        pending.detailPluginId === initialMarketplaceTarget.detailPluginId;
      if (!sameAsInitial) {
        applyMarketplaceTarget(pending);
      }
    }

    const onOpenTarget = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      const normalized = normalizeMarketplaceTarget(detail);
      if (normalized) {
        delete win.__uofficePendingMarketplaceTarget;
        applyMarketplaceTarget(normalized);
      }
    };

    window.addEventListener("uoffice:open-marketplace-target", onOpenTarget);
    return () => {
      window.removeEventListener(
        "uoffice:open-marketplace-target",
        onOpenTarget
      );
    };
  }, [applyMarketplaceTarget, initialMarketplaceTarget]);

  const closeInstallPreview = useCallback(() => {
    setImportPreview((prev) => {
      if (prev?.stagingId) {
        void tauriBridge.pluginCancelStaging(prev.stagingId);
      }
      return null;
    });
    setSelectedPerms([]);
    setImportContext("import");
    setPendingDevTestMeta(null);
  }, []);

  // Mobile hardware back button: dismiss top marketplace overlay/detail before exiting marketplace
  useEffect(() => {
    if (!isActive) return;
    const onMobileMarketplaceBack = (event: Event) => {
      if (sourcesOpen) {
        event.preventDefault();
        setSourcesOpen(false);
        return;
      }
      if (publishOpen) {
        event.preventDefault();
        setPublishOpen(false);
        setPublishInitialPrepared(null);
        return;
      }
      if (importPreview) {
        event.preventDefault();
        closeInstallPreview();
        return;
      }
      if (sortMenuOpen) {
        event.preventDefault();
        setSortMenuOpen(false);
        return;
      }
      if (drawerPluginId !== null) {
        event.preventDefault();
        setDrawerPluginId(null);
      }
    };
    window.addEventListener("uoffice:mobile-marketplace-back", onMobileMarketplaceBack);
    return () => {
      window.removeEventListener(
        "uoffice:mobile-marketplace-back",
        onMobileMarketplaceBack
      );
    };
  }, [
    isActive,
    sourcesOpen,
    publishOpen,
    importPreview,
    sortMenuOpen,
    drawerPluginId,
    closeInstallPreview,
  ]);

  useEffect(() => {
    if (!recentThemeFeedback) return;
    const timer = window.setTimeout(() => {
      setRecentThemeFeedback(null);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [recentThemeFeedback]);

  const handleConsumeRequestedDevMode = useCallback(() => {
    setDevModeRequest(null);
  }, []);

  const handleOpenAppearanceSettings = useCallback(() => {
    if (typeof window !== "undefined") {
      (
        window as Window & { __uofficePendingSettingsSection?: string }
      ).__uofficePendingSettingsSection = "appearance";
    }
    setMobileSettingsSection("appearance");
    openSystemView("settings");
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("uoffice:open-settings-section", {
          detail: "appearance",
        })
      );
    }
  }, [openSystemView, setMobileSettingsSection]);

  const handleOpenThemeStudio = useCallback(() => {
    applyMarketplaceTarget({ nav: "dev", devMode: "theme" });
  }, [applyMarketplaceTarget]);

  // Close sort dropdown on click-outside or Escape
  useEffect(() => {
    if (!sortMenuOpen || !isActive) return;
    const onPointerDown = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[data-shortcut-recording="true"]')) return;
      const ws = useWorkspaceStore.getState();
      if (
        ws.commandPaletteOpen ||
        ws.confirmDialog !== null ||
        useUpdaterStore.getState().modalOpen
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setSortMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [sortMenuOpen, isActive]);

  // Close install preview modal on Escape
  useEffect(() => {
    if (!importPreview || !isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[data-shortcut-recording="true"]')) return;
      const ws = useWorkspaceStore.getState();
      if (
        ws.commandPaletteOpen ||
        ws.confirmDialog !== null ||
        useUpdaterStore.getState().modalOpen
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      closeInstallPreview();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [importPreview, isActive, closeInstallPreview]);

  // Ctrl+F (without Shift/Alt) and `/` focus the visible marketplace search input when active
  useEffect(() => {
    if (!isActive) return;
    const getVisibleSearchInput = (): HTMLInputElement | null => {
      if (sidebarSearchRef.current && sidebarSearchRef.current.offsetParent !== null) {
        return sidebarSearchRef.current;
      }
      if (mobileSearchRef.current && mobileSearchRef.current.offsetParent !== null) {
        return mobileSearchRef.current;
      }
      return null;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (importPreview || sourcesOpen || publishOpen) return;
      if (document.querySelector('[data-shortcut-recording="true"]')) return;
      const ws = useWorkspaceStore.getState();
      if (ws.commandPaletteOpen || ws.confirmDialog !== null) return;

      // Ctrl+F / Cmd+F (strictly !e.shiftKey && !e.altKey)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        const targetInput = getVisibleSearchInput();
        if (!targetInput) return;
        e.preventDefault();
        targetInput.focus();
        targetInput.select();
        return;
      }

      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (drawerPluginId || activeNav === "import" || activeNav === "dev") return;
      const targetInput = getVisibleSearchInput();
      if (!targetInput) return;
      e.preventDefault();
      targetInput.focus();
      targetInput.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, activeNav, drawerPluginId, importPreview, sourcesOpen, publishOpen]);

  const extractBaseName = (filePath: string) =>
    filePath.split(/[\\/]/).filter(Boolean).pop() || filePath;

  const showInstallPreview = (preview: PluginInstallPreview) => {
    const perms = preview.permissions ?? preview.manifest.permissions ?? [];
    setSelectedPerms(perms);
    setImportPreview(preview);
  };

  const openPreviewFromLocalFile = async (filePath: string) => {
    try {
      setImporting(true);
      setImportContext("import");
      setPendingDevTestMeta(null);
      const preview = await tauriBridge.pluginInstallLocal(filePath);
      showInstallPreview(preview);
    } catch (err) {
      addToast(
        t("marketplace.toastParseFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  const openDevTestFromLocalUop = async (explicitFilePath?: string) => {
    if (!explicitFilePath && isAndroid) {
      pendingFileInputModeRef.current = "dev-test";
      uopFileInputRef.current?.click();
      return;
    }
    try {
      setImporting(true);
      setImportContext("dev-test");
      setPendingDevTestMeta(null);
      const targetPath =
        explicitFilePath ?? (await tauriBridge.pluginPickUopFile());
      if (!targetPath) {
        setImportContext("import");
        return;
      }
      const preview = await tauriBridge.pluginInstallLocal(targetPath);
      let fileName = extractBaseName(targetPath);
      let ready = true;
      let checks: PublishPreflightCheck[] = [];
      try {
        const pkg = await tauriBridge.pluginPublishPrepare(targetPath, false);
        fileName = pkg.fileName || fileName;
        ready = Boolean(pkg.ready);
        checks = pkg.checks ?? [];
      } catch {
        // Fallback gracefully if preflight inspection is unavailable
      }
      setPendingDevTestMeta({
        filePath: targetPath,
        fileName,
        ready,
        checks,
      });
      showInstallPreview(preview);
    } catch (err) {
      setImportContext("import");
      setPendingDevTestMeta(null);
      addToast(
        t("marketplace.toastParseFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  const openPreviewFromUopFileObject = async (
    file: File,
    mode: "import" | "dev-test" = "import"
  ) => {
    if (!file.name.toLowerCase().endsWith(".uop")) {
      addToast(t("marketplace.invalidUopExt"), "warning");
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      addToast(t("marketplace.uopTooLarge"), "error");
      return;
    }

    try {
      setImporting(true);
      setImportContext(mode);
      setPendingDevTestMeta(null);
      const buffer = await file.arrayBuffer();
      const preview = await tauriBridge.pluginInstallLocalBytes(
        file.name,
        new Uint8Array(buffer)
      );
      if (mode === "dev-test") {
        setPendingDevTestMeta({
          filePath: file.name,
          fileName: file.name,
          ready: true,
          checks: [],
        });
      }
      showInstallPreview(preview);
    } catch (err) {
      setImportContext("import");
      setPendingDevTestMeta(null);
      addToast(
        t("marketplace.toastParseFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  const handleUopFileInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const mode = pendingFileInputModeRef.current;
    pendingFileInputModeRef.current = "import";
    await openPreviewFromUopFileObject(file, mode);
  };

  const openPreviewFromSkillMdFileObject = async (file: File) => {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".md") && !lower.endsWith(".markdown")) {
      addToast(t("marketplace.invalidSkillMdExt"), "warning");
      return;
    }
    if (file.size > 512 * 1024) {
      addToast(t("marketplace.skillMdTooLarge"), "error");
      return;
    }

    try {
      setImporting(true);
      setImportContext("import");
      setPendingDevTestMeta(null);
      const buffer = await file.arrayBuffer();
      const preview = await tauriBridge.pluginInstallSkillMdBytes(
        file.name,
        new Uint8Array(buffer)
      );
      showInstallPreview(preview);
    } catch (err) {
      addToast(
        t("marketplace.toastParseFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  const handleSkillMdFileInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await openPreviewFromSkillMdFileObject(file);
  };

  const openPreviewFromSkillMdFile = async (filePath: string) => {
    try {
      setImporting(true);
      setImportContext("import");
      setPendingDevTestMeta(null);
      const preview = await tauriBridge.pluginInstallSkillMd(filePath);
      showInstallPreview(preview);
    } catch (err) {
      addToast(
        t("marketplace.toastParseFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  // Listen for native Tauri drag-drop of both .uop packages and .md skill specs
  useEffect(() => {
    if (!isActive) return;
    const sub = pluginRuntime.onEvent("host:native-file-drag", (raw) => {
      const payload = raw as {
        kind?: "enter" | "over" | "drop" | "leave";
        paths?: string[];
      } | null;
      if (!payload?.kind) return;
      const paths = payload.paths ?? [];
      const uopPaths = paths.filter((p) => p.toLowerCase().endsWith(".uop"));
      const mdPaths = paths.filter((p) => p.toLowerCase().endsWith(".md"));

      if (payload.kind === "enter" || payload.kind === "over") {
        if (uopPaths.length > 0) setDragOverlayKind("uop");
        else if (mdPaths.length > 0) setDragOverlayKind("md");
        else setDragOverlayKind(null);
      } else if (payload.kind === "leave") {
        setDragOverlayKind(null);
      } else if (payload.kind === "drop") {
        setDragOverlayKind(null);
        if (uopPaths.length > 0) {
          if (activeNavRef.current === "dev") {
            setDevTestTab("uop");
            void openDevTestFromLocalUop(uopPaths[0]);
          } else {
            void openPreviewFromLocalFile(uopPaths[0]);
          }
        } else if (mdPaths.length > 0) {
          void openPreviewFromSkillMdFile(mdPaths[0]);
        }
      }
    });
    return () => sub.dispose();
  }, [isActive]);

  const pluginCount = useMemo(
    () => plugins.filter((p) => p.kind === "plugin").length,
    [plugins]
  );

  const skillCount = useMemo(
    () => plugins.filter((p) => p.kind === "skill").length,
    [plugins]
  );

  const themeCount = useMemo(
    () => plugins.filter((p) => p.kind === "theme").length,
    [plugins]
  );

  const { pluginCategoryCounts, skillCategoryCounts, themeCategoryCounts } = useMemo(() => {
    const pCounts: Record<string, number> = {};
    const sCounts: Record<string, number> = {};
    const tCounts: Record<string, number> = {};
    for (const p of plugins) {
      if (p.kind === "skill") {
        sCounts[p.category] = (sCounts[p.category] ?? 0) + 1;
      } else if (p.kind === "theme") {
        tCounts[p.category] = (tCounts[p.category] ?? 0) + 1;
      } else if (p.kind === "plugin") {
        pCounts[p.category] = (pCounts[p.category] ?? 0) + 1;
      }
    }
    return {
      pluginCategoryCounts: pCounts,
      skillCategoryCounts: sCounts,
      themeCategoryCounts: tCounts,
    };
  }, [plugins]);

  const installedCount = useMemo(
    () => plugins.filter((p) => p.installed).length,
    [plugins]
  );

  const updatableCount = useMemo(
    () => plugins.filter((p) => p.installed && p.hasUpdate).length,
    [plugins]
  );

  const devPlugins = useMemo(
    () => plugins.filter((p) => p.installed && Boolean(p.devUrl || p.devDir)),
    [plugins]
  );

  const firstRegistryError = useMemo(() => {
    const vals = Object.values(registryErrors).filter(Boolean);
    return vals[0] ?? null;
  }, [registryErrors]);

  const hasRegistryIssues = useMemo(
    () => registryFromCache || Boolean(firstRegistryError),
    [registryFromCache, firstRegistryError]
  );

  const enabledSourcesCount = useMemo(
    () => sources.filter((s) => s.enabled).length,
    [sources]
  );

  const activeCategoryList =
    activeNav === "skills"
      ? SKILL_CATEGORIES
      : activeNav === "themes"
      ? THEME_CATEGORIES
      : PLUGIN_CATEGORIES;

  const activeCategoryCounts =
    activeNav === "skills"
      ? skillCategoryCounts
      : activeNav === "themes"
      ? themeCategoryCounts
      : pluginCategoryCounts;

  const activeKindTotalCount =
    activeNav === "skills"
      ? skillCount
      : activeNav === "themes"
      ? themeCount
      : pluginCount;

  const handleSelectNav = (nav: NavView, slideDir?: "left" | "right" | null) => {
    if (isMobile) {
      if (slideDir) {
        setTabSlideDir(slideDir);
        setTabSlideNonce((n) => n + 1);
      } else if (nav !== activeNav) {
        const prevIdx = MOBILE_NAV_ORDER.indexOf(activeNav);
        const nextIdx = MOBILE_NAV_ORDER.indexOf(nav);
        if (prevIdx !== -1 && nextIdx !== -1) {
          setTabSlideDir(nextIdx > prevIdx ? "left" : "right");
          setTabSlideNonce((n) => n + 1);
        } else {
          setTabSlideDir(null);
        }
      } else {
        setTabSlideDir(null);
      }
    }
    setDrawerPluginId(null);
    setActiveNav(nav);
    setCategory("all");
    setSortMenuOpen(false);
    if (nav !== "dev") {
      setDevModeRequest(null);
    }
    // Reset officialOnly on Discover and Themes so community extensions/themes are never silently hidden
    if (nav === "all" || nav === "themes") {
      setOfficialOnly(false);
    }
  };

  const canTrackMobileTabSwipe = useCallback(
    () =>
      isMobile &&
      isActive &&
      activeNavRef.current !== "dev" &&
      drawerPluginId === null &&
      !importPreview &&
      !sourcesOpen &&
      !publishOpen &&
      !sortMenuOpen,
    [isMobile, isActive, drawerPluginId, importPreview, sourcesOpen, publishOpen, sortMenuOpen]
  );

  const finishMobileTabSwipe = useCallback(
    (clientX: number, pointerId: number) => {
      const st = tabSwipeRef.current;
      if (!st || pointerId !== st.pointerId) return;
      tabSwipeRef.current = null;
      if (st.aborted || !st.lockedHorizontal) return;

      suppressSwipeClickUntilRef.current = Date.now() + 320;
      if (!canTrackMobileTabSwipe()) return;

      const dx = clientX - st.startX;
      const dt = Math.max(1, Date.now() - st.startTime);
      const velocity = Math.abs(dx) / dt;
      if (Math.abs(dx) >= 48 || (velocity > 0.35 && Math.abs(dx) >= 28)) {
        const curIdx = MOBILE_NAV_ORDER.indexOf(activeNavRef.current);
        if (curIdx === -1) return;
        if (dx < 0 && curIdx < MOBILE_NAV_ORDER.length - 1) {
          handleSelectNav(MOBILE_NAV_ORDER[curIdx + 1], "left");
        } else if (dx > 0 && curIdx > 0) {
          handleSelectNav(MOBILE_NAV_ORDER[curIdx - 1], "right");
        }
      }
    },
    [canTrackMobileTabSwipe]
  );

  // Global window pointerup/pointercancel listener so swipes released over header/dock never drop or leak
  useEffect(() => {
    if (!isMobile || !isActive) return;
    const onWindowPointerUp = (e: PointerEvent) => {
      finishMobileTabSwipe(e.clientX, e.pointerId);
    };
    const onWindowPointerCancel = (e: PointerEvent) => {
      const st = tabSwipeRef.current;
      if (st && e.pointerId === st.pointerId) {
        tabSwipeRef.current = null;
      }
    };
    window.addEventListener("pointerup", onWindowPointerUp);
    window.addEventListener("pointercancel", onWindowPointerCancel);
    return () => {
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerCancel);
    };
  }, [isMobile, isActive, finishMobileTabSwipe]);

  const handleMainPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canTrackMobileTabSwipe()) return;
    if (!e.isPrimary) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;

    // Android edge-back gesture guard
    if (e.clientX < 24 || e.clientX > window.innerWidth - 24) return;

    // Interactive / horizontally scrollable / selectable-text ancestor guard
    const container = mainScrollRef.current;
    let el: HTMLElement | null =
      e.target instanceof HTMLElement
        ? e.target
        : (e.target as Node | null)?.parentElement ?? null;
    while (el && el !== container) {
      if (
        el.matches(
          '[data-no-tab-swipe="true"], .selectable-text, input, textarea, select, [contenteditable="true"]'
        )
      ) {
        return;
      }
      if (el.scrollWidth > el.clientWidth + 2) {
        const overflowX = window.getComputedStyle(el).overflowX;
        if (overflowX === "auto" || overflowX === "scroll") {
          return;
        }
      }
      el = el.parentElement;
    }

    tabSwipeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      lockedHorizontal: false,
      aborted: false,
    };
  };

  const handleMainPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = tabSwipeRef.current;
    if (!st || st.aborted || e.pointerId !== st.pointerId) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (!st.lockedHorizontal) {
      if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) {
        st.aborted = true;
        return;
      }
      if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        st.lockedHorizontal = true;
      }
    }
  };

  const handleMainPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    finishMobileTabSwipe(e.clientX, e.pointerId);
  };

  const handleMainPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = tabSwipeRef.current;
    if (!st || e.pointerId !== st.pointerId) return;
    tabSwipeRef.current = null;
  };

  const handleMainClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (Date.now() < suppressSwipeClickUntilRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const handleSearchChange = (value: string) => {
    setQuery(value);
    if (value.trim()) {
      if (drawerPluginId !== null) {
        setDrawerPluginId(null);
      }
      if (activeNav === "import" || activeNav === "dev") {
        setActiveNav("all");
        setCategory("all");
      }
    }
  };

  const filteredPlugins = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = plugins
      .filter((p) => {
        if (activeNav === "plugins") return p.kind === "plugin";
        if (activeNav === "skills") return p.kind === "skill";
        if (activeNav === "themes") return p.kind === "theme";
        if (activeNav === "installed") return p.installed;
        return true;
      })
      .filter((p) =>
        activeNav === "all" || activeNav === "installed" || category === "all"
          ? true
          : p.category === category
      )
      .filter((p) =>
        (activeNav !== "plugins" && activeNav !== "skills") || !officialOnly
          ? true
          : p.trustTier === "official"
      )
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          (p.nameEn ?? "").toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          (p.tagline ?? "").toLowerCase().includes(q) ||
          (p.author?.name ?? "").toLowerCase().includes(q) ||
          (p.tags ?? []).some((tag) => tag.toLowerCase().includes(q)) ||
          p.id.toLowerCase().includes(q)
      );

    return list.sort((a, b) => {
      const aYanked = a.status === "yanked" || a.healthStatus === "yanked" ? 1 : 0;
      const bYanked = b.status === "yanked" || b.healthStatus === "yanked" ? 1 : 0;
      if (aYanked !== bYanked) return aYanked - bYanked;

      if (sortMode === "downloads") {
        const diff = (b.downloads || 0) - (a.downloads || 0);
        if (diff !== 0) return diff;
        return compareByTrending(a, b);
      }
      if (sortMode === "rating") {
        const ra = a.ratingAvg ?? -1;
        const rb = b.ratingAvg ?? -1;
        if (rb !== ra) return rb - ra;
        return (b.ratingCount || 0) - (a.ratingCount || 0);
      }
      if (sortMode === "newest") {
        const ta = a.releasedAt ? Date.parse(a.releasedAt) || 0 : 0;
        const tb = b.releasedAt ? Date.parse(b.releasedAt) || 0 : 0;
        if (tb !== ta) return tb - ta;
        return compareByTrending(a, b);
      }

      // Recommended
      const score = (p: CatalogPluginItem) =>
        (p.trustTier === "official" ? 28 : 0) +
        (p.hasUpdate ? 12 : 0) +
        (p.ratingAvg ?? 4.0) * 10 +
        Math.log10((p.downloads || 0) + 1) * 8;
      return score(b) - score(a);
    });
  }, [plugins, activeNav, category, officialOnly, query, sortMode]);

  const sectionPlugins = useMemo(
    () => filteredPlugins.filter((p) => p.kind === "plugin"),
    [filteredPlugins]
  );

  const sectionSkills = useMemo(
    () => filteredPlugins.filter((p) => p.kind === "skill"),
    [filteredPlugins]
  );

  const sectionThemes = useMemo(
    () => filteredPlugins.filter((p) => p.kind === "theme"),
    [filteredPlugins]
  );

  // Discover dynamic showcases (all-category popular + per-kind showcases with zero duplication)
  const discoverShowcases = useMemo(() => {
    const activeCatalog = plugins.filter(
      (p) => p.status !== "yanked" && p.healthStatus !== "yanked"
    );
    const trendingLimit =
      activeCatalog.length <= 6
        ? activeCatalog.length
        : activeCatalog.length >= 12
        ? 6
        : 4;
    const trending = [...activeCatalog]
      .sort(compareByTrending)
      .slice(0, trendingLimit);
    const trendingIds = new Set(trending.map((p) => p.id));

    const allApps = activeCatalog.filter((p) => p.kind === "plugin");
    const allSkills = activeCatalog.filter((p) => p.kind === "skill");
    const allThemes = activeCatalog.filter((p) => p.kind === "theme");

    return {
      trending,
      featuredApps: pickCategoryShowcase(allApps, trendingIds, activeCatalog.length),
      featuredSkills: pickCategoryShowcase(allSkills, trendingIds, activeCatalog.length),
      featuredThemes: pickCategoryShowcase(allThemes, trendingIds, activeCatalog.length),
      appsTotal: allApps.length,
      skillsTotal: allSkills.length,
      themesTotal: allThemes.length,
    };
  }, [plugins]);

  const drawerPlugin: CatalogPluginItem | null = useMemo(
    () => plugins.find((p) => p.id === drawerPluginId) ?? null,
    [plugins, drawerPluginId]
  );

  const relatedPlugins: CatalogPluginItem[] = useMemo(() => {
    if (!drawerPlugin) return [];
    return plugins
      .filter(
        (p) =>
          p.id !== drawerPlugin.id &&
          p.kind === drawerPlugin.kind &&
          p.status !== "yanked" &&
          p.healthStatus !== "yanked"
      )
      .sort((a, b) => {
        const sameCatDiff =
          (b.category === drawerPlugin.category ? 1 : 0) -
          (a.category === drawerPlugin.category ? 1 : 0);
        if (sameCatDiff !== 0) return sameCatDiff;
        return compareByTrending(a, b);
      })
      .slice(0, 4);
  }, [plugins, drawerPlugin]);

  const detailSourceLabel = useMemo(() => {
    switch (activeNav) {
      case "plugins":
        return t("marketplace.navPlugins");
      case "skills":
        return t("marketplace.navAiSkills");
      case "themes":
        return t("marketplace.navThemes");
      case "installed":
        return t("marketplace.navInstalled");
      case "dev":
        return t("marketplace.navDev");
      default:
        return t("marketplace.navDiscover");
    }
  }, [activeNav, t]);

  const activeThemePlugin: CatalogPluginItem | null = useMemo(
    () =>
      activeThemePluginId
        ? plugins.find((p) => p.id === activeThemePluginId) ?? null
        : null,
    [plugins, activeThemePluginId]
  );

  const activeThemeSwatches = useMemo(() => {
    if (!activeThemePlugin) return [];
    const raw =
      activeThemePlugin.manifest?.contributes?.themes?.[0]?.previewSwatches ??
      activeThemePlugin.previewSwatches;
    return Array.isArray(raw) ? raw.filter((hex) => isSafeColorLiteral(hex)) : [];
  }, [activeThemePlugin]);

  const activeThemeDisplayName = activeThemePlugin
    ? locale === "en-US" && activeThemePlugin.nameEn
      ? activeThemePlugin.nameEn
      : activeThemePlugin.name
    : "";

  const handlePrimaryAction = async (
    e: React.MouseEvent,
    plugin: CatalogPluginItem
  ) => {
    e.stopPropagation();
    try {
      if ((plugin.hasUpdate || !plugin.installed) && plugin.downloadUrl) {
        setDownloadingPluginId(plugin.id);
        try {
          setImportContext("import");
          setPendingDevTestMeta(null);
          const preview = await prepareRemoteInstall(plugin);
          showInstallPreview(preview);
        } finally {
          setDownloadingPluginId(null);
        }
        return;
      }

      const displayName = locale === "en-US" && plugin.nameEn ? plugin.nameEn : plugin.name;
      if (!plugin.installed) {
        await installCatalogPlugin(plugin.id);
        addToast(t("marketplace.toastInstalled", { name: displayName }), "success");
        return;
      }

      if (!plugin.enabled) {
        await togglePluginEnabled(plugin.id);
        addToast(t("marketplace.toastEnabled", { name: displayName }), "success");
        return;
      }

      if (plugin.kind === "skill") {
        trySkillInCopilot(plugin);
      } else if (plugin.kind === "theme") {
        if (activeThemePluginId === plugin.id) {
          clearCustomTheme();
          setRecentThemeFeedback(null);
          addToast(t("settings.appearance.customThemeDefault"), "info");
        } else {
          await applyThemeExtension(plugin.id);
          setRecentThemeFeedback({ pluginId: plugin.id, name: displayName });
          if (!isMobile) {
            addToast(
              t("settings.appearance.customThemeActiveHint", { name: displayName }),
              "success"
            );
          }
        }
      } else {
        openPluginView(
          plugin.id,
          plugin.manifest?.contributes?.views?.[0]?.id,
          undefined,
          { title: displayName, icon: plugin.icon }
        );
      }
    } catch (err) {
      addToast(
        t("marketplace.toastInstallFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    }
  };

  const handleToggleEnabled = async (
    e: React.MouseEvent,
    plugin: CatalogPluginItem
  ) => {
    e.stopPropagation();
    const displayName = locale === "en-US" && plugin.nameEn ? plugin.nameEn : plugin.name;
    try {
      const nextEnabled = await togglePluginEnabled(plugin.id);
      addToast(
        nextEnabled
          ? t("marketplace.toastEnabled", { name: displayName })
          : t("marketplace.toastDisabled", { name: displayName }),
        nextEnabled ? "success" : "info"
      );
    } catch (err) {
      addToast(
        t("marketplace.toastInstallFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    }
  };

  const handlePickLocalUop = async () => {
    if (isAndroid) {
      pendingFileInputModeRef.current = "import";
      uopFileInputRef.current?.click();
      return;
    }
    try {
      setImporting(true);
      setImportContext("import");
      setPendingDevTestMeta(null);
      const filePath = await tauriBridge.pluginPickUopFile();
      if (!filePath) return;
      const preview = await tauriBridge.pluginInstallLocal(filePath);
      showInstallPreview(preview);
    } catch (err) {
      addToast(
        t("marketplace.toastParseFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  const handlePickLocalSkillMd = async () => {
    if (isAndroid) {
      skillMdFileInputRef.current?.click();
      return;
    }
    try {
      setImporting(true);
      setImportContext("import");
      setPendingDevTestMeta(null);
      const filePath = await tauriBridge.pluginPickSkillMdFile();
      if (!filePath) return;
      const preview = await tauriBridge.pluginInstallSkillMd(filePath);
      showInstallPreview(preview);
    } catch (err) {
      addToast(
        t("marketplace.toastParseFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  const handleUrlInstall = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = urlInstallInput.trim();
    if (!target) return;
    try {
      setImporting(true);
      setImportContext("import");
      setPendingDevTestMeta(null);
      const preview = await tauriBridge.pluginDownloadAndPreview(
        target,
        null,
        "direct-url"
      );
      showInstallPreview(preview);
    } catch (err) {
      addToast(
        t("marketplace.toastParseFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    const { manifest, stagingId, alreadyInstalledVersion } = importPreview;
    const wasDevMounted = Boolean(pluginRuntime.getPlugin(manifest.id)?.devDir);
    const currentContext = importContext;
    const currentMeta = pendingDevTestMeta;
    try {
      setImporting(true);
      await tauriBridge.pluginConfirmInstall(stagingId, selectedPerms);
      await registerImportedPlugin(manifest);
      if (currentContext === "dev-test" && currentMeta) {
        recordDevTestedPackage({
          pluginId: manifest.id,
          name: manifest.name,
          version: manifest.version,
          filePath: currentMeta.filePath,
          fileName: currentMeta.fileName,
          sizeBytes: importPreview.sizeBytes ?? importPreview.fileSizeBytes ?? 0,
          sha256: importPreview.sha256,
          ready: currentMeta.ready,
          checks: currentMeta.checks,
          testedAt: Date.now(),
        });
        addToast(
          wasDevMounted
            ? t("marketplace.devConflictUopToast", { name: manifest.name })
            : t("marketplace.devUopInstalledToast", { name: manifest.name }),
          "success"
        );
        setActiveNav("dev");
        setDevTestTab("uop");
      } else {
        void recordInstallMetric(
          manifest.id,
          manifest.version,
          Boolean(alreadyInstalledVersion)
        );
        addToast(
          wasDevMounted
            ? t("marketplace.devConflictUopToast", { name: manifest.name })
            : t("marketplace.toastImported", { name: manifest.name }),
          "success"
        );
        const manifestKind = manifest.kind ?? "plugin";
        const syncConfig = useSyncStore.getState().config;
        const isDefaultBuiltin =
          Boolean(BUNDLED_PLUGIN_CATALOG[manifest.id]) ||
          Boolean(pluginRuntime.getPlugin(manifest.id)?.builtin);
        if (
          !alreadyInstalledVersion &&
          manifestKind === "plugin" &&
          !isDefaultBuiltin &&
          syncConfig?.enabled &&
          syncConfig.provider !== "none"
        ) {
          const scope = syncConfig.scope ?? DEFAULT_SYNC_SCOPE;
          if (!isPluginDataSyncEnabled(scope, manifest.id)) {
            addToast(
              locale === "en-US"
                ? `Cloud sync is enabled. To sync "${manifest.name}" data across devices, enable it in Settings → Sync.`
                : `已开启多端同步：如需同步「${manifest.name}」的应用数据，可在「设置 → 数据同步」中按需勾选。`,
              "info"
            );
          }
        }
        setActiveNav("installed");
      }
      setImportPreview(null);
      setSelectedPerms([]);
      setUrlInstallInput("");
      setImportContext("import");
      setPendingDevTestMeta(null);
    } catch (err) {
      addToast(
        t("marketplace.toastInstallFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  const handleReloadPlugin = async (plugin: CatalogPluginItem) => {
    const displayName = locale === "en-US" && plugin.nameEn ? plugin.nameEn : plugin.name;
    try {
      setReloadingId(plugin.id);
      await reloadPlugin(plugin.id);
      addToast(t("marketplace.toastReloaded", { name: displayName }), "success");
    } catch (err) {
      addToast(
        t("marketplace.toastReloadFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setReloadingId(null);
    }
  };

  const handleUninstall = async (plugin: CatalogPluginItem, purgeData = false) => {
    const displayName = locale === "en-US" && plugin.nameEn ? plugin.nameEn : plugin.name;
    const confirmed = await requestConfirm({
      title: t("marketplace.uninstallConfirmTitle", { name: displayName }),
      description: purgeData
        ? t("marketplace.uninstallConfirmPurge", { name: displayName })
        : t("marketplace.uninstallConfirmKeep"),
      destructive: true,
    });
    if (!confirmed) return;
    await uninstallPlugin(plugin.id, purgeData);
    setDrawerPluginId(null);
    addToast(t("marketplace.toastUninstalled", { name: displayName }), "info");
  };

  const handleResetTheme = useCallback(() => {
    clearCustomTheme();
    setRecentThemeFeedback(null);
    addToast(t("settings.appearance.customThemeDefault"), "info");
  }, [clearCustomTheme, addToast, t]);

  const sortOptions: { id: SortMode; label: string }[] = [
    { id: "downloads", label: t("marketplace.sortDownloads") },
    { id: "rating", label: t("marketplace.sortRating") },
    { id: "newest", label: t("marketplace.sortNewest") },
    { id: "recommended", label: t("marketplace.sortRecommended") },
  ];
  const currentSortLabel =
    sortOptions.find((o) => o.id === sortMode)?.label ?? sortOptions[0].label;

  const isImportSkillPreview = importPreview?.manifest.kind === "skill";
  const hasConflictingDevMount = Boolean(
    importPreview && pluginRuntime.getPlugin(importPreview.manifest.id)?.devDir
  );
  const hasQuery = query.trim().length > 0;
  const showInstalledPluginsSection = !hasQuery || sectionPlugins.length > 0;
  const showInstalledSkillsSection = !hasQuery || sectionSkills.length > 0;
  const showInstalledThemesSection = !hasQuery || sectionThemes.length > 0;

  const renderFramelessGrid = (items: CatalogPluginItem[]) => (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-1.5">
      {items.map((p) => (
        <PluginCard
          key={p.id}
          plugin={p}
          isDownloading={downloadingPluginId === p.id}
          onSelect={setDrawerPluginId}
          onPrimaryAction={(e, item) => void handlePrimaryAction(e, item)}
        />
      ))}
    </div>
  );

  const renderInstalledList = (items: CatalogPluginItem[]) => (
    <div className={isMobile ? "flex flex-col gap-3" : "flex flex-col"}>
      {items.map((p) => (
        <PluginListRow
          key={p.id}
          plugin={p}
          isDownloading={downloadingPluginId === p.id}
          showInstalledControls
          onSelect={setDrawerPluginId}
          onPrimaryAction={(e, item) => void handlePrimaryAction(e, item)}
          onToggleEnabled={(e, item) => void handleToggleEnabled(e, item)}
          onCustomizeAppearance={handleOpenAppearanceSettings}
          onUninstall={(e, item) => {
            e.stopPropagation();
            void handleUninstall(item, false);
          }}
        />
      ))}
    </div>
  );

  const renderActiveThemeBanner = () =>
    activeThemePlugin ? (
      <div className="px-4 py-2.5 rounded-2xl border border-office-blue/25 dark:border-dark-primary/30 bg-office-blue/[0.05] dark:bg-dark-primary/10 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="inline-flex items-center -space-x-1 shrink-0"
            aria-hidden="true"
          >
            {(activeThemeSwatches.length > 0
              ? activeThemeSwatches.slice(0, 3)
              : ["#F3F4F6", "#FFFFFF", "#2563EB"]
            ).map((hex, idx) => (
              <span
                key={`active-theme-sw-${idx}`}
                className="w-3.5 h-3.5 rounded-full ring-1 ring-black/15 dark:ring-white/20"
                style={{ backgroundColor: hex }}
              />
            ))}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface min-w-0">
            <Check className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
            <span className="truncate">
              {t("marketplace.activeThemeBanner", {
                name: activeThemeDisplayName,
              })}
            </span>
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleOpenAppearanceSettings}
            className="h-7 px-3 rounded-full border border-office-blue/35 dark:border-dark-primary/40 bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-office-blue/[0.08] dark:hover:bg-dark-primary/15 transition-colors whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3 h-3 shrink-0" />
            <span>{t("marketplace.customizeAppearanceBtn")}</span>
          </button>
          <button
            type="button"
            onClick={handleResetTheme}
            className="h-7 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface text-[12px] font-medium transition-colors whitespace-nowrap shrink-0"
          >
            {t("settings.appearance.customThemeResetBtn")}
          </button>
        </div>
      </div>
    ) : null;

  const renderRegistryIssueBanner = () =>
    hasRegistryIssues ? (
      <div className="px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-between gap-3 text-[12px] text-amber-800 dark:text-amber-200">
        <span className="inline-flex items-center gap-2 min-w-0">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            {registryFromCache
              ? t("marketplace.cacheNotice")
              : t("marketplace.fetchErrorNotice", {
                  reason: firstRegistryError ?? t("common.unknownError"),
                })}
          </span>
        </span>
        <button
          type="button"
          onClick={() => setSourcesOpen(true)}
          className="underline font-medium whitespace-nowrap shrink-0"
        >
          {t("marketplace.manageSourcesLink")}
        </button>
      </div>
    ) : null;

  const renderEmptyState = (message: string, canReset = false) => (
    <div className="py-16 flex flex-col items-center justify-center text-center gap-2.5">
      <div className="w-11 h-11 rounded-2xl bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center justify-center text-light-on-surface-variant/70 dark:text-dark-on-surface-variant/70">
        <Search className="w-5 h-5 stroke-[1.6]" />
      </div>
      <p className="text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {message}
      </p>
      {canReset && (
        <button
          type="button"
          onClick={() => {
            setQuery("");
            setCategory("all");
            setOfficialOnly(false);
          }}
          className="mt-1 h-8 px-3.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface hover:bg-office-blue hover:text-white transition-colors"
        >
          {t("marketplace.resetFiltersBtn")}
        </button>
      )}
    </div>
  );

  const primarySidebarItems = [
    {
      id: "all" as const,
      label: t("marketplace.navDiscover"),
      icon: Compass,
      count: null as number | null,
    },
    {
      id: "plugins" as const,
      label: t("marketplace.navPlugins"),
      icon: LayoutGrid,
      count: pluginCount,
    },
    {
      id: "skills" as const,
      label: t("marketplace.navAiSkills"),
      icon: Sparkles,
      count: skillCount,
    },
    {
      id: "themes" as const,
      label: t("marketplace.navThemes"),
      icon: Palette,
      count: themeCount,
    },
  ];

  const manageSidebarItems = [
    {
      id: "installed" as const,
      label: t("marketplace.navInstalled"),
      icon: PackageCheck,
      count: installedCount,
      hasDot: updatableCount > 0,
    },
    {
      id: "import" as const,
      label: t("marketplace.navImport"),
      icon: FolderInput,
      count: null as number | null,
      hasDot: false,
    },
    {
      id: "dev" as const,
      label: t("marketplace.navDev"),
      icon: Code2,
      count: null as number | null,
      hasDot: false,
    },
  ];

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
        }
      }}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer?.files ?? []);
        const uop = files.find((f) => f.name.toLowerCase().endsWith(".uop"));
        if (uop) {
          e.preventDefault();
          const nativePath = (uop as File & { path?: string }).path;
          const hasNativePath =
            isNativeTauriRuntime() &&
            typeof nativePath === "string" &&
            nativePath.trim().length > 0;
          if (activeNav === "dev") {
            setDevTestTab("uop");
            if (hasNativePath) {
              void openDevTestFromLocalUop(nativePath);
            } else {
              void openPreviewFromUopFileObject(uop, "dev-test");
            }
          } else if (hasNativePath) {
            void openPreviewFromLocalFile(nativePath);
          } else {
            void openPreviewFromUopFileObject(uop, "import");
          }
          return;
        }
        const md = files.find((f) => {
          const lower = f.name.toLowerCase();
          return lower.endsWith(".md") || lower.endsWith(".markdown");
        });
        if (md) {
          e.preventDefault();
          const nativePath = (md as File & { path?: string }).path;
          const hasNativePath =
            isNativeTauriRuntime() &&
            typeof nativePath === "string" &&
            nativePath.trim().length > 0;
          if (hasNativePath) {
            void openPreviewFromSkillMdFile(nativePath);
          } else {
            void openPreviewFromSkillMdFileObject(md);
          }
        }
      }}
      className={`flex-1 min-w-0 flex overflow-hidden relative ${
        isMobile
          ? "flex-col bg-transparent"
          : "flex-col lg:flex-row bg-light-surface dark:bg-dark-surface"
      }`}
    >
      {/* Hidden file inputs for Android / WebView local .uop & SKILL.md import.
          IMPORTANT: Always use a wildcard accept on Android so RustWebChromeClient.getValidTypes()
          does not throw ArrayIndexOutOfBoundsException on unknown extensions like ".uop". */}
      <input
        ref={uopFileInputRef}
        type="file"
        accept={isAndroid ? "*/*" : ".uop"}
        onChange={(e) => void handleUopFileInputChange(e)}
        className="hidden"
      />
      <input
        ref={skillMdFileInputRef}
        type="file"
        accept={isAndroid ? "*/*" : ".md,.markdown,text/markdown,text/plain"}
        onChange={(e) => void handleSkillMdFileInputChange(e)}
        className="hidden"
      />

      {/* Native Drag-Drop Overlay */}
      {dragOverlayKind && (
        <div className="pointer-events-none absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-office-blue bg-light-secondary-container/90 dark:bg-dark-secondary-container/90 flex flex-col items-center justify-center gap-2">
          {dragOverlayKind === "md" ? (
            <FileCode2 className="w-8 h-8 text-office-blue dark:text-dark-primary" />
          ) : (
            <PackagePlus className="w-8 h-8 text-office-blue dark:text-dark-primary" />
          )}
          <span className="text-[15px] font-semibold text-office-blue dark:text-dark-primary">
            {dragOverlayKind === "md"
              ? locale === "en-US"
                ? "Drop SKILL.md to preview and add skill"
                : "松开鼠标即可校验并导入 SKILL.md 技能"
              : activeNav === "dev"
              ? t("marketplace.devDragOverlayUop")
              : t("marketplace.dropUopHint")}
          </span>
        </div>
      )}

      {/* Mobile Header Bar (Android / narrow mobile shell) */}
      {isMobile && (
        <header className="shrink-0 bg-[var(--uo-mobile-glass-bg)] backdrop-blur-md border-b border-light-outline-variant dark:border-dark-outline-variant pt-[env(safe-area-inset-top,0px)] select-none">
          <div className="h-12 px-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (drawerPluginId) {
                  setDrawerPluginId(null);
                  return;
                }
                setMobileSettingsSection(null);
                openSystemView(mobileMarketplaceReturnView ?? "settings");
              }}
              className="justify-self-start h-9 px-1.5 -ml-1 rounded-lg inline-flex items-center gap-1 uo-m-body font-medium text-office-blue dark:text-dark-primary active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>
                {drawerPluginId
                  ? t("marketplace.detailBack")
                  : mobileMarketplaceReturnView === "workspace"
                  ? t("mobile.tabWorkspace")
                  : t("mobile.backToMy")}
              </span>
            </button>
            <h1 className="uo-m-nav font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
              {t("marketplace.title")}
            </h1>
            <button
              type="button"
              onClick={() => setSourcesOpen(true)}
              className="justify-self-end w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-label={t("marketplace.sourcesBtn")}
            >
              <Globe className="w-4 h-4 stroke-[1.65]" />
            </button>
          </div>
        </header>
      )}

      {/* Desktop Left Quiet Minimal Sidebar (236px, unified with System Settings, strictly monochrome linear Lucide icons) */}
      {!isMobile && (
        <aside className="hidden lg:flex flex-col w-[236px] shrink-0 border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low select-none">
          {/* Compact Search Box */}
          <div className="px-4 pt-4 pb-3 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 stroke-[1.7] text-light-outline dark:text-dark-outline absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={sidebarSearchRef}
                type="text"
                value={query}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder={t("marketplace.searchSidebarPlaceholder")}
                className={`w-full h-[34px] pl-8 ${
                  query ? "pr-8" : "pr-14"
                } rounded-full bg-light-surface dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors`}
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label={locale === "en-US" ? "Clear search" : "清空搜索"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              ) : (
                <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-[10px] font-mono text-light-on-surface-variant/55 dark:text-dark-on-surface-variant/55 px-1.5 py-0.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container">
                  Ctrl+F
                </kbd>
              )}
            </div>
          </div>

          {/* Flat Navigation Lists */}
          <nav className="flex-1 min-h-0 overflow-y-auto px-4 pb-3 flex flex-col gap-3">
            {/* Primary Browse (4 flat items) */}
            <div className="flex flex-col gap-0.5">
              {primarySidebarItems.map((item) => {
                const Icon = item.icon;
                const active = activeNav === item.id && drawerPluginId === null;
                const isAncestor = activeNav === item.id && drawerPluginId !== null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectNav(item.id)}
                    className={`w-full h-[36px] px-3 rounded-[8px] flex items-center justify-between gap-2.5 text-[14px] transition-colors ${
                      active
                        ? "bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface font-medium"
                        : isAncestor
                        ? "text-light-on-surface dark:text-dark-on-surface font-medium hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                        : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-[17px] h-[17px] stroke-[1.65] shrink-0 transition-colors ${
                          active
                            ? "text-light-on-surface dark:text-dark-on-surface"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.count !== null && (
                      <span className="text-[11.5px] tabular-nums opacity-65 whitespace-nowrap shrink-0">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mx-1 h-px bg-light-outline-variant/75 dark:bg-dark-outline-variant/75 shrink-0" />

            {/* Manage & Build (3 flat items) */}
            <div className="flex flex-col gap-0.5">
              {manageSidebarItems.map((item) => {
                const Icon = item.icon;
                const active = activeNav === item.id && drawerPluginId === null;
                const isAncestor = activeNav === item.id && drawerPluginId !== null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectNav(item.id)}
                    className={`w-full h-[36px] px-3 rounded-[8px] flex items-center justify-between gap-2.5 text-[14px] transition-colors ${
                      active
                        ? "bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface font-medium"
                        : isAncestor
                        ? "text-light-on-surface dark:text-dark-on-surface font-medium hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                        : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-[17px] h-[17px] stroke-[1.65] shrink-0 transition-colors ${
                          active
                            ? "text-light-on-surface dark:text-dark-on-surface"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                      {item.hasDot && (
                        <span className="w-1.5 h-1.5 rounded-full bg-office-blue dark:bg-dark-primary shrink-0" />
                      )}
                      {item.count !== null && (
                        <span className="text-[11.5px] tabular-nums opacity-65 whitespace-nowrap shrink-0">
                          {item.count}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Bottom Minimal Utilities: Sources, Refresh & Publish */}
          <div className="px-4 py-3 border-t border-light-outline-variant/75 dark:border-dark-outline-variant/75 flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSourcesOpen(true)}
                className="flex-1 min-w-0 h-8 px-2.5 rounded-lg text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container/80 dark:hover:bg-dark-surface-container/80 flex items-center justify-between gap-1.5 transition-colors"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      enabledSourcesCount === 0 || hasRegistryIssues
                        ? "bg-amber-500"
                        : "bg-emerald-500"
                    }`}
                  />
                  <span className="truncate">{t("marketplace.sourcesBtn")}</span>
                </span>
                <Globe className="w-3.5 h-3.5 stroke-[1.65] shrink-0 opacity-70" />
              </button>

              <button
                type="button"
                disabled={registryLoading}
                onClick={() => void refreshMarketplace(true)}
                title={t("marketplace.refreshMarketBtn")}
                aria-label={t("marketplace.refreshMarketBtn")}
                className="w-8 h-8 rounded-lg text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container/80 dark:hover:bg-dark-surface-container/80 inline-flex items-center justify-center shrink-0 transition-colors disabled:opacity-45"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 stroke-[1.65] ${
                    registryLoading ? "animate-spin" : ""
                  }`}
                />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setPublishInitialPrepared(null);
                setPublishOpen(true);
              }}
              className="w-full h-8 px-2.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue/60 hover:text-office-blue dark:hover:text-dark-primary inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 stroke-[1.8] shrink-0" />
              <span className="truncate">{t("marketplace.publishCta")}</span>
            </button>
          </div>
        </aside>
      )}

      {/* Right Main Canvas Column */}
      <div
        className={`flex-1 min-w-0 flex flex-col overflow-hidden ${
          isMobile
            ? "bg-transparent"
            : "bg-light-surface dark:bg-dark-surface"
        }`}
      >
        {/* Compact Horizontal Nav & Search Bar (below lg: or mobile) */}
        <div
          className={`lg:hidden shrink-0 border-b border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2 px-3 py-2 ${
            isMobile
              ? "bg-[var(--uo-mobile-glass-bg)] backdrop-blur-md"
              : "bg-light-surface dark:bg-dark-surface"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0">
              {(
                [
                  { id: "all", label: t("marketplace.navDiscover") },
                  { id: "plugins", label: t("marketplace.navPlugins") },
                  { id: "skills", label: t("marketplace.navAiSkills") },
                  { id: "themes", label: t("marketplace.navThemes") },
                  {
                    id: "installed",
                    label: `${t("marketplace.navInstalled")} (${installedCount})`,
                  },
                  { id: "import", label: t("marketplace.navImport") },
                  { id: "dev", label: t("marketplace.navDev") },
                ] as const
              ).map((tab) => {
                const active = activeNav === tab.id && drawerPluginId === null;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      mobileNavBtnRefs.current[tab.id] = el;
                    }}
                    type="button"
                    onClick={() => handleSelectNav(tab.id)}
                    className={`${
                      isMobile ? "h-8 px-3.5 uo-m-sub" : "h-7 px-2.5 text-[12px]"
                    } rounded-full whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? "bg-office-blue text-white font-medium"
                        : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={registryLoading}
                onClick={() => void refreshMarketplace(true)}
                aria-label={t("marketplace.refreshMarketBtn")}
                className="w-7 h-7 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container flex items-center justify-center shrink-0 disabled:opacity-45"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${registryLoading ? "animate-spin" : ""}`}
                />
              </button>
              {!isMobile && (
                <button
                  type="button"
                  onClick={() => {
                    setPublishInitialPrepared(null);
                    setPublishOpen(true);
                  }}
                  className="h-7 px-2.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface text-[12px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  <span>{t("marketplace.publishOneClickBtn")}</span>
                </button>
              )}
            </div>
          </div>

          {!drawerPlugin && activeNav !== "import" && activeNav !== "dev" && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={mobileSearchRef}
                type="text"
                value={query}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder={t("marketplace.searchPlaceholderV2")}
                className={`w-full ${
                  isMobile ? "h-9 pl-8 pr-8 uo-m-body" : "h-8 pl-8 pr-7 text-[12.5px]"
                } rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant/65 focus:outline-none focus:border-office-blue dark:focus:border-dark-primary`}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label={locale === "en-US" ? "Clear search" : "清空搜索"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-light-on-surface-variant hover:text-light-on-surface"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Main Scrollable Viewport */}
        <div
          ref={mainScrollRef}
          style={isMobile ? { touchAction: "pan-y" } : undefined}
          onPointerDown={handleMainPointerDown}
          onPointerMove={handleMainPointerMove}
          onPointerUp={handleMainPointerUp}
          onPointerCancel={handleMainPointerCancel}
          onClickCapture={handleMainClickCapture}
          className={`flex-1 overflow-y-auto ${
            isMobile
              ? "px-3.5 py-4 uo-mobile-dock-pad"
              : "px-5 py-6 sm:px-8 sm:py-7"
          }`}
        >
          {drawerPlugin ? (
            /* In-Page Full-Canvas Detail View */
            <PluginDetailDrawer
              isActive={isActive && !importPreview && !sourcesOpen && !publishOpen}
              plugin={drawerPlugin}
              isDownloading={downloadingPluginId === drawerPlugin.id}
              downloadingPluginId={downloadingPluginId}
              reloadingId={reloadingId}
              sourceLabel={detailSourceLabel}
              relatedPlugins={relatedPlugins}
              onSelectRelated={(nextId) => setDrawerPluginId(nextId)}
              onCustomizeAppearance={handleOpenAppearanceSettings}
              onResetTheme={handleResetTheme}
              onClose={() => setDrawerPluginId(null)}
              onPrimaryAction={(e, item) => void handlePrimaryAction(e, item)}
              onToggleEnabled={(e, item) => void handleToggleEnabled(e, item)}
              onReloadPlugin={(item) => void handleReloadPlugin(item)}
              onUninstall={(item, purgeData) => void handleUninstall(item, purgeData)}
            />
          ) : (
            <div ref={tabCanvasRef}>
              {activeNav === "dev" ? (
            <div className="max-w-[940px] mx-auto w-full">
              <DeveloperHubPanel
                isActive={isActive && !importPreview && !sourcesOpen && !publishOpen}
                devPlugins={devPlugins}
                reloadingId={reloadingId}
                onSelectPlugin={setDrawerPluginId}
                onOpenPluginWorkspace={(dp) => {
                  const view = dp.manifest?.contributes?.views?.[0];
                  openPluginView(dp.id, view?.id, undefined, {
                    title: dp.name,
                    icon: dp.icon,
                  });
                }}
                onReloadPlugin={(dp) => void handleReloadPlugin(dp)}
                onUninstallPlugin={(dp) => void handleUninstall(dp, false)}
                onOpenPublishModal={(initialPrepared) => {
                  setPublishInitialPrepared(initialPrepared ?? null);
                  setPublishOpen(true);
                }}
                testSubTab={devTestTab}
                onChangeTestSubTab={setDevTestTab}
                testingUop={importing && importContext === "dev-test"}
                onTestLocalUop={(filePath?: string) =>
                  void openDevTestFromLocalUop(filePath)
                }
                requestedMode={devModeRequest}
                onConsumeRequestedMode={handleConsumeRequestedDevMode}
              />
            </div>
          ) : activeNav === "import" ? (
            <div className="max-w-[940px] mx-auto w-full flex flex-col gap-5 pb-10">
              <header>
                {!isMobile && (
                  <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.02em] text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.navImport")}
                  </h1>
                )}
                <p
                  className={`${
                    isMobile ? "uo-m-sub" : "mt-1 text-[13px]"
                  } text-light-on-surface-variant dark:text-dark-on-surface-variant`}
                >
                  {t("marketplace.importSubtitle")}
                </p>
              </header>

              {/* 1. Local .uop File / Drag-and-Drop (Works on Desktop & Android) */}
              <div className="p-5 sm:p-6 rounded-2xl border-2 border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/45 dark:bg-dark-surface-container-low/45 flex flex-col items-center text-center gap-2.5">
                <div className="w-11 h-11 rounded-2xl bg-office-blue/[0.08] dark:bg-dark-primary/15 flex items-center justify-center text-office-blue dark:text-dark-primary">
                  <PackagePlus className="w-5 h-5" />
                </div>
                <div className="flex items-center gap-2 flex-wrap justify-center">
                  <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.importCardTitle")}
                  </h3>
                </div>
                <p className="text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-lg">
                  {isAndroid || isMobile
                    ? t("marketplace.androidImportDesc")
                    : t("marketplace.importDropDesc")}
                </p>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handlePickLocalUop()}
                  className="mt-1 h-9 px-4 rounded-full bg-office-blue text-white text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {importing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <PackagePlus className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {importing
                      ? t("marketplace.parsingUop")
                      : t("marketplace.browseUopBtn")}
                  </span>
                </button>
              </div>

              {/* 2. Import Single SKILL.md File */}
              <div className="p-4 sm:p-5 rounded-2xl border border-light-outline-variant/80 dark:border-dark-outline-variant/80 bg-light-surface dark:bg-dark-surface flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className="w-9 h-9 rounded-xl bg-office-blue/[0.08] dark:bg-dark-primary/15 flex items-center justify-center text-office-blue dark:text-dark-primary shrink-0">
                    <FileCode2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[14.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                        {locale === "en-US"
                          ? "Import Single SKILL.md File"
                          : "导入单个 SKILL.md 文件"}
                      </h3>
                      <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-medium whitespace-nowrap shrink-0">
                        {locale === "en-US" ? "Zero Code" : "零代码"}
                      </span>
                    </div>
                    <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                      {locale === "en-US"
                        ? "Select or drag any standalone SKILL.md guideline to mount directly into AI Copilot without building a plugin."
                        : "选择或直接拖入单个 SKILL.md 规范文件，无需打包即可一键挂载至 AI 副驾。"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handlePickLocalSkillMd()}
                  className="self-end sm:self-center h-8 px-3.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface hover:bg-office-blue hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-45"
                >
                  {t("marketplace.importSkillMdBtn")}
                </button>
              </div>

              {/* 3. Install .uop from Direct URL (Works on Desktop & Android) */}
              <div className="p-5 rounded-2xl border border-light-outline-variant/80 dark:border-dark-outline-variant/80 bg-light-surface dark:bg-dark-surface flex flex-col gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-light-surface-container dark:bg-dark-surface-container flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                    <Link2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[14.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.importUrlTitle")}
                    </h3>
                    <p className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                      {t("marketplace.importUrlDesc")}
                    </p>
                  </div>
                </div>
                <form
                  onSubmit={(e) => void handleUrlInstall(e)}
                  className="flex flex-col sm:flex-row gap-2"
                >
                  <input
                    type="url"
                    value={urlInstallInput}
                    onChange={(e) => setUrlInstallInput(e.target.value)}
                    placeholder={t("marketplace.importUrlPlaceholder")}
                    className="flex-1 h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                  />
                  <button
                    type="submit"
                    disabled={importing || !urlInstallInput.trim()}
                    className="h-9 px-4 rounded-full bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90 disabled:opacity-45 shrink-0"
                  >
                    {importing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>{t("marketplace.importUrlBtn")}</span>
                  </button>
                </form>
              </div>

              {/* Footer Cross-Link to Developer Hub */}
              <div className="px-4 py-3 rounded-2xl border border-light-outline-variant/75 dark:border-dark-outline-variant/75 bg-light-surface-container-low/55 dark:bg-dark-surface-container-low/55 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant min-w-0 flex-1">
                  <Code2 className="w-4 h-4 shrink-0" />
                  <span>{t("marketplace.importDevCrossLinkText")}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectNav("dev")}
                  className="h-8 px-3.5 rounded-full bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary text-[12px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                >
                  <span>{t("marketplace.importDevCrossLinkBtn")}</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              </div>
            </div>
          ) : activeNav === "all" ? (
            /* DISCOVER VIEW */
            <div className="max-w-[940px] mx-auto w-full flex flex-col gap-7 pb-10">
              {hasQuery ? (
                /* Search Results Mode */
                <>
                  <header className="flex items-end justify-between gap-3 flex-wrap">
                    <div>
                      <h1
                        className={`${
                          isMobile
                            ? "uo-m-nav"
                            : "text-[22px] leading-[28px] tracking-[-0.02em]"
                        } font-semibold text-light-on-surface dark:text-dark-on-surface`}
                      >
                        “{query.trim()}”
                      </h1>
                      <p
                        className={`mt-1 ${
                          isMobile ? "uo-m-sub" : "text-[13px]"
                        } text-light-on-surface-variant dark:text-dark-on-surface-variant`}
                      >
                        {t("marketplace.itemCount", {
                          count: filteredPlugins.length,
                        })}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="h-8 px-3 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
                    >
                      {t("marketplace.resetFiltersBtn")}
                    </button>
                  </header>

                  {filteredPlugins.length === 0
                    ? renderEmptyState(t("marketplace.emptyState"), true)
                    : renderFramelessGrid(filteredPlugins)}
                </>
              ) : (
                /* Curated All-Category Dynamic Showcases */
                <>
                  <header>
                    <h1
                      className={`${
                        isMobile
                          ? "uo-m-nav"
                          : "text-[24px] leading-[30px] tracking-[-0.02em]"
                      } font-semibold text-light-on-surface dark:text-dark-on-surface`}
                    >
                      {t("marketplace.navDiscover")}
                    </h1>
                    <p
                      className={`mt-1 ${
                        isMobile ? "uo-m-sub" : "text-[13px]"
                      } text-light-on-surface-variant dark:text-dark-on-surface-variant`}
                    >
                      {t("marketplace.discoverSubtitle")}
                    </p>
                  </header>

                  {renderRegistryIssueBanner()}

                  {plugins.length === 0 ? (
                    renderEmptyState(t("marketplace.emptyState"))
                  ) : (
                    <>
                      {/* 1. Popular Downloads · All-Category Mixed Showcase */}
                      {discoverShowcases.trending.length > 0 && (
                        <section className="flex flex-col gap-3">
                          <div className="flex items-center justify-between gap-2">
                            <h2
                              className={`${
                                isMobile
                                  ? "uo-m-sec"
                                  : "text-[15px] tracking-[-0.01em]"
                              } font-semibold text-light-on-surface dark:text-dark-on-surface`}
                            >
                              {t("marketplace.sectionTrending")}
                            </h2>
                          </div>
                          {renderFramelessGrid(discoverShowcases.trending)}
                        </section>
                      )}

                      {/* 2. Top Rated / Featured Apps */}
                      {discoverShowcases.featuredApps.length > 0 && (
                        <section className="pt-5 border-t border-light-outline-variant/65 dark:border-dark-outline-variant/65 flex flex-col gap-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <h2
                                className={`${
                                  isMobile
                                    ? "uo-m-sec"
                                    : "text-[15px] tracking-[-0.01em]"
                                } font-semibold text-light-on-surface dark:text-dark-on-surface truncate`}
                              >
                                {t("marketplace.sectionFeaturedApps")}
                              </h2>
                              <span className="text-[12px] tabular-nums text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75">
                                {discoverShowcases.appsTotal}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSelectNav("plugins")}
                              className="inline-flex items-center gap-0.5 text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary transition-colors whitespace-nowrap shrink-0"
                            >
                              <span>{t("marketplace.viewAllShort")}</span>
                              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                            </button>
                          </div>
                          {renderFramelessGrid(discoverShowcases.featuredApps)}
                        </section>
                      )}

                      {/* 3. Popular AI Skills */}
                      {discoverShowcases.featuredSkills.length > 0 && (
                        <section className="pt-5 border-t border-light-outline-variant/65 dark:border-dark-outline-variant/65 flex flex-col gap-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <h2
                                className={`${
                                  isMobile
                                    ? "uo-m-sec"
                                    : "text-[15px] tracking-[-0.01em]"
                                } font-semibold text-light-on-surface dark:text-dark-on-surface truncate`}
                              >
                                {t("marketplace.sectionFeaturedSkills")}
                              </h2>
                              <span className="text-[12px] tabular-nums text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75">
                                {discoverShowcases.skillsTotal}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSelectNav("skills")}
                              className="inline-flex items-center gap-0.5 text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary transition-colors whitespace-nowrap shrink-0"
                            >
                              <span>{t("marketplace.viewAllShort")}</span>
                              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                            </button>
                          </div>
                          {renderFramelessGrid(discoverShowcases.featuredSkills)}
                        </section>
                      )}

                      {/* 4. Featured Themes */}
                      {discoverShowcases.featuredThemes.length > 0 && (
                        <section className="pt-5 border-t border-light-outline-variant/65 dark:border-dark-outline-variant/65 flex flex-col gap-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <h2
                                className={`${
                                  isMobile
                                    ? "uo-m-sec"
                                    : "text-[15px] tracking-[-0.01em]"
                                } font-semibold text-light-on-surface dark:text-dark-on-surface truncate`}
                              >
                                {t("marketplace.sectionFeaturedThemes")}
                              </h2>
                              <span className="text-[12px] tabular-nums text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75">
                                {discoverShowcases.themesTotal}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSelectNav("themes")}
                              className="inline-flex items-center gap-0.5 text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary transition-colors whitespace-nowrap shrink-0"
                            >
                              <span>{t("marketplace.viewAllShort")}</span>
                              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                            </button>
                          </div>
                          {renderFramelessGrid(discoverShowcases.featuredThemes)}
                        </section>
                      )}
                    </>
                  )}

                  {/* Quiet AI Plugin Builder CTA Strip */}
                  <div className="mt-1 px-4 py-3.5 rounded-2xl bg-light-surface-container-low/65 dark:bg-dark-surface-container-low/55 border border-light-outline-variant/70 dark:border-dark-outline-variant/70 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <Sparkles className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0" />
                      <span>{t("marketplace.aiCtaBanner")}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectNav("dev")}
                      className="h-8 px-3.5 rounded-full bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary text-[12px] font-medium whitespace-nowrap transition-colors"
                    >
                      {t("marketplace.aiCtaBtn")}
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : activeNav === "installed" ? (
            /* INSTALLED MANAGEMENT VIEW */
            <div className="max-w-[940px] mx-auto w-full flex flex-col gap-5 pb-10">
              <header className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1
                    className={`${
                      isMobile
                        ? "uo-m-nav"
                        : "text-[24px] leading-[30px] tracking-[-0.02em]"
                    } font-semibold text-light-on-surface dark:text-dark-on-surface`}
                  >
                    {t("marketplace.navInstalled")}
                  </h1>
                  <p
                    className={`mt-1 ${
                      isMobile ? "uo-m-sub" : "text-[13px]"
                    } text-light-on-surface-variant dark:text-dark-on-surface-variant`}
                  >
                    {t("marketplace.installedSubtitle")}
                  </p>
                </div>

                {/* Segmented Kind Switcher */}
                <div
                  role="tablist"
                  data-no-tab-swipe="true"
                  aria-label={t("marketplace.headingInstalled")}
                  className="inline-flex items-center p-0.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 shrink-0 overflow-x-auto max-w-full"
                >
                  {(
                    [
                      {
                        id: "all",
                        label: t("marketplace.installedTabAll"),
                        count: filteredPlugins.length,
                      },
                      {
                        id: "plugin",
                        label: t("marketplace.installedTabPlugins"),
                        count: sectionPlugins.length,
                      },
                      {
                        id: "skill",
                        label: t("marketplace.installedTabSkills"),
                        count: sectionSkills.length,
                      },
                      {
                        id: "theme",
                        label: t("marketplace.installedTabThemes"),
                        count: sectionThemes.length,
                      },
                    ] as const
                  ).map((seg) => {
                    const active = installedKind === seg.id;
                    return (
                      <button
                        key={seg.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setInstalledKind(seg.id)}
                        className={`h-7 px-3 rounded-full text-[12px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-medium shadow-xs"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                        }`}
                      >
                        <span>{seg.label}</span>
                        <span className="text-[11px] tabular-nums opacity-70">
                          {seg.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </header>

              {/* Updates Available Banner */}
              {updatableCount > 0 && (
                <div className="px-4 py-2.5 rounded-xl bg-office-blue/10 dark:bg-dark-primary/15 border border-office-blue/25 flex items-center justify-between gap-3 text-[12.5px] text-office-blue dark:text-dark-primary">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <ArrowUpCircle className="w-4 h-4 shrink-0" />
                    <span>
                      {t("marketplace.updatesBanner", { count: updatableCount })}
                    </span>
                  </span>
                </div>
              )}

              {(installedKind === "all" || installedKind === "theme") &&
                renderActiveThemeBanner()}

              {installedKind === "plugin" ? (
                sectionPlugins.length === 0 ? (
                  renderEmptyState(
                    hasQuery
                      ? t("marketplace.emptyState")
                      : t("marketplace.installedEmptyPlugins"),
                    hasQuery
                  )
                ) : (
                  renderInstalledList(sectionPlugins)
                )
              ) : installedKind === "skill" ? (
                sectionSkills.length === 0 ? (
                  renderEmptyState(
                    hasQuery
                      ? t("marketplace.emptyState")
                      : t("marketplace.installedEmptySkills"),
                    hasQuery
                  )
                ) : (
                  renderInstalledList(sectionSkills)
                )
              ) : installedKind === "theme" ? (
                sectionThemes.length === 0 ? (
                  renderEmptyState(
                    hasQuery
                      ? t("marketplace.emptyState")
                      : t("marketplace.installedEmptyThemes"),
                    hasQuery
                  )
                ) : (
                  renderInstalledList(sectionThemes)
                )
              ) : sectionPlugins.length === 0 &&
                sectionSkills.length === 0 &&
                sectionThemes.length === 0 ? (
                renderEmptyState(t("marketplace.emptyState"), hasQuery)
              ) : (
                <div className="flex flex-col gap-6">
                  {showInstalledPluginsSection && (
                    <section className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <h2
                            className={`${
                              isMobile ? "uo-m-sec" : "text-[14px]"
                            } font-semibold text-light-on-surface dark:text-dark-on-surface`}
                          >
                            {t("marketplace.sectionPlugins")}
                          </h2>
                          <span className="text-[12px] tabular-nums text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75">
                            {sectionPlugins.length}
                          </span>
                        </div>
                        <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {t("marketplace.installedPluginsHint")}
                        </span>
                      </div>
                      {sectionPlugins.length > 0 ? (
                        renderInstalledList(sectionPlugins)
                      ) : (
                        <div className="py-5 px-4 rounded-xl border border-dashed border-light-outline-variant dark:border-dark-outline-variant text-center text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {t("marketplace.installedEmptyPlugins")}
                        </div>
                      )}
                    </section>
                  )}

                  {showInstalledSkillsSection && (
                    <section className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <h2
                            className={`${
                              isMobile ? "uo-m-sec" : "text-[14px]"
                            } font-semibold text-light-on-surface dark:text-dark-on-surface`}
                          >
                            {t("marketplace.sectionSkills")}
                          </h2>
                          <span className="text-[12px] tabular-nums text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75">
                            {sectionSkills.length}
                          </span>
                        </div>
                        <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {t("marketplace.installedSkillsHint")}
                        </span>
                      </div>
                      {sectionSkills.length > 0 ? (
                        renderInstalledList(sectionSkills)
                      ) : (
                        <div className="py-5 px-4 rounded-xl border border-dashed border-light-outline-variant dark:border-dark-outline-variant text-center text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {t("marketplace.installedEmptySkills")}
                        </div>
                      )}
                    </section>
                  )}

                  {showInstalledThemesSection && (
                    <section className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <h2
                            className={`${
                              isMobile ? "uo-m-sec" : "text-[14px]"
                            } font-semibold text-light-on-surface dark:text-dark-on-surface`}
                          >
                            {t("marketplace.sectionThemes")}
                          </h2>
                          <span className="text-[12px] tabular-nums text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75">
                            {sectionThemes.length}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {t("marketplace.installedThemesHint")}
                          </span>
                          <button
                            type="button"
                            onClick={handleOpenAppearanceSettings}
                            className="h-7 px-2.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:text-office-blue dark:hover:text-dark-primary text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                          >
                            <SlidersHorizontal className="w-3 h-3 shrink-0" />
                            <span>{t("marketplace.customizeAppearanceBtn")}</span>
                          </button>
                        </div>
                      </div>
                      {sectionThemes.length > 0 ? (
                        renderInstalledList(sectionThemes)
                      ) : (
                        <div className="py-5 px-4 rounded-xl border border-dashed border-light-outline-variant dark:border-dark-outline-variant text-center text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {t("marketplace.installedEmptyThemes")}
                        </div>
                      )}
                    </section>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* CATEGORY FULL-LIST VIEWS: plugins | skills | themes */
            <div className="max-w-[940px] mx-auto w-full flex flex-col gap-5 pb-10">
              {/* Top Heading + Lightweight Filters */}
              <header className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-0">
                  <h1
                    className={`${
                      isMobile
                        ? "uo-m-nav"
                        : "text-[24px] leading-[30px] tracking-[-0.02em]"
                    } font-semibold text-light-on-surface dark:text-dark-on-surface`}
                  >
                    {activeNav === "plugins"
                      ? t("marketplace.navPlugins")
                      : activeNav === "skills"
                      ? t("marketplace.navAiSkills")
                      : t("marketplace.navThemes")}
                  </h1>
                  <p
                    className={`mt-1 ${
                      isMobile ? "uo-m-sub" : "text-[13px]"
                    } text-light-on-surface-variant dark:text-dark-on-surface-variant`}
                  >
                    {activeNav === "plugins"
                      ? t("marketplace.pluginsSubtitle")
                      : activeNav === "skills"
                      ? t("marketplace.skillsSubtitle")
                      : t("marketplace.themesSubtitle")}
                  </p>
                </div>

                {/* Right Controls (NO native <select>) */}
                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  {/* Source Filter Capsule (All / Official) for Apps & Skills */}
                  {(activeNav === "plugins" || activeNav === "skills") && (
                    <div
                      role="group"
                      data-no-tab-swipe="true"
                      aria-label={t("marketplace.filterOfficialOnly")}
                      className="inline-flex items-center p-0.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80"
                    >
                      <button
                        type="button"
                        aria-pressed={!officialOnly}
                        onClick={() => setOfficialOnly(false)}
                        className={`h-7 px-2.5 rounded-full text-[12px] whitespace-nowrap transition-colors ${
                          !officialOnly
                            ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-medium shadow-xs"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                        }`}
                      >
                        {t("marketplace.sourceFilterAll")}
                      </button>
                      <button
                        type="button"
                        aria-pressed={officialOnly}
                        onClick={() => setOfficialOnly(true)}
                        className={`h-7 px-2.5 rounded-full text-[12px] whitespace-nowrap transition-colors ${
                          officialOnly
                            ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-medium shadow-xs"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                        }`}
                      >
                        {t("marketplace.sourceFilterOfficial")}
                      </button>
                    </div>
                  )}

                  {activeNav === "skills" && (
                    <button
                      type="button"
                      disabled={importing}
                      onClick={() => void handlePickLocalSkillMd()}
                      className="h-8 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue/70 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 transition-colors"
                    >
                      {importing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <FileCode2 className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                      )}
                      <span>{t("marketplace.importSkillMdBtn")}</span>
                    </button>
                  )}

                  {activeNav === "themes" && (
                    <>
                      {!activeThemePlugin && (
                        <button
                          type="button"
                          onClick={handleOpenAppearanceSettings}
                          className="h-8 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:border-office-blue/50 text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                          <span>{t("marketplace.customizeAppearanceBtn")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleOpenThemeStudio}
                        className="h-8 px-3 rounded-full border border-office-blue/35 dark:border-dark-primary/40 bg-office-blue/[0.06] dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary hover:bg-office-blue/[0.12] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span>{t("marketplace.openThemeStudioBtn")}</span>
                      </button>
                    </>
                  )}

                  {/* Custom Sort Popover Menu */}
                  <div ref={sortMenuRef} className="relative shrink-0">
                    <button
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={sortMenuOpen}
                      onClick={() => setSortMenuOpen((v) => !v)}
                      className="h-8 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12px] text-light-on-surface dark:text-dark-on-surface hover:border-office-blue/60 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <span>{currentSortLabel}</span>
                      <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    </button>
                    {sortMenuOpen && (
                      <div
                        role="menu"
                        style={{ backgroundColor: "var(--uo-bg-surface)" }}
                        className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-36 py-1 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-xl z-30"
                      >
                        {sortOptions.map((opt) => {
                          const active = sortMode === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={active}
                              onClick={() => {
                                setSortMode(opt.id);
                                setSortMenuOpen(false);
                              }}
                              className={`w-full px-3 py-1.5 text-left text-[12px] flex items-center justify-between gap-2 transition-colors ${
                                active
                                  ? "bg-office-blue/[0.08] dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary font-medium"
                                  : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                              }`}
                            >
                              <span>{opt.label}</span>
                              {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </header>

              {/* Colored-Dot Category Pill Bar */}
              <div
                data-no-tab-swipe="true"
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1"
              >
                <button
                  type="button"
                  onClick={() => setCategory("all")}
                  className={`h-7.5 px-3 rounded-full text-[12px] whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                    category === "all"
                      ? "bg-light-on-surface dark:bg-dark-on-surface text-light-surface dark:text-dark-surface font-medium"
                      : "bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  <span>{t("marketplace.catAll")}</span>
                  <span className="text-[11px] tabular-nums opacity-70">
                    {activeKindTotalCount}
                  </span>
                </button>

                {activeCategoryList.map((cat) => {
                  const active = category === cat;
                  const count = activeCategoryCounts[cat] ?? 0;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`h-7.5 px-3 rounded-full text-[12px] whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                        active
                          ? "bg-light-on-surface dark:bg-dark-on-surface text-light-surface dark:text-dark-surface font-medium"
                          : "bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${getCategoryDotClass(
                          cat
                        )}`}
                      />
                      <span>{getCategoryLabel(cat, locale)}</span>
                      <span className="text-[11px] tabular-nums opacity-65">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {renderRegistryIssueBanner()}

              {activeNav === "themes" && renderActiveThemeBanner()}

              {/* Frameless 2-Column App-Store Grid */}
              {filteredPlugins.length === 0
                ? renderEmptyState(
                    t("marketplace.emptyState"),
                    hasQuery || category !== "all" || officialOnly
                  )
                : renderFramelessGrid(filteredPlugins)}

              {activeNav === "plugins" && (
                <div className="mt-2 px-4 py-3.5 rounded-2xl bg-light-surface-container-low/65 dark:bg-dark-surface-container-low/55 border border-light-outline-variant/70 dark:border-dark-outline-variant/70 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <Sparkles className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0" />
                    <span>{t("marketplace.aiCtaBanner")}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectNav("dev")}
                    className="h-8 px-3.5 rounded-full bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary text-[12px] font-medium whitespace-nowrap transition-colors"
                  >
                    {t("marketplace.aiCtaBtn")}
                  </button>
                </div>
              )}
            </div>
          )}
            </div>
          )}
        </div>
      </div>

      {/* Friendly Applied-Theme Feedback Bar with Direct Appearance Settings Jump */}
      {recentThemeFeedback && drawerPluginId === null && (
        <div
          role="status"
          style={{ backgroundColor: "var(--uo-bg-surface)" }}
          className={`absolute left-4 right-4 sm:left-auto sm:right-5 sm:max-w-lg px-3.5 py-2.5 rounded-2xl border border-office-blue/35 dark:border-dark-primary/40 shadow-lg flex flex-wrap items-center justify-between gap-2.5 ${
            isMobile
              ? "bottom-[var(--uo-mobile-dock-clearance)] z-[35]"
              : "bottom-4 z-[19]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-5 h-5 rounded-full bg-office-blue/12 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
              <Check className="w-3 h-3" strokeWidth={2.5} />
            </span>
            <span className="text-[12.5px] text-light-on-surface dark:text-dark-on-surface truncate">
              {t("marketplace.themeAppliedFeedback", {
                name: recentThemeFeedback.name,
              })}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setRecentThemeFeedback(null);
                handleOpenAppearanceSettings();
              }}
              className="h-7 px-2.5 rounded-full bg-office-blue text-white text-[12px] font-medium inline-flex items-center gap-1 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-3 h-3 shrink-0" />
              <span>{t("marketplace.customizeAppearanceBtn")}</span>
            </button>
            <button
              type="button"
              onClick={() => setRecentThemeFeedback(null)}
              aria-label={t("marketplace.closeDetail")}
              className="w-6 h-6 rounded-full inline-flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Unified Install / Upgrade Permission Confirmation Modal (Bottom Sheet on Mobile) */}
      {importPreview &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={closeInstallPreview}
            className="fixed inset-0 z-[75] bg-black/40 backdrop-blur-[1px] flex items-end sm:items-center justify-center sm:px-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ backgroundColor: "var(--uo-bg-surface)" }}
              className="w-full sm:max-w-md px-5 pt-2.5 sm:pt-5 pb-[max(20px,env(safe-area-inset-bottom,0px))] sm:pb-5 rounded-t-2xl sm:rounded-2xl border-t sm:border border-light-outline-variant dark:border-dark-outline-variant shadow-xl flex flex-col gap-3.5 max-h-[88dvh] overflow-y-auto animate-fade-slide"
            >
              <div className="sm:hidden pb-1 flex justify-center shrink-0">
                <span
                  aria-hidden="true"
                  className="w-9 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
                />
              </div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-3 min-w-0">
                <MarketplaceIcon
                  size="sm"
                  plugin={{
                    id: importPreview.manifest.id,
                    icon:
                      importPreview.manifest.icon ??
                      importPreview.manifest.contributes?.views?.[0]?.icon ??
                      (isImportSkillPreview ? "sparkles" : "puzzle"),
                    iconUrl: plugins.find((p) => p.id === importPreview.manifest.id)
                      ?.iconUrl,
                    kind:
                      importPreview.manifest.kind === "skill"
                        ? "skill"
                        : importPreview.manifest.kind === "theme"
                        ? "theme"
                        : "plugin",
                    previewSwatches:
                      importPreview.manifest.contributes?.themes?.[0]
                        ?.previewSwatches,
                    manifest: importPreview.manifest,
                  }}
                />
                <div className="min-w-0">
                  <h3 className="text-[16px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.confirmInstallTitle", {
                      name: importPreview.manifest.name,
                    })}
                  </h3>
                  <div className="flex items-center gap-2 flex-wrap mt-0.5">
                    <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {importPreview.manifest.id} · v{importPreview.manifest.version}
                    </span>
                    {importPreview.alreadyInstalledVersion && (
                      <span className="px-2 py-0.5 rounded-full bg-office-blue/12 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary text-[10.5px] font-medium whitespace-nowrap shrink-0">
                        {t("marketplace.upgradeBadge", {
                          from: importPreview.alreadyInstalledVersion,
                          to: importPreview.manifest.version,
                        })}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={closeInstallPreview}
                className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-light-surface-container dark:hover:bg-dark-surface-container shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {importPreview.manifest.description}
            </p>

            {/* Zero-code Low-Risk Badge for SKILL.md packages */}
            {isImportSkillPreview && (
              <div className="px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-2 text-[12px] text-emerald-800 dark:text-emerald-200">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="flex flex-col gap-0.5">
                  <span className="font-semibold">
                    {locale === "en-US"
                      ? "Pure Markdown Skill · No Executable Code"
                      : "纯 Markdown 技能规范 · 无可执行代码"}
                  </span>
                  <span className="text-[11.5px] opacity-90">
                    {locale === "en-US"
                      ? "Low risk: only prompt instructions injected into AI Copilot."
                      : "低风险：仅包含向 AI 助手注入的提示词规范，不会执行任何脚本。"}
                  </span>
                </div>
              </div>
            )}

            {/* Size & SHA-256 Fingerprint */}
            <div className="px-2.5 py-1.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
              {t("marketplace.packageMeta", {
                size:
                  formatBytesCompact(
                    importPreview.sizeBytes ?? importPreview.fileSizeBytes
                  ) || "—",
                sha: `${importPreview.sha256.slice(0, 12)}…`,
              })}
            </div>

            {/* Interactive Permission Checklist */}
            {(!isImportSkillPreview ||
              (importPreview.permissions ?? importPreview.manifest.permissions).length >
                0) && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[12.5px] font-medium flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>{t("marketplace.requestedPermissions")}</span>
                  </div>
                  <button
                    type="button"
                    aria-pressed={showTechCodes}
                    onClick={() => setShowTechCodes((v) => !v)}
                    className={`h-6 px-2 rounded-full border text-[10px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                      showTechCodes
                        ? "bg-office-blue/10 dark:bg-dark-primary/20 border-office-blue/50 text-office-blue dark:text-dark-primary font-medium"
                        : "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    }`}
                  >
                    <Code2 className="w-3 h-3" />
                    <span>{t("marketplace.techCodesBtn")}</span>
                  </button>
                </div>
                <p className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("marketplace.permToggleHint")}
                </p>

                <div className="flex flex-col gap-1.5 max-h-52 overflow-y-auto pr-0.5">
                  {(
                    importPreview.permissions ?? importPreview.manifest.permissions
                  ).map((perm) => {
                    const info = describePermission(perm, locale);
                    const checked = selectedPerms.includes(perm);
                    return (
                      <button
                        key={perm}
                        type="button"
                        onClick={() =>
                          setSelectedPerms((prev) =>
                            prev.includes(perm)
                              ? prev.filter((item) => item !== perm)
                              : [...prev, perm]
                          )
                        }
                        className={`px-2.5 py-2 rounded-lg border text-left flex items-start gap-2 transition-colors ${
                          checked
                            ? "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant dark:border-dark-outline-variant"
                            : "opacity-55 border-dashed border-light-outline-variant dark:border-dark-outline-variant"
                        }`}
                      >
                        <span
                          className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                            checked
                              ? "bg-office-blue border-office-blue text-white"
                              : "border-light-outline dark:border-dark-outline"
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </span>
                        <span
                          className={`mt-0.5 px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap shrink-0 ${getPermissionBadgeClasses(
                            info
                          )}`}
                        >
                          {info.riskLabel}
                        </span>
                        <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                          <div className="flex items-center flex-wrap gap-1.5">
                            <span className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                              {info.title}
                            </span>
                            {showTechCodes && (
                              <code className="px-1 py-0.2 rounded bg-light-surface dark:bg-dark-surface font-mono text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {info.raw}
                              </code>
                            )}
                          </div>
                          <p className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
                            {info.detail}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {importPreview.warnings && importPreview.warnings.length > 0 && (
              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[12px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{importPreview.warnings.join(" ")}</span>
              </div>
            )}

            {hasConflictingDevMount && (
              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[12px] leading-[18px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <span>{t("marketplace.devConflictDirNotice")}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={closeInstallPreview}
                className="h-9 sm:h-8 px-4 sm:px-3.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[13px] sm:text-[12.5px] whitespace-nowrap shrink-0"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={() => void handleConfirmImport()}
                className="h-9 sm:h-8 px-4 rounded-full bg-office-blue text-white text-[13px] sm:text-[12.5px] font-medium whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-50"
              >
                {isImportSkillPreview
                  ? t("marketplace.skillAddBtn")
                  : t("marketplace.confirmInstallBtn")}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Registry Sources Manager Modal */}
      <RegistrySourcesModal open={sourcesOpen} onClose={() => setSourcesOpen(false)} />

      {/* One-Click Pack & Publish Plugin Wizard */}
      <PublishPluginModal
        isActive={isActive}
        open={publishOpen}
        initialPrepared={publishInitialPrepared}
        onClose={() => {
          setPublishOpen(false);
          setPublishInitialPrepared(null);
        }}
      />
    </div>
  );
}
