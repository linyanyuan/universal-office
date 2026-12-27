import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Globe, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { SettingsToggle } from "@/components/settings/SettingsPrimitives";
import { useT } from "@/i18n";
import { extractErrorMessage, usePluginStore } from "@/stores/pluginStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export function RegistrySourcesModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useT();
  const sources = usePluginStore((s) => s.sources);
  const registryErrors = usePluginStore((s) => s.registryErrors);
  const registryLoading = usePluginStore((s) => s.registryLoading);
  const addRegistrySource = usePluginStore((s) => s.addRegistrySource);
  const removeRegistrySource = usePluginStore((s) => s.removeRegistrySource);
  const toggleRegistrySource = usePluginStore((s) => s.toggleRegistrySource);
  const refreshMarketplace = usePluginStore((s) => s.refreshMarketplace);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setSubmitting(true);
    try {
      await addRegistrySource(name, url);
      setName("");
      setUrl("");
      addToast(t("marketplace.sourceAddedToast"), "success");
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-[75] bg-black/40 backdrop-blur-[1px] flex items-end sm:items-center justify-center sm:px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ backgroundColor: "var(--uo-bg-surface)" }}
        className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border-t sm:border border-light-outline-variant dark:border-dark-outline-variant shadow-xl px-5 pt-2.5 sm:pt-5 pb-[max(20px,env(safe-area-inset-bottom,0px))] sm:pb-5 flex flex-col gap-4 max-h-[88dvh] overflow-y-auto animate-fade-slide"
      >
        <div className="sm:hidden pb-1 flex justify-center shrink-0">
          <span
            aria-hidden="true"
            className="w-9 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
          />
        </div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-semibold text-light-on-surface dark:text-dark-on-surface">
              {t("marketplace.sourcesTitle")}
            </h3>
            <p className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
              {t("marketplace.sourcesDesc")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-light-surface-container dark:hover:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Source List */}
        <div className="flex flex-col divide-y divide-light-outline-variant/80 dark:divide-dark-outline-variant/80 border border-light-outline-variant dark:border-dark-outline-variant rounded-lg overflow-hidden">
          {sources.map((src) => {
            const err = registryErrors[src.id];
            return (
              <div
                key={src.id}
                className="px-3.5 py-3 flex flex-col gap-1.5 bg-light-surface dark:bg-dark-surface"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                      <span className="text-[13.5px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                        {src.name}
                      </span>
                      {src.official && (
                        <span className="px-1.5 py-0.5 rounded-full bg-office-blue/12 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary text-[10px] font-medium whitespace-nowrap shrink-0">
                          {t("marketplace.trustOfficial")}
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5">
                      {src.url}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <SettingsToggle
                      checked={src.enabled}
                      onChange={() => void toggleRegistrySource(src.id)}
                      ariaLabel={src.name}
                    />
                    {!src.official && (
                      <button
                        type="button"
                        onClick={() => void removeRegistrySource(src.id)}
                        className="w-7 h-7 rounded-md flex items-center justify-center text-light-on-surface-variant hover:text-light-error dark:text-dark-on-surface-variant dark:hover:text-dark-error transition-colors"
                        title={t("common.delete")}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {err && (
                  <div className="text-[11.5px] text-light-warning dark:text-dark-warning flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span className="break-all">{err}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Add Custom Source Form */}
        <form onSubmit={(e) => void handleAdd(e)} className="flex flex-col gap-2.5 pt-1">
          <div className="text-[13px] font-medium text-light-on-surface dark:text-dark-on-surface">
            {t("marketplace.addSourceTitle")}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("marketplace.sourceNamePlaceholder")}
              className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
            />
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/registry.json"
              className="sm:col-span-2 h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
            />
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              disabled={registryLoading}
              onClick={() => void refreshMarketplace(true)}
              className="h-8 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] inline-flex items-center gap-1.5 text-light-on-surface dark:text-dark-on-surface hover:border-office-blue disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${registryLoading ? "animate-spin" : ""}`} />
              <span>{t("marketplace.refreshSourcesBtn")}</span>
            </button>
            <button
              type="submit"
              disabled={submitting || !url.trim()}
              className="h-9 sm:h-8 px-4 sm:px-3.5 rounded-full bg-office-blue text-white text-[13px] sm:text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t("marketplace.addSourceBtn")}</span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
