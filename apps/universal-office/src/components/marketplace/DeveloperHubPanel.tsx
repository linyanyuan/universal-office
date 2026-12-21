import { useMemo, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  GitPullRequest,
  RefreshCw,
  Rocket,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  buildAiPluginPrompt,
  buildStandaloneStarterZip,
  resolvePermissionsFromCapabilities,
  suggestPluginId,
  type AiPluginCapabilityId,
} from "@/components/marketplace/aiPluginPromptBuilder";
import { useT } from "@/i18n";
import {
  extractErrorMessage,
  OFFICIAL_REGISTRY_REPO_URL,
  usePluginStore,
  type CatalogPluginItem,
} from "@/stores/pluginStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const CAPABILITY_OPTIONS: Array<{
  id: AiPluginCapabilityId;
  labelKey:
    | "marketplace.aiCapStorage"
    | "marketplace.aiCapAi"
    | "marketplace.aiCapNotes"
    | "marketplace.aiCapFiles"
    | "marketplace.aiCapNet";
}> = [
  { id: "storage", labelKey: "marketplace.aiCapStorage" },
  { id: "ai", labelKey: "marketplace.aiCapAi" },
  { id: "notesRead", labelKey: "marketplace.aiCapNotes" },
  { id: "files", labelKey: "marketplace.aiCapFiles" },
  { id: "network", labelKey: "marketplace.aiCapNet" },
];

export function DeveloperHubPanel({
  devPlugins,
  reloadingId,
  onSelectPlugin,
  onReloadPlugin,
  onUninstallPlugin,
  onOpenPublishModal,
}: {
  devPlugins: CatalogPluginItem[];
  reloadingId: string | null;
  onSelectPlugin: (pluginId: string) => void;
  onReloadPlugin: (plugin: CatalogPluginItem) => void;
  onUninstallPlugin: (plugin: CatalogPluginItem) => void;
  onOpenPublishModal: () => void;
}) {
  const { t } = useT();
  const loadDevPluginFromUrl = usePluginStore((s) => s.loadDevPluginFromUrl);
  const devHistoryUrls = usePluginStore((s) => s.devHistoryUrls);
  const removeDevHistoryUrl = usePluginStore((s) => s.removeDevHistoryUrl);
  const addToast = useWorkspaceStore((s) => s.addToast);

  // AI Prompt Generator state
  const [pluginName, setPluginName] = useState("番茄专注钟");
  const [customPluginId, setCustomPluginId] = useState("");
  const [pluginDesc, setPluginDesc] = useState(
    "提供 25/5 分钟番茄钟倒计时、自定义专注任务标签、本地持久化专注历史与今日统计，支持 AI 副驾查询和补录专注记录。"
  );
  const [category, setCategory] = useState<"文档办公" | "财务效率" | "思维工具" | "其他">(
    "思维工具"
  );
  const [capabilities, setCapabilities] = useState<AiPluginCapabilityId[]>([
    "storage",
    "ai",
  ]);
  const [networkDomain, setNetworkDomain] = useState("");
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Local hot-reload state
  const [devUrlInput, setDevUrlInput] = useState("");
  const [loadingDev, setLoadingDev] = useState(false);

  const effectivePluginId = useMemo(
    () => customPluginId.trim() || suggestPluginId(pluginName),
    [customPluginId, pluginName]
  );

  const generatedPrompt = useMemo(
    () =>
      buildAiPluginPrompt({
        name: pluginName,
        pluginId: effectivePluginId,
        description: pluginDesc,
        category,
        capabilities,
        networkDomain,
      }),
    [pluginName, effectivePluginId, pluginDesc, category, capabilities, networkDomain]
  );

  const resolvedPerms = useMemo(
    () => resolvePermissionsFromCapabilities(capabilities, networkDomain),
    [capabilities, networkDomain]
  );

  const toggleCapability = (id: AiPluginCapabilityId) => {
    setCapabilities((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopiedPrompt(true);
      addToast(t("marketplace.aiPromptCopiedToast"), "success");
      setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      addToast(t("marketplace.aiPromptCopyFailedToast"), "error");
    }
  };

  const handleDownloadStarterZip = () => {
    const { fileName, bytes } = buildStandaloneStarterZip({
      name: pluginName,
      pluginId: effectivePluginId,
      description: pluginDesc,
      category,
      capabilities,
      networkDomain,
    });
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const blob = new Blob([buffer], { type: "application/zip" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    addToast(t("marketplace.starterDownloadedToast", { file: fileName }), "success");
  };

  const handleLoadDev = async (e: React.FormEvent, overrideUrl?: string) => {
    e.preventDefault();
    const targetUrl = (overrideUrl ?? devUrlInput).trim();
    if (!targetUrl) {
      addToast(t("marketplace.toastDevUrlRequired"), "warning");
      return;
    }
    try {
      setLoadingDev(true);
      const manifest = await loadDevPluginFromUrl(targetUrl);
      setDevUrlInput(targetUrl);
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
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setLoadingDev(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto flex flex-col gap-6 pb-6">
      {/* Section 1: AI Plugin Prompt Builder & Standalone Template Export */}
      <section className="p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                {t("marketplace.aiBuilderTitle")}
              </h3>
              <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                {t("marketplace.aiBuilderDesc")}
              </p>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary text-[11px] font-medium whitespace-nowrap shrink-0">
            AI Prompt Kit
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
              {t("marketplace.aiPluginNameLabel")}
            </label>
            <input
              type="text"
              value={pluginName}
              onChange={(e) => setPluginName(e.target.value)}
              placeholder="例如：番茄专注钟 / 合同条款比对"
              className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
              {t("marketplace.aiPluginIdLabel")}
            </label>
            <input
              type="text"
              value={customPluginId}
              onChange={(e) => setCustomPluginId(e.target.value)}
              placeholder={effectivePluginId}
              className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
            {t("marketplace.aiPluginDescLabel")}
          </label>
          <textarea
            rows={3}
            value={pluginDesc}
            onChange={(e) => setPluginDesc(e.target.value)}
            placeholder={t("marketplace.aiPluginDescPlaceholder")}
            className="p-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] leading-[19px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue resize-y"
          />
        </div>

        {/* Category + Capability Checkboxes */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mr-1">
              {t("marketplace.aiCategoryLabel")}
            </span>
            {(["文档办公", "财务效率", "思维工具", "其他"] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`h-7 px-2.5 rounded-full border text-[12px] transition-colors ${
                  category === cat
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary font-medium"
                    : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mr-1">
              {t("marketplace.aiCapabilitiesLabel")}
            </span>
            {CAPABILITY_OPTIONS.map((cap) => {
              const active = capabilities.includes(cap.id);
              return (
                <button
                  key={cap.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleCapability(cap.id)}
                  className={`h-7 px-2.5 rounded-full border text-[12px] inline-flex items-center gap-1 transition-colors ${
                    active
                      ? "bg-office-blue/10 dark:bg-dark-primary/20 border-office-blue text-office-blue dark:text-dark-primary font-medium"
                      : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                  }`}
                >
                  {active && <Check className="w-3 h-3" />}
                  <span>{t(cap.labelKey)}</span>
                </button>
              );
            })}
          </div>

          {capabilities.includes("network") && (
            <input
              type="text"
              value={networkDomain}
              onChange={(e) => setNetworkDomain(e.target.value)}
              placeholder="允许访问的 API 域名，例如 api.github.com"
              className="h-8 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
            />
          )}

          <div className="text-[11.5px] font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant">
            permissions: {JSON.stringify(resolvedPerms)}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-light-outline-variant dark:border-dark-outline-variant">
          <button
            type="button"
            onClick={() => setShowPromptPreview((v) => !v)}
            className="text-[12.5px] text-office-blue dark:text-dark-primary hover:underline"
          >
            {showPromptPreview
              ? t("marketplace.hidePromptPreview")
              : t("marketplace.showPromptPreview")}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadStarterZip}
              className="h-8 px-3.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:border-office-blue"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t("marketplace.downloadStarterBtn")}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              className="h-8 px-3.5 rounded-full bg-office-blue text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90"
            >
              {copiedPrompt ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>
                {copiedPrompt
                  ? t("marketplace.copiedPromptBtn")
                  : t("marketplace.copyPromptBtn")}
              </span>
            </button>
          </div>
        </div>

        {showPromptPreview && (
          <pre className="p-3.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[11.5px] leading-[18px] font-mono text-light-on-surface dark:text-dark-on-surface overflow-x-auto max-h-72 overflow-y-auto whitespace-pre-wrap selectable-text">
            {generatedPrompt}
          </pre>
        )}
      </section>

      {/* Section 2: Local Hot-Reload Dev Server */}
      <section className="p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col gap-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-light-surface-container dark:bg-dark-surface-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
              <Code2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                {t("marketplace.devCardTitle")}
              </h3>
              <p className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                {t("marketplace.devCardDesc")}
              </p>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container font-mono text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
            ESM Hot-Reload
          </span>
        </div>

        <form onSubmit={(e) => void handleLoadDev(e)} className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            value={devUrlInput}
            onChange={(e) => setDevUrlInput(e.target.value)}
            placeholder={t("marketplace.devUrlPlaceholder")}
            className="flex-1 h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
          />
          <button
            type="submit"
            disabled={loadingDev}
            className="h-9 px-4 rounded-lg bg-office-blue text-white text-[13px] font-medium whitespace-nowrap hover:opacity-90 disabled:opacity-50 shrink-0"
          >
            {loadingDev ? t("marketplace.loadingDev") : t("marketplace.loadDevBtn")}
          </button>
        </form>

        {devHistoryUrls.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("marketplace.recentDevUrls")}
            </span>
            {devHistoryUrls.map((url) => (
              <span
                key={url}
                className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-0.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[11px] text-light-on-surface dark:text-dark-on-surface"
              >
                <button
                  type="button"
                  onClick={() => setDevUrlInput(url)}
                  className="hover:text-office-blue dark:hover:text-dark-primary max-w-[220px] truncate"
                >
                  {url}
                </button>
                <button
                  type="button"
                  onClick={() => void removeDevHistoryUrl(url)}
                  className="opacity-60 hover:opacity-100"
                  aria-label={t("common.delete")}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {devPlugins.length > 0 && (
          <div className="flex flex-col gap-2 pt-2 border-t border-light-outline-variant dark:border-dark-outline-variant">
            <div className="text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("marketplace.loadedDevPlugins", { count: devPlugins.length })}
            </div>
            <div className="flex flex-col gap-1.5">
              {devPlugins.map((dp) => {
                const isReloading = reloadingId === dp.id;
                return (
                  <div
                    key={dp.id}
                    className="px-3 py-2 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectPlugin(dp.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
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
                        onClick={() => onReloadPlugin(dp)}
                        className="h-7 px-2.5 rounded-full border border-office-blue/50 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[12px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:opacity-90 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${isReloading ? "animate-spin" : ""}`}
                        />
                        <span>{t("marketplace.hotReloadBtn")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onUninstallPlugin(dp)}
                        className="h-7 px-2.5 rounded-full border border-light-error/40 text-light-error dark:text-dark-error text-[12px] inline-flex items-center gap-1 whitespace-nowrap hover:bg-light-error-container/40"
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
      </section>

      {/* Section 3: One-Click Pack & Publish + Preserved Manual Developer Guide */}
      <section className="p-5 rounded-xl border border-office-blue/30 dark:border-dark-primary/35 bg-light-surface dark:bg-dark-surface flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
              <Rocket className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.publishCardTitle")}
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium whitespace-nowrap">
                  {t("marketplace.publishCardBadge")}
                </span>
              </div>
              <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-1">
                {t("marketplace.publishCardDesc")}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenPublishModal}
            className="h-9 px-4 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity"
          >
            <Rocket className="w-3.5 h-3.5" />
            <span>{t("marketplace.publishStartBtn")}</span>
          </button>
        </div>

        {/* 3 Mini Visual Steps */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center gap-2.5">
            <span className="w-5 h-5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11px] font-semibold flex items-center justify-center shrink-0">
              1
            </span>
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                {t("marketplace.publishMiniStep1Title")}
              </div>
              <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                {t("marketplace.publishMiniStep1Sub")}
              </div>
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center gap-2.5">
            <span className="w-5 h-5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11px] font-semibold flex items-center justify-center shrink-0">
              2
            </span>
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                {t("marketplace.publishMiniStep2Title")}
              </div>
              <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                {t("marketplace.publishMiniStep2Sub")}
              </div>
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center gap-2.5">
            <span className="w-5 h-5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11px] font-semibold flex items-center justify-center shrink-0">
              3
            </span>
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                {t("marketplace.publishMiniStep3Title")}
              </div>
              <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                {t("marketplace.publishMiniStep3Sub")}
              </div>
            </div>
          </div>
        </div>

        {/* Preserved Manual CLI / PR Developer Guide */}
        <div className="pt-3.5 border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <GitPullRequest className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
              <span>{t("marketplace.publishManualGuideLabel")}</span>
            </div>
            <a
              href={OFFICIAL_REGISTRY_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[12px] text-office-blue dark:text-dark-primary inline-flex items-center gap-1 hover:underline shrink-0"
            >
              <span>universal-office-registry</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <ol className="list-decimal pl-5 space-y-1 text-[12px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <li>{t("marketplace.publishStep1")}</li>
            <li>{t("marketplace.publishStep2")}</li>
            <li>{t("marketplace.publishStep3")}</li>
          </ol>
        </div>
      </section>
    </div>
  );
}
