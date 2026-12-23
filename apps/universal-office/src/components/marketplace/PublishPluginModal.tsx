import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  GitPullRequest,
  Globe,
  KeyRound,
  Loader2,
  Package,
  Rocket,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { buildAiIconDesignPrompt } from "@/components/marketplace/aiPluginPromptBuilder";
import {
  PLUGIN_CATEGORIES,
  SKILL_CATEGORIES,
  THEME_CATEGORIES,
  normalizeCategory,
} from "@/components/marketplace/marketplaceConstants";
import { MarketplaceIcon } from "@/components/marketplace/PluginCard";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { useT } from "@/i18n";
import {
  isTauriRuntime,
  tauriBridge,
  type GithubTokenStatus,
  type PreparedPublishPackage,
  type PublishSubmitResult,
} from "@/services/tauriBridge";
import {
  extractErrorMessage,
  formatBytesCompact,
  usePluginStore,
} from "@/stores/pluginStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const HOST_PLUGIN_ID = "com.uoffice.host";
const PUBLISH_GATEWAY_KV_KEY = "marketplace.publish_gateway_url.v1";
// Default custom-domain Cloudflare Worker endpoint (no VPN, no GitHub login required):
const DEFAULT_PUBLISH_GATEWAY_URL = "https://market.universaloffice.cc/v1/submit";
const LEGACY_PUBLISH_GATEWAY_URLS = new Set([
  "https://market.moyanlin.cn/v1/submit",
]);

type PublishChannel = "gateway" | "github";

export interface PublishPluginModalProps {
  isActive?: boolean;
  open: boolean;
  onClose: () => void;
  initialPrepared?: PreparedPublishPackage | null;
}

export function PublishPluginModal({
  isActive = true,
  open,
  onClose,
  initialPrepared = null,
}: PublishPluginModalProps) {
  const { t, locale } = useT();
  const isEn = locale === "en-US";
  const addToast = useWorkspaceStore((s) => s.addToast);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [preparing, setPreparing] = useState(false);
  const [prepared, setPrepared] = useState<PreparedPublishPackage | null>(null);
  const [showTechDetails, setShowTechDetails] = useState(false);

  // Step 2: Listing form
  const [name, setName] = useState("");
  const [authorName, setAuthorName] = useState("");
  const [tagline, setTagline] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<string>("效率工具");
  const [tagsInput, setTagsInput] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [changelog, setChangelog] = useState("");

  // Step 3: Dual-channel config
  const [channel, setChannel] = useState<PublishChannel>("gateway");
  const [gatewayUrl, setGatewayUrl] = useState(DEFAULT_PUBLISH_GATEWAY_URL);
  const [showGatewayEditor, setShowGatewayEditor] = useState(false);
  const [githubStatus, setGithubStatus] = useState<GithubTokenStatus>({
    hasToken: false,
  });
  const [githubTokenInput, setGithubTokenInput] = useState("");
  const [verifyingToken, setVerifyingToken] = useState(false);
  const [showTokenHelp, setShowTokenHelp] = useState(false);

  // Publishing progress & result
  const [nonTestConfirmed, setNonTestConfirmed] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishPhase, setPublishPhase] = useState(0);
  const [submitResult, setSubmitResult] = useState<PublishSubmitResult | null>(null);
  const [copiedIconPrompt, setCopiedIconPrompt] = useState(false);
  const copiedIconTimerRef = useRef<number | null>(null);

  const hydrateFormFromPrepared = (pkg: PreparedPublishPackage) => {
    const isSkill = pkg.kind === "skill";
    const isTheme = pkg.kind === "theme";
    const categoryPool: readonly string[] = isSkill
      ? SKILL_CATEGORIES
      : isTheme
      ? THEME_CATEGORIES
      : PLUGIN_CATEGORIES;
    const normalizedCat = normalizeCategory(pkg.category, pkg.kind);
    const resolvedCategory = categoryPool.includes(normalizedCat)
      ? normalizedCat
      : categoryPool[0];
    const desc = pkg.description?.trim() || "";

    setPrepared(pkg);
    setName(pkg.name || pkg.pluginId);
    setAuthorName(pkg.authorName || "");
    setDescription(desc);
    setTagline(desc.length > 60 ? `${desc.slice(0, 58)}...` : desc);
    setCategory(resolvedCategory);
    setTagsInput(
      [
        resolvedCategory,
        isSkill ? "AI Skill" : isTheme ? "Theme" : pkg.hasAiTools ? "AI 工具" : "",
      ]
        .filter(Boolean)
        .join(", ")
    );
    setChangelog(`v${pkg.version} ${isEn ? "release" : "发布"}`);
    setShowTechDetails(false);
    setNonTestConfirmed(false);
  };

  const resetAllState = () => {
    setStep(1);
    setPreparing(false);
    setPrepared(null);
    setShowTechDetails(false);
    setName("");
    setAuthorName("");
    setTagline("");
    setDescription("");
    setCategory("效率工具");
    setTagsInput("");
    setRepoUrl("");
    setChangelog("");
    setChannel("gateway");
    setShowGatewayEditor(false);
    setGithubTokenInput("");
    setVerifyingToken(false);
    setShowTokenHelp(false);
    setNonTestConfirmed(false);
    setPublishing(false);
    setPublishPhase(0);
    setSubmitResult(null);
    setCopiedIconPrompt(false);
    if (copiedIconTimerRef.current !== null) {
      window.clearTimeout(copiedIconTimerRef.current);
      copiedIconTimerRef.current = null;
    }
  };

  // Hydrate pre-built package on open and clear all sensitive/form state on close
  useEffect(() => {
    if (!open) {
      resetAllState();
      return;
    }
    if (initialPrepared) {
      setRepoUrl("");
      setChannel("gateway");
      setShowGatewayEditor(false);
      setGithubTokenInput("");
      setShowTokenHelp(false);
      setSubmitResult(null);
      setPublishPhase(0);
      hydrateFormFromPrepared(initialPrepared);
      setStep(initialPrepared.ready ? 2 : 1);
    } else if (step === 4) {
      resetAllState();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPrepared]);

  // Load saved gateway URL & GitHub token status on open
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    void (async () => {
      try {
        const savedGw = await tauriBridge.storageKvGet<string>(
          HOST_PLUGIN_ID,
          PUBLISH_GATEWAY_KV_KEY
        );
        if (!cancelled && typeof savedGw === "string" && savedGw.trim()) {
          const trimmedGw = savedGw.trim();
          setGatewayUrl(
            LEGACY_PUBLISH_GATEWAY_URLS.has(trimmedGw)
              ? DEFAULT_PUBLISH_GATEWAY_URL
              : trimmedGw
          );
        }
      } catch {
        // ignore
      }

      try {
        const status = await tauriBridge.pluginPublishGithubTokenStatus(false);
        if (!cancelled) {
          setGithubStatus(status);
        }
      } catch {
        // ignore
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open]);

  // Clean up pending copy-feedback timer on unmount
  useEffect(() => {
    return () => {
      if (copiedIconTimerRef.current !== null) {
        window.clearTimeout(copiedIconTimerRef.current);
        copiedIconTimerRef.current = null;
      }
    };
  }, []);

  // Close on Escape when not actively publishing; block Escape passthrough while publishing
  useEffect(() => {
    if (!isActive || !open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[data-shortcut-recording="true"]')) return;
      const ws = useWorkspaceStore.getState();
      if (ws.commandPaletteOpen || ws.confirmDialog !== null) return;
      e.preventDefault();
      e.stopPropagation();
      if (!publishing) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, open, publishing, onClose]);

  const parsedTags = useMemo(
    () =>
      tagsInput
        .split(/[,，、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 6),
    [tagsInput]
  );

  const isSkillPackage = prepared?.kind === "skill";
  const isThemePackage = prepared?.kind === "theme";
  const activeCategories = isSkillPackage
    ? SKILL_CATEGORIES
    : isThemePackage
    ? THEME_CATEGORIES
    : PLUGIN_CATEGORIES;

  const preparedThemeSwatches = useMemo(() => {
    const manifestThemes = (
      prepared?.manifest as {
        contributes?: { themes?: Array<{ previewSwatches?: unknown }> };
      } | null
    )?.contributes?.themes;
    const raw = Array.isArray(manifestThemes)
      ? manifestThemes[0]?.previewSwatches
      : undefined;
    return Array.isArray(raw)
      ? raw.filter((v): v is string => typeof v === "string")
      : undefined;
  }, [prepared]);

  const missingCustomIcon = Boolean(
    prepared && !prepared.iconAssetRelPath && !prepared.iconDataUrl
  );
  const trimmedTagline = tagline.trim();
  const taglineNeedsPolish = !trimmedTagline || trimmedTagline.length > 32;
  const changelogMissing = !changelog.trim();
  const hasVisualSuggestions =
    missingCustomIcon || taglineNeedsPolish || changelogMissing;

  const handleCopyPublishIconPrompt = async () => {
    if (!prepared) return;
    const promptText = buildAiIconDesignPrompt({
      name: name.trim() || prepared.name,
      description:
        description.trim() || trimmedTagline || prepared.description || "",
      kind: prepared.kind ?? "plugin",
      locale,
    });
    try {
      await navigator.clipboard.writeText(promptText);
      setCopiedIconPrompt(true);
      if (copiedIconTimerRef.current !== null) {
        window.clearTimeout(copiedIconTimerRef.current);
      }
      copiedIconTimerRef.current = window.setTimeout(() => {
        setCopiedIconPrompt(false);
        copiedIconTimerRef.current = null;
      }, 1800);
      addToast(
        isEn
          ? "AI icon design prompt copied! Paste it into any AI to create assets/icon.svg."
          : "已复制 AI 图标设计提示词，可贴给任意 AI 生成 48×48 assets/icon.svg",
        "success"
      );
    } catch {
      addToast(
        isEn ? "Failed to copy prompt." : "复制提示词失败，请重试",
        "error"
      );
    }
  };

  if (!open) return null;

  const handlePickSource = async (isDir: boolean) => {
    if (!isTauriRuntime()) {
      addToast(t("marketplace.publishDesktopOnly"), "warning");
      return;
    }
    try {
      const picked = isDir
        ? await tauriBridge.pluginPickDir()
        : await tauriBridge.pluginPickUopFile();
      if (!picked) return;

      setPreparing(true);
      const pkg = await tauriBridge.pluginPublishPrepare(picked, isDir);
      hydrateFormFromPrepared(pkg);
      if (pkg.ready) {
        addToast(
          t("marketplace.publishPreparedToast", {
            name: pkg.name,
            version: pkg.version,
          }),
          "success"
        );
      } else {
        addToast(t("marketplace.publishCheckFailedToast"), "warning");
      }
    } catch (err) {
      addToast(
        t("marketplace.publishPrepareFailedToast", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setPreparing(false);
    }
  };

  const handleExportUop = async () => {
    if (!prepared) return;
    try {
      const saved = await tauriBridge.pluginPublishExportUop(prepared.stagingId);
      if (saved) {
        addToast(t("marketplace.publishExportedToast", { path: saved }), "success");
      }
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const handleSaveGatewayUrl = async (nextUrl: string) => {
    setGatewayUrl(nextUrl);
    try {
      await tauriBridge.storageKvSet(
        HOST_PLUGIN_ID,
        PUBLISH_GATEWAY_KV_KEY,
        nextUrl.trim()
      );
    } catch {
      // ignore
    }
  };

  const handleVerifyAndSaveGithubToken = async () => {
    const trimmed = githubTokenInput.trim();
    if (!trimmed) {
      addToast(t("marketplace.publishTokenEmptyToast"), "warning");
      return;
    }
    try {
      setVerifyingToken(true);
      const status = await tauriBridge.pluginPublishSetGithubToken(trimmed);
      setGithubStatus(status);
      setGithubTokenInput("");
      addToast(
        t("marketplace.publishTokenSavedToast", {
          login: status.login ?? "GitHub",
        }),
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setVerifyingToken(false);
    }
  };

  const handleClearGithubToken = async () => {
    try {
      setVerifyingToken(true);
      const status = await tauriBridge.pluginPublishSetGithubToken("");
      setGithubStatus(status);
      addToast(t("marketplace.publishTokenClearedToast"), "info");
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setVerifyingToken(false);
    }
  };

  const handleSubmit = async () => {
    if (!prepared || !prepared.ready || !nonTestConfirmed) return;
    const finalDesc = description.trim() || tagline.trim();
    const finalTagline =
      tagline.trim() ||
      (finalDesc.length > 60 ? `${finalDesc.slice(0, 58)}...` : finalDesc);
    if (!name.trim() || !finalDesc) {
      addToast(t("marketplace.publishFieldsRequiredToast"), "warning");
      setStep(2);
      return;
    }

    if (channel === "gateway" && !gatewayUrl.trim()) {
      setShowGatewayEditor(true);
      addToast(t("marketplace.publishGatewayRequiredToast"), "warning");
      return;
    }

    if (channel === "github" && !githubStatus.hasToken) {
      addToast(t("marketplace.publishGithubTokenRequiredToast"), "warning");
      return;
    }

    setPublishing(true);
    setPublishPhase(0);
    const totalPhases = channel === "gateway" ? 3 : 4;
    const timer = window.setInterval(() => {
      setPublishPhase((prev) => (prev < totalPhases - 1 ? prev + 1 : prev));
    }, 1100);

    try {
      const meta = {
        stagingId: prepared.stagingId,
        name: name.trim(),
        tagline: finalTagline,
        description: finalDesc,
        category,
        tags: parsedTags,
        changelog: changelog.trim(),
        authorName: authorName.trim() || "Community Developer",
        authorUrl: prepared.authorUrl || undefined,
        authorGithub: githubStatus.login || undefined,
        repoUrl: repoUrl.trim() || undefined,
        license: "MIT",
      };

      const res =
        channel === "gateway"
          ? await tauriBridge.pluginPublishViaGateway(gatewayUrl.trim(), meta)
          : await tauriBridge.pluginPublishViaGithub(meta);

      setPublishPhase(totalPhases);
      setSubmitResult(res);
      setStep(4);
      void usePluginStore.getState().refreshManagedPlugins();
      if (channel === "gateway") {
        void usePluginStore.getState().fetchSubmissionStatuses();
      }
      addToast(t("marketplace.publishSuccessToast"), "success");
    } catch (err) {
      addToast(
        t("marketplace.publishFailedToast", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      window.clearInterval(timer);
      setPublishing(false);
    }
  };

  const handleReset = () => {
    resetAllState();
  };

  const gatewayPhases = [
    t("marketplace.publishPhasePack"),
    t("marketplace.publishPhaseUploadGateway"),
    t("marketplace.publishPhaseCreatePr"),
  ];
  const githubPhases = [
    t("marketplace.publishPhaseFork"),
    t("marketplace.publishPhaseUploadGithub"),
    t("marketplace.publishPhaseWriteMeta"),
    t("marketplace.publishPhaseCreatePr"),
  ];
  const activePhases = channel === "gateway" ? gatewayPhases : githubPhases;

  return (
    <div
      onClick={() => {
        if (!publishing) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ backgroundColor: "var(--uo-bg-surface)" }}
        className="w-full max-w-[820px] max-h-[88vh] rounded-2xl border border-light-outline-variant dark:border-dark-outline-variant shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
              <Rocket className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                {t("marketplace.publishModalTitle")}
              </h2>
              <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                {t("marketplace.publishModalSubtitle")}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={publishing}
            onClick={onClose}
            aria-label={t("common.close")}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-40 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3-Step Stepper */}
        {step < 4 && (
          <div className="px-5 py-3 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center gap-3 overflow-x-auto shrink-0">
            {(
              [
                { num: 1 as const, label: t("marketplace.publishWizardStep1") },
                { num: 2 as const, label: t("marketplace.publishWizardStep2") },
                { num: 3 as const, label: t("marketplace.publishWizardStep3") },
              ]
            ).map((item, idx) => {
              const done = step > item.num;
              const active = step === item.num;
              const canJump =
                !publishing &&
                (item.num === 1 || (prepared && prepared.ready));
              return (
                <div key={item.num} className="flex items-center gap-3 flex-1 min-w-fit">
                  <button
                    type="button"
                    disabled={!canJump}
                    onClick={() => canJump && setStep(item.num)}
                    className="flex items-center gap-2 shrink-0 disabled:cursor-default"
                  >
                    <span
                      className={`w-6 h-6 rounded-full text-[12px] font-semibold flex items-center justify-center transition-colors ${
                        done
                          ? "bg-light-success dark:bg-dark-success text-white dark:text-black"
                          : active
                            ? "bg-office-blue text-white"
                            : "bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      }`}
                    >
                      {done ? <Check className="w-3.5 h-3.5" /> : item.num}
                    </span>
                    <span
                      className={`text-[12.5px] whitespace-nowrap ${
                        active || done
                          ? "font-semibold text-light-on-surface dark:text-dark-on-surface"
                          : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      }`}
                    >
                      {item.label}
                    </span>
                  </button>
                  {idx < 2 && (
                    <div
                      className={`h-px flex-1 min-w-[16px] ${
                        done
                          ? "bg-light-success dark:bg-dark-success"
                          : "bg-light-outline-variant dark:bg-dark-outline-variant"
                      }`}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {step === 1 && (
            <div className="p-5 flex flex-col gap-4">
              {/* Two Source Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={preparing}
                  onClick={() => void handlePickSource(true)}
                  className={`p-4 rounded-xl border text-left transition-all flex items-start gap-3 disabled:opacity-60 ${
                    prepared?.sourceKind === "dir"
                      ? "bg-light-secondary-container/60 dark:bg-dark-secondary-container/60 border-office-blue dark:border-dark-primary"
                      : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant hover:border-office-blue"
                  }`}
                >
                  <div className="w-9 h-9 rounded-lg bg-light-surface dark:bg-dark-surface-container border border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                    {preparing ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FolderOpen className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                        {t("marketplace.publishPickDirTitle")}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-office-blue text-white text-[10px] font-medium">
                        {t("marketplace.publishBeginnerBadge")}
                      </span>
                    </div>
                    <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-1 leading-[18px]">
                      {t("marketplace.publishPickDirDesc")}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={preparing}
                  onClick={() => void handlePickSource(false)}
                  className={`p-4 rounded-xl border text-left transition-all flex items-start gap-3 disabled:opacity-60 ${
                    prepared?.sourceKind === "uop"
                      ? "bg-light-secondary-container/60 dark:bg-dark-secondary-container/60 border-office-blue dark:border-dark-primary"
                      : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant hover:border-office-blue"
                  }`}
                >
                  <div className="w-9 h-9 rounded-lg bg-light-surface dark:bg-dark-surface-container border border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                    <Package className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.publishPickUopTitle")}
                    </div>
                    <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-1 leading-[18px]">
                      {t("marketplace.publishPickUopDesc")}
                    </p>
                  </div>
                </button>
              </div>

              {/* Preflight Report */}
              {prepared ? (
                <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant overflow-hidden">
                  <div className="px-4 py-3 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center text-office-blue dark:text-dark-primary shrink-0">
                        <PluginIcon
                          name={prepared.icon}
                          iconUrl={prepared.iconDataUrl ?? undefined}
                          className="w-5 h-5"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                            {prepared.name}
                          </span>
                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            v{prepared.version}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium whitespace-nowrap ${
                              isSkillPackage
                                ? "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25"
                                : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border border-light-outline-variant dark:border-dark-outline-variant"
                            }`}
                          >
                            {isSkillPackage
                              ? isEn
                                ? "Pure AI Skill · No-code"
                                : "纯 AI 技能 · 免代码"
                              : isThemePackage
                              ? isEn
                                ? "Theme Pack · No-code"
                                : "外观主题 · 免代码"
                              : isEn
                                ? "App"
                                : "应用"}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate max-w-[380px]">
                          {prepared.sourcePath}
                        </div>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-medium whitespace-nowrap ${
                        prepared.ready
                          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                          : "bg-light-error-container/50 text-light-error dark:text-dark-error border border-light-error/30"
                      }`}
                    >
                      {prepared.ready ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {prepared.ready
                          ? t("marketplace.publishPreflightPass")
                          : t("marketplace.publishPreflightFail")}
                      </span>
                    </span>
                  </div>

                  <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12.5px]">
                    {prepared.checks.map((chk) => (
                      <div key={chk.id} className="flex items-start gap-2">
                        {chk.status === "pass" ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        ) : chk.status === "warn" ? (
                          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 text-light-error dark:text-dark-error shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-light-on-surface dark:text-dark-on-surface">
                            {chk.label}
                          </div>
                          <div className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant break-words">
                            {chk.detail}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="px-4 py-2.5 border-t border-light-outline-variant/70 dark:border-dark-outline-variant/70 bg-light-surface-container-low dark:bg-dark-surface-container-low flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                    <button
                      type="button"
                      onClick={() => setShowTechDetails((v) => !v)}
                      className="text-office-blue dark:text-dark-primary hover:underline"
                    >
                      {showTechDetails
                        ? t("marketplace.publishHideTech")
                        : t("marketplace.publishShowTech")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportUop()}
                      className="inline-flex items-center gap-1 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t("marketplace.publishSaveLocalUop")}</span>
                    </button>
                  </div>

                  {showTechDetails && (
                    <div className="px-4 py-2.5 border-t border-light-outline-variant/70 dark:border-dark-outline-variant/70 font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant space-y-1 selectable-text">
                      <div>
                        {prepared.fileName} ({formatBytesCompact(prepared.sizeBytes)})
                      </div>
                      <div className="break-all">SHA-256: {prepared.sha256}</div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-8 rounded-xl border border-dashed border-light-outline-variant dark:border-dark-outline-variant text-center text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("marketplace.publishPickHint")}
                </div>
              )}
            </div>
          )}

          {step === 2 && prepared && (
            <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left Form */}
              <div className="lg:col-span-7 flex flex-col gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.publishFieldName")}
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.publishFieldAuthor")}
                    </label>
                    <input
                      type="text"
                      value={authorName}
                      onChange={(e) => setAuthorName(e.target.value)}
                      placeholder={t("marketplace.publishFieldAuthorPlaceholder")}
                      className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                    {isEn
                      ? "Functional Description (shown on marketplace card)"
                      : "功能简介（显示在市场卡片上）"}
                  </label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={t("marketplace.publishFieldTaglinePlaceholder")}
                    className="p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] leading-[19px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue resize-y"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.publishFieldTagline")}
                    <span className="ml-1 text-[11px] opacity-75">
                      ({isEn ? "optional subtitle" : "可选副标题"})
                    </span>
                  </label>
                  <input
                    type="text"
                    value={tagline}
                    onChange={(e) => setTagline(e.target.value)}
                    placeholder={
                      isEn
                        ? "Auto-derived from description if left empty"
                        : "留空时自动取功能简介首句"
                    }
                    className="h-8 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.publishFieldCategory")}
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {activeCategories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategory(cat)}
                        className={`h-7 px-3 rounded-full border text-[12px] transition-colors ${
                          category === cat
                            ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary font-medium"
                            : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.publishFieldTags")}
                    </label>
                    <input
                      type="text"
                      value={tagsInput}
                      onChange={(e) => setTagsInput(e.target.value)}
                      placeholder="效率, AI, 自动化"
                      className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.publishFieldRepo")}
                    </label>
                    <input
                      type="url"
                      value={repoUrl}
                      onChange={(e) => setRepoUrl(e.target.value)}
                      placeholder="https://github.com/..."
                      className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.publishFieldChangelog", { version: prepared.version })}
                  </label>
                  <textarea
                    rows={2}
                    value={changelog}
                    onChange={(e) => setChangelog(e.target.value)}
                    className="p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] leading-[18px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue resize-none"
                  />
                </div>
              </div>

              {/* Right Live Kettu Frameless Marketplace Row Preview & Visual Polish Hints */}
              <div className="lg:col-span-5 flex flex-col justify-between gap-3">
                <div className="flex flex-col gap-3">
                  <div className="p-4 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <span className="font-medium">
                        {isEn
                          ? "Marketplace Row Live Preview"
                          : "扩展市场列表行实时预览"}
                      </span>
                      <span className="truncate">
                        {t("marketplace.publishLivePreviewHint")}
                      </span>
                    </div>

                    {/* Kettu Frameless Two-Column List Row Preview */}
                    <article className="px-3.5 py-3 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant/65 dark:border-dark-outline-variant/65 flex items-center gap-3">
                      {!isThemePackage && prepared.iconDataUrl ? (
                        <div className="w-12 h-12 rounded-[13px] overflow-hidden shrink-0 flex items-center justify-center bg-light-surface-container-low/90 dark:bg-dark-surface-container-low/90 border border-light-outline-variant/65 dark:border-dark-outline-variant/65 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                          <img
                            src={prepared.iconDataUrl}
                            alt=""
                            draggable={false}
                            className="w-full h-full object-contain"
                          />
                        </div>
                      ) : (
                        <MarketplaceIcon
                          plugin={{
                            id: prepared.pluginId,
                            icon: prepared.iconDataUrl ?? prepared.icon,
                            iconUrl: prepared.iconDataUrl ?? undefined,
                            kind: prepared.kind ?? "plugin",
                            previewSwatches: preparedThemeSwatches,
                          }}
                          size="md"
                        />
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[14px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                            {name.trim() || prepared.name}
                          </span>
                          <span className="font-mono text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                            v{prepared.version}
                          </span>
                        </div>
                        <p className="text-[12.5px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5">
                          {trimmedTagline ||
                            description.trim() ||
                            t("marketplace.publishFieldTaglinePlaceholder")}
                        </p>
                        <div className="text-[11px] text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80 truncate mt-1">
                          @{authorName.trim() || t("marketplace.trustCommunity")} ·{" "}
                          {category} ·{" "}
                          {isSkillPackage
                            ? isEn
                              ? "AI Skill"
                              : "AI 技能"
                            : isThemePackage
                            ? isEn
                              ? "Theme"
                              : "外观主题"
                            : isEn
                            ? "App"
                            : "应用"}
                        </div>
                      </div>

                      <span className="h-7 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-center shrink-0 whitespace-nowrap select-none">
                        {isSkillPackage
                          ? t("marketplace.skillAddBtn")
                          : isThemePackage
                          ? t("marketplace.themeInstallBtn")
                          : t("marketplace.installBtn")}
                      </span>
                    </article>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant px-0.5">
                      <span className="truncate font-mono">
                        {prepared.pluginId}
                      </span>
                      <span className="font-mono shrink-0">
                        {formatBytesCompact(prepared.sizeBytes)}
                      </span>
                    </div>
                  </div>

                  {/* Non-blocking Listing Visual Suggestions */}
                  <div
                    className={`p-3 rounded-xl border text-[12px] flex flex-col gap-2 ${
                      hasVisualSuggestions
                        ? "border-amber-500/30 bg-amber-500/[0.06] dark:bg-amber-400/[0.08]"
                        : "border-emerald-500/25 bg-emerald-500/[0.06] dark:bg-emerald-400/[0.08]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-medium text-light-on-surface dark:text-dark-on-surface">
                        {hasVisualSuggestions ? (
                          <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        )}
                        <span>
                          {isEn ? "Listing Appearance Tips" : "上架外观建议"}
                        </span>
                      </div>
                      <span className="text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {hasVisualSuggestions
                          ? isEn
                            ? "Optional · non-blocking"
                            : "温和提醒 · 不阻断提交"
                          : isEn
                          ? "Looking great"
                          : "已就绪"}
                      </span>
                    </div>

                    {!hasVisualSuggestions ? (
                      <p className="text-[11.5px] leading-[17px] text-emerald-800 dark:text-emerald-300">
                        {isEn
                          ? "Custom icon, concise one-line tagline, and release notes are all ready for the marketplace."
                          : "专属图标、精炼一句话简介与版本说明均已完备，在市场列表中展示清晰美观。"}
                      </p>
                    ) : (
                      <ul className="space-y-2 text-[11.5px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {missingCustomIcon && (
                          <li className="flex flex-col gap-1.5">
                            <div className="flex items-start gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                              <span>
                                {isEn
                                  ? "No exclusive icon bundled yet. Consider designing a 48×48 assets/icon.svg with AI to improve visual recognition."
                                  : "当前未附带专属图标，建议用 AI 设计一枚 48×48 的 assets/icon.svg 提升市场辨识度。"}
                              </span>
                            </div>
                            <div className="pl-5">
                              <button
                                type="button"
                                onClick={() => void handleCopyPublishIconPrompt()}
                                className="h-7 px-2.5 rounded-lg border border-amber-500/35 bg-light-surface dark:bg-dark-surface text-[11.5px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                              >
                                {copiedIconPrompt ? (
                                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                ) : (
                                  <Copy className="w-3 h-3 shrink-0" />
                                )}
                                <span>
                                  {isEn
                                    ? "Copy AI Icon Design Prompt"
                                    : "复制 AI 图标设计提示词"}
                                </span>
                              </button>
                            </div>
                          </li>
                        )}
                        {taglineNeedsPolish && (
                          <li className="flex items-start gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                            <span>
                              {isEn
                                ? "Recommended: write a crisp 10–24 character one-line tagline for the two-column marketplace list."
                                : "建议填写 10–24 字的一句话简介，在市场双列列表里展示最清晰。"}
                            </span>
                          </li>
                        )}
                        {changelogMissing && (
                          <li className="flex items-start gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                            <span>
                              {isEn
                                ? "Recommended: add brief release notes so the detail page looks complete."
                                : "建议补充本次版本说明，详情页展示更完整。"}
                            </span>
                          </li>
                        )}
                      </ul>
                    )}
                  </div>
                </div>

                <div className="p-3 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0 mt-0.5" />
                  <span>{t("marketplace.publishReviewNote")}</span>
                </div>
              </div>
            </div>
          )}

          {step === 3 && prepared && (
            <div className="p-5 flex flex-col gap-4">
              {/* Dual Channel Selector */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <button
                  type="button"
                  disabled={publishing}
                  onClick={() => setChannel("gateway")}
                  className={`p-4 rounded-xl border-2 text-left transition-all flex flex-col gap-2.5 ${
                    channel === "gateway"
                      ? "bg-light-secondary-container/60 dark:bg-dark-secondary-container/60 border-office-blue dark:border-dark-primary"
                      : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant hover:border-office-blue/60"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 w-full">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                        <Globe className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                          {t("marketplace.publishChannelGatewayTitle")}
                        </div>
                        <div className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {t("marketplace.publishChannelGatewaySub")}
                        </div>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-medium whitespace-nowrap shrink-0">
                      {t("marketplace.publishBeginnerBadge")}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span className="px-2 py-0.5 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant/70 dark:border-dark-outline-variant/70">
                      {t("marketplace.publishTagNoVpn")}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant/70 dark:border-dark-outline-variant/70">
                      {t("marketplace.publishTagNoGithub")}
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={publishing}
                  onClick={() => setChannel("github")}
                  className={`p-4 rounded-xl border-2 text-left transition-all flex flex-col gap-2.5 ${
                    channel === "github"
                      ? "bg-light-secondary-container/60 dark:bg-dark-secondary-container/60 border-office-blue dark:border-dark-primary"
                      : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant hover:border-office-blue/60"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 w-full">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                        <GitPullRequest className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                          {t("marketplace.publishChannelGithubTitle")}
                        </div>
                        <div className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {t("marketplace.publishChannelGithubSub")}
                        </div>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant text-[10.5px] font-medium whitespace-nowrap shrink-0">
                      {t("marketplace.publishDevBadge")}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span className="px-2 py-0.5 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant/70 dark:border-dark-outline-variant/70">
                      {t("marketplace.publishTagAutoFork")}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant/70 dark:border-dark-outline-variant/70">
                      {t("marketplace.publishTagZeroServer")}
                    </span>
                  </div>
                </button>
              </div>

              {/* Channel Detail Config */}
              {channel === "gateway" ? (
                <div className="p-4 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[12.5px]">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          gatewayUrl.trim() ? "bg-emerald-500" : "bg-amber-500"
                        }`}
                      />
                      <span className="font-medium text-light-on-surface dark:text-dark-on-surface">
                        {gatewayUrl.trim()
                          ? t("marketplace.publishGatewayReady")
                          : t("marketplace.publishGatewayNotConfigured")}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowGatewayEditor((v) => !v)}
                      className="text-[12px] text-office-blue dark:text-dark-primary hover:underline"
                    >
                      {showGatewayEditor || !gatewayUrl.trim()
                        ? t("marketplace.publishHideGatewayInput")
                        : t("marketplace.publishEditGatewayInput")}
                    </button>
                  </div>

                  {(showGatewayEditor || !gatewayUrl.trim()) && (
                    <div className="flex flex-col gap-1.5 pt-2 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                      <label className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {t("marketplace.publishGatewayUrlLabel")}
                      </label>
                      <input
                        type="url"
                        value={gatewayUrl}
                        onChange={(e) => void handleSaveGatewayUrl(e.target.value)}
                        placeholder="https://market.your-domain.com/v1/submit"
                        className="h-9 px-3 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                      />
                      {!gatewayUrl.trim() && (
                        <p className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {t("marketplace.publishGatewaySetupHint")}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                      <KeyRound className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary" />
                      <span>{t("marketplace.publishGithubTokenLabel")}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowTokenHelp((v) => !v)}
                      className="text-[12px] text-office-blue dark:text-dark-primary hover:underline"
                    >
                      {showTokenHelp
                        ? t("marketplace.publishHideTokenHelp")
                        : t("marketplace.publishShowTokenHelp")}
                    </button>
                  </div>

                  {githubStatus.hasToken ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant">
                      <div className="flex items-center gap-2 text-[12.5px]">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="text-light-on-surface dark:text-dark-on-surface">
                          {githubStatus.login
                            ? t("marketplace.publishGithubConnectedAs", {
                                login: githubStatus.login,
                              })
                            : t("marketplace.publishGithubTokenStored")}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={verifyingToken || publishing}
                        onClick={() => void handleClearGithubToken()}
                        className="text-[12px] text-light-error dark:text-dark-error hover:underline disabled:opacity-50"
                      >
                        {t("marketplace.publishClearTokenBtn")}
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="password"
                        value={githubTokenInput}
                        onChange={(e) => setGithubTokenInput(e.target.value)}
                        placeholder="ghp_... / github_pat_..."
                        className="flex-1 h-9 px-3 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                      />
                      <button
                        type="button"
                        disabled={verifyingToken}
                        onClick={() => void handleVerifyAndSaveGithubToken()}
                        className="h-9 px-3.5 rounded-lg bg-office-blue text-white text-[12.5px] font-medium whitespace-nowrap hover:opacity-90 disabled:opacity-50 shrink-0"
                      >
                        {verifyingToken
                          ? t("marketplace.publishVerifyingToken")
                          : t("marketplace.publishSaveTokenBtn")}
                      </button>
                    </div>
                  )}

                  {showTokenHelp && (
                    <div className="p-3 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-[12px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant space-y-1">
                      <div>1. {t("marketplace.publishTokenHelp1")}</div>
                      <div>2. {t("marketplace.publishTokenHelp2")}</div>
                      <div>3. {t("marketplace.publishTokenHelp3")}</div>
                    </div>
                  )}
                </div>
              )}

              {/* Live Publish Progress */}
              {publishing && (
                <div className="p-4 rounded-xl border border-office-blue/35 bg-light-secondary-container/40 dark:bg-dark-secondary-container/40 flex flex-col gap-2">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-office-blue dark:text-dark-primary">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t("marketplace.publishSubmittingTitle")}</span>
                  </div>
                  <div className="flex flex-col gap-1.5 pt-1">
                    {activePhases.map((label, idx) => {
                      const done = publishPhase > idx;
                      const current = publishPhase === idx;
                      return (
                        <div key={label} className="flex items-center gap-2 text-[12.5px]">
                          {done ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          ) : current ? (
                            <Loader2 className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary animate-spin shrink-0" />
                          ) : (
                            <span className="w-1.5 h-1.5 ml-1 mr-1 rounded-full bg-light-outline dark:bg-dark-outline shrink-0" />
                          )}
                          <span
                            className={
                              done || current
                                ? "text-light-on-surface dark:text-dark-on-surface"
                                : "text-light-outline dark:text-dark-outline"
                            }
                          >
                            {label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 4 && submitResult && (
            <div className="p-7 text-center max-w-lg mx-auto flex flex-col items-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h3 className="text-[17px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.publishDoneTitle")}
                </h3>
                <p className="text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {submitResult.message}
                </p>
              </div>

              <div className="w-full p-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-left space-y-2 text-[12.5px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.publishDonePlugin")}
                  </span>
                  <span className="font-mono font-medium text-light-on-surface dark:text-dark-on-surface">
                    {submitResult.pluginId} · v{submitResult.version}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.publishDoneSubmission")}
                  </span>
                  {submitResult.prUrl ? (
                    <a
                      href={submitResult.prUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono font-medium text-office-blue dark:text-dark-primary inline-flex items-center gap-1 hover:underline"
                    >
                      <span>{submitResult.submissionId}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    <span className="font-mono font-medium text-light-on-surface dark:text-dark-on-surface">
                      {submitResult.submissionId}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    SHA-256
                  </span>
                  <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {submitResult.sha256.slice(0, 12)}...{submitResult.sha256.slice(-8)}
                  </span>
                </div>
              </div>

              {submitResult.manageTokenSaved && (
                <div className="w-full p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[12px] leading-[18px] flex items-start gap-2 text-left">
                  <KeyRound className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{t("marketplace.manageTokenSavedHint")}</span>
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleReset}
                  className="h-9 px-4 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant text-[13px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue"
                >
                  {t("marketplace.publishAnotherBtn")}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-5 rounded-lg bg-office-blue text-white text-[13px] font-medium hover:opacity-90"
                >
                  {t("marketplace.publishDoneCloseBtn")}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {step < 4 && (
          <div className="px-5 py-3.5 border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-3 shrink-0">
            {step === 3 && (
              <label className="flex items-start gap-2 text-[12px] leading-[18px] text-light-on-surface dark:text-dark-on-surface cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={nonTestConfirmed}
                  disabled={publishing}
                  onChange={(e) => setNonTestConfirmed(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded accent-office-blue shrink-0 cursor-pointer"
                />
                <span>{t("marketplace.gov.nonTestConfirm")}</span>
              </label>
            )}
            <div className="flex items-center justify-between gap-3">
            <div>
              {step > 1 ? (
                <button
                  type="button"
                  disabled={publishing}
                  onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3) : s))}
                  className="h-9 px-4 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant text-[13px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface disabled:opacity-40"
                >
                  {t("marketplace.publishPrevStep")}
                </button>
              ) : (
                <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant hidden sm:inline">
                  {t("marketplace.publishFooterHint")}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {step === 1 && (
                <button
                  type="button"
                  disabled={!prepared || !prepared.ready}
                  onClick={() => setStep(2)}
                  className="h-9 px-5 rounded-lg bg-office-blue text-white text-[13px] font-medium hover:opacity-90 disabled:opacity-45"
                >
                  {t("marketplace.publishNextToListing")}
                </button>
              )}
              {step === 2 && (
                <button
                  type="button"
                  onClick={() => {
                    if (!name.trim() || !(description.trim() || tagline.trim())) {
                      addToast(t("marketplace.publishFieldsRequiredToast"), "warning");
                      return;
                    }
                    setStep(3);
                  }}
                  className="h-9 px-5 rounded-lg bg-office-blue text-white text-[13px] font-medium hover:opacity-90"
                >
                  {t("marketplace.publishNextToChannel")}
                </button>
              )}
              {step === 3 && (
                <button
                  type="button"
                  disabled={publishing || !nonTestConfirmed}
                  onClick={() => void handleSubmit()}
                  className="h-9 px-5 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-55"
                >
                  {publishing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Rocket className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {publishing
                      ? t("marketplace.publishSubmittingBtn")
                      : channel === "gateway"
                        ? t("marketplace.publishSubmitGatewayBtn")
                        : t("marketplace.publishSubmitGithubBtn")}
                  </span>
                </button>
              )}
            </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
