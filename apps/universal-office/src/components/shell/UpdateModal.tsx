import { useEffect, useMemo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Info,
  Loader2,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useT, type I18nKey } from "@/i18n";
import {
  tauriBridge,
  type InstallKind,
} from "@/services/tauriBridge";
import {
  extractErrorMessage,
  formatBytesCompact,
} from "@/stores/pluginStore";
import { useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

function formatInstallKind(
  kind: InstallKind,
  t: (key: I18nKey, vars?: Record<string, string | number>) => string
): string {
  const map: Record<InstallKind, I18nKey> = {
    windows_portable: "updater.installKind.windows_portable",
    windows_win7_portable: "updater.installKind.windows_win7_portable",
    windows_installer: "updater.installKind.windows_installer",
    macos_dmg: "updater.installKind.macos_dmg",
    linux_app_image: "updater.installKind.linux_app_image",
    linux_package: "updater.installKind.linux_package",
    linux_compat_portable: "updater.installKind.linux_compat_portable",
    android_apk: "updater.installKind.android_apk",
    unknown: "updater.installKind.unknown",
  };
  return t(map[kind] ?? "updater.installKind.unknown");
}

function formatPublishedDate(raw: string): string | null {
  if (!raw?.trim()) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "";
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
}

function isSafeHttpsUrl(url: string | undefined | null): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!/^https:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

type ReleaseListItem = {
  text: string;
  indented: boolean;
};

type ReleaseBlock =
  | { type: "heading"; level: 2 | 3; text: string; category?: "new" | "improve" | "fix" }
  | { type: "list"; items: ReleaseListItem[] }
  | { type: "paragraph"; text: string };

const IN_APP_CUTOFF_HEADING_RE =
  /(?:安装包选择指南|安装指南|安装包说明|安装包下载|下载与安装|下载指南|(?:package|installer|download|installation)\s*(?:selection\s*)?guide)/i;

function replaceBrandInPlainText(text: string): string {
  return text
    .replace(/\bUniversal\s+Office\s*[（(]\s*万能办公\s*[）)]/gi, "万能办公")
    .replace(/\bUniversal\s+Office\b/gi, "万能办公");
}

function localizeReleaseText(text: string, locale: string): string {
  if (locale === "en-US" || !/universal\s+office/i.test(text)) {
    return text;
  }
  const tokenRegex =
    /(`[^`]+`|\[([^\]\n]+)\]\(([^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\))/g;
  let result = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result += replaceBrandInPlainText(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`")) {
      result += token;
    } else if (match[2] !== undefined && match[3] !== undefined) {
      result += `[${replaceBrandInPlainText(match[2])}](${match[3]})`;
    } else {
      result += token;
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    result += replaceBrandInPlainText(text.slice(lastIndex));
  }
  return result;
}

function detectHeadingCategory(text: string): "new" | "improve" | "fix" | undefined {
  const lower = text.toLowerCase();
  if (
    /\b(new|feat|feature|features|added)\b/.test(lower) ||
    text.includes("新增") ||
    text.includes("新功能") ||
    text.includes("特性")
  ) {
    return "new";
  }
  if (
    /\b(improv|enhance|perf|optimize|changed|refactor)\b/.test(lower) ||
    text.includes("优化") ||
    text.includes("改进") ||
    text.includes("提升")
  ) {
    return "improve";
  }
  if (
    /\b(fix|fixes|bug|bugfix|fixed)\b/.test(lower) ||
    text.includes("修复") ||
    text.includes("修正")
  ) {
    return "fix";
  }
  return undefined;
}

function parseReleaseNotes(raw: string, locale: string): ReleaseBlock[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReleaseBlock[] = [];
  let pendingList: ReleaseListItem[] = [];

  const flushList = () => {
    if (pendingList.length > 0) {
      blocks.push({ type: "list", items: pendingList });
      pendingList = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    // Ignore standalone Markdown horizontal rules (---, ***, ___)
    if (/^([-*_])(?:\s*\1){2,}$/.test(trimmed)) {
      flushList();
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushList();
      const rawHeading = headingMatch[2].replace(/\s*#+$/, "").trim();
      if (!rawHeading) continue;
      // Omit the package selection / download guide and everything below it in the in-app modal
      const plainHeading = rawHeading.replace(/[*_`~]/g, "").trim();
      if (IN_APP_CUTOFF_HEADING_RE.test(plainHeading)) {
        break;
      }
      const text = localizeReleaseText(rawHeading, locale);
      const level = headingMatch[1].length <= 2 ? 2 : 3;
      blocks.push({
        type: "heading",
        level,
        text,
        category: detectHeadingCategory(text),
      });
      continue;
    }

    const bulletMatch = /^(\s*)(?:[-*•]|\d+\.)\s+(.+)$/.exec(rawLine);
    if (bulletMatch) {
      const indentWidth = bulletMatch[1].replace(/\t/g, "  ").length;
      pendingList.push({
        text: localizeReleaseText(bulletMatch[2].trim(), locale),
        indented: indentWidth >= 2,
      });
      continue;
    }

    flushList();
    const cleanedParagraph = trimmed.replace(/^>\s*/, "").trim();
    if (!cleanedParagraph) continue;
    blocks.push({
      type: "paragraph",
      text: localizeReleaseText(cleanedParagraph, locale),
    });
  }

  flushList();
  return blocks;
}

function renderBasicInlineMarkdown(
  text: string,
  keyPrefix: string,
  inLink = false
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const basicRegex = /(`[^`]+`|\*\*(?:(?!\*\*).)+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = basicRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${keyIdx++}`}
          className={
            inLink
              ? "px-1.5 py-0.5 rounded-xs bg-light-surface-container dark:bg-dark-surface-container font-mono text-[12px]"
              : "px-1.5 py-0.5 rounded-xs bg-light-surface-container dark:bg-dark-surface-container font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface"
          }
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong
          key={`${keyPrefix}-b-${keyIdx++}`}
          className={
            inLink
              ? "font-semibold"
              : "font-semibold text-light-on-surface dark:text-dark-on-surface"
          }
        >
          {token.slice(2, -2)}
        </strong>
      );
    }
    lastIndex = basicRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function renderInlineMarkdown(
  text: string,
  onOpenUrl: (url: string) => void
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex =
    /(`[^`]+`|\*\*(?:(?!\*\*).)+\*\*|\[([^\]\n]+)\]\(([^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={`c-${keyIdx++}`}
          className="px-1.5 py-0.5 rounded-xs bg-light-surface-container dark:bg-dark-surface-container font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong
          key={`b-${keyIdx++}`}
          className="font-semibold text-light-on-surface dark:text-dark-on-surface"
        >
          {token.slice(2, -2)}
        </strong>
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const label = match[2];
      const rawHref = match[3].trim();
      const idx = keyIdx++;
      if (isSafeHttpsUrl(rawHref)) {
        nodes.push(
          <a
            key={`a-${idx}`}
            href={rawHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              onOpenUrl(rawHref);
            }}
            className="text-office-blue dark:text-dark-primary underline underline-offset-2 hover:opacity-85 break-all"
          >
            {renderBasicInlineMarkdown(label, `a-${idx}`, true)}
          </a>
        );
      } else {
        nodes.push(...renderBasicInlineMarkdown(label, `t-${idx}`, false));
      }
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function ReleaseNotesView({
  notes,
  onOpenUrl,
}: {
  notes: string;
  onOpenUrl: (url: string) => void;
}) {
  const { t, locale } = useT();
  const blocks = useMemo(() => parseReleaseNotes(notes, locale), [notes, locale]);

  if (blocks.length === 0) {
    return (
      <p className="text-[13px] leading-[21px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {t("updater.noReleaseNotes")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {blocks.map((block, idx) => {
        if (block.type === "heading") {
          const pillStyle =
            block.category === "new"
              ? "bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary"
              : block.category === "improve"
              ? "bg-success/12 text-success"
              : block.category === "fix"
              ? "bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning"
              : null;
          const pillLabel =
            block.category === "new"
              ? t("updater.catNew")
              : block.category === "improve"
              ? t("updater.catImprove")
              : block.category === "fix"
              ? t("updater.catFix")
              : null;

          return (
            <div
              key={`h-${idx}`}
              className={`flex items-center gap-2 ${idx > 0 ? "mt-1" : ""}`}
            >
              {pillStyle && pillLabel && (
                <span
                  className={`px-1.5 py-0.5 rounded-xs text-[11px] font-medium leading-none shrink-0 ${pillStyle}`}
                >
                  {pillLabel}
                </span>
              )}
              <h4
                className={`${
                  block.level === 2 ? "text-[13.5px]" : "text-[13px]"
                } font-semibold text-light-on-surface dark:text-dark-on-surface`}
              >
                {renderInlineMarkdown(block.text, onOpenUrl)}
              </h4>
            </div>
          );
        }

        if (block.type === "list") {
          return (
            <ul
              key={`l-${idx}`}
              className="flex flex-col gap-1.5 pl-4 list-disc marker:text-light-on-surface-variant/60 dark:marker:text-dark-on-surface-variant/60"
            >
              {block.items.map((item, itemIdx) => (
                <li
                  key={`li-${idx}-${itemIdx}`}
                  className={`text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant break-words ${
                    item.indented ? "ml-4 list-[circle]" : ""
                  }`}
                >
                  {renderInlineMarkdown(item.text, onOpenUrl)}
                </li>
              ))}
            </ul>
          );
        }

        return (
          <p
            key={`p-${idx}`}
            className="text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant break-words"
          >
            {renderInlineMarkdown(block.text, onOpenUrl)}
          </p>
        );
      })}
    </div>
  );
}

export function UpdateModal() {
  const { t, locale } = useT();
  const modalOpen = useUpdaterStore((s) => s.modalOpen);
  const status = useUpdaterStore((s) => s.status);
  const checkResult = useUpdaterStore((s) => s.checkResult);
  const progress = useUpdaterStore((s) => s.progress);
  const downloaded = useUpdaterStore((s) => s.downloaded);
  const error = useUpdaterStore((s) => s.error);
  const applying = useUpdaterStore((s) => s.applying);
  const installKind = useUpdaterStore((s) => s.installKind);

  const startDownload = useUpdaterStore((s) => s.startDownload);
  const cancelDownload = useUpdaterStore((s) => s.cancelDownload);
  const applyUpdate = useUpdaterStore((s) => s.applyUpdate);
  const skipVersion = useUpdaterStore((s) => s.skipVersion);
  const closeModal = useUpdaterStore((s) => s.closeModal);
  const dismissModalToBackground = useUpdaterStore(
    (s) => s.dismissModalToBackground
  );
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates);

  // Bubble-phase Escape key hygiene (never capture: true)
  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (e.defaultPrevented) return;
      if (
        document.body.dataset.shortcutRecording === "true" ||
        document.querySelector('[data-shortcut-recording="true"]')
      ) {
        return;
      }
      const ws = useWorkspaceStore.getState();
      if (ws.commandPaletteOpen || ws.confirmDialog !== null) return;
      e.preventDefault();
      e.stopPropagation();
      const current = useUpdaterStore.getState();
      if (current.applying) return;
      if (current.status === "downloading" || current.status === "verifying") {
        current.dismissModalToBackground();
      } else {
        current.closeModal();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [modalOpen]);

  if (typeof document === "undefined") {
    return null;
  }

  const effectiveInstallKind: InstallKind =
    checkResult?.installKind && checkResult.installKind !== "unknown"
      ? checkResult.installKind
      : installKind;

  const recommendedAsset = checkResult?.recommendedAsset ?? null;
  const canDownloadInApp = Boolean(
    checkResult?.canInAppApply && recommendedAsset?.downloadUrl
  );
  const safeReleaseUrl = isSafeHttpsUrl(checkResult?.releaseUrl)
    ? checkResult.releaseUrl.trim()
    : null;
  const publishedDate = checkResult ? formatPublishedDate(checkResult.publishedAt) : null;
  const assetSizeLabel = recommendedAsset?.size
    ? formatBytesCompact(recommendedAsset.size)
    : "";

  const isChecking = status === "checking";
  const isDownloading = status === "downloading";
  const isVerifying = status === "verifying";
  const isTransferring = isDownloading || isVerifying;
  const isReady = status === "ready" && Boolean(downloaded);
  const isError = status === "error";
  const canRetryDownload = Boolean(canDownloadInApp && checkResult?.hasUpdate);

  const downloadedBytes = progress?.downloadedBytes ?? 0;
  const totalBytes = progress?.totalBytes || recommendedAsset?.size || 0;
  const percent =
    totalBytes > 0
      ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
      : null;
  const speedLabel = progress?.speedBps ? formatSpeed(progress.speedBps) : "";

  const isRestartInstall =
    effectiveInstallKind === "windows_portable" ||
    effectiveInstallKind === "windows_win7_portable" ||
    effectiveInstallKind === "windows_installer" ||
    effectiveInstallKind === "linux_compat_portable";

  const handleBackdropClick = () => {
    if (applying) return;
    if (isTransferring) {
      dismissModalToBackground();
    } else {
      closeModal();
    }
  };

  const handleOpenExternalUrl = (url: string) => {
    const trimmed = url.trim();
    if (!isSafeHttpsUrl(trimmed)) return;
    void tauriBridge.systemOpenExternalUrl(trimmed).catch((err) => {
      useWorkspaceStore
        .getState()
        .addToast(extractErrorMessage(err, t("common.unknownError")), "error");
    });
  };

  const handleOpenExternalRelease = () => {
    if (!safeReleaseUrl) return;
    handleOpenExternalUrl(safeReleaseUrl);
  };

  return createPortal(
    <AnimatePresence>
      {modalOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={handleBackdropClick}
          className="fixed inset-0 z-[70] bg-black/40 backdrop-blur-[1px] flex items-end sm:items-center justify-center sm:px-4 sm:py-6"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="uo-update-modal-title"
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 4 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-[540px] max-h-[88dvh] sm:max-h-[calc(100dvh-32px)] rounded-t-2xl sm:rounded-xl bg-light-surface dark:bg-dark-surface border-t sm:border border-light-outline-variant dark:border-dark-outline-variant shadow-2xl overflow-hidden flex flex-col pb-[env(safe-area-inset-bottom,0px)] sm:pb-0"
          >
            {/* Mobile Sheet Handle */}
            <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center shrink-0">
              <span
                aria-hidden="true"
                className="w-9 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
              />
            </div>

            {/* Header */}
            <div className="px-4 sm:px-6 pt-3.5 sm:pt-5 pb-3.5 sm:pb-4 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-start gap-3 sm:gap-3.5">
              <div className="w-10 h-10 rounded-md bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0 mt-0.5">
                <ArrowUpCircle className="w-5 h-5" />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2
                    id="uo-update-modal-title"
                    className="font-headline text-[17px] leading-[24px] font-semibold text-light-on-surface dark:text-dark-on-surface"
                  >
                    {t("updater.modalTitle")}
                  </h2>
                  {checkResult?.prerelease && (
                    <span className="px-2 py-0.5 rounded-full bg-light-warning/15 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning text-[11px] font-medium whitespace-nowrap">
                      {t("updater.prereleaseBadge")}
                    </span>
                  )}
                </div>

                {checkResult && (
                  <div className="mt-2 flex items-center flex-wrap gap-x-2 gap-y-1.5 text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span className="px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary font-mono tabular-nums font-medium whitespace-nowrap">
                      v{checkResult.currentVersion} → v{checkResult.latestVersion}
                    </span>
                    {publishedDate && (
                      <span className="font-mono tabular-nums whitespace-nowrap">
                        {publishedDate}
                      </span>
                    )}
                    <span className="opacity-45">·</span>
                    <span className="whitespace-nowrap">
                      {formatInstallKind(effectiveInstallKind, t)}
                    </span>
                    {assetSizeLabel && (
                      <>
                        <span className="opacity-45">·</span>
                        <span className="font-mono tabular-nums whitespace-nowrap">
                          {assetSizeLabel}
                        </span>
                      </>
                    )}
                    {recommendedAsset?.sha256 && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs bg-success/10 text-success text-[11px] font-medium whitespace-nowrap">
                        <ShieldCheck className="w-3 h-3 shrink-0" />
                        <span>{t("updater.sha256Badge")}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={applying}
                onClick={handleBackdropClick}
                aria-label={t("common.close")}
                className="w-7 h-7 rounded-sm flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors disabled:opacity-40 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body: Release Notes */}
            <div className="flex-1 min-h-0 max-h-[52dvh] sm:max-h-[340px] overflow-y-auto px-4 sm:px-6 py-4 selectable-text">
              <div className="text-[11.5px] font-medium uppercase tracking-wide text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80 mb-2.5">
                {t("updater.releaseNotesTitle")}
              </div>
              <ReleaseNotesView
                notes={checkResult?.releaseNotes ?? ""}
                onOpenUrl={handleOpenExternalUrl}
              />

              {safeReleaseUrl && (
                <div className="mt-4 pt-3 border-t border-light-outline-variant/70 dark:border-dark-outline-variant/70">
                  <a
                    href={safeReleaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.preventDefault();
                      handleOpenExternalRelease();
                    }}
                    className="inline-flex items-center gap-1.5 text-[12.5px] text-office-blue dark:text-dark-primary hover:underline"
                  >
                    <span>{t("updater.viewOnGithub")}</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                </div>
              )}
            </div>

            {/* Footer: In-Place Checking / 3-State + Error Transition */}
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-t border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/70 dark:bg-dark-surface-container-lowest/70">
              {isChecking ? (
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="h-8 px-3.5 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors whitespace-nowrap shrink-0"
                  >
                    {t("common.close")}
                  </button>
                  <button
                    type="button"
                    disabled
                    className="h-8 px-4 rounded-sm bg-office-blue dark:bg-dark-primary text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 opacity-55 cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>
                      {locale === "en-US"
                        ? "Checking for updates..."
                        : "正在检查更新..."}
                    </span>
                  </button>
                </div>
              ) : isTransferring ? (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-3 text-[12.5px]">
                    <span className="inline-flex items-center gap-2 font-medium text-light-on-surface dark:text-dark-on-surface">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-office-blue dark:text-dark-primary shrink-0" />
                      <span>
                        {isVerifying
                          ? t("updater.verifyingPhase")
                          : t("updater.downloadingPhase")}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap">
                      {totalBytes > 0
                        ? `${formatBytesCompact(downloadedBytes) || "0 B"} / ${formatBytesCompact(totalBytes)}`
                        : formatBytesCompact(downloadedBytes)}
                      {speedLabel && !isVerifying ? ` · ${speedLabel}` : ""}
                      {percent !== null && !isVerifying ? ` (${percent}%)` : ""}
                    </span>
                  </div>

                  <div className="h-2 w-full rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high overflow-hidden">
                    {isVerifying || percent === null ? (
                      <div className="h-full w-2/5 rounded-full bg-office-blue dark:bg-dark-primary animate-pulse" />
                    ) : (
                      <div
                        className="h-full rounded-full bg-office-blue dark:bg-dark-primary transition-[width] duration-150"
                        style={{ width: `${Math.max(2, percent)}%` }}
                      />
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void cancelDownload()}
                      className="h-8 px-3 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error hover:border-light-error/40 dark:hover:border-dark-error/40 transition-colors whitespace-nowrap shrink-0"
                    >
                      {t("updater.cancelDownload")}
                    </button>
                    <button
                      type="button"
                      onClick={dismissModalToBackground}
                      className="h-8 px-3.5 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors whitespace-nowrap shrink-0"
                    >
                      {t("updater.downloadInBackground")}
                    </button>
                  </div>
                </div>
              ) : isReady && downloaded ? (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center gap-2 text-[12.5px]">
                    {downloaded.sha256Verified ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                        <span className="font-medium text-success">
                          {t("updater.readyVerified")}
                        </span>
                      </>
                    ) : (
                      <>
                        <Info className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0" />
                        <span className="font-medium text-light-on-surface dark:text-dark-on-surface">
                          {t("updater.readyUnverified")}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={applying}
                      onClick={closeModal}
                      className="h-8 px-3.5 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors whitespace-nowrap shrink-0 disabled:opacity-45"
                    >
                      {t("updater.installLater")}
                    </button>
                    <button
                      type="button"
                      disabled={applying}
                      onClick={() => void applyUpdate()}
                      className="h-8 px-4 rounded-sm bg-office-blue dark:bg-dark-primary text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      {applying ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span>{t("updater.applying")}</span>
                        </>
                      ) : (
                        <span>
                          {isRestartInstall
                            ? t("updater.restartAndUpdate")
                            : effectiveInstallKind === "android_apk"
                              ? t("updater.installApk")
                              : t("updater.openInstaller")}
                        </span>
                      )}
                    </button>
                  </div>
                </div>
              ) : isError ? (
                <div className="flex flex-col gap-3">
                  <div className="flex items-start gap-2 rounded-md border border-light-error/30 dark:border-dark-error/35 bg-light-error-container/50 dark:bg-dark-error-container/40 px-3 py-2 text-[12.5px] text-light-error dark:text-dark-error">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="break-words leading-[18px]">
                      {error || t("common.unknownError")}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={closeModal}
                      className="h-8 px-2.5 rounded-sm text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors whitespace-nowrap shrink-0"
                    >
                      {t("updater.remindLater")}
                    </button>

                    <div className="flex items-center gap-2">
                      {safeReleaseUrl && (
                        <button
                          type="button"
                          onClick={handleOpenExternalRelease}
                          className="h-8 px-3 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span>{t("updater.manualDownloadGithub")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (canRetryDownload) {
                            void startDownload();
                          } else {
                            void checkForUpdates({ manual: true });
                          }
                        }}
                        className="h-8 px-4 rounded-sm bg-office-blue dark:bg-dark-primary text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {canRetryDownload
                            ? t("updater.retryDownload")
                            : locale === "en-US"
                            ? "Check Again"
                            : "重新检查"}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={skipVersion}
                    className="h-8 px-2 rounded-sm text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors whitespace-nowrap shrink-0"
                  >
                    {t("updater.skipVersion")}
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={closeModal}
                      className="h-8 px-3.5 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors whitespace-nowrap shrink-0"
                    >
                      {t("updater.remindLater")}
                    </button>

                    {canDownloadInApp ? (
                      <button
                        type="button"
                        onClick={() => void startDownload()}
                        className="h-8 px-4 rounded-sm bg-office-blue dark:bg-dark-primary text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5 shrink-0" />
                        <span>{t("updater.updateNow")}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!safeReleaseUrl}
                        onClick={handleOpenExternalRelease}
                        className="h-8 px-4 rounded-sm bg-office-blue dark:bg-dark-primary text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 disabled:opacity-45"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        <span>{t("updater.openDownloadPage")}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
