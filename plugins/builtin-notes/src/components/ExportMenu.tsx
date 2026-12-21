import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  ChevronDown,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileText,
  Printer,
} from "lucide-react";
import type { NoteRecord } from "../store";
import { getNotesLocale, nt, useNotesI18n } from "../i18n";

export interface ExportMenuProps {
  ctx: HostContext;
  note: NoteRecord;
  isLocked?: boolean;
  getHtml: () => string;
  onExportMarkdown?: () => void;
}

function sanitizeFilename(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|]+/g, "_").trim();
  return cleaned || nt("common.untitledNote");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildExportMarkdown(note: NoteRecord): string {
  const title = note.title.trim() || nt("common.untitledNote");
  const content = note.content;
  if (content.trimStart().startsWith("# ")) {
    return content;
  }
  return content.trim() ? `# ${title}\n\n${content}` : `# ${title}\n`;
}

function markdownToFallbackHtml(markdown: string): string {
  const trimmed = markdown.trim();
  if (!trimmed) return "<p></p>";
  return trimmed
    .split(/\n\s*\n+/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br/>")}</p>`)
    .join("\n");
}

function formatExportDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function buildStandaloneHtml(note: NoteRecord, rawBodyHtml: string): string {
  const locale = getNotesLocale();
  const title = note.title.trim() || nt("common.untitledNote");
  const bodyHtml = rawBodyHtml.trim() || markdownToFallbackHtml(note.content);
  const updatedStr = formatExportDate(note.updatedAt);
  const tagsHtml =
    note.tags.length > 0
      ? `<div class="doc-tags">${note.tags
          .map((t) => `<span class="doc-tag">#${escapeHtml(t)}</span>`)
          .join("")}</div>`
      : "";

  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      color-scheme: light;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 40px 24px 64px;
      background: #f8fafc;
      color: #1e293b;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif;
      font-size: 15px;
      line-height: 1.75;
      -webkit-font-smoothing: antialiased;
    }
    .page {
      max-width: 780px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 48px 56px;
      box-shadow: 0 4px 20px rgba(15, 23, 42, 0.04);
    }
    .doc-header {
      padding-bottom: 18px;
      margin-bottom: 24px;
      border-bottom: 1px solid #e2e8f0;
    }
    .doc-title {
      margin: 0;
      font-size: 28px;
      line-height: 1.3;
      font-weight: 700;
      color: #0f172a;
      letter-spacing: -0.01em;
    }
    .doc-meta {
      margin-top: 10px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      font-size: 12px;
      color: #64748b;
    }
    .doc-tags {
      display: inline-flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .doc-tag {
      display: inline-block;
      padding: 1px 8px;
      border-radius: 999px;
      background: #f1f5f9;
      color: #475569;
      font-size: 12px;
    }
    .doc-body h1 { font-size: 24px; margin: 1.6em 0 0.6em; color: #0f172a; line-height: 1.35; }
    .doc-body h2 { font-size: 20px; margin: 1.5em 0 0.55em; color: #0f172a; line-height: 1.4; padding-bottom: 6px; border-bottom: 1px solid #f1f5f9; }
    .doc-body h3 { font-size: 17px; margin: 1.3em 0 0.5em; color: #1e293b; line-height: 1.45; }
    .doc-body h4 { font-size: 15px; margin: 1.1em 0 0.4em; color: #334155; }
    .doc-body p { margin: 0.75em 0; }
    .doc-body a { color: #2563eb; text-decoration: none; border-bottom: 1px solid rgba(37, 99, 235, 0.35); }
    .doc-body blockquote {
      margin: 1em 0;
      padding: 10px 16px;
      border-left: 3px solid #2563eb;
      background: #f8fafc;
      color: #475569;
      border-radius: 0 6px 6px 0;
    }
    .doc-body blockquote p:first-child { margin-top: 0; }
    .doc-body blockquote p:last-child { margin-bottom: 0; }
    .doc-body ul, .doc-body ol { padding-left: 1.5em; margin: 0.75em 0; }
    .doc-body li { margin: 0.28em 0; }
    .doc-body ul[data-type="taskList"] {
      list-style: none;
      padding-left: 0;
    }
    .doc-body ul[data-type="taskList"] li {
      display: flex;
      align-items: flex-start;
      gap: 8px;
    }
    .doc-body ul[data-type="taskList"] input[type="checkbox"] {
      margin-top: 5px;
      accent-color: #2563eb;
    }
    .doc-body code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
      font-size: 0.88em;
      background: #f1f5f9;
      color: #0f172a;
      padding: 2px 5px;
      border-radius: 4px;
    }
    .doc-body pre {
      margin: 1em 0;
      padding: 14px 16px;
      background: #0f172a;
      color: #e2e8f0;
      border-radius: 6px;
      overflow-x: auto;
      line-height: 1.55;
    }
    .doc-body pre code {
      background: transparent;
      color: inherit;
      padding: 0;
      font-size: 13px;
    }
    .doc-body table {
      width: 100%;
      border-collapse: collapse;
      margin: 1.1em 0;
      font-size: 14px;
    }
    .doc-body th, .doc-body td {
      border: 1px solid #cbd5e1;
      padding: 8px 12px;
      text-align: left;
      vertical-align: top;
    }
    .doc-body th {
      background: #f8fafc;
      font-weight: 600;
      color: #0f172a;
    }
    .doc-body hr {
      border: 0;
      border-top: 1px solid #e2e8f0;
      margin: 1.6em 0;
    }
    .doc-body img {
      max-width: 100%;
      height: auto;
      border-radius: 6px;
      display: block;
      margin: 1em 0;
    }
    .doc-body mark {
      background: #fef08a;
      padding: 0 2px;
      border-radius: 2px;
    }
    @page {
      margin: 18mm 16mm;
    }
    @media print {
      body {
        background: #ffffff;
        padding: 0;
      }
      .page {
        max-width: none;
        border: none;
        border-radius: 0;
        padding: 0;
        box-shadow: none;
      }
      .doc-body h1, .doc-body h2, .doc-body h3, .doc-body h4 {
        break-after: avoid;
        page-break-after: avoid;
      }
      .doc-body pre, .doc-body blockquote, .doc-body tr, .doc-body img {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .doc-body pre {
        background: #f8fafc;
        color: #0f172a;
        border: 1px solid #cbd5e1;
        white-space: pre-wrap;
        word-break: break-word;
      }
    }
  </style>
</head>
<body>
  <article class="page">
    <header class="doc-header">
      <h1 class="doc-title">${escapeHtml(title)}</h1>
      ${
        updatedStr || tagsHtml
          ? `<div class="doc-meta">${
              updatedStr
                ? `<span>${escapeHtml(nt("export.lastUpdated", { time: updatedStr }))}</span>`
                : ""
            }${tagsHtml}</div>`
          : ""
      }
    </header>
    <main class="doc-body">
      ${bodyHtml}
    </main>
  </article>
</body>
</html>`;
}

function buildRichClipboardHtml(note: NoteRecord, rawBodyHtml: string): string {
  const title = note.title.trim() || nt("common.untitledNote");
  const bodyHtml = rawBodyHtml.trim() || markdownToFallbackHtml(note.content);
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15px;line-height:1.75;color:#1e293b;">
  <h1 style="font-size:22px;font-weight:700;color:#0f172a;margin:0 0 16px 0;">${escapeHtml(title)}</h1>
  ${bodyHtml}
</div>`;
}

async function copyPlainText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy
  }

  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export const ExportMenu: React.FC<ExportMenuProps> = ({
  ctx,
  note,
  isLocked = false,
  getHtml,
  onExportMarkdown,
}) => {
  const { t } = useNotesI18n(ctx);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });

  useEffect(() => {
    setOpen(false);
  }, [note.id, isLocked]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const menuWidth = 248;
    const padding = 8;
    const vw = window.innerWidth;
    let left = rect.right - menuWidth;
    left = Math.max(padding, Math.min(left, vw - menuWidth - padding));
    const top = rect.bottom + 6;
    setMenuPos({ left, top });
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };

    const handleClose = () => setOpen(false);

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleClose);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleClose);
    };
  }, [open]);

  const handleExportMd = async () => {
    setOpen(false);
    if (isLocked) {
      ctx.ui.toast(nt("toast.unlockBeforeExport"), "warning");
      return;
    }
    if (onExportMarkdown) {
      onExportMarkdown();
      return;
    }
    try {
      const md = buildExportMarkdown(note);
      const bytes = new TextEncoder().encode(md);
      const saved = await ctx.files.saveFileAs({
        defaultName: `${sanitizeFilename(note.title)}.md`,
        data: bytes,
      });
      if (saved) {
        ctx.ui.toast(nt("toast.exportedFile", { name: saved.name }), "success");
      }
    } catch {
      ctx.ui.toast(nt("toast.exportMdFailed"), "error");
    }
  };

  const handleExportHtml = async () => {
    setOpen(false);
    if (isLocked) {
      ctx.ui.toast(nt("toast.unlockBeforeExport"), "warning");
      return;
    }
    try {
      const bodyHtml = getHtml();
      const html = buildStandaloneHtml(note, bodyHtml);
      const bytes = new TextEncoder().encode(html);
      const saved = await ctx.files.saveFileAs({
        defaultName: `${sanitizeFilename(note.title)}.html`,
        data: bytes,
      });
      if (saved) {
        ctx.ui.toast(nt("toast.exportedHtml", { name: saved.name }), "success");
      }
    } catch {
      ctx.ui.toast(nt("toast.exportHtmlFailed"), "error");
    }
  };

  const handlePrintPdf = () => {
    setOpen(false);
    if (isLocked) {
      ctx.ui.toast(nt("toast.unlockBeforePrint"), "warning");
      return;
    }
    try {
      const bodyHtml = getHtml();
      const html = buildStandaloneHtml(note, bodyHtml);
      const iframe = document.createElement("iframe");
      iframe.setAttribute("aria-hidden", "true");
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      iframe.style.visibility = "hidden";
      document.body.appendChild(iframe);

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      };

      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!doc || !iframe.contentWindow) {
        cleanup();
        window.print();
        return;
      }

      doc.open();
      doc.write(html);
      doc.close();

      const triggerPrint = () => {
        try {
          const win = iframe.contentWindow;
          if (!win) {
            cleanup();
            return;
          }
          win.addEventListener("afterprint", cleanup, { once: true });
          win.focus();
          win.print();
          window.setTimeout(cleanup, 60_000);
        } catch {
          cleanup();
          window.print();
        }
      };

      requestAnimationFrame(() => {
        window.setTimeout(triggerPrint, 80);
      });
    } catch {
      window.print();
    }
  };

  const handleCopyRichText = async () => {
    setOpen(false);
    if (isLocked) {
      ctx.ui.toast(nt("toast.unlockBeforeCopy"), "warning");
      return;
    }
    const bodyHtml = getHtml();
    const richHtml = buildRichClipboardHtml(note, bodyHtml);
    const plainText = buildExportMarkdown(note);

    try {
      if (
        typeof ClipboardItem !== "undefined" &&
        navigator.clipboard?.write
      ) {
        const item = new ClipboardItem({
          "text/html": new Blob([richHtml], { type: "text/html" }),
          "text/plain": new Blob([plainText], { type: "text/plain" }),
        });
        await navigator.clipboard.write([item]);
        ctx.ui.toast(nt("toast.copiedRichText"), "success");
        return;
      }
    } catch {
      // Fallback to plain text copy below
    }

    const ok = await copyPlainText(plainText);
    if (ok) {
      ctx.ui.toast(nt("toast.copiedPlainFallback"), "info");
    } else {
      ctx.ui.toast(nt("toast.copyFailed"), "error");
    }
  };

  const handleCopyMarkdown = async () => {
    setOpen(false);
    if (isLocked) {
      ctx.ui.toast(nt("toast.unlockBeforeCopy"), "warning");
      return;
    }
    const md = buildExportMarkdown(note);
    const ok = await copyPlainText(md);
    if (ok) {
      ctx.ui.toast(nt("toast.copiedMarkdown"), "success");
    } else {
      ctx.ui.toast(nt("toast.copyMarkdownFailed"), "error");
    }
  };

  const itemClass =
    "w-full px-2.5 py-1.5 rounded-sm text-left text-body-sm flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors duration-100 select-none";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={isLocked}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("export.triggerTooltip")}
        className={`h-7 px-2 rounded-sm inline-flex items-center gap-1 text-label-sm whitespace-nowrap border transition-colors duration-150 disabled:opacity-45 disabled:pointer-events-none ${
          open
            ? "border-office-blue dark:border-dark-primary bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
            : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-office-blue dark:hover:border-dark-primary dark:hover:text-dark-primary"
        }`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden xl:inline">{t("export.triggerLabel")}</span>
        <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={t("export.menuAria")}
            style={{ left: menuPos.left, top: menuPos.top }}
            className="fixed z-50 w-[248px] p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_10px_28px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_30px_rgba(0,0,0,0.48)] animate-fade-slide"
          >
            <div className="px-2.5 py-1 text-[11px] font-medium text-light-outline dark:text-dark-outline select-none">
              {t("export.sectionFile")}
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleExportMd()}
              className={itemClass}
            >
              <FileText className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <span>{t("export.markdown")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleExportHtml()}
              className={itemClass}
            >
              <FileCode2 className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <span>{t("export.html")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={handlePrintPdf}
              className={itemClass}
            >
              <Printer className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <span>{t("export.printPdf")}</span>
            </button>

            <div className="h-px my-1 bg-light-outline-variant dark:bg-dark-outline-variant" />

            <div className="px-2.5 py-1 text-[11px] font-medium text-light-outline dark:text-dark-outline select-none">
              {t("export.sectionClipboard")}
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleCopyRichText()}
              className={itemClass}
            >
              <Copy className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <span className="truncate">{t("export.copyRichText")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleCopyMarkdown()}
              className={itemClass}
            >
              <Code2 className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <span>{t("export.copyMarkdown")}</span>
            </button>
          </div>,
          document.body
        )}
    </>
  );
};
