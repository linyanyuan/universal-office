import React, { useEffect, useMemo, useState } from "react";
import type { LayoutMode } from "@uoffice/plugin-sdk";
import {
  Camera,
  Clock,
  History,
  Lock,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import type { NoteRecord, NoteSnapshot } from "../store";
import { computeLineDiff } from "../diffUtils";
import { countWords, extractSnippet, formatRelativeTime } from "../markdownUtils";
import { useNotesI18n, type NotesMessageKey } from "../i18n";

export interface VersionHistoryDrawerProps {
  open: boolean;
  layoutMode?: LayoutMode;
  note: NoteRecord;
  snapshots: NoteSnapshot[];
  onClose: () => void;
  onSaveSnapshot: (label?: string) => void;
  onRestoreSnapshot: (snapshot: NoteSnapshot) => void;
  onDeleteSnapshot?: (snapshot: NoteSnapshot) => void;
}

function formatExactTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

export const VersionHistoryDrawer: React.FC<VersionHistoryDrawerProps> = ({
  open,
  layoutMode = "desktop",
  note,
  snapshots,
  onClose,
  onSaveSnapshot,
  onRestoreSnapshot,
  onDeleteSnapshot,
}) => {
  const isMobile = layoutMode === "mobile";
  const { locale, t } = useNotesI18n();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<"diff" | "raw">("diff");
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [saveLabelDraft, setSaveLabelDraft] = useState("");

  const resolveSnapshotLabel = (label: string): string => {
    const clean = label.trim();
    if (!clean) return t("snapshot.default");
    const knownMap: Record<string, NotesMessageKey> = {
      手动快照: "snapshot.manual",
      Manual: "snapshot.manual",
      自动快照: "snapshot.auto",
      Auto: "snapshot.auto",
      恢复前备份: "snapshot.beforeRestore",
      "Pre-restore": "snapshot.beforeRestore",
    };
    const key = knownMap[clean];
    return key ? t(key) : clean;
  };

  useEffect(() => {
    setSelectedId(null);
    setPreviewMode("diff");
    setShowSaveForm(false);
    setSaveLabelDraft("");
  }, [note.id]);

  useEffect(() => {
    if (!open) {
      setShowSaveForm(false);
      setSaveLabelDraft("");
    }
  }, [open]);

  // Keep selectedId valid if snapshots list changes
  useEffect(() => {
    if (selectedId && !snapshots.some((s) => s.id === selectedId)) {
      setSelectedId(snapshots[0]?.id ?? null);
    }
  }, [snapshots, selectedId]);

  const sortedSnapshots = useMemo(
    () => [...snapshots].sort((a, b) => b.createdAt - a.createdAt),
    [snapshots]
  );

  const selectedSnapshot = useMemo(
    () => sortedSnapshots.find((s) => s.id === selectedId) ?? null,
    [sortedSnapshots, selectedId]
  );

  const diffResult = useMemo(
    () =>
      selectedSnapshot
        ? computeLineDiff(selectedSnapshot.content, note.content)
        : null,
    [selectedSnapshot, note.content]
  );

  const handleConfirmSave = () => {
    onSaveSnapshot(saveLabelDraft.trim() || undefined);
    setSaveLabelDraft("");
    setShowSaveForm(false);
  };

  if (!open) return null;

  const hasTitleDiff =
    selectedSnapshot !== null && selectedSnapshot.title !== note.title;
  const showNoDiff =
    previewMode === "diff" &&
    diffResult !== null &&
    !diffResult.hasChanges &&
    !hasTitleDiff;

  return (
    <aside
      aria-label={t("history.title")}
      className={
        isMobile
          ? "fixed inset-0 z-40 w-full h-full flex flex-col overflow-hidden bg-light-surface-container-low dark:bg-dark-surface-container-low pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] shadow-xl"
          : "w-80 max-w-full shrink-0 h-full flex flex-col overflow-hidden border-l border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low shadow-[-4px_0_16px_rgba(15,23,42,0.05)] dark:shadow-[-4px_0_20px_rgba(0,0,0,0.28)]"
      }
    >
      {/* Header */}
      <div
        className={`${
          isMobile ? "h-12 px-4 bg-light-surface dark:bg-dark-surface" : "h-10 px-3"
        } shrink-0 flex items-center justify-between gap-2 border-b border-light-outline-variant dark:border-dark-outline-variant`}
      >
        <span
          className={`flex items-center gap-1.5 ${
            isMobile ? "text-[15.5px] font-semibold" : "text-label-sm font-medium"
          } text-light-on-surface dark:text-dark-on-surface min-w-0`}
        >
          <History className={`${isMobile ? "w-4 h-4" : "w-3.5 h-3.5"} shrink-0 text-office-blue dark:text-dark-primary`} />
          <span className="truncate">{t("history.title")}</span>
          {!note.isPrivate && sortedSnapshots.length > 0 && (
            <span className="font-mono text-[11px] tabular-nums text-light-outline dark:text-dark-outline">
              ({sortedSnapshots.length})
            </span>
          )}
        </span>

        <div className="flex items-center gap-1.5 shrink-0">
          {!note.isPrivate && !note.trashed && (
            <button
              type="button"
              onClick={() => setShowSaveForm((prev) => !prev)}
              aria-expanded={showSaveForm}
              title={t("history.saveTooltip")}
              className={`${
                isMobile ? "h-8 px-3 rounded-lg text-[12.5px]" : "h-6 px-2 rounded-sm text-[11px]"
              } bg-office-blue hover:bg-light-primary text-white font-medium inline-flex items-center gap-1 whitespace-nowrap transition-colors duration-150`}
            >
              <Camera className={isMobile ? "w-3.5 h-3.5 shrink-0" : "w-3 h-3 shrink-0"} />
              <span>{t("history.saveBtn")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title={t("history.closeAria")}
            aria-label={t("history.closeAria")}
            className={`${
              isMobile ? "w-9 h-9 rounded-full" : "w-6 h-6 rounded-sm"
            } flex items-center justify-center text-light-outline dark:text-dark-outline hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors`}
          >
            <X className={isMobile ? "w-4.5 h-4.5" : "w-3.5 h-3.5"} />
          </button>
        </div>
      </div>

      {/* Inline Save Snapshot Bar */}
      {showSaveForm && !note.isPrivate && !note.trashed && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleConfirmSave();
          }}
          className="shrink-0 px-2.5 py-2 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex items-center gap-1.5"
        >
          <input
            type="text"
            value={saveLabelDraft}
            onChange={(e) => setSaveLabelDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setSaveLabelDraft("");
                setShowSaveForm(false);
              }
            }}
            placeholder={t("history.notePlaceholder")}
            aria-label={t("history.notePlaceholder")}
            autoFocus
            className="min-w-0 flex-1 h-7 px-2 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-[12px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline/80 dark:placeholder:text-dark-outline/80 focus:outline-none focus:border-office-blue dark:focus:border-dark-primary"
          />
          <button
            type="submit"
            className="h-7 px-2.5 shrink-0 rounded-sm bg-office-blue hover:bg-light-primary text-white text-[11px] font-medium whitespace-nowrap transition-colors duration-150"
          >
            {t("history.confirmSave")}
          </button>
          <button
            type="button"
            onClick={() => {
              setSaveLabelDraft("");
              setShowSaveForm(false);
            }}
            title={t("common.cancel")}
            aria-label={t("common.cancel")}
            className="w-6 h-6 shrink-0 rounded-sm flex items-center justify-center text-light-outline dark:text-dark-outline hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}

      {/* Body */}
      {note.isPrivate ? (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-6 py-10 gap-2.5">
          <div className="w-10 h-10 rounded-md bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center">
            <Lock className="w-4.5 h-4.5" />
          </div>
          <p className="text-label-lg font-medium text-light-on-surface dark:text-dark-on-surface">
            {t("history.privateTitle")}
          </p>
          <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
            {t("history.privateDesc")}
          </p>
        </div>
      ) : sortedSnapshots.length === 0 ? (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-6 py-10 gap-2.5">
          <div className="w-10 h-10 rounded-md bg-light-surface-container dark:bg-dark-surface-container text-light-outline dark:text-dark-outline flex items-center justify-center">
            <History className="w-4.5 h-4.5 opacity-80" />
          </div>
          <p className="text-label-lg font-medium text-light-on-surface dark:text-dark-on-surface">
            {t("history.emptyTitle")}
          </p>
          <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
            {t("history.emptyDesc")}
          </p>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Snapshot List */}
          <div
            className={`${
              selectedSnapshot
                ? "max-h-[44%] border-b border-light-outline-variant dark:border-dark-outline-variant"
                : "flex-1"
            } overflow-y-auto p-2 flex flex-col gap-1`}
          >
            {sortedSnapshots.map((snap) => {
              const isSelected = snap.id === selectedSnapshot?.id;
              const snippet = extractSnippet(snap.content, 64);
              const isManual =
                snap.label.includes("手动") ||
                snap.label.toLowerCase().includes("manual");
              const canDelete = Boolean(onDeleteSnapshot) && !note.trashed;
              const toggleSelect = () =>
                setSelectedId((prev) => (prev === snap.id ? null : snap.id));

              return (
                <div
                  key={snap.id}
                  role="button"
                  tabIndex={0}
                  onClick={toggleSelect}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggleSelect();
                    }
                  }}
                  aria-pressed={isSelected}
                  className={`group w-full text-left px-2.5 py-2 rounded-sm border cursor-pointer transition-colors duration-150 flex flex-col gap-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-office-blue/60 ${
                    isSelected
                      ? "bg-light-surface dark:bg-dark-surface border-office-blue/50 dark:border-dark-primary/50 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                      : "bg-transparent border-transparent hover:bg-light-surface-container-high/70 dark:hover:bg-dark-surface-container-high/70"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <span className="inline-flex items-center gap-1 min-w-0 text-[11px] font-mono tabular-nums text-light-outline dark:text-dark-outline">
                      <Clock className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        {formatRelativeTime(snap.createdAt, locale)}
                      </span>
                      <span className="opacity-70 shrink-0">
                        · {formatExactTime(snap.createdAt)}
                      </span>
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={`px-1.5 py-0.5 rounded-xs text-[10px] leading-none font-medium shrink-0 ${
                          isManual
                            ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                            : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        }`}
                      >
                        {resolveSnapshotLabel(snap.label)}
                      </span>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteSnapshot?.(snap);
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          title={t("history.deleteSnapshotTooltip")}
                          aria-label={t("history.deleteSnapshotAria")}
                          className={`${
                            isMobile
                              ? "w-6 h-6 opacity-100"
                              : "w-5 h-5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                          } rounded-xs inline-flex items-center justify-center shrink-0 text-light-outline dark:text-dark-outline hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-all duration-150`}
                        >
                          <Trash2 className={isMobile ? "w-3.5 h-3.5" : "w-3 h-3"} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div
                    className={`truncate text-body-sm font-medium ${
                      isSelected
                        ? "text-office-blue dark:text-dark-primary"
                        : "text-light-on-surface dark:text-dark-on-surface"
                    }`}
                  >
                    {snap.title || t("common.untitledNote")}
                  </div>
                  <p className="truncate text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {snippet || t("history.emptySnippet")}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Selected Snapshot Preview */}
          {selectedSnapshot && diffResult && (
            <div className="flex-1 min-h-0 flex flex-col bg-light-surface dark:bg-dark-surface">
              <div className="px-3 py-2 shrink-0 border-b border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-light-outline dark:text-dark-outline">
                      {t("history.previewMeta", {
                        words: countWords(selectedSnapshot.content),
                      })}
                    </div>
                    <div className="truncate text-body-sm font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {selectedSnapshot.title || t("common.untitledNote")}
                    </div>
                  </div>
                  {!note.trashed && (
                    <button
                      type="button"
                      onClick={() => onRestoreSnapshot(selectedSnapshot)}
                      className="h-7 px-2.5 shrink-0 rounded-sm bg-office-blue hover:bg-light-primary text-white text-[12px] font-medium inline-flex items-center gap-1 whitespace-nowrap transition-colors duration-150"
                    >
                      <RotateCcw className="w-3 h-3 shrink-0" />
                      <span>{t("history.restoreBtn")}</span>
                    </button>
                  )}
                </div>

                {/* Diff / Raw Segmented Switch */}
                <div
                  role="tablist"
                  className="inline-flex self-start items-center p-0.5 rounded-sm bg-light-surface-container dark:bg-dark-surface-container gap-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewMode === "diff"}
                    onClick={() => setPreviewMode("diff")}
                    className={`h-6 px-2.5 rounded-xs text-[11px] whitespace-nowrap transition-colors duration-150 ${
                      previewMode === "diff"
                        ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                        : "text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
                    }`}
                  >
                    {t("history.modeDiff")}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewMode === "raw"}
                    onClick={() => setPreviewMode("raw")}
                    className={`h-6 px-2.5 rounded-xs text-[11px] whitespace-nowrap transition-colors duration-150 ${
                      previewMode === "raw"
                        ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                        : "text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
                    }`}
                  >
                    {t("history.modeRaw")}
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto">
                {previewMode === "diff" ? (
                  showNoDiff ? (
                    <div className="h-full min-h-24 flex items-center justify-center px-4 py-6 text-center">
                      <p className="text-body-sm text-light-outline dark:text-dark-outline">
                        {t("history.noDiff")}
                      </p>
                    </div>
                  ) : (
                    <div className="py-2 font-mono text-[12px] leading-relaxed selectable-text">
                      {hasTitleDiff && (
                        <div className="mb-1.5 border-b border-light-outline-variant/60 dark:border-dark-outline-variant/60 pb-1.5">
                          <div className="px-3 py-px flex whitespace-pre-wrap break-words bg-rose-500/12 text-rose-800 dark:text-rose-300">
                            <span className="select-none w-4 shrink-0 opacity-75">
                              -
                            </span>
                            <span className="min-w-0 flex-1 font-semibold">
                              {selectedSnapshot.title || t("common.untitledNote")}
                            </span>
                          </div>
                          <div className="px-3 py-px flex whitespace-pre-wrap break-words bg-emerald-500/12 text-emerald-800 dark:text-emerald-300">
                            <span className="select-none w-4 shrink-0 opacity-75">
                              +
                            </span>
                            <span className="min-w-0 flex-1 font-semibold">
                              {note.title || t("common.untitledNote")}
                            </span>
                          </div>
                        </div>
                      )}
                      {diffResult.lines.map((line, idx) => {
                        const rowClass =
                          line.type === "add"
                            ? "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                            : line.type === "remove"
                              ? "bg-rose-500/12 text-rose-800 dark:text-rose-300"
                              : "text-light-on-surface dark:text-dark-on-surface";
                        const prefix =
                          line.type === "add"
                            ? "+"
                            : line.type === "remove"
                              ? "-"
                              : " ";
                        return (
                          <div
                            key={idx}
                            className={`px-3 py-px flex whitespace-pre-wrap break-words ${rowClass}`}
                          >
                            <span className="select-none w-4 shrink-0 opacity-70">
                              {prefix}
                            </span>
                            <span className="min-w-0 flex-1">
                              {line.text || "\u00a0"}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : selectedSnapshot.content.trim() ? (
                  <div className="p-3">
                    <pre className="m-0 whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-light-on-surface dark:text-dark-on-surface selectable-text">
                      {selectedSnapshot.content}
                    </pre>
                  </div>
                ) : (
                  <div className="p-3">
                    <p className="text-body-sm text-light-outline dark:text-dark-outline italic">
                      {t("history.emptyBody")}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Footer */}
      {!note.isPrivate && (
        <div className="shrink-0 px-3 py-1.5 border-t border-light-outline-variant/80 dark:border-dark-outline-variant/80 bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center justify-between gap-2 text-[11px] text-light-outline dark:text-dark-outline">
          <span className="truncate">{t("history.localOnlyHint")}</span>
          {selectedSnapshot && previewMode === "diff" && diffResult && (
            <span className="font-mono tabular-nums shrink-0 whitespace-nowrap">
              {t("history.diffStats", {
                added: diffResult.added,
                removed: diffResult.removed,
              })}
            </span>
          )}
        </div>
      )}
    </aside>
  );
};
