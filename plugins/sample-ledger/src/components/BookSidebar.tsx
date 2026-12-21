import React from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { PanelLeftClose, PanelLeftOpen, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { useLedgerI18n } from "../i18n";
import { ledgerStore } from "../store";
import type { LedgerBook } from "../types";
import { BookIcon } from "./LedgerPrimitives";

export interface BookSidebarProps {
  ctx: HostContext;
  books: LedgerBook[];
  activeBookId: string;
  activeMonth: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectBook: (bookId: string) => void;
  onOpenCreateBook: () => void;
  onOpenBookSettings: (bookId: string) => void;
  onDeleteBook: (book: LedgerBook) => void;
}

export const BookSidebar: React.FC<BookSidebarProps> = ({
  ctx,
  books,
  activeBookId,
  activeMonth,
  collapsed,
  onToggleCollapse,
  onSelectBook,
  onOpenCreateBook,
  onOpenBookSettings,
  onDeleteBook,
}) => {
  const { t, formatMoney } = useLedgerI18n(ctx);

  if (collapsed) {
    return (
      <aside className="w-[46px] shrink-0 h-full border-r border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] flex flex-col items-center justify-between py-2.5 select-none">
        <div className="flex flex-col items-center gap-1.5 w-full px-1.5">
          <button
            type="button"
            onClick={onToggleCollapse}
            title={t("sidebar.expand")}
            aria-label={t("sidebar.expand")}
            className="w-8 h-8 rounded-sm inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)] transition-colors"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>

          <div className="w-5 h-px bg-[var(--uo-border)] my-0.5" />

          {books.map((book) => {
            const active = book.id === activeBookId;
            return (
              <button
                key={book.id}
                type="button"
                onClick={() => onSelectBook(book.id)}
                title={book.name}
                aria-label={book.name}
                className={`w-8 h-8 rounded-md inline-flex items-center justify-center transition-colors border ${
                  active
                    ? "bg-[var(--uo-bg-surface)] border-[var(--uo-border)] shadow-2xs"
                    : "border-transparent hover:bg-[var(--uo-bg-muted)]"
                }`}
                style={{ color: book.color }}
              >
                <BookIcon icon={book.icon} className="w-4 h-4" />
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onOpenCreateBook}
          title={t("sidebar.newBookBtn")}
          aria-label={t("sidebar.newBookBtn")}
          className="w-8 h-8 rounded-md inline-flex items-center justify-center text-[var(--uo-text-secondary)] hover:text-[var(--uo-accent)] hover:bg-[var(--uo-bg-muted)] transition-colors"
        >
          <Plus className="w-4 h-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside className="w-[228px] shrink-0 h-full border-r border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] flex flex-col justify-between select-none">
      <div className="flex-1 min-h-0 flex flex-col">
        {/* Header */}
        <div className="h-[46px] shrink-0 px-3 flex items-center justify-between gap-2 border-b border-[var(--uo-border)]">
          <span className="text-[12px] font-semibold text-[var(--uo-text-secondary)] truncate">
            {t("sidebar.myBooks")}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onOpenCreateBook}
              className="h-6 px-1.5 rounded-xs inline-flex items-center gap-1 text-[11px] font-medium text-[var(--uo-accent)] hover:bg-[var(--uo-accent)]/10 transition-colors whitespace-nowrap"
            >
              <Plus className="w-3 h-3 shrink-0" />
              <span>{t("sidebar.newShort")}</span>
            </button>
            <button
              type="button"
              onClick={onToggleCollapse}
              title={t("sidebar.collapse")}
              aria-label={t("sidebar.collapse")}
              className="w-6 h-6 rounded-xs inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)] transition-colors"
            >
              <PanelLeftClose className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Scrollable Book List */}
        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1">
          {books.map((book) => {
            const active = book.id === activeBookId;
            const monthExpense = ledgerStore.getBookMonthlyExpense(book.id, activeMonth);
            const moduleCount = Object.values(book.modules).filter(Boolean).length;

            return (
              <div
                key={book.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectBook(book.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectBook(book.id);
                  }
                }}
                className={`group w-full p-2.5 rounded-lg border text-left cursor-pointer transition-colors ${
                  active
                    ? "bg-[var(--uo-bg-surface)] border-[var(--uo-border)]"
                    : "bg-transparent border-transparent hover:bg-[var(--uo-bg-muted)]/60"
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-6 h-6 rounded-sm flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: `${book.color}1A`,
                        color: book.color,
                      }}
                    >
                      <BookIcon icon={book.icon} className="w-3.5 h-3.5" />
                    </span>
                    <span
                      className={`text-label-lg truncate ${
                        active
                          ? "font-semibold text-[var(--uo-text-primary)]"
                          : "font-medium text-[var(--uo-text-secondary)]"
                      }`}
                    >
                      {book.name}
                    </span>
                  </div>

                  {/* Discoverable quick actions: settings & delete */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className={`flex items-center gap-0.5 shrink-0 transition-opacity ${
                      active ? "opacity-80 hover:opacity-100" : "opacity-0 group-hover:opacity-100"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenBookSettings(book.id)}
                      title={t("tab.settings")}
                      aria-label={t("tab.settings")}
                      className="w-5.5 h-5.5 p-0.5 rounded-xs inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)]"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteBook(book)}
                      title={t("bookSettings.deleteBookBtn")}
                      aria-label={t("bookSettings.deleteBookBtn")}
                      className="w-5.5 h-5.5 p-0.5 rounded-xs inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[#DC2626] dark:hover:text-[#F87171] hover:bg-[#DC2626]/10"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 pl-8 flex items-center justify-between gap-2 text-[11px] tabular-nums text-[var(--uo-text-muted)]">
                  <span className="truncate">
                    {t("sidebar.monthExpense", {
                      amount: formatMoney(monthExpense, book.currency, 0),
                    })}
                  </span>
                  <span className="whitespace-nowrap shrink-0">
                    {t("sidebar.moduleCount", { count: moduleCount })}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Footer CTA */}
      <div className="p-2.5 border-t border-[var(--uo-border)] shrink-0">
        <button
          type="button"
          onClick={onOpenCreateBook}
          className="w-full h-8 px-2.5 rounded-md border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)]/60 text-label-sm font-medium text-[var(--uo-text-primary)] inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5 text-[var(--uo-accent)] shrink-0" />
          <span>{t("sidebar.newBookBtn")}</span>
        </button>
      </div>
    </aside>
  );
};
