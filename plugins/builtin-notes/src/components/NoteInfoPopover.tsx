import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlignJustify,
  Clock,
  Folder,
  Info,
  Maximize2,
} from "lucide-react";
import type { FolderRecord, NoteRecord, PageWidthMode } from "../store";
import { useNotesI18n } from "../i18n";

export interface NoteInfoPopoverProps {
  note: NoteRecord;
  folderPath: FolderRecord[];
  wordCount: number;
  readingMinutes: number;
  pageWidth: PageWidthMode;
  onChangePageWidth: (width: PageWidthMode) => void;
}

function formatDateTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export const NoteInfoPopover: React.FC<NoteInfoPopoverProps> = ({
  note,
  folderPath,
  wordCount,
  readingMinutes,
  pageWidth,
  onChangePageWidth,
}) => {
  const { t } = useNotesI18n();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });

  useEffect(() => {
    setOpen(false);
  }, [note.id]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const width = 280;
    const padding = 8;
    const vw = window.innerWidth;
    let left = rect.right - width;
    left = Math.max(padding, Math.min(left, vw - width - padding));
    const top = rect.bottom + 6;
    setPos({ left, top });
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };

    const handleResize = () => setOpen(false);

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [open]);

  const { charCount, paragraphCount } = useMemo(() => {
    const raw = note.content || "";
    const chars = raw.replace(/\r?\n/g, "").length;
    const trimmed = raw.trim();
    const paragraphs = trimmed
      ? trimmed.split(/\n\s*\n+/).filter((b) => b.trim().length > 0).length
      : 0;
    return { charCount: chars, paragraphCount: paragraphs };
  }, [note.content]);

  const folderPathLabel = useMemo(() => {
    if (folderPath.length === 0) return t("common.uncategorized");
    return folderPath.map((f) => f.name).join(" / ");
  }, [folderPath, t]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t("info.tooltip")}
        aria-label={t("info.tooltip")}
        className={`w-7 h-7 rounded-sm flex items-center justify-center transition-colors duration-150 ${
          open
            ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
            : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
        }`}
      >
        <Info className="w-3.5 h-3.5" />
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={t("info.dialogAria")}
            style={{ left: pos.left, top: pos.top }}
            className="fixed z-50 w-[280px] p-3.5 rounded-md bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_12px_32px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.48)] animate-fade-slide flex flex-col gap-3"
          >
            {/* Title */}
            <div className="flex items-center justify-between">
              <span className="text-label-sm font-semibold text-light-on-surface dark:text-dark-on-surface">
                {t("info.title")}
              </span>
              <span className="font-mono text-[11px] text-light-outline dark:text-dark-outline">
                GFM Markdown
              </span>
            </div>

            {/* 2x2 Stats Grid */}
            <div className="grid grid-cols-2 gap-1.5">
              <div className="px-2.5 py-2 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                <div className="text-[11px] text-light-outline dark:text-dark-outline">
                  {t("info.words")}
                </div>
                <div className="mt-0.5 font-mono text-title-sm font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {wordCount.toLocaleString()}
                </div>
              </div>

              <div className="px-2.5 py-2 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                <div className="text-[11px] text-light-outline dark:text-dark-outline">
                  {t("info.chars")}
                </div>
                <div className="mt-0.5 font-mono text-title-sm font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {charCount.toLocaleString()}
                </div>
              </div>

              <div className="px-2.5 py-2 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                <div className="text-[11px] text-light-outline dark:text-dark-outline">
                  {t("info.paragraphs")}
                </div>
                <div className="mt-0.5 font-mono text-title-sm font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {paragraphCount.toLocaleString()}
                </div>
              </div>

              <div className="px-2.5 py-2 rounded-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                <div className="text-[11px] text-light-outline dark:text-dark-outline">
                  {t("info.readingTime")}
                </div>
                <div className="mt-0.5 font-mono text-title-sm font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {t("info.readingMinutes", { minutes: readingMinutes })}
                </div>
              </div>
            </div>

            {/* Metadata Rows */}
            <div className="flex flex-col gap-1.5 text-[12px] border-t border-light-outline-variant/80 dark:border-dark-outline-variant/80 pt-2.5">
              <div className="flex items-start justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-light-outline dark:text-dark-outline shrink-0">
                  <Folder className="w-3 h-3" />
                  <span>{t("info.folder")}</span>
                </span>
                <span
                  title={folderPathLabel}
                  className="text-right text-light-on-surface dark:text-dark-on-surface truncate"
                >
                  {folderPathLabel}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-light-outline dark:text-dark-outline shrink-0">
                  <Clock className="w-3 h-3" />
                  <span>{t("info.created")}</span>
                </span>
                <span className="font-mono text-[11px] tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {formatDateTime(note.createdAt)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-light-outline dark:text-dark-outline shrink-0">
                  <Clock className="w-3 h-3" />
                  <span>{t("info.updated")}</span>
                </span>
                <span className="font-mono text-[11px] tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {formatDateTime(note.updatedAt)}
                </span>
              </div>
            </div>

            {/* Page Width Switcher */}
            <div className="flex flex-col gap-1.5 border-t border-light-outline-variant/80 dark:border-dark-outline-variant/80 pt-2.5">
              <span className="text-[11px] font-medium text-light-outline dark:text-dark-outline">
                {t("info.pageWidth")}
              </span>
              <div
                role="radiogroup"
                aria-label={t("info.pageWidth")}
                className="grid grid-cols-2 gap-1 p-0.5 rounded-sm bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={pageWidth === "standard"}
                  onClick={() => onChangePageWidth("standard")}
                  className={`h-7 px-2 rounded-xs text-label-sm inline-flex items-center justify-center gap-1.5 transition-colors duration-150 ${
                    pageWidth === "standard"
                      ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary font-medium shadow-[0_1px_1px_rgba(0,0,0,0.05)]"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  <AlignJustify className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("info.widthStandard")}</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={pageWidth === "wide"}
                  onClick={() => onChangePageWidth("wide")}
                  className={`h-7 px-2 rounded-xs text-label-sm inline-flex items-center justify-center gap-1.5 transition-colors duration-150 ${
                    pageWidth === "wide"
                      ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary font-medium shadow-[0_1px_1px_rgba(0,0,0,0.05)]"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("info.widthWide")}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
