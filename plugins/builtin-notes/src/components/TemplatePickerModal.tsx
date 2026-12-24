import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { LayoutMode } from "@uoffice/plugin-sdk";
import {
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  FileText,
  Sparkles,
  Target,
  Users,
  X,
} from "lucide-react";
import { getNoteTemplates, type NoteTemplate } from "../templates";
import { useNotesI18n } from "../i18n";

export interface TemplatePickerModalProps {
  open: boolean;
  layoutMode?: LayoutMode;
  onClose: () => void;
  onSelectTemplate: (template: NoteTemplate | null) => void;
}

const BLANK_ID = "__blank__";

function renderTemplateIcon(
  icon: NoteTemplate["icon"],
  className = "w-4 h-4"
): React.ReactNode {
  switch (icon) {
    case "users":
      return <Users className={className} />;
    case "calendar":
      return <Calendar className={className} />;
    case "target":
      return <Target className={className} />;
    case "book-open":
      return <BookOpen className={className} />;
    case "file-text":
    default:
      return <FileText className={className} />;
  }
}

export const TemplatePickerModal: React.FC<TemplatePickerModalProps> = ({
  open,
  layoutMode = "desktop",
  onClose,
  onSelectTemplate,
}) => {
  const { locale, t } = useNotesI18n();
  const templates = useMemo(() => getNoteTemplates(locale), [locale]);
  const [selectedId, setSelectedId] = useState<string>(
    templates[0]?.id ?? BLANK_ID
  );
  const [mobilePreviewId, setMobilePreviewId] = useState<string | null>(null);
  const [narrowViewport, setNarrowViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 680 : false
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleResize = () => setNarrowViewport(window.innerWidth < 680);
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const isMobileSheet = layoutMode === "mobile" || narrowViewport;

  useEffect(() => {
    if (!open) return;
    setSelectedId(templates[0]?.id ?? BLANK_ID);
    setMobilePreviewId(null);
  }, [open, templates]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        if (isMobileSheet && mobilePreviewId) {
          setMobilePreviewId(null);
        } else {
          onClose();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, isMobileSheet, mobilePreviewId, onClose]);

  const selectedTemplate = useMemo<NoteTemplate | null>(() => {
    if (selectedId === BLANK_ID) return null;
    return templates.find((tpl) => tpl.id === selectedId) ?? null;
  }, [selectedId, templates]);

  const mobilePreviewTemplate = useMemo<NoteTemplate | null>(() => {
    if (!mobilePreviewId) return null;
    return templates.find((tpl) => tpl.id === mobilePreviewId) ?? null;
  }, [mobilePreviewId, templates]);

  if (!open) return null;

  const handleConfirm = (template: NoteTemplate | null) => {
    onSelectTemplate(template);
    onClose();
  };

  if (isMobileSheet) {
    const sheetNode = (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="template-picker-title"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            onClose();
          }
        }}
        className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px]"
      >
        <div className="w-full max-w-[540px] max-h-[88dvh] rounded-t-[22px] bg-light-surface dark:bg-dark-surface border-t border-light-outline-variant dark:border-dark-outline-variant shadow-[0_-16px_44px_rgba(15,23,42,0.2)] dark:shadow-[0_-16px_44px_rgba(0,0,0,0.58)] flex flex-col overflow-hidden animate-fade-slide">
          {/* Drag Handle */}
          <div className="pt-2.5 pb-1 flex justify-center shrink-0">
            <span
              aria-hidden="true"
              className="w-9 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
            />
          </div>

          {/* Mobile Sheet Header */}
          <div className="px-4 pt-1 pb-3 shrink-0 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2">
            {mobilePreviewTemplate ? (
              <button
                type="button"
                onClick={() => setMobilePreviewId(null)}
                className="h-9 -ml-1.5 px-1.5 pr-2.5 rounded-lg inline-flex items-center gap-0.5 text-[14.5px] font-medium text-office-blue dark:text-dark-primary active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors shrink-0"
              >
                <ChevronLeft className="w-4 h-4 shrink-0" strokeWidth={2} />
                <span>{t("mobile.backToTemplates")}</span>
              </button>
            ) : (
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-8 h-8 rounded-xl bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="template-picker-title"
                    className="m-0 text-[16px] leading-[22px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate"
                  >
                    {t("tplModal.title")}
                  </h2>
                  <p className="m-0 text-[12px] leading-[16px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                    {t("tplModal.subtitle")}
                  </p>
                </div>
              </div>
            )}

            {mobilePreviewTemplate && (
              <h2
                id="template-picker-title"
                className="m-0 text-[15.5px] leading-[22px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate flex-1 text-center"
              >
                {mobilePreviewTemplate.name}
              </h2>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label={t("tplModal.closeAria")}
              className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Mobile Sheet Content */}
          {mobilePreviewTemplate ? (
            <>
              <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3.5">
                {/* Template Meta Card */}
                <div className="rounded-2xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant p-3.5">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                      {renderTemplateIcon(mobilePreviewTemplate.icon, "w-4.5 h-4.5")}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] leading-[21px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                        {mobilePreviewTemplate.defaultTitle}
                      </div>
                      <p className="mt-0.5 mb-0 text-[12.5px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {mobilePreviewTemplate.description}
                      </p>
                      {mobilePreviewTemplate.tags.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {mobilePreviewTemplate.tags.map((tag) => (
                            <span
                              key={tag}
                              className="px-2 py-0.5 rounded-full text-[11px] bg-light-surface dark:bg-dark-surface border border-light-outline-variant/80 dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Full-Width Markdown Structure Preview */}
                <div>
                  <div className="px-1 pb-1.5 text-[11.5px] font-medium text-light-outline dark:text-dark-outline">
                    {t("mobile.templatePreviewHeading")}
                  </div>
                  <div className="rounded-2xl border border-light-outline-variant/80 dark:border-dark-outline-variant bg-light-background dark:bg-dark-background p-4">
                    <pre className="m-0 whitespace-pre-wrap break-words font-mono text-[12.5px] leading-[1.68] text-light-on-surface-variant dark:text-dark-on-surface-variant selectable-text">
                      {mobilePreviewTemplate.content.trim()}
                    </pre>
                  </div>
                </div>
              </div>

              {/* Sticky Preview Footer */}
              <div
                style={{ paddingBottom: "max(14px, env(safe-area-inset-bottom, 0px))" }}
                className="px-4 pt-3 shrink-0 border-t border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex items-center gap-2.5"
              >
                <button
                  type="button"
                  onClick={() => setMobilePreviewId(null)}
                  className="h-11 px-4 rounded-xl bg-light-surface-container dark:bg-dark-surface-container text-[14px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant active:opacity-80 transition-opacity shrink-0"
                >
                  {t("mobile.backToTemplates")}
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirm(mobilePreviewTemplate)}
                  className="flex-1 h-11 px-4 rounded-xl bg-office-blue text-white text-[14.5px] font-semibold active:opacity-90 transition-opacity inline-flex items-center justify-center gap-1.5"
                >
                  <Sparkles className="w-4 h-4 shrink-0" />
                  <span>{t("tplModal.useTemplate")}</span>
                </button>
              </div>
            </>
          ) : (
            <div
              style={{ paddingBottom: "max(20px, env(safe-area-inset-bottom, 0px))" }}
              className="flex-1 min-h-0 overflow-y-auto px-4 pt-3.5 space-y-4"
            >
              {/* Quick Blank Note Card */}
              <button
                type="button"
                onClick={() => handleConfirm(null)}
                className="w-full p-3.5 rounded-2xl border border-light-outline-variant/85 dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors flex items-center justify-between gap-3 text-left"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-10 h-10 rounded-xl bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                    <FilePlus2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[14.5px] leading-[20px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                      {t("tplModal.blankName")}
                    </div>
                    <p className="mt-0.5 mb-0 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-1">
                      {t("tplModal.blankDesc")}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-light-outline dark:text-dark-outline shrink-0" />
              </button>

              {/* Featured Templates 2-Column Gallery */}
              <div>
                <div className="px-0.5 pb-2 text-[12px] font-medium text-light-outline dark:text-dark-outline">
                  {t("tplModal.featured")}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {templates.map((tpl) => (
                    <div
                      key={tpl.id}
                      className="rounded-2xl border border-light-outline-variant/85 dark:border-dark-outline-variant bg-light-background dark:bg-dark-background p-3.5 flex flex-col justify-between gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => setMobilePreviewId(tpl.id)}
                        className="w-full text-left flex flex-col gap-2 focus:outline-none"
                      >
                        <div className="w-9 h-9 rounded-xl bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                          {renderTemplateIcon(tpl.icon, "w-4.5 h-4.5")}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[14px] leading-[20px] font-semibold text-light-on-surface dark:text-dark-on-surface line-clamp-1">
                            {tpl.name}
                          </div>
                          <p className="mt-1 mb-0 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-2">
                            {tpl.description}
                          </p>
                        </div>
                        {tpl.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {tpl.tags.slice(0, 2).map((tag) => (
                              <span
                                key={tag}
                                className="px-1.5 py-0.5 rounded-md text-[10.5px] leading-none bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
                              >
                                #{tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>

                      <div className="pt-2 border-t border-light-outline-variant/65 dark:border-dark-outline-variant/65 flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => setMobilePreviewId(tpl.id)}
                          className="h-7 px-2 rounded-lg text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors"
                        >
                          {t("mobile.previewTemplate")}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleConfirm(tpl)}
                          className="h-7 px-2.5 rounded-lg bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[12px] font-semibold active:opacity-80 transition-opacity"
                        >
                          {t("mobile.createFolder")}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );

    return typeof document !== "undefined"
      ? createPortal(sheetNode, document.body)
      : sheetNode;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="template-picker-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-[780px] h-[540px] max-h-[86vh] rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_20px_56px_rgba(15,23,42,0.2)] dark:shadow-[0_20px_56px_rgba(0,0,0,0.58)] overflow-hidden flex flex-col animate-fade-slide">
        {/* Modal Header */}
        <div className="px-5 py-3.5 shrink-0 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-md bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="template-picker-title"
                className="font-headline text-title-sm font-semibold text-light-on-surface dark:text-dark-on-surface"
              >
                {t("tplModal.title")}
              </h2>
              <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                {t("tplModal.subtitle")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("tplModal.closeAria")}
            className="w-7 h-7 rounded-sm shrink-0 flex items-center justify-center text-light-outline dark:text-dark-outline hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Split: Left Cards + Right Live Preview */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Template List */}
          <div className="w-[260px] shrink-0 border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low overflow-y-auto p-2.5 flex flex-col gap-1.5">
            {/* Blank Note Card */}
            <button
              type="button"
              onClick={() => setSelectedId(BLANK_ID)}
              onDoubleClick={() => handleConfirm(null)}
              className={`w-full text-left p-2.5 rounded-md border transition-colors duration-150 flex items-start gap-2.5 ${
                selectedId === BLANK_ID
                  ? "bg-light-surface dark:bg-dark-surface border-office-blue dark:border-dark-primary shadow-[0_1px_3px_rgba(0,0,0,0.05)]"
                  : "bg-transparent border-transparent hover:bg-light-surface-container-high/70 dark:hover:bg-dark-surface-container-high/70"
              }`}
            >
              <div
                className={`w-8 h-8 rounded-sm shrink-0 flex items-center justify-center ${
                  selectedId === BLANK_ID
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                    : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
                }`}
              >
                <FilePlus2 className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div
                  className={`text-body-sm font-medium truncate ${
                    selectedId === BLANK_ID
                      ? "text-office-blue dark:text-dark-primary"
                      : "text-light-on-surface dark:text-dark-on-surface"
                  }`}
                >
                  {t("tplModal.blankName")}
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-2">
                  {t("tplModal.blankDesc")}
                </p>
              </div>
            </button>

            <div className="px-1.5 pt-1.5 pb-0.5 text-[11px] font-medium text-light-outline dark:text-dark-outline">
              {t("tplModal.featured")}
            </div>

            {templates.map((tpl) => {
              const isSelected = selectedId === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => setSelectedId(tpl.id)}
                  onDoubleClick={() => handleConfirm(tpl)}
                  className={`w-full text-left p-2.5 rounded-md border transition-colors duration-150 flex items-start gap-2.5 ${
                    isSelected
                      ? "bg-light-surface dark:bg-dark-surface border-office-blue dark:border-dark-primary shadow-[0_1px_3px_rgba(0,0,0,0.05)]"
                      : "bg-transparent border-transparent hover:bg-light-surface-container-high/70 dark:hover:bg-dark-surface-container-high/70"
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-sm shrink-0 flex items-center justify-center ${
                      isSelected
                        ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                        : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    }`}
                  >
                    {renderTemplateIcon(tpl.icon, "w-4 h-4")}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-body-sm font-medium truncate ${
                        isSelected
                          ? "text-office-blue dark:text-dark-primary"
                          : "text-light-on-surface dark:text-dark-on-surface"
                      }`}
                    >
                      {tpl.name}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-2">
                      {tpl.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Live Preview Pane */}
          <div className="flex-1 min-w-0 flex flex-col bg-light-surface dark:bg-dark-surface overflow-hidden">
            {selectedTemplate ? (
              <>
                <div className="px-5 py-3 shrink-0 border-b border-light-outline-variant/75 dark:border-dark-outline-variant/75 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-headline text-title-sm font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                        {selectedTemplate.name}
                      </span>
                      {selectedTemplate.tags.map((tag) => (
                        <span
                          key={tag}
                          className="px-2 py-0.5 rounded-full text-[11px] bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant/70 dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                    <p className="mt-0.5 text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {selectedTemplate.description}
                    </p>
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
                  <div className="rounded-md border border-light-outline-variant/75 dark:border-dark-outline-variant/75 bg-light-surface-container-low/60 dark:bg-dark-surface-container-low/60 p-4">
                    <div className="font-headline text-title-md font-semibold text-light-on-surface dark:text-dark-on-surface pb-2.5 mb-3 border-b border-light-outline-variant/70 dark:border-dark-outline-variant/70">
                      {selectedTemplate.defaultTitle}
                    </div>
                    <pre className="m-0 whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-light-on-surface-variant dark:text-dark-on-surface-variant selectable-text">
                      {selectedTemplate.content.trim()}
                    </pre>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-8 gap-3">
                <div className="w-12 h-12 rounded-md bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center text-light-outline dark:text-dark-outline">
                  <FilePlus2 className="w-6 h-6" />
                </div>
                <div className="max-w-xs">
                  <p className="font-headline text-title-sm font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("tplModal.blankPreviewTitle")}
                  </p>
                  <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
                    {t("tplModal.blankPreviewPrefix")}
                    <span className="font-mono">/</span>
                    {t("tplModal.blankPreviewSuffix")}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 shrink-0 border-t border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/50 dark:bg-dark-surface-container-low/50 flex items-center justify-between gap-3">
          <span className="text-[12px] text-light-outline dark:text-dark-outline">
            {t("tplModal.tip")}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-label-lg text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors duration-150"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={() => handleConfirm(selectedTemplate)}
              className="h-8 px-4 rounded-sm bg-office-blue hover:bg-light-primary text-white text-label-lg font-medium inline-flex items-center gap-1.5 transition-colors duration-150"
            >
              <span>{selectedTemplate ? t("tplModal.useTemplate") : t("tplModal.createBlank")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
