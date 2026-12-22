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
import { nt, useNotesI18n } from "../i18n";
import {
  copyNoteAsMarkdown,
  copyNoteAsRichText,
  exportNoteAsHtml,
  exportNoteAsMarkdown,
  printNoteAsPdf,
} from "../exportUtils";

export interface ExportMenuProps {
  ctx: HostContext;
  note: NoteRecord;
  isLocked?: boolean;
  getHtml: () => string;
  onExportMarkdown?: () => void;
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
    await exportNoteAsMarkdown(ctx, note, isLocked);
  };

  const handleExportHtml = async () => {
    setOpen(false);
    await exportNoteAsHtml(ctx, note, getHtml, isLocked);
  };

  const handlePrintPdf = () => {
    setOpen(false);
    printNoteAsPdf(ctx, note, getHtml, isLocked);
  };

  const handleCopyRichText = async () => {
    setOpen(false);
    await copyNoteAsRichText(ctx, note, getHtml, isLocked);
  };

  const handleCopyMarkdown = async () => {
    setOpen(false);
    await copyNoteAsMarkdown(ctx, note, isLocked);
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
