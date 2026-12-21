import React, { useEffect, useMemo, useState } from "react";
import type { LayoutMode } from "@uoffice/plugin-sdk";
import {
  Camera,
  Clock,
  History,
  Lock,
  RotateCcw,
  X,
} from "lucide-react";
import type { NoteRecord, NoteSnapshot } from "../store";
import { countWords, extractSnippet, formatRelativeTime } from "../markdownUtils";
import { useNotesI18n, type NotesMessageKey } from "../i18n";

export interface VersionHistoryDrawerProps {
  open: boolean;
  layoutMode?: LayoutMode;
  note: NoteRecord;
  snapshots: NoteSnapshot[];
  onClose: () => void;
  onSaveSnapshot: () => void;
  onRestoreSnapshot: (snapshot: NoteSnapshot) => void;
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
}) => {
  const isMobile = layoutMode === "mobile";
  const { locale, t } = useNotesI18n();
  const [selectedId, setSelectedId] = useState<string | null>(null);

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
  }, [note.id]);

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

  if (!open) return null;

  return (
    <aside
      aria-label={t("history.title")}
      className={
        isMobile
          ? "fixed inset-0 sm:static z-30 w-full sm:w-80 shrink-0 h-full flex flex-col overflow-hidden bg-light-surface-container-low dark:bg-dark-surface-container-low shadow-xl"
          : "w-80 max-w-full shrink-0 h-full flex flex-col overflow-hidden border-l border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low shadow-[-4px_0_16px_rgba(15,23,42,0.05)] dark:shadow-[-4px_0_20px_rgba(0,0,0,0.28)]"
      }
    >
      {/* Header */}
      <div className="h-10 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-light-outline-variant dark:border-dark-outline-variant">
        <span className="flex items-center gap-1.5 text-label-sm font-medium text-light-on-surface dark:text-dark-on-surface min-w-0">
          <History className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary" />
          <span className="truncate">{t("history.title")}</span>
          {!note.isPrivate && sortedSnapshots.length > 0 && (
            <span className="font-mono text-[11px] tabular-nums text-light-outline dark:text-dark-outline">
              ({sortedSnapshots.length})
            </span>
          )}
        </span>

        <div className="flex items-center gap-1 shrink-0">
          {!note.isPrivate && !note.trashed && (
            <button
              type="button"
              onClick={onSaveSnapshot}
              title={t("history.saveTooltip")}
              className="h-6 px-2 rounded-sm bg-office-blue hover:bg-light-primary text-white text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap transition-colors duration-150"
            >
              <Camera className="w-3 h-3 shrink-0" />
              <span>{t("history.saveBtn")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title={t("history.closeAria")}
            aria-label={t("history.closeAria")}
            className={`${
              isMobile ? "w-8 h-8" : "w-6 h-6"
            } rounded-sm flex items-center justify-center text-light-outline dark:text-dark-outline hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors`}
          >
            <X className={isMobile ? "w-4 h-4" : "w-3.5 h-3.5"} />
          </button>
        </div>
      </div>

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
              selectedSnapshot ? "max-h-[44%] border-b border-light-outline-variant dark:border-dark-outline-variant" : "flex-1"
            } overflow-y-auto p-2 flex flex-col gap-1`}
          >
            {sortedSnapshots.map((snap) => {
              const isSelected = snap.id === selectedSnapshot?.id;
              const snippet = extractSnippet(snap.content, 64);
              const isManual =
                snap.label.includes("手动") ||
                snap.label.toLowerCase().includes("manual");
              return (
                <button
                  key={snap.id}
                  type="button"
                  onClick={() =>
                    setSelectedId((prev) => (prev === snap.id ? null : snap.id))
                  }
                  className={`w-full text-left px-2.5 py-2 rounded-sm border transition-colors duration-150 flex flex-col gap-1 ${
                    isSelected
                      ? "bg-light-surface dark:bg-dark-surface border-office-blue/50 dark:border-dark-primary/50 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                      : "bg-transparent border-transparent hover:bg-light-surface-container-high/70 dark:hover:bg-dark-surface-container-high/70"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-light-outline dark:text-dark-outline">
                      <Clock className="w-3 h-3 shrink-0" />
                      <span>{formatRelativeTime(snap.createdAt, locale)}</span>
                      <span className="opacity-70">
                        · {formatExactTime(snap.createdAt)}
                      </span>
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-xs text-[10px] leading-none font-medium shrink-0 ${
                        isManual
                          ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                          : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      }`}
                    >
                      {resolveSnapshotLabel(snap.label)}
                    </span>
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
                </button>
              );
            })}
          </div>

          {/* Selected Snapshot Preview */}
          {selectedSnapshot && (
            <div className="flex-1 min-h-0 flex flex-col bg-light-surface dark:bg-dark-surface">
              <div className="px-3 py-2 shrink-0 border-b border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex items-center justify-between gap-2">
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

              <div className="flex-1 min-h-0 overflow-y-auto p-3">
                {selectedSnapshot.content.trim() ? (
                  <pre className="m-0 whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-light-on-surface dark:text-dark-on-surface selectable-text">
                    {selectedSnapshot.content}
                  </pre>
                ) : (
                  <p className="text-body-sm text-light-outline dark:text-dark-outline italic">
                    {t("history.emptyBody")}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
