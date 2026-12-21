import React, { useEffect, useState, useSyncExternalStore } from "react";
import type { PluginViewProps } from "@uoffice/plugin-sdk";
import {
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  FileDown,
  Loader2,
  MessageSquare,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { exportOfficialDocumentToDocx } from "./exportDocx";
import { useOfficialDocI18n } from "./i18n";
import {
  officialDocStore,
  resolveAnnotationNote,
  type ProofreadAnnotation,
} from "./store";

function renderHighlightedParagraph(
  text: string,
  annotations: ProofreadAnnotation[]
): React.ReactNode {
  const suggestion = annotations.find(
    (ann) => ann.level === "suggestion" && !ann.applied && ann.target && text.includes(ann.target)
  );
  if (!suggestion) return text;
  const idx = text.indexOf(suggestion.target);
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-amber-100 dark:bg-amber-500/25 border-b-2 border-light-warning px-0.5 rounded-xs text-[#18181B] dark:text-[#FEF3C7]">
        {suggestion.target}
      </mark>
      {text.slice(idx + suggestion.target.length)}
    </>
  );
}

export const OfficialDocView: React.FC<PluginViewProps> = ({ ctx, layoutMode }) => {
  const isMobile = layoutMode === "mobile";
  const { t, docTypeLabel } = useOfficialDocI18n(ctx);
  const state = useSyncExternalStore(
    officialDocStore.subscribe,
    officialDocStore.getSnapshot
  );

  const [exporting, setExporting] = useState(false);
  const [editingParagraphIdx, setEditingParagraphIdx] = useState<number | null>(null);
  const [mobileMode, setMobileMode] = useState<"edit" | "preview">("preview");
  const [mobileProofreadOpen, setMobileProofreadOpen] = useState(false);

  useEffect(() => {
    void officialDocStore.init(ctx);
  }, [ctx]);

  const activeDoc = officialDocStore.getActiveDoc();

  useEffect(() => {
    setEditingParagraphIdx(null);
  }, [activeDoc.id]);

  const handleToggleProofread = () => {
    if (state.proofreadActive) {
      officialDocStore.setProofreadActive(false);
    } else {
      const results = officialDocStore.runProofreadOnActive();
      const suggestions = results.filter((a) => a.level === "suggestion" && !a.applied).length;
      ctx.ui.toast(
        suggestions === 1
          ? t("toast.proofreadFoundOne")
          : suggestions > 1
            ? t("toast.proofreadFound", { count: suggestions })
            : t("toast.proofreadPassed"),
        suggestions > 0 ? "info" : "success"
      );
    }
  };

  const handleOpenAiPolish = () => {
    ctx.ui.openAiSidebar(
      t("ai.polishPrompt", {
        type: docTypeLabel(activeDoc.type),
        title: activeDoc.title,
      })
    );
    ctx.ui.toast(t("toast.aiPolishOpened"), "info");
  };

  const handleExportDocx = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await exportOfficialDocumentToDocx(ctx, activeDoc);
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("error.unknown");
      ctx.ui.toast(t("toast.exportFailed", { message: msg }), "error");
    } finally {
      setExporting(false);
    }
  };

  const handleUpdateParagraph = (idx: number, value: string) => {
    officialDocStore.updateDoc(activeDoc.id, (prev) => ({
      paragraphs: prev.paragraphs.map((p, i) => (i === idx ? value : p)),
    }));
  };

  const handleAddParagraph = () => {
    const nextIdx = activeDoc.paragraphs.length;
    officialDocStore.updateDoc(activeDoc.id, (prev) => ({
      paragraphs: [...prev.paragraphs, t("editor.newParagraphPlaceholder")],
    }));
    setEditingParagraphIdx(nextIdx);
  };

  const handleDeleteParagraph = (idx: number) => {
    if (activeDoc.paragraphs.length <= 1) return;
    officialDocStore.updateDoc(activeDoc.id, (prev) => ({
      paragraphs: prev.paragraphs.filter((_, i) => i !== idx),
    }));
    setEditingParagraphIdx(null);
  };

  const handleAcceptAnnotation = (ann: ProofreadAnnotation) => {
    const applied = officialDocStore.applyAnnotation(activeDoc.id, ann.id);
    if (applied) {
      ctx.ui.toast(t("toast.annotationApplied"), "success");
    } else {
      ctx.ui.toast(t("toast.annotationNotFound"), "warning");
    }
  };

  const proofreadAnnotationsPanel = state.proofreadActive ? (
    <div className={`${isMobile ? "w-full" : "w-full lg:w-64"} shrink-0 flex flex-col gap-3`}>
      <div className="flex items-center justify-between text-label-sm font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
        <span>
          {t("proofread.panelTitle", { count: activeDoc.annotations.length })}
        </span>
        <button
          type="button"
          onClick={() => {
            officialDocStore.runProofreadOnActive();
            ctx.ui.toast(t("toast.proofreadRechecked"), "info");
          }}
          className="text-[11px] text-office-blue dark:text-dark-primary hover:underline"
        >
          {t("proofread.recheck")}
        </button>
      </div>

      {activeDoc.annotations.length === 0 ? (
        <div className="p-3 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {t("proofread.empty")}
        </div>
      ) : (
        activeDoc.annotations.map((ann) => (
          <div
            key={ann.id}
            className="p-3 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2"
          >
            <div className="flex items-center gap-1.5 text-label-sm font-medium">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  ann.level === "pass" ? "bg-success" : "bg-warning"
                }`}
              />
              <span className="truncate text-light-on-surface dark:text-dark-on-surface">
                {ann.target}
              </span>
            </div>
            <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {resolveAnnotationNote(ann, t)}
            </p>
            {ann.level === "suggestion" && ann.replacement && !ann.applied && (
              <button
                type="button"
                onClick={() => handleAcceptAnnotation(ann)}
                className="self-start inline-flex items-center gap-1 h-7 px-2.5 rounded-sm bg-office-blue text-white text-[12px] font-medium hover:opacity-90 transition-opacity"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{t("proofread.applySuggestion")}</span>
              </button>
            )}
          </div>
        ))
      )}
    </div>
  ) : null;

  if (isMobile) {
    const pendingSuggestionsCount = activeDoc.annotations.filter(
      (a) => a.level === "suggestion" && !a.applied
    ).length;

    const handleToggleMobileProofreadList = () => {
      if (mobileProofreadOpen) {
        setMobileProofreadOpen(false);
      } else {
        const results = officialDocStore.runProofreadOnActive();
        const suggestions = results.filter(
          (a) => a.level === "suggestion" && !a.applied
        ).length;
        ctx.ui.toast(
          suggestions === 1
            ? t("toast.proofreadFoundOne")
            : suggestions > 1
              ? t("toast.proofreadFound", { count: suggestions })
              : t("toast.proofreadPassed"),
          suggestions > 0 ? "info" : "success"
        );
        setMobileProofreadOpen(true);
      }
    };

    const mobileProofreadList = mobileProofreadOpen ? (
      <div className="border-t border-black/[0.08] dark:border-white/[0.08] pt-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between text-[12px] font-medium text-[#6B7280] dark:text-[#8E95A2]">
          <span>
            {t("proofread.panelTitle", { count: activeDoc.annotations.length })}
          </span>
          <button
            type="button"
            onClick={() => {
              officialDocStore.runProofreadOnActive();
              ctx.ui.toast(t("toast.proofreadRechecked"), "info");
            }}
            className="text-[12px] text-[#1A56DB] dark:text-[#60A5FA] active:opacity-70"
          >
            {t("proofread.recheck")}
          </button>
        </div>

        {activeDoc.annotations.length === 0 ? (
          <div className="py-3 text-[13px] text-[#6B7280] dark:text-[#8E95A2]">
            {t("proofread.empty")}
          </div>
        ) : (
          <div className="divide-y divide-black/[0.07] dark:divide-white/[0.07] border-t border-b border-black/[0.07] dark:border-white/[0.07]">
            {activeDoc.annotations.map((ann) => (
              <div key={ann.id} className="py-3 flex flex-col gap-1.5">
                <div className="flex items-center gap-2 text-[13px] font-medium">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      ann.level === "pass" ? "bg-[#0F8A4B]" : "bg-[#D97706]"
                    }`}
                  />
                  <span className="truncate text-[#111315] dark:text-[#F4F5F7]">
                    {ann.target}
                  </span>
                </div>
                <p className="text-[12px] leading-relaxed text-[#6B7280] dark:text-[#9CA3AF] m-0">
                  {resolveAnnotationNote(ann, t)}
                </p>
                {ann.level === "suggestion" && ann.replacement && !ann.applied && (
                  <button
                    type="button"
                    onClick={() => handleAcceptAnnotation(ann)}
                    className="self-start mt-1 inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-[#1A56DB] text-white text-[12px] font-medium active:scale-[0.98] transition-transform"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{t("proofread.applySuggestion")}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    ) : null;

    return (
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-white dark:bg-[#0D0E10]">
        {/* Single Crisp Header: Row 1 Title + Segmented Switch + AI; Row 2 Red-Underlined Template Strip */}
        <header className="shrink-0 bg-white dark:bg-[#0D0E10] border-b border-black/[0.08] dark:border-white/[0.08]">
          <div className="px-4 pt-2 pb-2.5 flex items-center justify-between gap-2 min-w-0">
            <h1 className="text-[22px] leading-tight font-bold tracking-[-0.02em] text-[#111315] dark:text-[#F4F5F7] shrink-0">
              {t("mobile.title")}
            </h1>

            {/* Centered Refined Segmented Switch: 起草 / 红头预览 */}
            <div
              role="tablist"
              className="inline-flex items-center bg-[#F3F5F8] dark:bg-white/[0.08] p-[3px] rounded-[10px] shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mobileMode === "edit"}
                onClick={() => setMobileMode("edit")}
                className={`h-7 px-3 rounded-[7px] text-[13px] whitespace-nowrap transition-all ${
                  mobileMode === "edit"
                    ? "bg-white dark:bg-[#1E2028] text-[#111315] dark:text-[#F4F5F7] font-medium shadow-xs"
                    : "text-[#6B7280] dark:text-[#9CA3AF]"
                }`}
              >
                {t("mobile.tabEdit")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileMode === "preview"}
                onClick={() => setMobileMode("preview")}
                className={`h-7 px-3 rounded-[7px] text-[13px] whitespace-nowrap transition-all ${
                  mobileMode === "preview"
                    ? "bg-white dark:bg-[#1E2028] text-[#C81E1E] dark:text-[#F87171] font-medium shadow-xs"
                    : "text-[#6B7280] dark:text-[#9CA3AF]"
                }`}
              >
                {t("mobile.tabPreview")}
              </button>
            </div>

            <button
              type="button"
              onClick={() => ctx.ui.openAiSidebar()}
              title={t("mobile.aiAssistant")}
              aria-label={t("mobile.aiAssistant")}
              className="w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center text-[#525866] dark:text-[#9CA3AF] hover:bg-[#F3F5F8] dark:hover:bg-white/[0.06] active:bg-[#E5E7EB]/60 transition-colors"
            >
              <MessageSquare className="w-[18px] h-[18px]" />
            </button>
          </div>

          {/* Row 2: Docked Horizontal Underline Template Strip */}
          <div
            role="tablist"
            aria-label={t("mobile.templateAria")}
            className="px-4 flex items-center gap-5 overflow-x-auto no-scrollbar"
          >
            {state.docs.map((tpl) => {
              const active = tpl.id === activeDoc.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => officialDocStore.setActiveDocId(tpl.id)}
                  className={`relative pb-2.5 pt-1 text-[13px] whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? "text-[#111315] dark:text-[#F4F5F7] font-semibold"
                      : "text-[#6B7280] dark:text-[#8E95A2]"
                  }`}
                >
                  <span>{docTypeLabel(tpl.type)}</span>
                  {active && (
                    <span className="absolute left-0 right-0 bottom-0 h-[2px] rounded-full bg-[#C81E1E]" />
                  )}
                </button>
              );
            })}
          </div>
        </header>

        {/* Mobile Body: Pure White Preview Mode vs Full-Bleed Hairline Edit Mode */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-white dark:bg-[#0D0E10]">
          {mobileMode === "preview" ? (
            <div className="px-4 pt-4 pb-6 flex flex-col gap-4">
              {/* Authentic Official Red-Header Sheet */}
              <div className="w-full rounded-xl bg-white dark:bg-[#14161A] shadow-[0_2px_14px_rgba(17,19,21,0.06)] ring-1 ring-black/[0.07] dark:ring-white/[0.09] px-5 py-7 flex flex-col justify-between selectable-text">
                <div>
                  <div className="text-center pb-1.5 font-serif-doc text-[19px] font-bold tracking-[0.16em] text-[#C81E1E] dark:text-[#F87171] break-words">
                    {activeDoc.header}
                  </div>
                  <div className="text-center mb-2.5 font-serif-doc text-[12px] text-[#525866] dark:text-[#9CA3AF] break-words">
                    {activeDoc.docNo}
                  </div>
                  <div className="border-t-2 border-[#C81E1E] dark:border-[#EF4444] mb-6" />

                  <h2 className="mb-5 text-center font-serif-doc text-[16px] font-bold leading-snug text-[#111315] dark:text-[#F4F5F7] break-words">
                    {activeDoc.title}
                  </h2>

                  <div className="mb-3 font-serif-doc text-[14px] text-[#111315] dark:text-[#F4F5F7] break-words">
                    {activeDoc.recipient}
                  </div>

                  <div className="flex flex-col gap-3 font-serif-doc text-[14px] leading-[1.9] text-[#111315] dark:text-[#E5E7EB]">
                    {activeDoc.paragraphs.map((p, idx) => (
                      <p key={idx} className="indent-[2em] break-words m-0">
                        {state.proofreadActive
                          ? renderHighlightedParagraph(p, activeDoc.annotations)
                          : p}
                      </p>
                    ))}
                  </div>
                </div>

                <div className="mt-10 flex flex-col items-end font-serif-doc text-[14px] leading-relaxed gap-0.5 text-right text-[#111315] dark:text-[#F4F5F7]">
                  <div className="break-words">{activeDoc.signer}</div>
                  <div className="break-words">{activeDoc.date}</div>
                </div>
              </div>

              {/* Quiet Bottom Action Bar under Sheet */}
              <div className="flex items-center justify-between gap-3 pt-0.5">
                <button
                  type="button"
                  onClick={handleToggleMobileProofreadList}
                  className="inline-flex items-center gap-2 h-9 px-2.5 -ml-2.5 rounded-lg text-[13px] font-medium text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F3F5F8] dark:hover:bg-white/[0.06] active:bg-[#E5E7EB]/60 transition-colors min-w-0"
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      pendingSuggestionsCount > 0 ? "bg-[#D97706]" : "bg-[#0F8A4B]"
                    }`}
                  />
                  <span className="tabular-nums truncate">
                    {pendingSuggestionsCount > 0
                      ? t("mobile.proofreadIssues", { count: pendingSuggestionsCount })
                      : t("mobile.proofreadOk")}
                  </span>
                  {mobileProofreadOpen ? (
                    <ChevronUp className="w-3.5 h-3.5 text-[#8E95A2] shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-[#8E95A2] shrink-0" />
                  )}
                </button>

                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExportDocx()}
                  className="h-9 px-3.5 rounded-lg bg-[#1A56DB] text-white text-[13px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 active:scale-[0.98] disabled:opacity-60 transition-all shrink-0 whitespace-nowrap"
                >
                  {exporting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <FileDown className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {exporting ? t("toolbar.exporting") : t("mobile.exportDocxShort")}
                  </span>
                </button>
              </div>

              {mobileProofreadList}
            </div>
          ) : (
            /* Pure White Full-Bleed Hairline Grouped Edit Form */
            <div className="divide-y divide-black/[0.08] dark:divide-white/[0.08] bg-white dark:bg-[#0D0E10]">
              {/* Group 1: Issuing Agency + Doc Number */}
              <div className="px-5 py-4 flex flex-col gap-3.5">
                <label className="flex flex-col gap-1">
                  <span className="text-[12px] font-medium text-[#6B7280] dark:text-[#8E95A2]">
                    {t("field.header")}
                  </span>
                  <input
                    type="text"
                    value={activeDoc.header}
                    onChange={(e) =>
                      officialDocStore.updateDoc(activeDoc.id, () => ({
                        header: e.target.value,
                      }))
                    }
                    className="w-full h-9 px-0 bg-transparent border-0 border-b border-black/[0.08] dark:border-white/[0.08] focus:border-[#C81E1E] focus:outline-none text-[15px] font-medium text-[#C81E1E] dark:text-[#F87171]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[12px] font-medium text-[#6B7280] dark:text-[#8E95A2]">
                    {t("field.docNo")}
                  </span>
                  <input
                    type="text"
                    value={activeDoc.docNo}
                    onChange={(e) =>
                      officialDocStore.updateDoc(activeDoc.id, () => ({
                        docNo: e.target.value,
                      }))
                    }
                    className="w-full h-9 px-0 bg-transparent border-0 border-b border-black/[0.08] dark:border-white/[0.08] focus:border-[#1A56DB] focus:outline-none text-[14px] text-[#111315] dark:text-[#F4F5F7]"
                  />
                </label>
              </div>

              {/* Group 2: Document Title */}
              <div className="px-5 py-4">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-[#6B7280] dark:text-[#8E95A2]">
                    {t("field.title")}
                  </span>
                  <textarea
                    rows={2}
                    value={activeDoc.title}
                    onChange={(e) =>
                      officialDocStore.updateDoc(activeDoc.id, () => ({
                        title: e.target.value,
                      }))
                    }
                    className="w-full px-0 py-1 bg-transparent border-0 focus:outline-none text-[15px] font-medium leading-snug text-[#111315] dark:text-[#F4F5F7] resize-y"
                  />
                </label>
              </div>

              {/* Group 3: Main Recipient */}
              <div className="px-5 py-4">
                <label className="flex flex-col gap-1">
                  <span className="text-[12px] font-medium text-[#6B7280] dark:text-[#8E95A2]">
                    {t("field.recipient")}
                  </span>
                  <input
                    type="text"
                    value={activeDoc.recipient}
                    onChange={(e) =>
                      officialDocStore.updateDoc(activeDoc.id, () => ({
                        recipient: e.target.value,
                      }))
                    }
                    className="w-full h-9 px-0 bg-transparent border-0 focus:outline-none text-[14px] text-[#111315] dark:text-[#F4F5F7]"
                  />
                </label>
              </div>

              {/* Group 4: Body Paragraphs */}
              <div className="px-5 py-4 flex flex-col gap-3">
                <span className="text-[12px] font-medium text-[#6B7280] dark:text-[#8E95A2]">
                  {t("mobile.paragraphsSection")}
                </span>

                <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07]">
                  {activeDoc.paragraphs.map((p, idx) => (
                    <div key={idx} className="py-3 first:pt-0 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[#8E95A2] tabular-nums">
                          {t("field.bodyParagraph", { index: idx + 1 })}
                        </span>
                        {activeDoc.paragraphs.length > 1 && (
                          <button
                            type="button"
                            title={t("editor.deleteParagraph")}
                            aria-label={t("editor.deleteParagraph")}
                            onClick={() => handleDeleteParagraph(idx)}
                            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[#9CA3AF] dark:text-[#6B7280] hover:text-[#DC2626] active:bg-[#F3F5F8] dark:active:bg-white/[0.08] shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={Math.max(3, Math.ceil(p.length / 26))}
                        value={p}
                        onChange={(e) => handleUpdateParagraph(idx, e.target.value)}
                        aria-label={t("field.bodyParagraph", { index: idx + 1 })}
                        className="w-full px-0 py-1 bg-transparent border-0 focus:outline-none text-[14px] leading-[1.75] text-[#111315] dark:text-[#E5E7EB] resize-y"
                      />
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleAddParagraph}
                  className="h-9 px-3 rounded-lg border border-dashed border-black/[0.15] dark:border-white/[0.16] text-[13px] font-medium text-[#1A56DB] dark:text-[#60A5FA] inline-flex items-center justify-center gap-1.5 active:bg-[#F3F5F8] dark:active:bg-white/[0.06] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t("editor.addParagraph")}</span>
                </button>
              </div>

              {/* Group 5: Signer & Date */}
              <div className="px-5 py-4 flex flex-col gap-3.5">
                <label className="flex flex-col gap-1">
                  <span className="text-[12px] font-medium text-[#6B7280] dark:text-[#8E95A2]">
                    {t("field.signer")}
                  </span>
                  <input
                    type="text"
                    value={activeDoc.signer}
                    onChange={(e) =>
                      officialDocStore.updateDoc(activeDoc.id, () => ({
                        signer: e.target.value,
                      }))
                    }
                    className="w-full h-9 px-0 bg-transparent border-0 border-b border-black/[0.08] dark:border-white/[0.08] focus:border-[#1A56DB] focus:outline-none text-[14px] text-[#111315] dark:text-[#F4F5F7]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[12px] font-medium text-[#6B7280] dark:text-[#8E95A2]">
                    {t("field.date")}
                  </span>
                  <input
                    type="text"
                    value={activeDoc.date}
                    onChange={(e) =>
                      officialDocStore.updateDoc(activeDoc.id, () => ({
                        date: e.target.value,
                      }))
                    }
                    className="w-full h-9 px-0 bg-transparent border-0 focus:outline-none text-[14px] text-[#111315] dark:text-[#F4F5F7]"
                  />
                </label>
              </div>

              {/* Group 6: Compact Proofread / AI Polish / Reset Actions */}
              <div className="px-5 py-4 pb-8 flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleMobileProofreadList}
                    className={`h-8 px-3 rounded-lg border text-[13px] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      mobileProofreadOpen
                        ? "bg-[#EEF4FF] dark:bg-[#1A56DB]/20 border-[#1A56DB]/40 text-[#1A56DB] dark:text-[#60A5FA] font-medium"
                        : "bg-white dark:bg-[#0D0E10] border-black/[0.1] dark:border-white/[0.12] text-[#374151] dark:text-[#D1D5DB]"
                    }`}
                  >
                    <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>{t("mobile.proofreadShort")}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenAiPolish}
                    className="h-8 px-3 rounded-lg bg-white dark:bg-[#0D0E10] border border-black/[0.1] dark:border-white/[0.12] text-[13px] text-[#374151] dark:text-[#D1D5DB] inline-flex items-center gap-1.5 whitespace-nowrap active:bg-[#F3F5F8] dark:active:bg-white/[0.06]"
                  >
                    <MessageSquare className="w-3.5 h-3.5 shrink-0 text-[#1A56DB] dark:text-[#60A5FA]" />
                    <span>{t("mobile.aiPolishShort")}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      officialDocStore.resetActiveTemplate();
                      ctx.ui.toast(
                        t("toast.templateReset", { type: docTypeLabel(activeDoc.type) }),
                        "info"
                      );
                    }}
                    className="h-8 px-3 rounded-lg bg-white dark:bg-[#0D0E10] border border-black/[0.1] dark:border-white/[0.12] text-[13px] text-[#6B7280] dark:text-[#9CA3AF] inline-flex items-center gap-1.5 whitespace-nowrap active:bg-[#F3F5F8] dark:active:bg-white/[0.06]"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    <span>{t("mobile.resetShort")}</span>
                  </button>
                </div>

                {mobileProofreadList}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-light-background dark:bg-dark-background">
      {/* Top Quick Actions Bar */}
      <div className="h-11 shrink-0 px-gutter-lg bg-light-surface dark:bg-dark-surface border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
            {t("header.title")}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
            GB/T 9704-2012
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleToggleProofread}
            className={`h-7 px-2.5 rounded-sm border text-label-sm flex items-center gap-1.5 transition-colors ${
              state.proofreadActive
                ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary font-medium"
                : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:border-office-blue"
            }`}
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>{t("toolbar.proofread")}</span>
          </button>

          <button
            type="button"
            onClick={handleOpenAiPolish}
            className="h-7 px-2.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-label-sm text-light-on-surface dark:text-dark-on-surface hover:border-office-blue flex items-center gap-1.5 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary" />
            <span>{t("toolbar.aiPolish")}</span>
          </button>

          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportDocx()}
            className="h-7 px-3 rounded-sm bg-office-blue text-white text-label-sm flex items-center gap-1.5 hover:opacity-90 disabled:opacity-60 transition-opacity"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileDown className="w-3.5 h-3.5" />
            )}
            <span>{exporting ? t("toolbar.exporting") : t("toolbar.exportDocx")}</span>
          </button>
        </div>
      </div>

      {/* Body: Left Template Bar + Center A4 Canvas + Right Proofread Annotations */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <aside className="w-48 shrink-0 border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-gutter-sm flex flex-col justify-between">
            <div className="flex flex-col gap-1">
              <div className="px-2 py-1 text-label-sm font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t("sidebar.templatesTitle")}
              </div>
              {state.docs.map((tpl) => {
                const active = tpl.id === activeDoc.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => officialDocStore.setActiveDocId(tpl.id)}
                    className={`flex items-center justify-between px-2.5 py-2 rounded-sm text-left text-body-sm transition-colors ${
                      active
                        ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                        : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high"
                    }`}
                  >
                    <span>{docTypeLabel(tpl.type)}</span>
                    <span className="font-mono text-[11px] opacity-70 truncate max-w-[84px]">
                      {tpl.docNo.split("〔")[0]}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-light-outline-variant dark:border-dark-outline-variant">
              <button
                type="button"
                onClick={() => {
                  officialDocStore.resetActiveTemplate();
                  ctx.ui.toast(
                    t("toast.templateReset", { type: docTypeLabel(activeDoc.type) }),
                    "info"
                  );
                }}
                className="w-full h-7 px-2 rounded-sm flex items-center justify-center gap-1.5 text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t("sidebar.resetTemplate")}</span>
              </button>
            </div>
          </aside>

        {/* A4 Red-Header Paper Preview (Directly Editable) */}
        <div className="flex-1 overflow-y-auto p-6 flex flex-col lg:flex-row justify-center items-start gap-6">
          <div className="w-full max-w-[640px] min-h-[760px] bg-white text-[#18181B] border border-light-outline-variant shadow-sm px-10 md:px-12 py-12 flex flex-col justify-between selectable-text shrink-0">
            <div>
              {/* Red Header */}
              <div className="text-center pb-2">
                <input
                  type="text"
                  value={activeDoc.header}
                  onChange={(e) =>
                    officialDocStore.updateDoc(activeDoc.id, () => ({
                      header: e.target.value,
                    }))
                  }
                  aria-label={t("field.header")}
                  className="w-full text-center bg-transparent border-0 p-0 font-serif-doc text-[24px] font-bold tracking-[0.22em] text-official-red focus:outline-none focus:bg-red-50/40 rounded-xs"
                />
              </div>

              {/* Document Number */}
              <div className="text-center mb-2">
                <input
                  type="text"
                  value={activeDoc.docNo}
                  onChange={(e) =>
                    officialDocStore.updateDoc(activeDoc.id, () => ({
                      docNo: e.target.value,
                    }))
                  }
                  aria-label={t("field.docNo")}
                  className="w-full text-center bg-transparent border-0 p-0 font-serif-doc text-[13px] text-[#3F3F46] focus:outline-none focus:bg-zinc-50 rounded-xs"
                />
              </div>

              {/* Classic Thick Red Line */}
              <div className="border-t-2 border-official-red mb-8" />

              {/* Document Title */}
              <div className="mb-8 px-2">
                <textarea
                  rows={2}
                  value={activeDoc.title}
                  onChange={(e) =>
                    officialDocStore.updateDoc(activeDoc.id, () => ({
                      title: e.target.value,
                    }))
                  }
                  aria-label={t("field.title")}
                  className="w-full text-center bg-transparent border-0 p-0 resize-none font-serif-doc text-[20px] font-bold leading-snug text-[#18181B] focus:outline-none focus:bg-zinc-50 rounded-xs"
                />
              </div>

              {/* Recipient */}
              <div className="mb-4">
                <input
                  type="text"
                  value={activeDoc.recipient}
                  onChange={(e) =>
                    officialDocStore.updateDoc(activeDoc.id, () => ({
                      recipient: e.target.value,
                    }))
                  }
                  aria-label={t("field.recipient")}
                  className="w-full bg-transparent border-0 p-0 font-serif-doc text-[15px] text-[#18181B] focus:outline-none focus:bg-zinc-50 rounded-xs"
                />
              </div>

              {/* Editable Body Paragraphs */}
              <div className="flex flex-col gap-3.5 font-serif-doc text-[15px] leading-[1.9] text-[#18181B]">
                {activeDoc.paragraphs.map((p, idx) => {
                  const hasHighlight =
                    state.proofreadActive &&
                    activeDoc.annotations.some(
                      (ann) =>
                        ann.level === "suggestion" &&
                        !ann.applied &&
                        ann.target &&
                        p.includes(ann.target)
                    );
                  const isEditing = editingParagraphIdx === idx || !hasHighlight;

                  return (
                    <div key={idx} className="group relative">
                      {!isEditing ? (
                        <p
                          onClick={() => setEditingParagraphIdx(idx)}
                          title={t("editor.clickToEditParagraph")}
                          className="indent-[2em] cursor-text rounded-xs hover:bg-zinc-50/80 transition-colors"
                        >
                          {renderHighlightedParagraph(p, activeDoc.annotations)}
                        </p>
                      ) : (
                        <textarea
                          rows={Math.max(2, Math.ceil(p.length / 32))}
                          value={p}
                          autoFocus={editingParagraphIdx === idx}
                          onBlur={() => setEditingParagraphIdx(null)}
                          onChange={(e) => handleUpdateParagraph(idx, e.target.value)}
                          aria-label={t("field.bodyParagraph", { index: idx + 1 })}
                          className="w-full indent-[2em] bg-transparent border border-transparent hover:border-zinc-200 focus:border-office-blue/50 focus:bg-zinc-50/60 focus:outline-none rounded-xs px-1 py-0.5 resize-y leading-[1.9]"
                        />
                      )}
                      {activeDoc.paragraphs.length > 1 && (
                        <button
                          type="button"
                          title={t("editor.deleteParagraph")}
                          aria-label={t("editor.deleteParagraph")}
                          onClick={() => handleDeleteParagraph(idx)}
                          className="opacity-0 group-hover:opacity-100 absolute -right-7 top-1 w-5 h-5 rounded-xs flex items-center justify-center text-zinc-400 hover:text-red-600 transition-opacity"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={handleAddParagraph}
                  className="self-start inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[12px] font-sans text-zinc-400 hover:text-office-blue hover:bg-zinc-100 transition-colors"
                >
                  <Plus className="w-3 h-3" />
                  <span>{t("editor.addParagraph")}</span>
                </button>
              </div>
            </div>

            {/* Signer & Date */}
            <div className="mt-14 flex flex-col items-end font-serif-doc text-[15px] leading-relaxed pr-2 gap-1">
              <input
                type="text"
                value={activeDoc.signer}
                onChange={(e) =>
                  officialDocStore.updateDoc(activeDoc.id, () => ({
                    signer: e.target.value,
                  }))
                }
                aria-label={t("field.signer")}
                className="w-60 text-right bg-transparent border-0 p-0 text-[#18181B] focus:outline-none focus:bg-zinc-50 rounded-xs"
              />
              <input
                type="text"
                value={activeDoc.date}
                onChange={(e) =>
                  officialDocStore.updateDoc(activeDoc.id, () => ({
                    date: e.target.value,
                  }))
                }
                aria-label={t("field.date")}
                className="w-60 text-right bg-transparent border-0 p-0 text-[#18181B] focus:outline-none focus:bg-zinc-50 rounded-xs"
              />
            </div>
          </div>

          {/* Proofreading Annotations Column */}
          {proofreadAnnotationsPanel}
        </div>
      </div>
    </div>
  );
};
