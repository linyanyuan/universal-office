import { useMemo, useState } from "react";
import { Download, Loader2, Sparkles } from "lucide-react";
import { SettingsPillButton } from "@/components/settings/SettingsPrimitives";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { useIsAndroid, useLayoutMode } from "@/hooks/useLayoutMode";
import { useT } from "@/i18n";
import { BUNDLED_PLUGIN_CATALOG, pluginRuntime } from "@/runtime/pluginRuntime";
import { usePluginStore } from "@/stores/pluginStore";
import { useSyncStore } from "@/stores/syncStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

function resolveKindLabel(kind: string, t: ReturnType<typeof useT>["t"]): string {
  if (kind === "theme") return t("settings.sync.reconcileKindTheme");
  if (kind === "skill") return t("settings.sync.reconcileKindSkill");
  return t("settings.sync.reconcileKindPlugin");
}

export function SyncReconcileBanner() {
  const { t, locale } = useT();
  const isAndroid = useIsAndroid();
  const isMobile = useLayoutMode() === "mobile";

  const reconcileSummary = useSyncStore((s) => s.reconcileSummary);
  const reconciling = useSyncStore((s) => s.reconciling);
  const dismissReconcile = useSyncStore((s) => s.dismissReconcile);
  const reconcileMissingExtensions = useSyncStore((s) => s.reconcileMissingExtensions);
  const refreshPluginStorageStats = useSyncStore((s) => s.refreshPluginStorageStats);

  const plugins = usePluginStore((s) => s.plugins);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const [dismissing, setDismissing] = useState(false);

  const catalogById = useMemo(() => {
    const map = new Map<string, (typeof plugins)[number]>();
    for (const p of plugins) {
      map.set(p.id, p);
    }
    return map;
  }, [plugins]);

  const items = useMemo(() => {
    const raw = reconcileSummary?.missingExtensions ?? [];
    return raw
      .filter((entry) => {
        const catalog = catalogById.get(entry.id);
        return !(catalog?.installed || Boolean(pluginRuntime.getPlugin(entry.id)));
      })
      .map((entry) => {
        const platforms = Array.isArray(entry.platforms) ? entry.platforms : [];
        const isDesktopOnly = platforms.length > 0 && !platforms.includes("android");
        const isSkippedMobile = isAndroid && isDesktopOnly;
        const catalog = catalogById.get(entry.id);
        const foundInCatalog =
          Boolean(catalog && (catalog.downloadUrl || catalog.builtin)) ||
          entry.id in BUNDLED_PLUGIN_CATALOG;
        const isLocalOnly = Boolean(entry.localOnly) && !foundInCatalog;
        const isInstallable = !isSkippedMobile && !isLocalOnly;
        const displayName =
          (locale === "en-US" && catalog?.nameEn ? catalog.nameEn : catalog?.name) ||
          entry.name ||
          entry.id;
        return {
          entry,
          catalog,
          displayName,
          isSkippedMobile,
          isLocalOnly,
          isInstallable,
        };
      });
  }, [reconcileSummary?.missingExtensions, isAndroid, catalogById, locale]);

  if (!reconcileSummary || items.length === 0) {
    return null;
  }

  const installableCount = items.filter((item) => item.isInstallable).length;
  const busy = reconciling || dismissing;

  const handleDismiss = async () => {
    if (busy) return;
    setDismissing(true);
    try {
      await dismissReconcile();
    } finally {
      setDismissing(false);
    }
  };

  const handleApply = async () => {
    if (busy || installableCount === 0) return;
    try {
      const res = await reconcileMissingExtensions(isAndroid);
      void refreshPluginStorageStats();
      if (res.failed.length > 0 && res.installed > 0) {
        addToast(
          t("settings.sync.reconcileToastPartialFail", {
            installed: res.installed,
            skipped: res.skipped,
            failed: res.failed.length,
          }),
          "warning"
        );
      } else if (res.failed.length > 0) {
        addToast(
          t("settings.sync.reconcileToastAllFail", { count: res.failed.length }),
          "error"
        );
      } else if (res.installed > 0 && res.skipped > 0) {
        addToast(
          t("settings.sync.reconcileToastOkSkipped", {
            installed: res.installed,
            skipped: res.skipped,
          }),
          "success"
        );
      } else if (res.installed > 0) {
        addToast(
          t("settings.sync.reconcileToastAllOk", { installed: res.installed }),
          "success"
        );
      } else if (res.skipped > 0) {
        addToast(
          t("settings.sync.reconcileToastSkippedOnly", { skipped: res.skipped }),
          "info"
        );
      } else {
        addToast(t("settings.sync.reconcileToastNothing"), "info");
      }
    } catch {
      addToast(
        t("settings.sync.reconcileToastAllFail", { count: installableCount }),
        "error"
      );
    }
  };

  const remoteDeviceName = reconcileSummary.remoteDeviceName?.trim();

  if (isMobile) {
    return (
      <div className="uo-mobile-inset-card mt-3 p-3.5 border-office-blue/30 dark:border-dark-primary/35 flex flex-col gap-2.5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-[13.5px] leading-[19px] font-semibold text-light-on-surface dark:text-dark-on-surface">
              <Sparkles className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
              <span>{t("settings.sync.reconcileTitle")}</span>
            </span>
            {installableCount > 0 ? (
              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary whitespace-nowrap shrink-0">
                {t("settings.sync.reconcilePendingCount", { count: installableCount })}
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                {t("settings.sync.reconcileManualOnlyCount", { count: items.length })}
              </span>
            )}
          </div>
          <p className="text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {remoteDeviceName
              ? t("settings.sync.reconcileDescWithDevice", { device: remoteDeviceName })
              : t("settings.sync.reconcileDescGeneric")}
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 text-[11.5px]">
          {items.map(({ entry, catalog, displayName, isSkippedMobile, isLocalOnly }) => {
            const kindLabel = resolveKindLabel(entry.kind, t);
            const fallbackIcon =
              entry.kind === "theme"
                ? "palette"
                : entry.kind === "skill"
                ? "sparkles"
                : "puzzle";
            const suffix = isSkippedMobile
              ? t("settings.sync.reconcileSkippedMobile")
              : isLocalOnly
              ? t("settings.sync.reconcileLocalOnly")
              : kindLabel;

            return (
              <span
                key={entry.id}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11.5px] leading-[15px] max-w-full ${
                  isSkippedMobile
                    ? "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant opacity-55 line-through"
                    : isLocalOnly
                    ? "border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface"
                }`}
              >
                <PluginIcon
                  name={catalog?.icon || fallbackIcon}
                  pluginId={entry.id}
                  iconUrl={catalog?.iconUrl}
                  className="w-3.5 h-3.5 shrink-0"
                />
                <span className="font-medium truncate">{displayName}</span>
                <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                  · {suffix}
                </span>
              </span>
            );
          })}
        </div>

        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 pt-0.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDismiss()}
            className="h-9 px-3.5 rounded-[11px] border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface text-[12.5px] font-medium inline-flex items-center justify-center whitespace-nowrap shrink-0 active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors disabled:opacity-45"
          >
            {t("settings.sync.reconcileDismissBtn")}
          </button>
          <button
            type="button"
            disabled={busy || installableCount === 0}
            onClick={() => void handleApply()}
            className="h-9 px-3.5 rounded-[11px] bg-office-blue text-white text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.98] transition disabled:opacity-45"
          >
            {reconciling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Download className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">
              {reconciling
                ? t("settings.sync.reconcileApplying")
                : t("settings.sync.reconcileApplyBtn")}
            </span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-xl border border-office-blue/35 dark:border-dark-primary/40 bg-light-secondary-container/25 dark:bg-dark-secondary-container/20 px-4 py-3.5 flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-office-blue dark:text-dark-primary">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>{t("settings.sync.reconcileTitle")}</span>
            </span>
            {installableCount > 0 ? (
              <span className="px-2 py-0.5 rounded-full text-[11.5px] font-medium bg-office-blue/12 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary whitespace-nowrap shrink-0">
                {t("settings.sync.reconcilePendingCount", { count: installableCount })}
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-[11.5px] font-medium border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                {t("settings.sync.reconcileManualOnlyCount", { count: items.length })}
              </span>
            )}
          </div>
          <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {remoteDeviceName
              ? t("settings.sync.reconcileDescWithDevice", { device: remoteDeviceName })
              : t("settings.sync.reconcileDescGeneric")}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <SettingsPillButton disabled={busy} onClick={() => void handleDismiss()}>
            <span>{t("settings.sync.reconcileDismissBtn")}</span>
          </SettingsPillButton>
          <SettingsPillButton
            variant="primary"
            disabled={busy || installableCount === 0}
            onClick={() => void handleApply()}
          >
            {reconciling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>
              {reconciling
                ? t("settings.sync.reconcileApplying")
                : t("settings.sync.reconcileApplyBtn")}
            </span>
          </SettingsPillButton>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 text-[12px]">
        {items.map(({ entry, catalog, displayName, isSkippedMobile, isLocalOnly }) => {
          const kindLabel = resolveKindLabel(entry.kind, t);
          const fallbackIcon =
            entry.kind === "theme"
              ? "palette"
              : entry.kind === "skill"
              ? "sparkles"
              : "puzzle";
          const suffix = isSkippedMobile
            ? t("settings.sync.reconcileSkippedMobile")
            : isLocalOnly
            ? t("settings.sync.reconcileLocalOnly")
            : kindLabel;

          return (
            <span
              key={entry.id}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[12px] leading-[16px] ${
                isSkippedMobile
                  ? "border-light-outline-variant/80 dark:border-dark-outline-variant/80 bg-light-surface/70 dark:bg-dark-surface-container-low/70 text-light-on-surface-variant dark:text-dark-on-surface-variant opacity-55 line-through"
                  : isLocalOnly
                  ? "border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface/70 dark:bg-dark-surface-container-low/70 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface"
              }`}
            >
              <PluginIcon
                name={catalog?.icon || fallbackIcon}
                pluginId={entry.id}
                iconUrl={catalog?.iconUrl}
                className="w-3.5 h-3.5 shrink-0"
              />
              <span className="font-medium">{displayName}</span>
              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                · {suffix}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
