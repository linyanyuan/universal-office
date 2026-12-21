import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowUpCircle,
  Check,
  Code2,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  Link2,
  Loader2,
  PackagePlus,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { DeveloperHubPanel } from "@/components/marketplace/DeveloperHubPanel";
import { PublishPluginModal } from "@/components/marketplace/PublishPluginModal";
import { RegistrySourcesModal } from "@/components/marketplace/RegistrySourcesModal";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { useIsAndroid, useLayoutMode } from "@/hooks/useLayoutMode";
import { useT } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { tauriBridge, type PluginInstallPreview } from "@/services/tauriBridge";
import {
  extractErrorMessage,
  formatBytesCompact,
  usePluginStore,
  type CatalogPluginItem,
  type PluginTrustTier,
} from "@/stores/pluginStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import {
  describePermission,
  getPermissionBadgeClasses,
} from "@/utils/permissionLabels";

type MarketTab = "market" | "installed" | "import" | "dev";

const PLATFORM_LABELS: Record<string, string> = {
  windows: "Win",
  macos: "Mac",
  android: "Android",
};

function trustBadgeInfo(
  tier: PluginTrustTier,
  t: (k: any) => string
): { label: string; cls: string } {
  switch (tier) {
    case "official":
      return {
        label: t("marketplace.trustOfficial"),
        cls: "bg-office-blue/12 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary border-office-blue/25",
      };
    case "community":
      return {
        label: t("marketplace.trustCommunity"),
        cls: "bg-light-success/12 dark:bg-dark-success/15 text-light-success dark:text-dark-success border-light-success/30",
      };
    case "dev":
      return {
        label: t("marketplace.trustDev"),
        cls: "bg-light-warning/15 text-light-warning dark:text-dark-warning border-light-warning/30",
      };
    default:
      return {
        label: t("marketplace.trustLocal"),
        cls: "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border-light-outline-variant dark:border-dark-outline-variant",
      };
  }
}

export function PluginCenter() {
  const { t, locale } = useT();
  const layoutMode = useLayoutMode();
  const isMobile = layoutMode === "mobile";
  const isAndroid = useIsAndroid();

  const plugins = usePluginStore((s) => s.plugins);
  const registryLoading = usePluginStore((s) => s.registryLoading);
  const registryFromCache = usePluginStore((s) => s.registryFromCache);
  const registryErrors = usePluginStore((s) => s.registryErrors);
  const initMarketplace = usePluginStore((s) => s.initMarketplace);
  const refreshMarketplace = usePluginStore((s) => s.refreshMarketplace);
  const prepareRemoteInstall = usePluginStore((s) => s.prepareRemoteInstall);
  const togglePluginEnabled = usePluginStore((s) => s.togglePluginEnabled);
  const installCatalogPlugin = usePluginStore((s) => s.installCatalogPlugin);
  const registerImportedPlugin = usePluginStore((s) => s.registerImportedPlugin);
  const reloadPlugin = usePluginStore((s) => s.reloadPlugin);
  const uninstallPlugin = usePluginStore((s) => s.uninstallPlugin);

  const openPluginView = useWorkspaceStore((s) => s.openPluginView);
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const setMobileSettingsSection = useWorkspaceStore((s) => s.setMobileSettingsSection);
  const addToast = useWorkspaceStore((s) => s.addToast);
  const requestConfirm = useWorkspaceStore((s) => s.requestConfirm);

  const [marketTab, setMarketTab] = useState<MarketTab>("market");
  const [category, setCategory] = useState<string>("all");
  const [aiOnly, setAiOnly] = useState(false);
  const [officialOnly, setOfficialOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [drawerPluginId, setDrawerPluginId] = useState<string | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);

  const [importPreview, setImportPreview] = useState<PluginInstallPreview | null>(null);
  const [selectedPerms, setSelectedPerms] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [downloadingPluginId, setDownloadingPluginId] = useState<string | null>(null);
  const [reloadingId, setReloadingId] = useState<string | null>(null);
  const [showTechCodes, setShowTechCodes] = useState(false);
  const [urlInstallInput, setUrlInstallInput] = useState("");
  const [dragOverUop, setDragOverUop] = useState(false);

  useEffect(() => {
    void initMarketplace();
  }, [initMarketplace]);

  // Close plugin detail drawer on Escape key when no top modal is open
  useEffect(() => {
    if (!drawerPluginId || importPreview || sourcesOpen || publishOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerPluginId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerPluginId, importPreview, sourcesOpen, publishOpen]);

  // Listen for native Tauri drag-drop of .uop packages
  useEffect(() => {
    const sub = pluginRuntime.onEvent("host:native-file-drag", (raw) => {
      const payload = raw as {
        kind?: "enter" | "over" | "drop" | "leave";
        paths?: string[];
      } | null;
      if (!payload?.kind) return;
      const uopPaths = (payload.paths ?? []).filter((p) =>
        p.toLowerCase().endsWith(".uop")
      );
      if (payload.kind === "enter" || payload.kind === "over") {
        setDragOverUop(uopPaths.length > 0);
      } else if (payload.kind === "leave") {
        setDragOverUop(false);
      } else if (payload.kind === "drop") {
        setDragOverUop(false);
        if (uopPaths.length > 0) {
          void openPreviewFromLocalFile(uopPaths[0]);
        }
      }
    });
    return () => sub.dispose();
  }, []);

  const installedCount = useMemo(
    () => plugins.filter((p) => p.installed).length,
    [plugins]
  );

  const updatableCount = useMemo(
    () => plugins.filter((p) => p.installed && p.hasUpdate).length,
    [plugins]
  );

  const devPlugins = useMemo(
    () => plugins.filter((p) => p.installed && Boolean(p.devUrl)),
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

  const filteredPlugins = useMemo(() => {
    const q = query.trim().toLowerCase();
    return plugins
      .filter((p) => (marketTab === "installed" ? p.installed : true))
      .filter((p) => (category === "all" ? true : p.category === category))
      .filter((p) => (!aiOnly ? true : p.hasAiSkill || p.hasAiTools))
      .filter((p) => (!officialOnly ? true : p.trustTier === "official"))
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
  }, [plugins, marketTab, category, aiOnly, officialOnly, query]);

  const drawerPlugin: CatalogPluginItem | null = useMemo(
    () => plugins.find((p) => p.id === drawerPluginId) ?? null,
    [plugins, drawerPluginId]
  );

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
      const preview = await tauriBridge.pluginDownloadAndPreview(target, null, "direct-url");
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
    try {
      setImporting(true);
      await tauriBridge.pluginConfirmInstall(importPreview.stagingId, selectedPerms);
      await registerImportedPlugin(importPreview.manifest);
      addToast(
        t("marketplace.toastImported", { name: importPreview.manifest.name }),
        "success"
      );
      setImportPreview(null);
      setSelectedPerms([]);
      setUrlInstallInput("");
      setMarketTab("installed");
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

  const drawerTools = drawerPlugin
    ? pluginRuntime.getTools().filter((tItem) => tItem.pluginId === drawerPlugin.id)
    : [];
  const drawerSkills = drawerPlugin
    ? pluginRuntime.getSkills().filter((sItem) => sItem.pluginId === drawerPlugin.id)
    : [];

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
        }
      }}
      className={`flex-1 min-w-0 flex flex-col overflow-hidden relative ${
        isMobile
          ? "bg-white dark:bg-[#0D0E10]"
          : "bg-light-background dark:bg-dark-background"
      }`}
    >
      {/* Native Drag-Drop Overlay */}
      {dragOverUop && (
        <div className="pointer-events-none absolute inset-3 z-40 rounded-xl border-2 border-dashed border-office-blue bg-light-secondary-container/85 dark:bg-dark-secondary-container/85 flex flex-col items-center justify-center gap-2">
          <PackagePlus className="w-8 h-8 text-office-blue dark:text-dark-primary" />
          <span className="text-[15px] font-semibold text-office-blue dark:text-dark-primary">
            {t("marketplace.dropUopHint")}
          </span>
        </div>
      )}

      {/* Mobile Back Bar */}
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
              {t("marketplace.title")}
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

      {/* Top Header & 4-Tab Navigation */}
      <div
        className={
          isMobile
            ? "px-4 pt-3 pb-3 bg-white dark:bg-[#0D0E10] border-b border-black/[0.08] dark:border-white/[0.08] flex flex-col gap-3"
            : "px-4 pt-4 pb-3 sm:px-gutter-xl sm:pt-gutter-xl sm:pb-gutter-md bg-light-surface dark:bg-dark-surface border-b border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-gutter-md"
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!isMobile && (
            <div className="min-w-0">
              <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                {t("marketplace.title")}
              </h1>
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t("marketplace.subtitle")}
              </p>
            </div>
          )}

          <div className="flex items-center gap-2 flex-wrap max-w-full">
            <div
              className={`inline-flex items-center p-1 max-w-full overflow-x-auto no-scrollbar ${
                isMobile
                  ? "w-full rounded-xl bg-[#F3F5F8] dark:bg-[#1D2026]"
                  : "rounded-lg bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant"
              }`}
            >
              {(
                [
                  { id: "market", label: t("marketplace.tabMarket") },
                  {
                    id: "installed",
                    label: t("marketplace.tabInstalled", { count: installedCount }),
                  },
                  { id: "import", label: t("marketplace.tabImport") },
                  { id: "dev", label: t("marketplace.tabDev") },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMarketTab(tab.id)}
                  className={`${
                    isMobile
                      ? "flex-1 px-2.5 py-1.5 rounded-lg text-[12px]"
                      : "px-3 py-1 rounded-md text-[12.5px]"
                  } whitespace-nowrap shrink-0 transition-colors ${
                    marketTab === tab.id
                      ? isMobile
                        ? "bg-white dark:bg-[#2A2F3A] text-[#111315] dark:text-[#F5F6F8] font-medium shadow-[0_1px_2px_rgba(17,19,21,0.06)]"
                        : "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-medium shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {!isMobile && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={registryLoading}
                  onClick={() => void refreshMarketplace(true)}
                  title={t("marketplace.refreshMarketBtn")}
                  className="h-8 px-2.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-light-on-surface dark:hover:text-dark-on-surface inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${registryLoading ? "animate-spin" : ""}`}
                  />
                  <span>{t("marketplace.refreshMarketBtn")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSourcesOpen(true)}
                  className="h-8 px-2.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-light-on-surface dark:hover:text-dark-on-surface inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>{t("marketplace.sourcesBtn")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPublishOpen(true)}
                  className="h-8 px-3 rounded-lg bg-office-blue text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap hover:opacity-90 transition-opacity"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  <span>{t("marketplace.publishOneClickBtn")}</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Filters & Search */}
        {(marketTab === "market" || marketTab === "installed") && (
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { value: "all", label: t("marketplace.catAll") },
                  { value: "文档办公", label: t("marketplace.catDocs") },
                  { value: "财务效率", label: t("marketplace.catFinance") },
                  { value: "思维工具", label: t("marketplace.catMind") },
                  { value: "效率工具", label: t("marketplace.catEfficiency") },
                  { value: "其他", label: t("marketplace.catOther") },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.value}
                  type="button"
                  onClick={() => setCategory(cat.value)}
                  className={`px-2.5 py-1 rounded-full text-[12px] border whitespace-nowrap shrink-0 transition-colors ${
                    category === cat.value
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary font-medium"
                      : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                  }`}
                >
                  {cat.label}
                </button>
              ))}

              <span className="h-4 w-px bg-light-outline-variant dark:bg-dark-outline-variant mx-0.5 hidden sm:inline-block" />

              <button
                type="button"
                aria-pressed={aiOnly}
                onClick={() => setAiOnly((v) => !v)}
                className={`px-2.5 py-1 rounded-full text-[12px] border inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                  aiOnly
                    ? "bg-office-blue/10 dark:bg-dark-primary/20 border-office-blue text-office-blue dark:text-dark-primary font-medium"
                    : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                }`}
              >
                <Zap className="w-3 h-3" />
                <span>{t("marketplace.filterAiOnly")}</span>
              </button>

              <button
                type="button"
                aria-pressed={officialOnly}
                onClick={() => setOfficialOnly((v) => !v)}
                className={`px-2.5 py-1 rounded-full text-[12px] border whitespace-nowrap shrink-0 transition-colors ${
                  officialOnly
                    ? "bg-office-blue/10 dark:bg-dark-primary/20 border-office-blue text-office-blue dark:text-dark-primary font-medium"
                    : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                }`}
              >
                {t("marketplace.filterOfficialOnly")}
              </button>
            </div>

            <div className="relative w-full sm:w-64">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <Search className="w-3.5 h-3.5" />
              </span>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("marketplace.searchPlaceholder")}
                className="w-full h-8 pl-8 pr-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
              />
            </div>
          </div>
        )}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-gutter-xl">
        {marketTab === "dev" ? (
          <DeveloperHubPanel
            devPlugins={devPlugins}
            reloadingId={reloadingId}
            onSelectPlugin={setDrawerPluginId}
            onReloadPlugin={(dp) => void handleReloadPlugin(dp)}
            onUninstallPlugin={(dp) => void handleUninstall(dp, false)}
            onOpenPublishModal={() => setPublishOpen(true)}
          />
        ) : marketTab === "import" ? (
          <div className="max-w-2xl mx-auto flex flex-col gap-5 pb-6">
            {/* 1. Local .uop File / Drag-and-Drop */}
            <div
              className={`p-6 rounded-xl border-2 border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col items-center text-center gap-2.5 ${
                isAndroid ? "opacity-75" : ""
              }`}
            >
              <div className="w-11 h-11 rounded-xl bg-light-secondary-container/70 dark:bg-dark-secondary-container/70 flex items-center justify-center text-office-blue dark:text-dark-primary">
                <PackagePlus className="w-5 h-5" />
              </div>
              <div className="flex items-center gap-2 flex-wrap justify-center">
                <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.importCardTitle")}
                </h3>
                {isAndroid && (
                  <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-[10.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
                  {importing ? t("marketplace.parsingUop") : t("marketplace.browseUopBtn")}
                </span>
              </button>
            </div>

            {/* 2. Install .uop from Direct URL (Works on Desktop & Android) */}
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

            {/* 3. Import Local Built Plugin Directory (Desktop Developers) */}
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
          <div className="flex flex-col gap-4">
            {/* Updates Available Banner (Installed Tab) */}
            {marketTab === "installed" && updatableCount > 0 && (
              <div className="px-4 py-2.5 rounded-lg bg-office-blue/10 dark:bg-dark-primary/15 border border-office-blue/25 flex items-center justify-between gap-3 text-[13px] text-office-blue dark:text-dark-primary">
                <span className="inline-flex items-center gap-2 font-medium">
                  <ArrowUpCircle className="w-4 h-4 shrink-0" />
                  <span>{t("marketplace.updatesBanner", { count: updatableCount })}</span>
                </span>
              </div>
            )}

            {/* Registry Cache / Network Error Banner */}
            {marketTab === "market" && hasRegistryIssues && (
              <div className="px-3.5 py-2.5 rounded-lg bg-light-warning/10 dark:bg-dark-warning/15 border border-light-warning/25 flex items-center justify-between gap-3 text-[12.5px] text-light-warning dark:text-dark-warning">
                <span className="inline-flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0" />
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

            {filteredPlugins.length === 0 ? (
              <div className="py-16 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t("marketplace.emptyState")}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredPlugins.map((p) => {
                  const trust = trustBadgeInfo(p.trustTier, t);
                  const isDownloading = downloadingPluginId === p.id;
                  const displayName =
                    locale === "en-US" && p.nameEn ? p.nameEn : p.name;

                  return (
                    <article
                      key={p.id}
                      onClick={() => setDrawerPluginId(p.id)}
                      className={
                        isMobile
                          ? "p-4 rounded-xl bg-white dark:bg-[#121417] border border-black/[0.08] dark:border-white/[0.08] active:bg-[#F8F9FB] dark:active:bg-[#17191E] transition-colors cursor-pointer flex flex-col justify-between gap-3"
                          : "p-4 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant hover:border-office-blue transition-colors cursor-pointer flex flex-col justify-between gap-3"
                      }
                    >
                      <div className="flex flex-col gap-2.5">
                        <div className="flex items-start gap-3">
                          <div className="w-10 h-10 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/70 dark:border-dark-outline-variant/70 flex items-center justify-center text-office-blue dark:text-dark-primary shrink-0">
                            <PluginIcon
                              name={p.icon}
                              iconUrl={p.iconUrl}
                              pluginId={p.id}
                              className="w-5 h-5"
                            />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h3 className="text-[14.5px] leading-[20px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                                {displayName}
                              </h3>
                              <span
                                className={`px-1.5 py-0.2 rounded-full border text-[10px] font-medium whitespace-nowrap shrink-0 ${trust.cls}`}
                              >
                                {trust.label}
                              </span>
                              {p.installed && !p.enabled && (
                                <span className="px-1.5 py-0.2 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                                  {t("common.disabled")}
                                </span>
                              )}
                            </div>

                            <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                              {p.author?.name && (
                                <span className="truncate">by {p.author.name}</span>
                              )}
                              {p.author?.name && <span className="opacity-50">·</span>}
                              <span className="font-mono shrink-0">v{p.version}</span>
                              <span className="opacity-50">·</span>
                              <span className="shrink-0">
                                {p.sizeLabel === "内置" || p.sizeLabel === "内置官方"
                                  ? t("rail.builtinTag")
                                  : p.sizeLabel}
                              </span>
                            </div>
                          </div>
                        </div>

                        <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-2">
                          {p.tagline || p.description}
                        </p>

                        {p.loadError && (
                          <div className="px-2.5 py-1.5 rounded-md bg-light-error/10 dark:bg-dark-error/15 text-[11.5px] text-light-error dark:text-dark-error flex items-center gap-1.5 truncate">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{p.loadError}</span>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-2.5 border-t border-light-outline-variant/80 dark:border-dark-outline-variant/80 gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="px-1.5 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container text-[10.5px] font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {p.platforms.map((pl) => PLATFORM_LABELS[pl] ?? pl).join(" / ")}
                          </span>
                          {(p.hasAiSkill || p.hasAiTools) && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-light-secondary-container dark:bg-dark-secondary-container text-[10.5px] text-office-blue dark:text-dark-primary font-medium">
                              <Zap className="w-3 h-3" />
                              <span>AI</span>
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={isDownloading}
                          onClick={(e) => void handlePrimaryAction(e, p)}
                          className={`h-7 px-3 rounded-full text-[12px] font-medium border whitespace-nowrap inline-flex items-center gap-1 transition-colors shrink-0 disabled:opacity-55 ${
                            p.hasUpdate
                              ? "bg-office-blue border-office-blue text-white hover:opacity-90"
                              : !p.installed
                              ? "bg-office-blue border-office-blue text-white hover:opacity-90"
                              : p.enabled
                              ? "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:border-office-blue"
                              : "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue/50 text-office-blue dark:text-dark-primary"
                          }`}
                        >
                          {isDownloading && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>
                            {isDownloading
                              ? t("marketplace.downloadingBtn")
                              : p.hasUpdate
                              ? `${t("marketplace.updateBtn")} v${p.latestVersion}`
                              : !p.installed
                              ? t("marketplace.installBtn")
                              : p.enabled
                              ? t("marketplace.disableBtn")
                              : t("marketplace.enableBtn")}
                          </span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Quiet AI Plugin Builder CTA Banner */}
            {marketTab === "market" && (
              <div className="mt-2 px-4 py-3.5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-[13px] text-light-on-surface dark:text-dark-on-surface">
                  <Sparkles className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0" />
                  <span>{t("marketplace.aiCtaBanner")}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMarketTab("dev")}
                  className="h-8 px-3.5 rounded-full border border-office-blue/40 bg-light-secondary-container/50 dark:bg-dark-secondary-container/50 text-office-blue dark:text-dark-primary text-[12.5px] font-medium whitespace-nowrap hover:bg-light-secondary-container dark:hover:bg-dark-secondary-container"
                >
                  {t("marketplace.aiCtaBtn")}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Slide-over Plugin Detail Drawer */}
      <AnimatePresence>
        {drawerPlugin && (
          <motion.div
            key="plugin-detail-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setDrawerPluginId(null)}
            aria-hidden="true"
            className="absolute inset-0 z-20 bg-black/15 dark:bg-black/30"
          />
        )}
        {drawerPlugin && (
          <motion.div
            key="plugin-detail-panel"
            initial={{ x: 400 }}
            animate={{ x: 0 }}
            exit={{ x: 400 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            style={{ backgroundColor: "var(--uo-bg-surface)" }}
            className="absolute inset-y-0 right-0 w-full sm:w-[400px] max-w-full border-l border-light-outline-variant dark:border-dark-outline-variant shadow-xl p-5 flex flex-col justify-between z-30"
          >
            <div className="flex flex-col gap-4 overflow-y-auto pr-1">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center text-office-blue dark:text-dark-primary shrink-0">
                    <PluginIcon
                      name={drawerPlugin.icon}
                      iconUrl={drawerPlugin.iconUrl}
                      pluginId={drawerPlugin.id}
                      className="w-5 h-5"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h2 className="text-[16px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                        {locale === "en-US" && drawerPlugin.nameEn
                          ? drawerPlugin.nameEn
                          : drawerPlugin.name}
                      </h2>
                      <span
                        className={`px-1.5 py-0.2 rounded-full border text-[10px] font-medium whitespace-nowrap ${
                          trustBadgeInfo(drawerPlugin.trustTier, t).cls
                        }`}
                      >
                        {trustBadgeInfo(drawerPlugin.trustTier, t).label}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 truncate">
                      {drawerPlugin.id} · v{drawerPlugin.version}
                    </div>
                    {drawerPlugin.author?.name && (
                      <div className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                        by{" "}
                        {drawerPlugin.author.url ? (
                          <a
                            href={drawerPlugin.author.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-office-blue dark:text-dark-primary hover:underline"
                          >
                            {drawerPlugin.author.name}
                          </a>
                        ) : (
                          drawerPlugin.author.name
                        )}
                        {drawerPlugin.license && ` · ${drawerPlugin.license}`}
                      </div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerPluginId(null)}
                  aria-label={t("marketplace.closeDetail")}
                  className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-light-surface-container dark:hover:bg-dark-surface-container shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {drawerPlugin.description}
              </p>

              {drawerPlugin.loadError && (
                <div className="p-3 rounded-lg bg-light-error/10 dark:bg-dark-error/15 border border-light-error/25 text-[12px] text-light-error dark:text-dark-error flex flex-col gap-1">
                  <div className="font-medium flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{t("marketplace.loadErrorTitle")}</span>
                  </div>
                  <div className="font-mono break-all text-[11.5px]">
                    {drawerPlugin.loadError}
                  </div>
                </div>
              )}

              {drawerPlugin.devUrl && (
                <div className="px-2.5 py-1.5 rounded-md bg-light-secondary-container/70 dark:bg-dark-secondary-container/70 border border-office-blue/30 font-mono text-[11px] text-office-blue dark:text-dark-primary break-all">
                  Dev URL: {drawerPlugin.devUrl}
                </div>
              )}

              {/* Quick Actions */}
              {drawerPlugin.installed && (
                <div className="flex items-center gap-2">
                  {drawerPlugin.enabled && (
                    <button
                      type="button"
                      onClick={() => {
                        openPluginView(
                          drawerPlugin.id,
                          drawerPlugin.manifest?.contributes?.views?.[0]?.id,
                          undefined,
                          { title: drawerPlugin.name, icon: drawerPlugin.icon }
                        );
                      }}
                      className="flex-1 h-8 px-3 rounded-full bg-office-blue text-white text-[12.5px] font-medium flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>{t("marketplace.openInWorkspace")}</span>
                    </button>
                  )}
                  {(drawerPlugin.devUrl || !drawerPlugin.builtin) && (
                    <button
                      type="button"
                      disabled={reloadingId === drawerPlugin.id}
                      onClick={() => void handleReloadPlugin(drawerPlugin)}
                      title={t("marketplace.reloadTooltip")}
                      className="h-8 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface text-[12.5px] font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap hover:border-office-blue disabled:opacity-50 shrink-0"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          reloadingId === drawerPlugin.id ? "animate-spin" : ""
                        }`}
                      />
                      <span>{t("marketplace.reloadBtn")}</span>
                    </button>
                  )}
                </div>
              )}

              {/* Screenshots Strip */}
              {drawerPlugin.screenshots && drawerPlugin.screenshots.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.screenshotsTitle")}
                  </h3>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {drawerPlugin.screenshots.map((shot, idx) => (
                      <a
                        key={shot}
                        href={shot}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 w-44 h-28 rounded-lg overflow-hidden border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
                      >
                        <img
                          src={shot}
                          alt={`${drawerPlugin.name} ${idx + 1}`}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {/* Changelog */}
              {drawerPlugin.changelog && (
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.changelogTitle")}
                  </h3>
                  <div className="p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-pre-line">
                    {drawerPlugin.changelog}
                  </div>
                </div>
              )}

              {/* Manifest Permissions */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-light-success dark:text-dark-success shrink-0" />
                    <span>{t("marketplace.permissionsTitle")}</span>
                  </h3>
                  <button
                    type="button"
                    aria-pressed={showTechCodes}
                    onClick={() => setShowTechCodes((v) => !v)}
                    className={`h-6 px-2 rounded-full border text-[10.5px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                      showTechCodes
                        ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue/50 text-office-blue dark:text-dark-primary font-medium"
                        : "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue"
                    }`}
                  >
                    <Code2 className="w-3 h-3" />
                    <span>{t("marketplace.techCodesBtn")}</span>
                  </button>
                </div>
                <div className="flex flex-col gap-1.5">
                  {drawerPlugin.permissions.length === 0 ? (
                    <div className="px-2.5 py-2 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {t("marketplace.noExtraPermissions")}
                    </div>
                  ) : (
                    drawerPlugin.permissions.map((perm) => {
                      const info = describePermission(perm, locale);
                      return (
                        <div
                          key={perm}
                          className="px-2.5 py-2 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-start gap-2"
                        >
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
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Registered AI Tools & Skills */}
              {drawerTools.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.registeredToolsTitle", { count: drawerTools.length })}
                  </h3>
                  <div className="flex flex-col gap-1.5">
                    {drawerTools.map((toolEntry) => (
                      <div
                        key={toolEntry.fullName}
                        className="px-2.5 py-1.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2"
                      >
                        <span className="flex items-center gap-1.5 font-mono text-[11px] truncate">
                          <Wrench className="w-3 h-3 text-office-blue shrink-0" />
                          <span className="truncate">{toolEntry.tool.name}</span>
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                          {toolEntry.tool.riskLevel}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {drawerSkills.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.mountedSkillsTitle", { count: drawerSkills.length })}
                  </h3>
                  <div className="flex flex-col gap-1.5">
                    {drawerSkills.map((s) => (
                      <div
                        key={s.skillId}
                        className="p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant"
                      >
                        <div className="text-[12px] font-medium text-office-blue dark:text-dark-primary flex items-center gap-1">
                          <Zap className="w-3 h-3" />
                          <span>{s.name}</span>
                        </div>
                        <p className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                          {s.description}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Repo / Issues Links */}
              {(drawerPlugin.repoUrl || drawerPlugin.issuesUrl) && (
                <div className="flex items-center gap-3 text-[12px] pt-1">
                  {drawerPlugin.repoUrl && (
                    <a
                      href={drawerPlugin.repoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-office-blue dark:text-dark-primary inline-flex items-center gap-1 hover:underline"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>{t("marketplace.sourceRepoLink")}</span>
                    </a>
                  )}
                  {drawerPlugin.issuesUrl && (
                    <a
                      href={drawerPlugin.issuesUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-light-on-surface-variant dark:text-dark-on-surface-variant inline-flex items-center gap-1 hover:underline"
                    >
                      <span>{t("marketplace.reportIssueLink")}</span>
                    </a>
                  )}
                </div>
              )}
            </div>

            {/* Drawer Footer Actions */}
            <div className="flex flex-col gap-2 pt-3 border-t border-light-outline-variant dark:border-dark-outline-variant">
              {drawerPlugin.hasUpdate && (
                <button
                  type="button"
                  disabled={downloadingPluginId === drawerPlugin.id}
                  onClick={(e) => void handlePrimaryAction(e, drawerPlugin)}
                  className="w-full h-8 rounded-full bg-office-blue text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 hover:opacity-90"
                >
                  <ArrowUpCircle className="w-3.5 h-3.5" />
                  <span>
                    {t("marketplace.updateBtn")} v{drawerPlugin.latestVersion}
                  </span>
                </button>
              )}

              {drawerPlugin.installed ? (
                <>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={(e) => void handlePrimaryAction(e, drawerPlugin)}
                      className="flex-1 h-8 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] font-medium whitespace-nowrap hover:border-office-blue"
                    >
                      {drawerPlugin.enabled
                        ? t("marketplace.disablePluginBtn")
                        : t("marketplace.enablePluginBtn")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleUninstall(drawerPlugin, false)}
                      className="h-8 px-3 rounded-full border border-light-error/40 text-light-error dark:text-dark-error text-[12.5px] flex items-center gap-1 whitespace-nowrap shrink-0 hover:bg-light-error-container/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t("marketplace.uninstallBtn")}</span>
                    </button>
                  </div>
                  {!drawerPlugin.builtin && (
                    <button
                      type="button"
                      onClick={() => void handleUninstall(drawerPlugin, true)}
                      className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error self-center"
                    >
                      {t("marketplace.uninstallPurgeBtn")}
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  disabled={downloadingPluginId === drawerPlugin.id}
                  onClick={(e) => void handlePrimaryAction(e, drawerPlugin)}
                  className="w-full h-8 rounded-full bg-office-blue text-white text-[12.5px] font-medium whitespace-nowrap hover:opacity-90 disabled:opacity-50"
                >
                  {downloadingPluginId === drawerPlugin.id
                    ? t("marketplace.downloadingBtn")
                    : t("marketplace.installPluginBtn")}
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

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
                      "puzzle"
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
                      <span className="px-2 py-0.2 rounded-full bg-office-blue/12 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary text-[10.5px] font-medium">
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

            {/* Size & SHA-256 Fingerprint */}
            <div className="px-2.5 py-1.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
              {t("marketplace.packageMeta", {
                size:
                  formatBytesCompact(importPreview.sizeBytes ?? importPreview.fileSizeBytes) ||
                  "—",
                sha: `${importPreview.sha256.slice(0, 12)}…`,
              })}
            </div>

            {/* Interactive Permission Checklist */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[12.5px] font-medium flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-light-success dark:text-dark-success shrink-0" />
                  <span>{t("marketplace.requestedPermissions")}</span>
                </div>
                <button
                  type="button"
                  aria-pressed={showTechCodes}
                  onClick={() => setShowTechCodes((v) => !v)}
                  className={`h-6 px-2 rounded-full border text-[10px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                    showTechCodes
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue/50 text-office-blue dark:text-dark-primary font-medium"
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
                {(importPreview.permissions ?? importPreview.manifest.permissions).map((perm) => {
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
                        className={`mt-0.5 px-1.5 py-0.2 rounded border text-[10px] font-medium whitespace-nowrap shrink-0 ${getPermissionBadgeClasses(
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

            {importPreview.warnings && importPreview.warnings.length > 0 && (
              <div className="p-2.5 rounded-lg bg-light-warning/10 dark:bg-dark-warning/15 border border-light-warning/25 text-[12px] text-light-warning dark:text-dark-warning flex items-start gap-2">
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
                {t("marketplace.confirmInstallBtn")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Registry Sources Manager Modal */}
      <RegistrySourcesModal open={sourcesOpen} onClose={() => setSourcesOpen(false)} />

      {/* One-Click Pack & Publish Plugin Wizard */}
      <PublishPluginModal open={publishOpen} onClose={() => setPublishOpen(false)} />
    </div>
  );
}
