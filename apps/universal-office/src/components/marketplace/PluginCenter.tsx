import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  ArrowLeft,
  Code2,
  ExternalLink,
  PackagePlus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { useIsAndroid, useLayoutMode } from "@/hooks/useLayoutMode";
import { useT } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { tauriBridge, type PluginInstallPreview } from "@/services/tauriBridge";
import { usePluginStore, type CatalogPluginItem } from "@/stores/pluginStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import {
  describePermission,
  getPermissionBadgeClasses,
} from "@/utils/permissionLabels";

type MarketTab = "market" | "installed" | "import";

const PLATFORM_LABELS: Record<string, string> = {
  windows: "Win",
  macos: "Mac",
  android: "Android",
};

export function PluginCenter() {
  const { t, locale } = useT();
  const layoutMode = useLayoutMode();
  const isMobile = layoutMode === "mobile";
  const isAndroid = useIsAndroid();
  const plugins = usePluginStore((s) => s.plugins);
  const togglePluginEnabled = usePluginStore((s) => s.togglePluginEnabled);
  const installCatalogPlugin = usePluginStore((s) => s.installCatalogPlugin);
  const registerImportedPlugin = usePluginStore((s) => s.registerImportedPlugin);
  const loadDevPluginFromUrl = usePluginStore((s) => s.loadDevPluginFromUrl);
  const reloadPlugin = usePluginStore((s) => s.reloadPlugin);
  const uninstallPlugin = usePluginStore((s) => s.uninstallPlugin);

  const openPluginView = useWorkspaceStore((s) => s.openPluginView);
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const setMobileSettingsSection = useWorkspaceStore((s) => s.setMobileSettingsSection);
  const addToast = useWorkspaceStore((s) => s.addToast);
  const requestConfirm = useWorkspaceStore((s) => s.requestConfirm);

  const [marketTab, setMarketTab] = useState<MarketTab>("market");
  const [category, setCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [drawerPluginId, setDrawerPluginId] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<PluginInstallPreview | null>(null);
  const [importing, setImporting] = useState(false);
  const [devUrlInput, setDevUrlInput] = useState("");
  const [loadingDev, setLoadingDev] = useState(false);
  const [reloadingId, setReloadingId] = useState<string | null>(null);
  const [showTechCodes, setShowTechCodes] = useState(false);

  const installedCount = useMemo(
    () => plugins.filter((p) => p.installed).length,
    [plugins]
  );

  const devPlugins = useMemo(
    () => plugins.filter((p) => p.installed && Boolean(p.devUrl)),
    [plugins]
  );

  const filteredPlugins = useMemo(() => {
    const q = query.trim().toLowerCase();
    return plugins
      .filter((p) => (marketTab === "installed" ? p.installed : true))
      .filter((p) => (category === "all" ? true : p.category === category))
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.id.toLowerCase().includes(q)
      );
  }, [plugins, marketTab, category, query]);

  const drawerPlugin: CatalogPluginItem | null = useMemo(
    () => plugins.find((p) => p.id === drawerPluginId) ?? null,
    [plugins, drawerPluginId]
  );

  const handlePrimaryAction = async (
    e: React.MouseEvent,
    plugin: CatalogPluginItem
  ) => {
    e.stopPropagation();
    if (!plugin.installed) {
      await installCatalogPlugin(plugin.id);
      addToast(t("marketplace.toastInstalled", { name: plugin.name }));
      return;
    }
    const nextEnabled = await togglePluginEnabled(plugin.id);
    addToast(
      nextEnabled
        ? t("marketplace.toastEnabled", { name: plugin.name })
        : t("marketplace.toastDisabled", { name: plugin.name }),
      nextEnabled ? "success" : "info"
    );
  };

  const handlePickLocalUop = async () => {
    try {
      setImporting(true);
      const handles = await tauriBridge.filePickAndRegister(
        "com.uoffice.host",
        [".uop"],
        false
      );
      if (handles.length === 0) return;
      const picked = handles[0];
      const preview = await tauriBridge.pluginInstallLocal(picked.name);
      setImportPreview(preview);
    } catch (err) {
      addToast(
        t("marketplace.toastParseFailed", {
          reason: err instanceof Error ? err.message : String(err),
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
      await tauriBridge.pluginConfirmInstall(
        importPreview.stagingId,
        importPreview.manifest.permissions
      );
      await registerImportedPlugin(importPreview.manifest);
      addToast(
        t("marketplace.toastImported", { name: importPreview.manifest.name })
      );
      setImportPreview(null);
      setMarketTab("installed");
    } catch (err) {
      addToast(
        t("marketplace.toastInstallFailed", {
          reason: err instanceof Error ? err.message : String(err),
        }),
        "error"
      );
    } finally {
      setImporting(false);
    }
  };

  const handleLoadDevPlugin = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetUrl = devUrlInput.trim();
    if (!targetUrl) {
      addToast(t("marketplace.toastDevUrlRequired"), "warning");
      return;
    }
    try {
      setLoadingDev(true);
      const manifest = await loadDevPluginFromUrl(targetUrl);
      addToast(
        t("marketplace.toastDevLoaded", {
          name: manifest.name,
          version: manifest.version,
        }),
        "success"
      );
    } catch (err) {
      addToast(
        t("marketplace.toastDevLoadFailed", {
          reason: err instanceof Error ? err.message : String(err),
        }),
        "error"
      );
    } finally {
      setLoadingDev(false);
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
          reason: err instanceof Error ? err.message : String(err),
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
    ? pluginRuntime.getTools().filter((t) => t.pluginId === drawerPlugin.id)
    : [];
  const drawerSkills = drawerPlugin
    ? pluginRuntime.getSkills().filter((s) => s.pluginId === drawerPlugin.id)
    : [];

  return (
    <div
      className={`flex-1 min-w-0 flex flex-col overflow-hidden relative ${
        isMobile
          ? "bg-white dark:bg-[#0D0E10]"
          : "bg-light-background dark:bg-dark-background"
      }`}
    >
      {/* Mobile Pure-White 48px Back Bar */}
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
            <div />
          </div>
        </header>
      )}

      {/* Top Header & Tabs */}
      <div
        className={
          isMobile
            ? "px-4 pt-3 pb-3 bg-white dark:bg-[#0D0E10] border-b border-black/[0.08] dark:border-white/[0.08] flex flex-col gap-3"
            : "px-4 pt-4 pb-3 sm:px-gutter-xl sm:pt-gutter-xl sm:pb-gutter-md bg-light-surface dark:bg-dark-surface border-b border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-gutter-md"
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-gutter-md">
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
          <div
            className={`inline-flex items-center p-1 max-w-full overflow-x-auto no-scrollbar ${
              isMobile
                ? "w-full rounded-xl bg-[#F3F5F8] dark:bg-[#1D2026]"
                : "rounded-sm bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant"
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
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMarketTab(tab.id)}
                className={`${
                  isMobile
                    ? "flex-1 px-2.5 py-1.5 rounded-lg text-[12.5px]"
                    : "px-3 py-1 rounded-xs text-label-sm"
                } whitespace-nowrap shrink-0 transition-colors ${
                  marketTab === tab.id
                    ? isMobile
                      ? "bg-white dark:bg-[#2A2F3A] text-[#111315] dark:text-[#F5F6F8] font-medium shadow-[0_1px_2px_rgba(17,19,21,0.06)]"
                      : "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-medium"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Filters & Search */}
        {marketTab !== "import" && (
          <div className="flex flex-wrap items-center justify-between gap-gutter-md">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { value: "all", label: t("marketplace.catAll") },
                  { value: "文档办公", label: t("marketplace.catDocs") },
                  { value: "财务效率", label: t("marketplace.catFinance") },
                  { value: "思维工具", label: t("marketplace.catMind") },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.value}
                  type="button"
                  onClick={() => setCategory(cat.value)}
                  className={`px-2.5 py-1 rounded-sm text-label-sm border whitespace-nowrap shrink-0 transition-colors ${
                    category === cat.value
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary font-medium"
                      : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                  }`}
                >
                  {cat.label}
                </button>
              ))}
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
                className="w-full h-8 pl-8 pr-3 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-body-sm text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
              />
            </div>
          </div>
        )}
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-gutter-xl">
        {marketTab === "import" ? (
          <div className="max-w-2xl mx-auto mt-2 sm:mt-4 flex flex-col gap-gutter-lg">
            {/* Local .uop Package Import Card */}
            <div
              className={`p-5 sm:p-gutter-xl rounded border-2 border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col items-center text-center gap-3 ${
                isAndroid ? "opacity-75" : ""
              }`}
            >
              <div className="w-11 h-11 rounded bg-light-surface-container dark:bg-dark-surface-container flex items-center justify-center text-office-blue">
                <PackagePlus className="w-5 h-5" />
              </div>
              <div className="flex items-center gap-2 flex-wrap justify-center">
                <h3 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.importCardTitle")}
                </h3>
                {isAndroid && (
                  <span className="px-1.5 py-0.5 rounded-xs bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-[10px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap">
                    {t("settings.sync.desktopOnlyBadge")}
                  </span>
                )}
              </div>
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {isAndroid
                  ? t("marketplace.androidImportUnsupported")
                  : t("marketplace.importCardDesc")}
              </p>
              <button
                type="button"
                disabled={importing || isAndroid}
                onClick={() => void handlePickLocalUop()}
                className="mt-1 h-8 px-4 rounded-sm bg-office-blue text-white text-label-lg whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {importing ? t("marketplace.parsingUop") : t("marketplace.browseUopBtn")}
              </button>
            </div>

            {/* Developer Mode · Local Hot-Reload Debugging Card */}
            <div className="p-5 sm:p-gutter-xl rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col gap-gutter-md">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-sm bg-light-secondary-container dark:bg-dark-secondary-container flex items-center justify-center text-office-blue dark:text-dark-primary shrink-0">
                    <Code2 className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.devCardTitle")}
                    </h3>
                    <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                      {t("marketplace.devCardDesc")}
                    </p>
                  </div>
                </div>
                <span className="px-1.5 py-0.5 rounded-xs bg-light-surface-container dark:bg-dark-surface-container font-mono text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                  ESM Dev
                </span>
              </div>

              <form
                onSubmit={(e) => void handleLoadDevPlugin(e)}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="url"
                  value={devUrlInput}
                  onChange={(e) => setDevUrlInput(e.target.value)}
                  placeholder={t("marketplace.devUrlPlaceholder")}
                  className="flex-1 h-8 px-3 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                />
                <button
                  type="submit"
                  disabled={loadingDev}
                  className="h-8 px-3.5 rounded-sm bg-office-blue text-white text-label-sm font-medium whitespace-nowrap hover:opacity-90 disabled:opacity-50 shrink-0"
                >
                  {loadingDev ? t("marketplace.loadingDev") : t("marketplace.loadDevBtn")}
                </button>
              </form>

              {devPlugins.length > 0 && (
                <div className="flex flex-col gap-2 pt-2 border-t border-light-outline-variant dark:border-dark-outline-variant">
                  <div className="text-label-sm font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.loadedDevPlugins", { count: devPlugins.length })}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {devPlugins.map((dp) => {
                      const isReloading = reloadingId === dp.id;
                      return (
                        <div
                          key={dp.id}
                          className="px-3 py-2 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => setDrawerPluginId(dp.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="text-label-lg font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                                {dp.name}
                              </span>
                              <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                                v{dp.version}
                              </span>
                            </div>
                            <div className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                              {dp.devUrl}
                            </div>
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isReloading}
                              onClick={() => void handleReloadPlugin(dp)}
                              className="h-7 px-2.5 rounded-sm border border-office-blue/50 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-label-sm font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`w-3 h-3 ${isReloading ? "animate-spin" : ""}`}
                              />
                              <span>{t("marketplace.hotReloadBtn")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleUninstall(dp, false)}
                              className="h-7 px-2.5 rounded-sm border border-light-error/40 text-light-error dark:text-dark-error text-label-sm inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:bg-light-error-container/40"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>{t("marketplace.uninstallBtn")}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : filteredPlugins.length === 0 ? (
          <div className="py-16 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("marketplace.emptyState")}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-lg">
            {filteredPlugins.map((p) => (
              <article
                key={p.id}
                onClick={() => setDrawerPluginId(p.id)}
                className={
                  isMobile
                    ? "p-4 rounded-xl bg-white dark:bg-[#121417] border border-black/[0.08] dark:border-white/[0.08] active:bg-[#F8F9FB] dark:active:bg-[#17191E] transition-colors cursor-pointer flex flex-col justify-between gap-3"
                    : "p-gutter-lg rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant hover:border-office-blue transition-colors cursor-pointer flex flex-col justify-between gap-gutter-md"
                }
              >
                <div className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h3 className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                          {p.name}
                        </h3>
                        {p.installed && !p.enabled && (
                          <span className="px-1.5 py-0.5 rounded-xs bg-light-surface-container dark:bg-dark-surface-container text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                            {t("common.disabled")}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant block truncate">
                        {p.id}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                      v{p.version} · {p.sizeLabel === "内置" || p.sizeLabel === "内置官方" ? t("rail.builtinTag") : p.sizeLabel}
                    </span>
                  </div>
                  <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-2">
                    {p.description}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-light-outline-variant dark:border-dark-outline-variant gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded-xs bg-light-surface-container dark:bg-dark-surface-container text-[11px] font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {p.platforms.map((pl) => PLATFORM_LABELS[pl] ?? pl).join(" / ")}
                    </span>
                    {p.hasAiSkill && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs bg-light-secondary-container dark:bg-dark-secondary-container text-[11px] text-office-blue dark:text-dark-primary font-medium">
                        <Zap className="w-3 h-3" />
                        <span>AI Skill</span>
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={(e) => void handlePrimaryAction(e, p)}
                    className={`h-7 px-2.5 rounded-sm text-label-sm font-medium border whitespace-nowrap transition-colors shrink-0 ${
                      !p.installed
                        ? "bg-office-blue border-office-blue text-white hover:opacity-90"
                        : p.enabled
                        ? "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:border-office-blue"
                        : "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue/50 text-office-blue dark:text-dark-primary"
                    }`}
                  >
                    {!p.installed
                      ? t("marketplace.installBtn")
                      : p.enabled
                      ? t("marketplace.disableBtn")
                      : t("marketplace.enableBtn")}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Slide-over Plugin Detail & Manifest Permissions Drawer */}
      <AnimatePresence>
        {drawerPlugin && (
          <motion.div
            initial={{ x: 352 }}
            animate={{ x: 0 }}
            exit={{ x: 352 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            style={{ backgroundColor: "var(--uo-bg-surface)" }}
            className="absolute inset-y-0 right-0 w-full sm:w-[352px] max-w-full border-l border-light-outline-variant dark:border-dark-outline-variant shadow-xl p-5 sm:p-gutter-xl flex flex-col justify-between z-30"
          >
            <div className="flex flex-col gap-gutter-lg overflow-y-auto pr-1">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                    {drawerPlugin.name}
                  </h2>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {drawerPlugin.id} · v{drawerPlugin.version}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerPluginId(null)}
                  aria-label={t("marketplace.closeDetail")}
                  className="w-7 h-7 rounded-sm flex items-center justify-center hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {drawerPlugin.description}
              </p>

              {drawerPlugin.devUrl && (
                <div className="px-2.5 py-1.5 rounded-sm bg-light-secondary-container/70 dark:bg-dark-secondary-container/70 border border-office-blue/30 font-mono text-[11px] text-office-blue dark:text-dark-primary break-all">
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
                      className="flex-1 h-8 px-3 rounded-sm bg-office-blue text-white text-label-sm font-medium flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90"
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
                      className="h-8 px-2.5 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface text-label-sm font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap hover:border-office-blue disabled:opacity-50 shrink-0"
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

              {/* Manifest Permissions */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-label-sm font-medium text-light-on-surface dark:text-dark-on-surface flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-light-success dark:text-dark-success shrink-0" />
                    <span>{t("marketplace.permissionsTitle")}</span>
                  </h3>
                  <button
                    type="button"
                    aria-pressed={showTechCodes}
                    onClick={() => setShowTechCodes((v) => !v)}
                    className={`h-6 px-2 rounded-xs border text-[10px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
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
                    <div className="px-2.5 py-2 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {t("marketplace.noExtraPermissions")}
                    </div>
                  ) : (
                    drawerPlugin.permissions.map((perm) => {
                      const info = describePermission(perm, locale);
                      return (
                        <div
                          key={perm}
                          className="px-2.5 py-2 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-start gap-2"
                        >
                          <span
                            className={`mt-0.5 px-1.5 py-0.5 rounded-xs border text-[10px] font-medium whitespace-nowrap shrink-0 ${getPermissionBadgeClasses(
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
                                <code className="px-1 py-0.2 rounded-xs bg-light-surface dark:bg-dark-surface font-mono text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
                <div className="flex flex-col gap-2">
                  <h3 className="text-label-sm font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.registeredToolsTitle", { count: drawerTools.length })}
                  </h3>
                  <div className="flex flex-col gap-1.5">
                    {drawerTools.map((toolEntry) => (
                      <div
                        key={toolEntry.fullName}
                        className="px-2.5 py-1.5 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2"
                      >
                        <span className="flex items-center gap-1.5 font-mono text-[11px] truncate">
                          <Wrench className="w-3 h-3 text-office-blue shrink-0" />
                          <span className="truncate">{toolEntry.tool.name}</span>
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-xs bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                          {toolEntry.tool.riskLevel}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {drawerSkills.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-label-sm font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.mountedSkillsTitle", { count: drawerSkills.length })}
                  </h3>
                  <div className="flex flex-col gap-1.5">
                    {drawerSkills.map((s) => (
                      <div
                        key={s.skillId}
                        className="p-2.5 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant"
                      >
                        <div className="text-label-sm font-medium text-office-blue dark:text-dark-primary flex items-center gap-1">
                          <Zap className="w-3 h-3" />
                          <span>{s.name}</span>
                        </div>
                        <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                          {s.description}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2 pt-3 border-t border-light-outline-variant dark:border-dark-outline-variant">
              {drawerPlugin.installed ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={(e) => void handlePrimaryAction(e, drawerPlugin)}
                    className="flex-1 h-8 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-label-sm font-medium whitespace-nowrap hover:border-office-blue"
                  >
                    {drawerPlugin.enabled
                      ? t("marketplace.disablePluginBtn")
                      : t("marketplace.enablePluginBtn")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUninstall(drawerPlugin, false)}
                    className="h-8 px-3 rounded-sm border border-light-error/40 text-light-error dark:text-dark-error text-label-sm flex items-center gap-1 whitespace-nowrap shrink-0 hover:bg-light-error-container/40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t("marketplace.uninstallBtn")}</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={(e) => void handlePrimaryAction(e, drawerPlugin)}
                  className="w-full h-8 rounded-sm bg-office-blue text-white text-label-sm font-medium whitespace-nowrap hover:opacity-90"
                >
                  {t("marketplace.installPluginBtn")}
                </button>
              )}
              <button
                type="button"
                onClick={() => setDrawerPluginId(null)}
                className="w-full h-8 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-label-lg whitespace-nowrap hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
              >
                {t("marketplace.closeDetail")}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Local .uop Install Permission Confirmation Modal */}
      {importPreview && (
        <div
          onClick={() => setImportPreview(null)}
          className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center px-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md p-gutter-xl rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-xl flex flex-col gap-gutter-md animate-fade-slide"
          >
            <div>
              <h3 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                {t("marketplace.confirmInstallTitle", {
                  name: importPreview.manifest.name,
                })}
              </h3>
              <p className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                {importPreview.manifest.id} · v{importPreview.manifest.version}
              </p>
            </div>

            <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {importPreview.manifest.description}
            </p>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-label-sm font-medium flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-light-success dark:text-dark-success shrink-0" />
                  <span>{t("marketplace.requestedPermissions")}</span>
                </div>
                <button
                  type="button"
                  aria-pressed={showTechCodes}
                  onClick={() => setShowTechCodes((v) => !v)}
                  className={`h-6 px-2 rounded-xs border text-[10px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                    showTechCodes
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue/50 text-office-blue dark:text-dark-primary font-medium"
                      : "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue"
                  }`}
                >
                  <Code2 className="w-3 h-3" />
                  <span>{t("marketplace.techCodesBtn")}</span>
                </button>
              </div>
              <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto pr-0.5">
                {(importPreview.permissions ?? importPreview.manifest.permissions).map((perm) => {
                  const info = describePermission(perm, locale);
                  return (
                    <div
                      key={perm}
                      className="px-2.5 py-2 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-start gap-2"
                    >
                      <span
                        className={`mt-0.5 px-1.5 py-0.5 rounded-xs border text-[10px] font-medium whitespace-nowrap shrink-0 ${getPermissionBadgeClasses(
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
                            <code className="px-1 py-0.2 rounded-xs bg-light-surface dark:bg-dark-surface font-mono text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
                })}
              </div>
            </div>

            {importPreview.warnings && importPreview.warnings.length > 0 && (
              <div className="p-2.5 rounded-sm bg-light-surface-container dark:bg-dark-surface-container text-[12px] text-light-warning dark:text-dark-warning flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{importPreview.warnings.join(" ")}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="h-8 px-3 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-label-sm whitespace-nowrap shrink-0"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={() => void handleConfirmImport()}
                className="h-8 px-4 rounded-sm bg-office-blue text-white text-label-sm font-medium whitespace-nowrap shrink-0 hover:opacity-90"
              >
                {t("marketplace.confirmInstallBtn")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
