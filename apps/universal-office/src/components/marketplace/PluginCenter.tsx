import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpCircle,
  Blocks,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FileCode2,
  FolderOpen,
  Globe,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  PackageCheck,
  PackagePlus,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { DeveloperHubPanel } from "@/components/marketplace/DeveloperHubPanel";
import {
  PluginCard,
  PluginListRow,
  getCategoryLabel,
} from "@/components/marketplace/PluginCard";
import { PluginDetailDrawer } from "@/components/marketplace/PluginDetailDrawer";
import { PublishPluginModal } from "@/components/marketplace/PublishPluginModal";
import { RegistrySourcesModal } from "@/components/marketplace/RegistrySourcesModal";
import {
  PLUGIN_CATEGORIES,
  SKILL_CATEGORIES,
} from "@/components/marketplace/marketplaceConstants";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { useIsAndroid, useLayoutMode } from "@/hooks/useLayoutMode";
import { useT } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import {
  tauriBridge,
  type PluginInstallPreview,
  type PreparedPublishPackage,
} from "@/services/tauriBridge";
import {
  extractErrorMessage,
  formatBytesCompact,
  usePluginStore,
  type CatalogPluginItem,
} from "@/stores/pluginStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import {
  describePermission,
  getPermissionBadgeClasses,
} from "@/utils/permissionLabels";

type NavView = "all" | "plugins" | "skills" | "installed" | "import" | "dev";
type InstalledKind = "all" | "plugin" | "skill";
type SortMode = "recommended" | "downloads" | "rating" | "newest";
type ViewMode = "grid" | "list";

const VIEW_MODE_LS_KEY = "uoffice:marketplace:view_mode_v1";

function loadInitialViewMode(): ViewMode {
  if (typeof window === "undefined") return "grid";
  try {
    const raw = window.localStorage.getItem(VIEW_MODE_LS_KEY);
    return raw === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

export function PluginCenter() {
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
  const recordInstallMetric = usePluginStore((s) => s.recordInstallMetric);
  const trySkillInCopilot = usePluginStore((s) => s.trySkillInCopilot);
  const reloadPlugin = usePluginStore((s) => s.reloadPlugin);
  const uninstallPlugin = usePluginStore((s) => s.uninstallPlugin);

  const openPluginView = useWorkspaceStore((s) => s.openPluginView);
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const setMobileSettingsSection = useWorkspaceStore((s) => s.setMobileSettingsSection);
  const addToast = useWorkspaceStore((s) => s.addToast);
  const requestConfirm = useWorkspaceStore((s) => s.requestConfirm);

  const [activeNav, setActiveNav] = useState<NavView>("all");
  const [expandedTree, setExpandedTree] = useState<{
    plugins: boolean;
    skills: boolean;
  }>({ plugins: true, skills: false });
  const [installedKind, setInstalledKind] = useState<InstalledKind>("all");
  const [category, setCategory] = useState<string>("all");
  const [aiOnly, setAiOnly] = useState(false);
  const [officialOnly, setOfficialOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("recommended");
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(loadInitialViewMode);
  const [drawerPluginId, setDrawerPluginId] = useState<string | null>(null);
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

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void initMarketplace();
    void refreshAdminStatus();
  }, [initMarketplace, refreshAdminStatus]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(VIEW_MODE_LS_KEY, viewMode);
    } catch {
      // Ignore storage error
    }
  }, [viewMode]);

  // Close sort dropdown on click-outside or Escape
  useEffect(() => {
    if (!sortMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSortMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [sortMenuOpen]);

  // `/` shortcut focuses search input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
      if (drawerPluginId || importPreview || sourcesOpen || publishOpen) return;
      if (activeNav === "import" || activeNav === "dev") return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeNav, drawerPluginId, importPreview, sourcesOpen, publishOpen]);

  // Close plugin detail drawer on Escape key when no top modal is open
  useEffect(() => {
    if (!drawerPluginId || importPreview || sourcesOpen || publishOpen || sortMenuOpen) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerPluginId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerPluginId, importPreview, sourcesOpen, publishOpen, sortMenuOpen]);

  const showInstallPreview = (preview: PluginInstallPreview) => {
    const perms = preview.permissions ?? preview.manifest.permissions ?? [];
    setSelectedPerms(perms);
    setImportPreview(preview);
  };

  const closeInstallPreview = () => {
    if (importPreview?.stagingId) {
      void tauriBridge.pluginCancelStaging(importPreview.stagingId);
    }
    setImportPreview(null);
    setSelectedPerms([]);
  };

  const openPreviewFromLocalFile = async (filePath: string) => {
    try {
      setImporting(true);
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

  const openPreviewFromSkillMdFile = async (filePath: string) => {
    try {
      setImporting(true);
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
          void openPreviewFromLocalFile(uopPaths[0]);
        } else if (mdPaths.length > 0) {
          void openPreviewFromSkillMdFile(mdPaths[0]);
        }
      }
    });
    return () => sub.dispose();
  }, []);

  const pluginCount = useMemo(
    () => plugins.filter((p) => p.kind === "plugin").length,
    [plugins]
  );

  const skillCount = useMemo(
    () => plugins.filter((p) => p.kind === "skill").length,
    [plugins]
  );

  const { pluginCategoryCounts, skillCategoryCounts } = useMemo(() => {
    const pCounts: Record<string, number> = {};
    const sCounts: Record<string, number> = {};
    for (const p of plugins) {
      if (p.kind === "skill") {
        sCounts[p.category] = (sCounts[p.category] ?? 0) + 1;
      } else if (p.kind === "plugin") {
        pCounts[p.category] = (pCounts[p.category] ?? 0) + 1;
      }
    }
    return { pluginCategoryCounts: pCounts, skillCategoryCounts: sCounts };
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
    activeNav === "skills" ? SKILL_CATEGORIES : PLUGIN_CATEGORIES;

  const isBrowseView =
    activeNav === "all" ||
    activeNav === "plugins" ||
    activeNav === "skills" ||
    activeNav === "installed";

  const handleSelectNav = (nav: NavView) => {
    setActiveNav(nav);
    setCategory("all");
    if (nav === "skills") {
      setAiOnly(false);
    }
    if (nav === "plugins") {
      setExpandedTree((prev) => ({ ...prev, plugins: true }));
    } else if (nav === "skills") {
      setExpandedTree((prev) => ({ ...prev, skills: true }));
    }
  };

  const handleSelectTreeRoot = (target: "plugins" | "skills") => {
    if (activeNav === target && category === "all") {
      setExpandedTree((prev) => ({ ...prev, [target]: !prev[target] }));
      return;
    }
    setActiveNav(target);
    setCategory("all");
    if (target === "skills") {
      setAiOnly(false);
    }
    setExpandedTree((prev) => ({ ...prev, [target]: true }));
  };

  const handleSelectCategory = (
    cat: string,
    targetNav?: "plugins" | "skills"
  ) => {
    setCategory(cat);
    if (targetNav) {
      setActiveNav(targetNav);
      if (targetNav === "skills") {
        setAiOnly(false);
      }
      setExpandedTree((prev) => ({ ...prev, [targetNav]: true }));
      return;
    }
    if (
      activeNav === "all" ||
      activeNav === "installed" ||
      activeNav === "import" ||
      activeNav === "dev"
    ) {
      setActiveNav("plugins");
      setExpandedTree((prev) => ({ ...prev, plugins: true }));
    }
  };

  const filteredPlugins = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = plugins
      .filter((p) => {
        if (activeNav === "plugins") return p.kind === "plugin";
        if (activeNav === "skills") return p.kind === "skill";
        if (activeNav === "installed") return p.installed;
        return true;
      })
      .filter((p) =>
        activeNav === "all" || activeNav === "installed" || category === "all"
          ? true
          : p.category === category
      )
      .filter((p) =>
        activeNav === "skills" || activeNav === "installed" || !aiOnly
          ? true
          : p.hasAiSkill || p.hasAiTools
      )
      .filter((p) =>
        activeNav === "installed" || activeNav === "skills" || !officialOnly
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
        return (b.downloads || 0) - (a.downloads || 0);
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
        return tb - ta;
      }

      // Recommended: official boost + rating + log downloads + updatable
      const score = (p: CatalogPluginItem) =>
        (p.trustTier === "official" ? 28 : 0) +
        (p.hasUpdate ? 12 : 0) +
        (p.ratingAvg ?? 4.0) * 10 +
        Math.log10((p.downloads || 0) + 1) * 8;
      return score(b) - score(a);
    });
  }, [plugins, activeNav, category, aiOnly, officialOnly, query, sortMode]);

  const sectionPlugins = useMemo(
    () => filteredPlugins.filter((p) => p.kind === "plugin"),
    [filteredPlugins]
  );

  const sectionSkills = useMemo(
    () => filteredPlugins.filter((p) => p.kind === "skill"),
    [filteredPlugins]
  );

  const visibleInstalledCount =
    installedKind === "plugin"
      ? sectionPlugins.length
      : installedKind === "skill"
      ? sectionSkills.length
      : filteredPlugins.length;

  const drawerPlugin: CatalogPluginItem | null = useMemo(
    () => plugins.find((p) => p.id === drawerPluginId) ?? null,
    [plugins, drawerPluginId]
  );

  const handlePrimaryAction = async (
    e: React.MouseEvent,
    plugin: CatalogPluginItem
  ) => {
    e.stopPropagation();
    try {
      // Remote update or remote fresh install -> download & verify SHA-256 -> preview modal
      if ((plugin.hasUpdate || !plugin.installed) && plugin.downloadUrl) {
        setDownloadingPluginId(plugin.id);
        try {
          const preview = await prepareRemoteInstall(plugin);
          showInstallPreview(preview);
        } finally {
          setDownloadingPluginId(null);
        }
        return;
      }

      if (!plugin.installed) {
        await installCatalogPlugin(plugin.id);
        addToast(t("marketplace.toastInstalled", { name: plugin.name }), "success");
        return;
      }

      if (!plugin.enabled) {
        await togglePluginEnabled(plugin.id);
        addToast(t("marketplace.toastEnabled", { name: plugin.name }), "success");
        return;
      }

      // Installed & enabled -> open in workspace (plugin) or try in Copilot (skill)
      if (plugin.kind === "skill") {
        trySkillInCopilot(plugin);
      } else {
        openPluginView(
          plugin.id,
          plugin.manifest?.contributes?.views?.[0]?.id,
          undefined,
          { title: plugin.name, icon: plugin.icon }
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
    try {
      const nextEnabled = await togglePluginEnabled(plugin.id);
      addToast(
        nextEnabled
          ? t("marketplace.toastEnabled", { name: plugin.name })
          : t("marketplace.toastDisabled", { name: plugin.name }),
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
    try {
      setImporting(true);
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
    try {
      setImporting(true);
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

  const handlePickLocalDir = async () => {
    try {
      setImporting(true);
      const dirPath = await tauriBridge.systemPickDirectory();
      if (!dirPath) return;
      const preview = await tauriBridge.pluginInstallDirPreview(dirPath);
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
    try {
      setImporting(true);
      await tauriBridge.pluginConfirmInstall(stagingId, selectedPerms);
      await registerImportedPlugin(manifest);
      void recordInstallMetric(
        manifest.id,
        manifest.version,
        Boolean(alreadyInstalledVersion)
      );
      addToast(t("marketplace.toastImported", { name: manifest.name }), "success");
      setImportPreview(null);
      setSelectedPerms([]);
      setUrlInstallInput("");
      setActiveNav("installed");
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
    try {
      setReloadingId(plugin.id);
      await reloadPlugin(plugin.id);
      addToast(t("marketplace.toastReloaded", { name: plugin.name }), "success");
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
    const confirmed = await requestConfirm({
      title: t("marketplace.uninstallConfirmTitle", { name: plugin.name }),
      description: purgeData
        ? t("marketplace.uninstallConfirmPurge", { name: plugin.name })
        : t("marketplace.uninstallConfirmKeep"),
      destructive: true,
    });
    if (!confirmed) return;
    await uninstallPlugin(plugin.id, purgeData);
    setDrawerPluginId(null);
    addToast(t("marketplace.toastUninstalled", { name: plugin.name }), "info");
  };

  const sortOptions: { id: SortMode; label: string }[] = [
    { id: "recommended", label: t("marketplace.sortRecommended") },
    { id: "downloads", label: t("marketplace.sortDownloads") },
    { id: "rating", label: t("marketplace.sortRating") },
    { id: "newest", label: t("marketplace.sortNewest") },
  ];
  const currentSortLabel =
    sortOptions.find((o) => o.id === sortMode)?.label ?? sortOptions[0].label;

  const isImportSkillPreview = importPreview?.manifest.kind === "skill";
  const hasQuery = query.trim().length > 0;
  const showInstalledPluginsSection = !hasQuery || sectionPlugins.length > 0;
  const showInstalledSkillsSection = !hasQuery || sectionSkills.length > 0;

  const renderCatalogItems = (
    items: CatalogPluginItem[],
    showInstalledControls = false
  ) =>
    viewMode === "grid" ? (
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(256px,1fr))]">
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
    ) : (
      <div className="flex flex-col gap-2">
        {items.map((p) => (
          <PluginListRow
            key={p.id}
            plugin={p}
            isDownloading={downloadingPluginId === p.id}
            showInstalledControls={showInstalledControls}
            onSelect={setDrawerPluginId}
            onPrimaryAction={(e, item) => void handlePrimaryAction(e, item)}
            onToggleEnabled={(e, item) => void handleToggleEnabled(e, item)}
            onUninstall={(e, item) => {
              e.stopPropagation();
              void handleUninstall(item, false);
            }}
          />
        ))}
      </div>
    );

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
          void openPreviewFromLocalFile(uop.name);
          return;
        }
        const md = files.find((f) => f.name.toLowerCase().endsWith(".md"));
        if (md) {
          e.preventDefault();
          void openPreviewFromSkillMdFile(md.name);
        }
      }}
      className={`flex-1 min-w-0 flex overflow-hidden relative ${
        isMobile
          ? "flex-col bg-white dark:bg-[#0D0E10]"
          : "flex-col lg:flex-row bg-light-background dark:bg-dark-background"
      }`}
    >
      {/* Native Drag-Drop Overlay */}
      {dragOverlayKind && (
        <div className="pointer-events-none absolute inset-3 z-40 rounded-xl border-2 border-dashed border-office-blue bg-light-secondary-container/90 dark:bg-dark-secondary-container/90 flex flex-col items-center justify-center gap-2">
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
              : t("marketplace.dropUopHint")}
          </span>
        </div>
      )}

      {/* Mobile Back Bar (Android / small mobile shell) */}
      {isMobile && (
        <header className="shrink-0 bg-white dark:bg-[#0D0E10] border-b border-black/[0.08] dark:border-white/[0.08] pt-[env(safe-area-inset-top,0px)] select-none">
          <div className="h-12 px-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setMobileSettingsSection(null);
                openSystemView("settings");
              }}
              className="justify-self-start h-9 px-1.5 -ml-1 rounded-lg inline-flex items-center gap-1 text-[14px] font-medium text-[#1A56DB] dark:text-[#60A5FA] active:bg-[#F3F5F8] dark:active:bg-[#1D2026] transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>{t("mobile.backToMy")}</span>
            </button>
            <h1 className="text-[15.5px] font-semibold tracking-[-0.01em] text-[#111315] dark:text-[#F5F6F8] truncate">
              {locale === "en-US" ? "Plugins & Skills" : "插件与技能市场"}
            </h1>
            <button
              type="button"
              onClick={() => setSourcesOpen(true)}
              className="justify-self-end w-8 h-8 rounded-full flex items-center justify-center text-[#525866] dark:text-[#A1A7B3]"
              aria-label={t("marketplace.sourcesBtn")}
            >
              <Globe className="w-4 h-4" />
            </button>
          </div>
        </header>
      )}

      {/* Desktop Left Navigation Sidebar (hidden below lg:) */}
      {!isMobile && (
        <aside className="hidden lg:flex flex-col w-[222px] shrink-0 border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low select-none">
          <h1 className="text-[15px] font-semibold px-4 pt-4 pb-2.5 text-light-on-surface dark:text-dark-on-surface tracking-[-0.01em] truncate">
            {locale === "en-US" ? "Plugins & Skills" : "插件与技能市场"}
          </h1>

          <div className="flex-1 overflow-y-auto px-2.5 pb-3 flex flex-col gap-3.5">
            {/* Group: Explore */}
            <div className="flex flex-col gap-0.5">
              <div className="px-2.5 pb-1 text-[12px] font-medium tracking-[0.02em] text-light-outline dark:text-dark-outline">
                {t("marketplace.navExplore")}
              </div>

              {/* Level-1: All */}
              <button
                type="button"
                onClick={() => handleSelectNav("all")}
                className={`w-full h-[34px] px-2.5 rounded-lg flex items-center justify-between gap-2 text-label-lg transition-colors ${
                  activeNav === "all"
                    ? "bg-office-blue/[0.10] dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary font-semibold"
                    : "text-light-on-surface/85 dark:text-dark-on-surface/85 font-medium hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <LayoutGrid className="w-4 h-4 shrink-0" />
                  <span className="truncate">{t("marketplace.navAll")}</span>
                </span>
                <span
                  className={`text-[12px] tabular-nums whitespace-nowrap shrink-0 ${
                    activeNav === "all"
                      ? "text-office-blue dark:text-dark-primary"
                      : "text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80"
                  }`}
                >
                  {plugins.length}
                </span>
              </button>

              {/* Level-1: Plugins (Collapsible Level-2 tree) */}
              <div>
                <button
                  type="button"
                  aria-expanded={expandedTree.plugins}
                  onClick={() => handleSelectTreeRoot("plugins")}
                  className={`w-full h-[34px] px-2.5 rounded-lg flex items-center justify-between gap-2 text-label-lg transition-colors ${
                    activeNav === "plugins" && category === "all"
                      ? "bg-office-blue/[0.10] dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary font-semibold"
                      : activeNav === "plugins" && category !== "all"
                      ? "text-light-on-surface dark:text-dark-on-surface font-semibold hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                      : "text-light-on-surface/85 dark:text-dark-on-surface/85 font-medium hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Blocks className="w-4 h-4 shrink-0" />
                    <span className="inline-flex items-center gap-1 min-w-0">
                      <span className="truncate">{t("marketplace.navPlugins")}</span>
                      <ChevronRight
                        className={`w-3.5 h-3.5 shrink-0 opacity-60 transition-transform ${
                          expandedTree.plugins ? "rotate-90" : ""
                        }`}
                      />
                    </span>
                  </span>
                  <span
                    className={`text-[12px] tabular-nums whitespace-nowrap shrink-0 ${
                      activeNav === "plugins" && category === "all"
                        ? "text-office-blue dark:text-dark-primary"
                        : "text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80"
                    }`}
                  >
                    {pluginCount}
                  </span>
                </button>
                {expandedTree.plugins && (
                  <div className="ml-[18px] pl-3 mt-1 mb-1.5 border-l border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-0.5">
                    {PLUGIN_CATEGORIES.map((cat) => {
                      const active = activeNav === "plugins" && category === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => handleSelectCategory(cat, "plugins")}
                          className={`relative w-full h-[30px] px-2.5 rounded-md flex items-center justify-between gap-2 text-label-sm transition-colors ${
                            active
                              ? "bg-office-blue/[0.09] dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary font-medium"
                              : "text-light-on-surface-variant dark:text-dark-on-surface-variant font-normal hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                          }`}
                        >
                          {active && (
                            <span className="absolute -left-[13px] top-1.5 bottom-1.5 w-[2px] rounded-full bg-office-blue dark:bg-dark-primary pointer-events-none" />
                          )}
                          <span className="truncate">
                            {getCategoryLabel(cat, locale)}
                          </span>
                          <span className="text-[12px] tabular-nums opacity-75 whitespace-nowrap shrink-0">
                            {pluginCategoryCounts[cat] ?? 0}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Level-1: AI Skills (Collapsible Level-2 tree) */}
              <div>
                <button
                  type="button"
                  aria-expanded={expandedTree.skills}
                  onClick={() => handleSelectTreeRoot("skills")}
                  className={`w-full h-[34px] px-2.5 rounded-lg flex items-center justify-between gap-2 text-label-lg transition-colors ${
                    activeNav === "skills" && category === "all"
                      ? "bg-office-blue/[0.10] dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary font-semibold"
                      : activeNav === "skills" && category !== "all"
                      ? "text-light-on-surface dark:text-dark-on-surface font-semibold hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                      : "text-light-on-surface/85 dark:text-dark-on-surface/85 font-medium hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span className="inline-flex items-center gap-1 min-w-0">
                      <span className="truncate">{t("marketplace.navAiSkills")}</span>
                      <ChevronRight
                        className={`w-3.5 h-3.5 shrink-0 opacity-60 transition-transform ${
                          expandedTree.skills ? "rotate-90" : ""
                        }`}
                      />
                    </span>
                  </span>
                  <span
                    className={`text-[12px] tabular-nums whitespace-nowrap shrink-0 ${
                      activeNav === "skills" && category === "all"
                        ? "text-office-blue dark:text-dark-primary"
                        : "text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80"
                    }`}
                  >
                    {skillCount}
                  </span>
                </button>
                {expandedTree.skills && (
                  <div className="ml-[18px] pl-3 mt-1 mb-1.5 border-l border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-0.5">
                    {SKILL_CATEGORIES.map((cat) => {
                      const active = activeNav === "skills" && category === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => handleSelectCategory(cat, "skills")}
                          className={`relative w-full h-[30px] px-2.5 rounded-md flex items-center justify-between gap-2 text-label-sm transition-colors ${
                            active
                              ? "bg-office-blue/[0.09] dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary font-medium"
                              : "text-light-on-surface-variant dark:text-dark-on-surface-variant font-normal hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                          }`}
                        >
                          {active && (
                            <span className="absolute -left-[13px] top-1.5 bottom-1.5 w-[2px] rounded-full bg-office-blue dark:bg-dark-primary pointer-events-none" />
                          )}
                          <span className="truncate">
                            {getCategoryLabel(cat, locale)}
                          </span>
                          <span className="text-[12px] tabular-nums opacity-75 whitespace-nowrap shrink-0">
                            {skillCategoryCounts[cat] ?? 0}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="mx-2 h-px bg-light-outline-variant/80 dark:bg-dark-outline-variant/80 shrink-0" />

            {/* Group: Manage */}
            <div className="flex flex-col gap-0.5">
              <div className="px-2.5 pb-1 text-[12px] font-medium tracking-[0.02em] text-light-outline dark:text-dark-outline">
                {t("marketplace.navManage")}
              </div>
              {(
                [
                  {
                    id: "installed",
                    label: t("marketplace.navInstalled"),
                    icon: PackageCheck,
                    count: installedCount,
                    dot: updatableCount > 0,
                  },
                  {
                    id: "import",
                    label: t("marketplace.navImport"),
                    icon: PackagePlus,
                  },
                  {
                    id: "dev",
                    label: t("marketplace.navDev"),
                    icon: Code2,
                  },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = activeNav === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectNav(item.id)}
                    className={`w-full h-[34px] px-2.5 rounded-lg flex items-center justify-between gap-2 text-label-lg transition-colors ${
                      active
                        ? "bg-office-blue/[0.10] dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary font-semibold"
                        : "text-light-on-surface/85 dark:text-dark-on-surface/85 font-medium hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                      {"dot" in item && item.dot && (
                        <span className="w-1.5 h-1.5 rounded-full bg-office-blue shrink-0" />
                      )}
                      {"count" in item && (
                        <span
                          className={`text-[12px] tabular-nums whitespace-nowrap shrink-0 ${
                            active
                              ? "text-office-blue dark:text-dark-primary"
                              : "text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80"
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bottom Pinned Area */}
          <div className="p-2.5 border-t border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setSourcesOpen(true)}
              className="h-8 px-2.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface hover:border-office-blue/60 flex items-center justify-between gap-2 text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    enabledSourcesCount === 0 || hasRegistryIssues
                      ? "bg-amber-500"
                      : "bg-emerald-500"
                  }`}
                />
                <span className="truncate">
                  {hasRegistryIssues
                    ? t("marketplace.sourceOffline")
                    : locale === "en-US"
                    ? "Official · Online"
                    : "官方市场源 · 在线"}
                </span>
              </span>
              <Globe className="w-3.5 h-3.5 shrink-0 opacity-70" />
            </button>

            <button
              type="button"
              onClick={() => {
                setPublishInitialPrepared(null);
                setPublishOpen(true);
              }}
              className="w-full h-8 px-3 rounded-lg bg-office-blue text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 hover:opacity-90 transition-opacity whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t("marketplace.publishCta")}</span>
            </button>
          </div>
        </aside>
      )}

      {/* Right Main Area */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Compact Horizontal Nav Bar (below lg: or mobile) */}
        <div
          className={`lg:hidden shrink-0 border-b flex items-center justify-between gap-2 px-3 py-2 ${
            isMobile
              ? "bg-white dark:bg-[#0D0E10] border-black/[0.08] dark:border-white/[0.08]"
              : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant"
          }`}
        >
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0">
            {(
              [
                { id: "all", label: t("marketplace.navAll") },
                { id: "plugins", label: t("marketplace.navPlugins") },
                { id: "skills", label: t("marketplace.navAiSkills") },
                {
                  id: "installed",
                  label: `${t("marketplace.navInstalled")} (${installedCount})`,
                },
                { id: "import", label: t("marketplace.navImport") },
                { id: "dev", label: t("marketplace.navDev") },
              ] as const
            ).map((tab) => {
              const active = activeNav === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelectNav(tab.id)}
                  className={`h-7 px-2.5 rounded-full text-[12px] whitespace-nowrap shrink-0 transition-colors ${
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

          {!isMobile && (
            <button
              type="button"
              onClick={() => {
                setPublishInitialPrepared(null);
                setPublishOpen(true);
              }}
              className="h-7 px-2.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[12px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1"
            >
              <Plus className="w-3 h-3" />
              <span>{t("marketplace.publishOneClickBtn")}</span>
            </button>
          )}
        </div>

        {/* Single-Row Sticky Toolbar */}
        {isBrowseView && (
          <div className="min-h-[52px] shrink-0 px-4 py-2 lg:px-5 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-wrap items-center justify-between gap-2.5">
            {/* Search Input + Installed Segmented Switcher */}
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[200px]">
              <div className="relative flex-1 max-w-[360px] min-w-[140px]">
                <Search className="w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("marketplace.searchPlaceholderV2")}
                  className="w-full h-8 pl-8 pr-7 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant/65 focus:outline-none focus:border-office-blue"
                />
                {query ? (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-light-on-surface-variant hover:text-light-on-surface"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <kbd className="hidden sm:inline-flex items-center justify-center w-4 h-4 rounded border border-light-outline-variant dark:border-dark-outline-variant text-[10px] font-mono text-light-on-surface-variant/70 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none">
                    /
                  </kbd>
                )}
              </div>

              {activeNav === "installed" && (
                <div
                  role="tablist"
                  aria-label={t("marketplace.headingInstalled")}
                  className="inline-flex items-center p-0.5 rounded-lg bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant shrink-0"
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
                        className={`h-7 px-2.5 rounded-md text-[12px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-medium shadow-xs"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                        }`}
                      >
                        <span>{seg.label}</span>
                        <span className="text-[12px] tabular-nums opacity-75">
                          ({seg.count})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Toolbar Controls */}
            <div className="flex items-center gap-1.5 shrink-0">
              {activeNav === "skills" ? (
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handlePickLocalSkillMd()}
                  className="h-8 px-2.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {importing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <FileCode2 className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                  )}
                  <span className="hidden sm:inline">
                    {t("marketplace.importSkillMdBtn")}
                  </span>
                </button>
              ) : activeNav === "all" || activeNav === "plugins" ? (
                <>
                  <button
                    type="button"
                    aria-pressed={aiOnly}
                    onClick={() => setAiOnly((v) => !v)}
                    className={`hidden md:inline-flex h-8 px-2.5 rounded-lg border text-[12px] items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                      aiOnly
                        ? "bg-office-blue/10 dark:bg-dark-primary/15 border-office-blue/50 text-office-blue dark:text-dark-primary font-medium"
                        : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                    }`}
                  >
                    <Zap className="w-3 h-3 shrink-0" />
                    <span>{locale === "en-US" ? "AI Capable" : "含 AI 能力"}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={officialOnly}
                    onClick={() => setOfficialOnly((v) => !v)}
                    className={`hidden md:inline-flex h-8 px-2.5 rounded-lg border text-[12px] items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                      officialOnly
                        ? "bg-office-blue/10 dark:bg-dark-primary/15 border-office-blue/50 text-office-blue dark:text-dark-primary font-medium"
                        : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                    }`}
                  >
                    <span>
                      {locale === "en-US" ? "Official" : "官方认证"}
                    </span>
                  </button>
                </>
              ) : null}

              {/* Custom Sort Dropdown (no native <select>) */}
              <div ref={sortMenuRef} className="relative shrink-0">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={sortMenuOpen}
                  onClick={() => setSortMenuOpen((v) => !v)}
                  className="h-8 px-2.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12px] text-light-on-surface dark:text-dark-on-surface hover:border-office-blue/70 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <span>{currentSortLabel}</span>
                  <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0" />
                </button>
                {sortMenuOpen && (
                  <div
                    role="menu"
                    style={{ backgroundColor: "var(--uo-bg-surface)" }}
                    className="absolute right-0 mt-1 w-36 py-1 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-lg z-30"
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

              {/* Segmented View Mode Toggle */}
              <div className="inline-flex items-center p-0.5 rounded-lg bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant shrink-0">
                <button
                  type="button"
                  onClick={() => setViewMode("grid")}
                  title={t("marketplace.viewGrid")}
                  aria-label={t("marketplace.viewGrid")}
                  className={`w-7 h-6.5 rounded-md flex items-center justify-center transition-colors ${
                    viewMode === "grid"
                      ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface shadow-xs"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  title={t("marketplace.viewList")}
                  aria-label={t("marketplace.viewList")}
                  className={`w-7 h-6.5 rounded-md flex items-center justify-center transition-colors ${
                    viewMode === "list"
                      ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface shadow-xs"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Refresh Icon Button */}
              <button
                type="button"
                disabled={registryLoading}
                onClick={() => void refreshMarketplace(true)}
                title={t("marketplace.refreshMarketBtn")}
                aria-label={t("marketplace.refreshMarketBtn")}
                className="w-8 h-8 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-light-on-surface dark:hover:text-dark-on-surface inline-flex items-center justify-center shrink-0 disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${registryLoading ? "animate-spin" : ""}`}
                />
              </button>
            </div>
          </div>
        )}

        {/* Compact Category Chips Strip (only below lg: where sidebar is hidden) */}
        {(activeNav === "plugins" || activeNav === "skills") && (
          <div className="lg:hidden shrink-0 px-4 py-2 border-b border-light-outline-variant/70 dark:border-dark-outline-variant/70 flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-light-surface dark:bg-dark-surface">
            <button
              type="button"
              onClick={() => setCategory("all")}
              className={`px-2.5 py-0.5 rounded-full text-[12px] border whitespace-nowrap shrink-0 transition-colors ${
                category === "all"
                  ? "bg-office-blue/10 dark:bg-dark-primary/15 border-office-blue/50 text-office-blue dark:text-dark-primary font-medium"
                  : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
            >
              {t("marketplace.catAll")}
            </button>
            {activeCategoryList.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-0.5 rounded-full text-[12px] border whitespace-nowrap shrink-0 transition-colors ${
                  category === cat
                    ? "bg-office-blue/10 dark:bg-dark-primary/15 border-office-blue/50 text-office-blue dark:text-dark-primary font-medium"
                    : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant"
                }`}
              >
                {getCategoryLabel(cat, locale)}
              </button>
            ))}
          </div>
        )}

        {/* Main Scrollable Viewport */}
        <div className="flex-1 overflow-y-auto px-4 py-4 lg:px-5 lg:py-4">
          {activeNav === "dev" ? (
            <DeveloperHubPanel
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
            />
          ) : activeNav === "import" ? (
            <div className="max-w-2xl mx-auto flex flex-col gap-4 pb-6">
              {/* 1. Local .uop File / Drag-and-Drop */}
              <div
                className={`p-6 rounded-xl border-2 border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col items-center text-center gap-2.5 ${
                  isAndroid ? "opacity-75" : ""
                }`}
              >
                <div className="w-11 h-11 rounded-xl bg-office-blue/[0.08] dark:bg-dark-primary/15 flex items-center justify-center text-office-blue dark:text-dark-primary">
                  <PackagePlus className="w-5 h-5" />
                </div>
                <div className="flex items-center gap-2 flex-wrap justify-center">
                  <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.importCardTitle")}
                  </h3>
                  {isAndroid && (
                    <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-[10.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                      {t("settings.sync.desktopOnlyBadge")}
                    </span>
                  )}
                </div>
                <p className="text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-md">
                  {isAndroid
                    ? t("marketplace.androidImportUnsupported")
                    : t("marketplace.importDropDesc")}
                </p>
                <button
                  type="button"
                  disabled={importing || isAndroid}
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
              <div className="p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className="w-9 h-9 rounded-lg bg-office-blue/[0.08] dark:bg-dark-primary/15 flex items-center justify-center text-office-blue dark:text-dark-primary shrink-0">
                    <FileCode2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[14.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                        {locale === "en-US"
                          ? "Import Single SKILL.md File"
                          : "导入单个 SKILL.md 文件"}
                      </h3>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium whitespace-nowrap shrink-0">
                        {locale === "en-US" ? "Zero Code" : "零代码"}
                      </span>
                    </div>
                    <p className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                      {locale === "en-US"
                        ? "Select or drag any standalone SKILL.md guideline to mount directly into AI Copilot without building a plugin."
                        : "选择或直接拖入单个 SKILL.md 规范文件，无需打包即可一键挂载至 AI 副驾。"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={importing || isAndroid}
                  onClick={() => void handlePickLocalSkillMd()}
                  className="h-8 px-3.5 rounded-full border border-office-blue/40 bg-office-blue/[0.07] dark:bg-dark-primary/15 text-[12.5px] font-medium text-office-blue dark:text-dark-primary hover:bg-office-blue hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-45"
                >
                  {t("marketplace.importSkillMdBtn")}
                </button>
              </div>

              {/* 3. Install .uop from Direct URL (Works on Desktop & Android) */}
              <div className="p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-light-surface-container dark:bg-dark-surface-container flex items-center justify-center text-office-blue dark:text-dark-primary shrink-0">
                    <Link2 className="w-4 h-4" />
                  </div>
                  <div>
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
                    className="h-9 px-4 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90 disabled:opacity-45 shrink-0"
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

              {/* 4. Import Local Built Plugin Directory (Desktop Developers) */}
              {!isAndroid && (
                <div className="p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex items-center justify-between gap-4 flex-wrap">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-lg bg-light-surface-container dark:bg-dark-surface-container flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                      <FolderOpen className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-[14.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                        {t("marketplace.importDirTitle")}
                      </h3>
                      <p className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                        {t("marketplace.importDirDesc")}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => void handlePickLocalDir()}
                    className="h-8 px-3.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue whitespace-nowrap shrink-0 disabled:opacity-45"
                  >
                    {t("marketplace.browseDirBtn")}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-3.5">
              {/* Updates Available Banner (Installed View) */}
              {activeNav === "installed" && updatableCount > 0 && (
                <div className="px-3.5 py-2 rounded-lg bg-office-blue/10 dark:bg-dark-primary/15 border border-office-blue/25 flex items-center justify-between gap-3 text-[12.5px] text-office-blue dark:text-dark-primary">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <ArrowUpCircle className="w-4 h-4 shrink-0" />
                    <span>
                      {t("marketplace.updatesBanner", { count: updatableCount })}
                    </span>
                  </span>
                </div>
              )}

              {/* Registry Cache / Network Error Banner */}
              {activeNav !== "installed" && hasRegistryIssues && (
                <div className="px-3.5 py-2 rounded-lg bg-amber-500/10 border border-amber-500/25 flex items-center justify-between gap-3 text-[12px] text-amber-800 dark:text-amber-200">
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
              )}

              {/* View Heading Row */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-light-on-surface dark:text-dark-on-surface truncate">
                    {activeNav === "all"
                      ? t("marketplace.headingAll")
                      : activeNav === "installed"
                      ? installedKind === "plugin"
                        ? `${t("marketplace.headingInstalled")} / ${t("marketplace.installedTabPlugins")}`
                        : installedKind === "skill"
                        ? `${t("marketplace.headingInstalled")} / ${t("marketplace.installedTabSkills")}`
                        : t("marketplace.headingInstalled")
                      : activeNav === "plugins"
                      ? category !== "all"
                        ? `${t("marketplace.navPlugins")} / ${getCategoryLabel(category, locale)}`
                        : t("marketplace.navPlugins")
                      : category !== "all"
                      ? `${t("marketplace.navAiSkills")} / ${getCategoryLabel(category, locale)}`
                      : t("marketplace.navAiSkills")}
                  </h2>
                  <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[12px] tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                    {t("marketplace.itemCount", {
                      count:
                        activeNav === "installed"
                          ? visibleInstalledCount
                          : filteredPlugins.length,
                    })}
                  </span>
                </div>
                {activeNav === "installed" && installedKind === "plugin" && (
                  <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.installedPluginsHint")}
                  </span>
                )}
                {activeNav === "installed" && installedKind === "skill" && (
                  <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.installedSkillsHint")}
                  </span>
                )}
              </div>

              {/* Adaptive High-Density Grid or List */}
              {activeNav === "all" ? (
                sectionPlugins.length === 0 && sectionSkills.length === 0 ? (
                  <div className="py-16 text-center text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.emptyState")}
                  </div>
                ) : (
                  <div className="flex flex-col gap-5">
                    {sectionPlugins.length > 0 && (
                      <section className="flex flex-col gap-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <h3 className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                              {t("marketplace.sectionPlugins")}
                            </h3>
                            <span className="px-1.5 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[12px] tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                              {sectionPlugins.length}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveNav("plugins");
                              setCategory("all");
                              setExpandedTree((prev) => ({
                                ...prev,
                                plugins: true,
                              }));
                            }}
                            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-office-blue dark:text-dark-primary hover:underline whitespace-nowrap shrink-0"
                          >
                            <span>{t("marketplace.viewAllPlugins")}</span>
                            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                          </button>
                        </div>
                        {renderCatalogItems(sectionPlugins, false)}
                      </section>
                    )}

                    {sectionSkills.length > 0 && (
                      <section
                        className={`flex flex-col gap-2.5 ${
                          sectionPlugins.length > 0
                            ? "pt-4 border-t border-light-outline-variant/80 dark:border-dark-outline-variant/80"
                            : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <h3 className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                              {t("marketplace.sectionSkills")}
                            </h3>
                            <span className="px-1.5 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[12px] tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                              {sectionSkills.length}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveNav("skills");
                              setCategory("all");
                              setAiOnly(false);
                              setExpandedTree((prev) => ({
                                ...prev,
                                skills: true,
                              }));
                            }}
                            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-office-blue dark:text-dark-primary hover:underline whitespace-nowrap shrink-0"
                          >
                            <span>{t("marketplace.viewAllSkills")}</span>
                            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                          </button>
                        </div>
                        {renderCatalogItems(sectionSkills, false)}
                      </section>
                    )}
                  </div>
                )
              ) : activeNav === "installed" ? (
                installedKind === "plugin" ? (
                  sectionPlugins.length === 0 ? (
                    <div className="py-16 text-center text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {hasQuery
                        ? t("marketplace.emptyState")
                        : t("marketplace.installedEmptyPlugins")}
                    </div>
                  ) : (
                    renderCatalogItems(sectionPlugins, true)
                  )
                ) : installedKind === "skill" ? (
                  sectionSkills.length === 0 ? (
                    <div className="py-16 text-center text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {hasQuery
                        ? t("marketplace.emptyState")
                        : t("marketplace.installedEmptySkills")}
                    </div>
                  ) : (
                    renderCatalogItems(sectionSkills, true)
                  )
                ) : sectionPlugins.length === 0 && sectionSkills.length === 0 ? (
                  <div className="py-16 text-center text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.emptyState")}
                  </div>
                ) : (
                  <div className="flex flex-col gap-5">
                    {showInstalledPluginsSection && (
                      <section className="flex flex-col gap-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <h3 className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                              {t("marketplace.sectionPlugins")}
                            </h3>
                            <span className="px-1.5 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[12px] tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                              {sectionPlugins.length}
                            </span>
                          </div>
                          <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {t("marketplace.installedPluginsHint")}
                          </span>
                        </div>
                        {sectionPlugins.length > 0 ? (
                          renderCatalogItems(sectionPlugins, true)
                        ) : (
                          <div className="py-6 px-4 rounded-xl border border-dashed border-light-outline-variant dark:border-dark-outline-variant text-center text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {t("marketplace.installedEmptyPlugins")}
                          </div>
                        )}
                      </section>
                    )}

                    {showInstalledSkillsSection && (
                      <section
                        className={`flex flex-col gap-2.5 ${
                          showInstalledPluginsSection
                            ? "pt-4 border-t border-light-outline-variant/80 dark:border-dark-outline-variant/80"
                            : ""
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <h3 className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                              {t("marketplace.sectionSkills")}
                            </h3>
                            <span className="px-1.5 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[12px] tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                              {sectionSkills.length}
                            </span>
                          </div>
                          <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {t("marketplace.installedSkillsHint")}
                          </span>
                        </div>
                        {sectionSkills.length > 0 ? (
                          renderCatalogItems(sectionSkills, true)
                        ) : (
                          <div className="py-6 px-4 rounded-xl border border-dashed border-light-outline-variant dark:border-dark-outline-variant text-center text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {t("marketplace.installedEmptySkills")}
                          </div>
                        )}
                      </section>
                    )}
                  </div>
                )
              ) : filteredPlugins.length === 0 ? (
                <div className="py-16 text-center text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("marketplace.emptyState")}
                </div>
              ) : (
                renderCatalogItems(filteredPlugins, false)
              )}

              {/* Quiet AI Plugin Builder CTA Banner */}
              {(activeNav === "all" || activeNav === "plugins") && (
                <div className="mt-2 px-4 py-3 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-[12.5px] text-light-on-surface dark:text-dark-on-surface">
                    <Sparkles className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0" />
                    <span>{t("marketplace.aiCtaBanner")}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveNav("dev")}
                    className="h-7.5 px-3 rounded-full border border-office-blue/35 bg-office-blue/[0.06] dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[12px] font-medium whitespace-nowrap hover:bg-office-blue/[0.12]"
                  >
                    {t("marketplace.aiCtaBtn")}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Slide-over Plugin & Skill Detail Drawer */}
      <PluginDetailDrawer
        plugin={drawerPlugin}
        isDownloading={Boolean(drawerPlugin && downloadingPluginId === drawerPlugin.id)}
        reloadingId={reloadingId}
        onClose={() => setDrawerPluginId(null)}
        onPrimaryAction={(e, item) => void handlePrimaryAction(e, item)}
        onToggleEnabled={(e, item) => void handleToggleEnabled(e, item)}
        onReloadPlugin={(item) => void handleReloadPlugin(item)}
        onUninstall={(item, purgeData) => void handleUninstall(item, purgeData)}
      />

      {/* Unified Install / Upgrade Permission Confirmation Modal */}
      {importPreview && (
        <div
          onClick={closeInstallPreview}
          className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center px-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ backgroundColor: "var(--uo-bg-surface)" }}
            className="w-full max-w-md p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-xl flex flex-col gap-3.5 max-h-[85vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center text-office-blue dark:text-dark-primary shrink-0">
                  <PluginIcon
                    name={
                      importPreview.manifest.icon ??
                      importPreview.manifest.contributes?.views?.[0]?.icon ??
                      (isImportSkillPreview ? "sparkles" : "puzzle")
                    }
                    pluginId={importPreview.manifest.id}
                    iconUrl={
                      plugins.find((p) => p.id === importPreview.manifest.id)?.iconUrl
                    }
                    className="w-5 h-5"
                  />
                </div>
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
              <div className="px-3 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-2 text-[12px] text-emerald-800 dark:text-emerald-200">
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

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={closeInstallPreview}
                className="h-8 px-3.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] whitespace-nowrap shrink-0"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={() => void handleConfirmImport()}
                className="h-8 px-4 rounded-full bg-office-blue text-white text-[12.5px] font-medium whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-50"
              >
                {isImportSkillPreview
                  ? t("marketplace.skillAddBtn")
                  : t("marketplace.confirmInstallBtn")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Registry Sources Manager Modal */}
      <RegistrySourcesModal open={sourcesOpen} onClose={() => setSourcesOpen(false)} />

      {/* One-Click Pack & Publish Plugin Wizard */}
      <PublishPluginModal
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
