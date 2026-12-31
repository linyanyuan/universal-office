import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Plus,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { MarketplaceIcon } from "@/components/marketplace/PluginCard";
import { useT } from "@/i18n";
import { usePluginStore, type CatalogPluginItem } from "@/stores/pluginStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const MAX_PINNED_DOCK_APPS = 2;

export function MobileWorkspaceView() {
  const { t, locale } = useT();

  const plugins = usePluginStore((s) => s.plugins);
  const railOrder = usePluginStore((s) => s.railOrder);
  const getRailPlugins = usePluginStore((s) => s.getRailPlugins);
  const setPinnedRailPlugins = usePluginStore((s) => s.setPinnedRailPlugins);

  const recentMobilePluginIds = useWorkspaceStore(
    (s) => s.recentMobilePluginIds
  );
  const openPluginView = useWorkspaceStore((s) => s.openPluginView);
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const setCommandPaletteOpen = useWorkspaceStore(
    (s) => s.setCommandPaletteOpen
  );
  const addToast = useWorkspaceStore((s) => s.addToast);

  const [editingPins, setEditingPins] = useState(false);
  const [draftPins, setDraftPins] = useState<string[]>([]);

  useEffect(() => {
    if (!editingPins || typeof window === "undefined") return;
    const onWorkspaceBack = (event: Event) => {
      event.preventDefault();
      setEditingPins(false);
    };
    window.addEventListener("uoffice:mobile-workspace-back", onWorkspaceBack);
    return () => {
      window.removeEventListener(
        "uoffice:mobile-workspace-back",
        onWorkspaceBack
      );
    };
  }, [editingPins]);

  void plugins;
  void railOrder;
  const railPlugins = getRailPlugins();

  const mobileTabCandidates = useMemo(() => {
    const eligible = railPlugins.filter(
      (p) => p.manifest?.contributes?.views?.[0]?.mobileTab !== false
    );
    return eligible.length > 0 ? eligible : railPlugins;
  }, [railPlugins]);

  const currentPinnedIds = useMemo(
    () =>
      mobileTabCandidates
        .slice(0, MAX_PINNED_DOCK_APPS)
        .map((p) => p.id),
    [mobileTabCandidates]
  );

  const activePinnedSet = useMemo(
    () => new Set(editingPins ? draftPins : currentPinnedIds),
    [editingPins, draftPins, currentPinnedIds]
  );

  const getDisplayName = (item: CatalogPluginItem): string =>
    locale === "en-US" && item.nameEn ? item.nameEn : item.name;

  const getShortLabel = (item: CatalogPluginItem): string => {
    if (item.id === "com.uoffice.notes") return t("mobile.tabNotes");
    if (item.id === "com.uoffice.ledger") return t("mobile.tabLedger");
    if (item.id === "com.uoffice.official-doc") return t("mobile.tabOfficialDoc");
    const viewTitle = item.manifest?.contributes?.views?.[0]?.title?.trim();
    if (locale === "en-US" && item.nameEn) return item.nameEn;
    return viewTitle || item.name;
  };

  // Up to 2 recent apps highlighted as Bento cards (prefer recently opened overflow apps first)
  const recentHighlightApps = useMemo(() => {
    if (railPlugins.length <= 2) return [];
    const byId = new Map(railPlugins.map((p) => [p.id, p]));
    const picked: CatalogPluginItem[] = [];
    const seen = new Set<string>();

    // First prefer recently used apps not already pinned to the bottom dock
    for (const id of recentMobilePluginIds) {
      if (picked.length >= 2) break;
      if (activePinnedSet.has(id) || seen.has(id)) continue;
      const item = byId.get(id);
      if (item) {
        picked.push(item);
        seen.add(id);
      }
    }
    // Fill with non-pinned apps in rail order
    for (const item of railPlugins) {
      if (picked.length >= 2) break;
      if (activePinnedSet.has(item.id) || seen.has(item.id)) continue;
      picked.push(item);
      seen.add(item.id);
    }
    // Fallback to any recent app if fewer than 2 non-pinned exist
    for (const id of recentMobilePluginIds) {
      if (picked.length >= 2) break;
      if (seen.has(id)) continue;
      const item = byId.get(id);
      if (item) {
        picked.push(item);
        seen.add(id);
      }
    }
    return picked;
  }, [railPlugins, recentMobilePluginIds, activePinnedSet]);

  const pinnedSummaryText = useMemo(() => {
    const byId = new Map(railPlugins.map((p) => [p.id, p]));
    const ids = editingPins ? draftPins : currentPinnedIds;
    return ids
      .map((id) => byId.get(id))
      .filter((x): x is CatalogPluginItem => Boolean(x))
      .map((item) => getShortLabel(item))
      .join(" · ");
  }, [railPlugins, editingPins, draftPins, currentPinnedIds, locale]);

  const handleOpenPlugin = (item: CatalogPluginItem) => {
    openPluginView(
      item.id,
      item.manifest?.contributes?.views?.[0]?.id,
      undefined,
      { title: getDisplayName(item), icon: item.icon }
    );
  };

  const handleStartEditPins = () => {
    if (editingPins) {
      const validIds = draftPins.filter((id) =>
        railPlugins.some((p) => p.id === id)
      );
      if (validIds.length > 0) {
        void setPinnedRailPlugins(validIds);
        addToast(t("mobile.workspacePinsSaved"), "success");
      }
      setEditingPins(false);
      return;
    }
    setDraftPins([...currentPinnedIds]);
    setEditingPins(true);
  };

  const handleTogglePin = (item: CatalogPluginItem) => {
    const isDesktopOnly =
      item.manifest?.contributes?.views?.[0]?.mobileTab === false;
    if (isDesktopOnly) {
      addToast(t("mobile.workspacePinNotSupported"), "info");
      return;
    }
    setDraftPins((prev) => {
      if (prev.includes(item.id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((id) => id !== item.id);
      }
      if (prev.length >= MAX_PINNED_DOCK_APPS) {
        return [...prev.slice(1), item.id];
      }
      return [...prev, item.id];
    });
  };

  const handleTileClick = (item: CatalogPluginItem) => {
    if (editingPins) {
      handleTogglePin(item);
      return;
    }
    handleOpenPlugin(item);
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-transparent text-light-on-surface dark:text-dark-on-surface">
      <div className="flex-1 min-h-0 overflow-y-auto pt-[env(safe-area-inset-top,0px)] uo-mobile-dock-pad">
        {/* Editorial Top Header */}
        <header className="px-4 pt-4 pb-3 flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2 min-w-0">
            <h1 className="uo-m-display font-bold text-light-on-surface dark:text-dark-on-surface truncate">
              {t("mobile.tabWorkspace")}
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary uo-m-meta font-semibold whitespace-nowrap shrink-0 uo-tabular">
              {t("mobile.workspaceAppCount", { count: railPlugins.length })}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleStartEditPins}
              className={`h-8 px-3 rounded-full uo-m-sub font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors active:scale-95 ${
                editingPins
                  ? "bg-office-blue text-white dark:bg-dark-primary dark:text-dark-on-primary"
                  : "uo-mobile-glass-pill text-light-on-surface dark:text-dark-on-surface"
              }`}
            >
              {editingPins ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("mobile.workspaceDoneBtn")}</span>
                </>
              ) : (
                <>
                  <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("mobile.workspaceCustomizeDock")}</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              aria-label={t("mobile.openSearch")}
              className="uo-mobile-glass-pill w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:scale-95 transition-transform"
            >
              <Search className="w-[16px] h-[16px]" />
            </button>
          </div>
        </header>

        {/* Pin-editing guidance banner */}
        {editingPins && (
          <div className="mx-3.5 mb-3.5 px-3.5 py-2.5 rounded-2xl bg-light-secondary-container/75 dark:bg-dark-secondary-container/65 border border-office-blue/20 dark:border-dark-primary/25 flex items-center justify-between gap-2">
            <span className="uo-m-sub text-office-blue dark:text-dark-primary leading-snug">
              {t("mobile.workspaceCustomizeHint")}
            </span>
            <span className="uo-m-sub font-semibold text-office-blue dark:text-dark-primary whitespace-nowrap shrink-0 uo-tabular">
              {draftPins.length}/{MAX_PINNED_DOCK_APPS}
            </span>
          </div>
        )}

        {/* Section 1: Recent / Quick-Access Bento Cards */}
        {!editingPins && recentHighlightApps.length > 0 && (
          <section className="px-3.5">
            <div className="px-1.5 pb-2 uo-m-sub font-semibold text-light-outline dark:text-dark-outline">
              {t("mobile.workspaceRecentSection")}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {recentHighlightApps.map((item) => {
                const name = getDisplayName(item);
                const summary =
                  item.tagline?.trim() || item.description?.trim() || "";
                return (
                  <button
                    key={`recent-${item.id}`}
                    type="button"
                    onClick={() => handleOpenPlugin(item)}
                    className="uo-mobile-inset-card p-3.5 text-left flex flex-col justify-between gap-2.5 active:scale-[0.98] transition-transform min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <MarketplaceIcon plugin={item} size="sm" />
                      <ArrowUpRight className="w-4 h-4 text-light-outline dark:text-dark-outline shrink-0" />
                    </div>
                    <div className="min-w-0">
                      <div className="uo-m-title font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                        {name}
                      </div>
                      {summary && (
                        <div className="mt-0.5 uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                          {summary}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Section 2: All Installed Apps 4-Column Bento Grid */}
        <section className="px-3.5 mt-4">
          <div className="px-1.5 pb-2 flex items-center justify-between gap-2">
            <span className="uo-m-sub font-semibold text-light-outline dark:text-dark-outline">
              {t("mobile.workspaceAllAppsSection")}
            </span>
            {pinnedSummaryText && (
              <span className="uo-m-meta text-light-outline dark:text-dark-outline truncate">
                {t("mobile.workspacePinnedLabel", { names: pinnedSummaryText })}
              </span>
            )}
          </div>

          <div className="uo-mobile-inset-card p-3 grid grid-cols-4 gap-y-3.5 gap-x-1.5">
            {railPlugins.map((item) => {
              const isPinned = activePinnedSet.has(item.id);
              const isDesktopOnly =
                item.manifest?.contributes?.views?.[0]?.mobileTab === false;
              const shortLabel = getShortLabel(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleTileClick(item)}
                  className={`relative flex flex-col items-center gap-1.5 px-1 py-1.5 rounded-2xl min-w-0 active:scale-95 transition-all ${
                    editingPins && isDesktopOnly
                      ? "opacity-45"
                      : editingPins && isPinned
                      ? "bg-light-secondary-container/70 dark:bg-dark-secondary-container/60 ring-1.5 ring-office-blue dark:ring-dark-primary"
                      : "active:bg-light-surface-container/70 dark:active:bg-dark-surface-container/70"
                  }`}
                >
                  {isPinned && (
                    <span className="absolute top-0.5 right-0.5 px-1 py-px rounded-md bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[9.5px] leading-[12px] font-semibold">
                      {editingPins ? "✓" : t("mobile.workspaceDockTag")}
                    </span>
                  )}
                  <MarketplaceIcon plugin={item} size="md" />
                  <span className="uo-m-meta font-medium text-light-on-surface dark:text-dark-on-surface truncate max-w-full">
                    {shortLabel}
                  </span>
                </button>
              );
            })}

            {/* Add More Extensions Tile */}
            {!editingPins && (
              <button
                type="button"
                onClick={() => openSystemView("marketplace")}
                className="flex flex-col items-center gap-1.5 px-1 py-1.5 rounded-2xl min-w-0 active:scale-95 active:bg-light-surface-container/70 dark:active:bg-dark-surface-container/70 transition-all"
              >
                <span className="w-12 h-12 rounded-[13px] border border-dashed border-light-outline/45 dark:border-dark-outline/50 bg-light-surface-container-low/70 dark:bg-dark-surface-container-low/70 text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-center justify-center shrink-0">
                  <Plus className="w-5 h-5" />
                </span>
                <span className="uo-m-meta font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant truncate max-w-full">
                  {t("mobile.workspaceGetMore")}
                </span>
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
