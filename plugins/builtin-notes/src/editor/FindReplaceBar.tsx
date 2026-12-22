import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { ChevronDown, ChevronUp, Replace, Search, X } from "lucide-react";
import {
  findMatchesInDoc,
  findMatchesInText,
  setSearchHighlight,
  type SearchMatch,
} from "./searchHighlightExtension";
import { useNotesI18n } from "../i18n";

export interface FindReplaceBarProps {
  open: boolean;
  mode: "rich" | "markdown";
  readOnly?: boolean;
  editor: Editor | null;
  markdownValue: string;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  initialQuery?: string;
  focusTrigger: number;
  focusReplaceTrigger?: number;
  docRevision?: number;
  onChangeMarkdown: (next: string) => void;
  onClose: () => void;
}

export const FindReplaceBar: React.FC<FindReplaceBarProps> = ({
  open,
  mode,
  readOnly = false,
  editor,
  markdownValue,
  textareaRef,
  initialQuery,
  focusTrigger,
  focusReplaceTrigger = 0,
  docRevision = 0,
  onChangeMarkdown,
  onClose,
}) => {
  const { t } = useNotesI18n();
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const prevFindTriggerRef = useRef(focusTrigger);
  const prevReplaceTriggerRef = useRef(focusReplaceTrigger);
  const [query, setQuery] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [docVersion, setDocVersion] = useState(0);

  const searchOptions = useMemo(
    () => ({ caseSensitive, wholeWord }),
    [caseSensitive, wholeWord]
  );

  // Sync initialQuery and focus Find or Replace input on Ctrl+F / Ctrl+H / toolbar search
  useEffect(() => {
    if (!open) return;
    const replaceTriggered = focusReplaceTrigger !== prevReplaceTriggerRef.current;
    const findTriggered = focusTrigger !== prevFindTriggerRef.current;
    prevReplaceTriggerRef.current = focusReplaceTrigger;
    prevFindTriggerRef.current = focusTrigger;

    if (initialQuery && initialQuery.trim() && (findTriggered || replaceTriggered)) {
      setQuery(initialQuery);
      setActiveIndex(0);
    }

    requestAnimationFrame(() => {
      if (replaceTriggered && !readOnly && replaceInputRef.current) {
        replaceInputRef.current.focus();
        replaceInputRef.current.select();
      } else {
        findInputRef.current?.focus();
        findInputRef.current?.select();
      }
    });
  }, [open, focusTrigger, focusReplaceTrigger, initialQuery, readOnly]);

  // Listen to Rich editor document changes while open so match counter stays live
  useEffect(() => {
    if (!open || mode !== "rich" || !editor) return;
    const handleUpdate = () => setDocVersion((v) => (v + 1) % 100000);
    editor.on("update", handleUpdate);
    return () => {
      editor.off("update", handleUpdate);
    };
  }, [open, mode, editor]);

  const matches: SearchMatch[] = useMemo(() => {
    if (!open || !query) return [];
    if (mode === "markdown") {
      return findMatchesInText(markdownValue, query, searchOptions);
    }
    if (!editor || editor.isDestroyed) return [];
    // Reference docVersion & docRevision so memo recomputes after edits and external syncs
    void docVersion;
    void docRevision;
    return findMatchesInDoc(editor.state.doc, query, searchOptions);
  }, [open, query, mode, markdownValue, editor, docVersion, docRevision, searchOptions]);

  const safeActiveIndex =
    matches.length > 0
      ? ((activeIndex % matches.length) + matches.length) % matches.length
      : 0;

  // Keep Rich-mode ProseMirror decorations synced with query, options & active match
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (!open || mode !== "rich" || !query) {
      setSearchHighlight(editor, "", 0, searchOptions);
      return;
    }
    setSearchHighlight(editor, query, safeActiveIndex, searchOptions);
  }, [editor, open, mode, query, safeActiveIndex, docVersion, docRevision, searchOptions]);

  // Clear decorations on unmount
  useEffect(() => {
    return () => {
      if (editor && !editor.isDestroyed) {
        setSearchHighlight(editor, "", 0);
      }
    };
  }, [editor]);

  const scrollToActiveMatch = useCallback(
    (targetIndex: number, currentMatches: SearchMatch[]) => {
      if (currentMatches.length === 0) return;
      const idx =
        ((targetIndex % currentMatches.length) + currentMatches.length) %
        currentMatches.length;
      const match = currentMatches[idx];
      if (!match) return;

      if (mode === "markdown") {
        const ta = textareaRef.current;
        if (!ta) return;
        const lineIdx = markdownValue.slice(0, match.from).split("\n").length - 1;
        const approxLineHeight = 23.2;
        const targetScrollTop = Math.max(
          0,
          lineIdx * approxLineHeight - ta.clientHeight * 0.35
        );
        ta.scrollTop = targetScrollTop;
        try {
          ta.setSelectionRange(match.from, match.to);
        } catch {
          // Ignore selection errors if textarea is not mounted
        }
        return;
      }

      if (!editor || editor.isDestroyed) return;
      requestAnimationFrame(() => {
        if (editor.isDestroyed) return;
        const activeEl = editor.view.dom.querySelector<HTMLElement>(
          ".uo-find-match-active"
        );
        if (activeEl) {
          activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      });
    },
    [editor, markdownValue, mode, textareaRef]
  );

  // Scroll to active match when query changes (initial match)
  useEffect(() => {
    if (!open || !query || matches.length === 0) return;
    scrollToActiveMatch(safeActiveIndex, matches);
  }, [open, query, safeActiveIndex, matches.length, scrollToActiveMatch]);

  const handleStep = useCallback(
    (delta: number) => {
      if (matches.length === 0) return;
      const nextIdx = (safeActiveIndex + delta + matches.length) % matches.length;
      setActiveIndex(nextIdx);
      scrollToActiveMatch(nextIdx, matches);
    },
    [matches, safeActiveIndex, scrollToActiveMatch]
  );

  const handleReplaceCurrent = useCallback(() => {
    if (readOnly || !query || matches.length === 0) return;
    const target = matches[safeActiveIndex];
    if (!target) return;

    const advancePastSelf =
      findMatchesInText(replaceText, query, searchOptions).length > 0;

    if (mode === "markdown") {
      const next =
        markdownValue.slice(0, target.from) +
        replaceText +
        markdownValue.slice(target.to);
      onChangeMarkdown(next);
      if (advancePastSelf) {
        setActiveIndex((prev) => prev + 1);
      }
      return;
    }

    if (!editor || editor.isDestroyed) return;
    const tr = editor.state.tr.insertText(replaceText, target.from, target.to);
    editor.view.dispatch(tr);
    if (advancePastSelf) {
      setActiveIndex((prev) => prev + 1);
    }
  }, [
    editor,
    markdownValue,
    matches,
    mode,
    onChangeMarkdown,
    query,
    readOnly,
    replaceText,
    safeActiveIndex,
    searchOptions,
  ]);

  const handleReplaceAll = useCallback(() => {
    if (readOnly || !query || matches.length === 0) return;

    if (mode === "markdown") {
      let next = markdownValue;
      for (let i = matches.length - 1; i >= 0; i -= 1) {
        const m = matches[i];
        next = next.slice(0, m.from) + replaceText + next.slice(m.to);
      }
      onChangeMarkdown(next);
      setActiveIndex(0);
      return;
    }

    if (!editor || editor.isDestroyed) return;
    const tr = editor.state.tr;
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const m = matches[i];
      tr.insertText(replaceText, m.from, m.to);
    }
    editor.view.dispatch(tr);
    setActiveIndex(0);
  }, [
    editor,
    markdownValue,
    matches,
    mode,
    onChangeMarkdown,
    query,
    readOnly,
    replaceText,
  ]);

  const handleClose = useCallback(() => {
    if (editor && !editor.isDestroyed) {
      setSearchHighlight(editor, "", 0);
    }
    onClose();
    requestAnimationFrame(() => {
      if (mode === "markdown") {
        textareaRef.current?.focus();
      } else if (editor && !editor.isDestroyed) {
        editor.commands.focus();
      }
    });
  }, [editor, mode, onClose, textareaRef]);

  if (!open) {
    return null;
  }

  const counterText = !query
    ? ""
    : matches.length === 0
      ? "0/0"
      : `${safeActiveIndex + 1}/${matches.length}`;

  return (
    <div
      className="uo-find-bar"
      role="search"
      aria-label={t("find.barAria")}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          handleClose();
        }
      }}
    >
      {/* Find Cluster */}
      <div className="uo-find-field">
        <Search className="w-3.5 h-3.5 uo-find-field-icon" />
        <input
          ref={findInputRef}
          type="text"
          className="uo-find-input"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleStep(e.shiftKey ? -1 : 1);
            }
          }}
          placeholder={t("find.placeholder")}
          aria-label={t("find.inputAria")}
        />
        {counterText && (
          <span
            className={`uo-find-counter ${matches.length === 0 ? "is-empty" : ""}`}
          >
            {counterText}
          </span>
        )}
        <button
          type="button"
          className={`uo-find-toggle-btn${caseSensitive ? " is-active" : ""}`}
          title={t("find.caseSensitive")}
          aria-label={t("find.caseSensitive")}
          aria-pressed={caseSensitive}
          onClick={() => {
            setCaseSensitive((v) => !v);
            setActiveIndex(0);
          }}
        >
          Aa
        </button>
        <button
          type="button"
          className={`uo-find-toggle-btn${wholeWord ? " is-active" : ""}`}
          title={t("find.wholeWord")}
          aria-label={t("find.wholeWord")}
          aria-pressed={wholeWord}
          onClick={() => {
            setWholeWord((v) => !v);
            setActiveIndex(0);
          }}
        >
          Ab
        </button>
      </div>

      <div className="uo-find-nav-group">
        <button
          type="button"
          className="uo-find-icon-btn"
          title={t("find.prevTooltip")}
          disabled={matches.length === 0}
          onClick={() => handleStep(-1)}
        >
          <ChevronUp className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="uo-find-icon-btn"
          title={t("find.nextTooltip")}
          disabled={matches.length === 0}
          onClick={() => handleStep(1)}
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Replace Cluster */}
      {!readOnly && (
        <>
          <span className="uo-editor-toolbar-sep" aria-hidden="true" />
          <div className="uo-find-field">
            <Replace className="w-3.5 h-3.5 uo-find-field-icon" />
            <input
              ref={replaceInputRef}
              type="text"
              className="uo-find-input"
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  handleReplaceCurrent();
                }
              }}
              placeholder={t("find.replacePlaceholder")}
              aria-label={t("find.replaceInputAria")}
            />
          </div>
          <button
            type="button"
            className="uo-find-action-btn"
            disabled={matches.length === 0}
            onClick={handleReplaceCurrent}
          >
            {t("find.replace")}
          </button>
          <button
            type="button"
            className="uo-find-action-btn"
            disabled={matches.length === 0}
            onClick={handleReplaceAll}
          >
            {t("find.replaceAll")}
          </button>
        </>
      )}

      <button
        type="button"
        className="uo-find-icon-btn uo-find-close-btn"
        title={t("find.closeTooltip")}
        aria-label={t("find.closeAria")}
        onClick={handleClose}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
