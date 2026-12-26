import React, { useEffect, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { Check, X } from "lucide-react";
import { useLedgerI18n, type LedgerMessageKey } from "../i18n";
import { ledgerStore } from "../store";
import {
  BOOK_COLORS,
  BOOK_ICON_KEYS,
  BOOK_TEMPLATES,
  CURRENCY_META,
  getBookTemplate,
} from "../templates";
import type {
  BookIconKey,
  BookModuleKey,
  BookTemplate,
  CurrencyCode,
  LedgerBook,
  LedgerBookModules,
} from "../types";
import { BookIcon, LedgerSelect } from "./LedgerPrimitives";

export interface BookFormModalProps {
  ctx: HostContext;
  open: boolean;
  onClose: () => void;
  onCreated: (book: LedgerBook) => void;
}

const MODULE_LIST: Array<{ id: BookModuleKey; required: boolean }> = [
  { id: "overview", required: true },
  { id: "transactions", required: true },
  { id: "analytics", required: false },
  { id: "budget", required: false },
  { id: "reimburse", required: false },
];

export const BookFormModal: React.FC<BookFormModalProps> = ({
  ctx,
  open,
  onClose,
  onCreated,
}) => {
  const { t } = useLedgerI18n(ctx);
  const [templateId, setTemplateId] = useState<BookTemplate["id"]>("personal");
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState<CurrencyCode>("CNY");
  const [icon, setIcon] = useState<BookIconKey>("home");
  const [color, setColor] = useState<string>("#0F766E");
  const [modules, setModules] = useState<LedgerBookModules>(() => ({
    ...getBookTemplate("personal").defaultModules,
  }));

  useEffect(() => {
    if (!open) return;
    const tpl = getBookTemplate("personal");
    setTemplateId("personal");
    setName("");
    setCurrency("CNY");
    setIcon(tpl.icon);
    setColor(tpl.color);
    setModules({ ...tpl.defaultModules });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handlePickTemplate = (tid: BookTemplate["id"]) => {
    const tpl = getBookTemplate(tid);
    setTemplateId(tid);
    setIcon(tpl.icon);
    setColor(tpl.color);
    setModules({ ...tpl.defaultModules });
  };

  const handleToggleModule = (modId: BookModuleKey) => {
    if (modId === "overview" || modId === "transactions") return;
    setModules((prev) => ({ ...prev, [modId]: !prev[modId] }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fallbackName = t(`tpl.${templateId}.name` as LedgerMessageKey);
    const created = ledgerStore.createBook({
      name: name.trim() || fallbackName,
      templateId,
      icon,
      color,
      currency,
      modules,
    });
    ctx.ui.toast(t("toast.bookCreated", { name: created.name }), "success");
    onCreated(created);
    onClose();
  };

  const currencyOptions = (Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => ({
    value: code,
    label: CURRENCY_META[code].label,
  }));

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-full max-w-[600px] max-h-[90vh] rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-elevated)] shadow-2xl flex flex-col overflow-hidden animate-fade-slide"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--uo-border)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-[var(--uo-text-primary)]">
              {t("bookModal.title")}
            </h3>
            <p className="text-label-sm text-[var(--uo-text-muted)] mt-0.5">
              {t("bookModal.subtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("action.close")}
            className="w-7 h-7 rounded-sm inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {/* Name & Currency */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="sm:col-span-2 flex flex-col gap-1.5">
              <span className="text-label-sm font-medium text-[var(--uo-text-primary)]">
                {t("bookModal.nameLabel")}
              </span>
              <input
                type="text"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("bookModal.namePlaceholder")}
                className="h-9 px-3 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-body-sm text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)]"
              />
            </label>

            <div className="flex flex-col gap-1.5">
              <span className="text-label-sm font-medium text-[var(--uo-text-primary)]">
                {t("bookModal.currencyLabel")}
              </span>
              <LedgerSelect
                value={currency}
                options={currencyOptions}
                onChange={(val) => setCurrency(val as CurrencyCode)}
                ariaLabel={t("bookModal.currencyLabel")}
                className="w-full"
              />
            </div>
          </div>

          {/* Step 1: Template Presets */}
          <div className="space-y-2">
            <div className="text-label-sm font-medium text-[var(--uo-text-primary)]">
              {t("bookModal.stepTemplate")}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {BOOK_TEMPLATES.map((tpl) => {
                const selected = templateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => handlePickTemplate(tpl.id)}
                    className={`p-3 rounded-lg border text-left transition-colors ${
                      selected
                        ? "border-[var(--uo-accent)] bg-[var(--uo-accent)]/8"
                        : "border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)]/40"
                    }`}
                  >
                    <div className="flex items-center gap-2 text-label-lg font-semibold text-[var(--uo-text-primary)] mb-1">
                      <span style={{ color: tpl.color }}>
                        <BookIcon icon={tpl.icon} className="w-4 h-4" />
                      </span>
                      <span className="truncate">
                        {t(`tpl.${tpl.id}.name` as LedgerMessageKey)}
                      </span>
                    </div>
                    <p className="text-[11px] leading-snug text-[var(--uo-text-secondary)]">
                      {t(`tpl.${tpl.id}.desc` as LedgerMessageKey)}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Pluggable Modules */}
          <div className="space-y-2">
            <div className="text-label-sm font-medium text-[var(--uo-text-primary)]">
              {t("bookModal.stepModules")}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {MODULE_LIST.map((mod) => {
                const enabled = Boolean(modules[mod.id]);
                return (
                  <button
                    key={mod.id}
                    type="button"
                    disabled={mod.required}
                    onClick={() => handleToggleModule(mod.id)}
                    className={`px-3 py-2.5 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors ${
                      mod.required ? "opacity-70 cursor-default" : "cursor-pointer"
                    } ${
                      enabled
                        ? "border-[var(--uo-accent)] bg-[var(--uo-bg-surface)]"
                        : "border-[var(--uo-border)] bg-[var(--uo-bg-subtle)]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-label-sm font-medium text-[var(--uo-text-primary)] truncate">
                        {t(`module.${mod.id}.name` as LedgerMessageKey)}
                      </div>
                      <div className="text-[11px] text-[var(--uo-text-muted)] truncate">
                        {mod.required
                          ? t("module.requiredBadge")
                          : enabled
                            ? t("module.enabled")
                            : t("module.disabled")}
                      </div>
                    </div>
                    <span
                      className={`w-4 h-4 rounded-xs flex items-center justify-center shrink-0 border ${
                        enabled
                          ? "bg-[var(--uo-accent)] border-[var(--uo-accent)] text-white"
                          : "border-[var(--uo-border)] bg-transparent"
                      }`}
                    >
                      {enabled && <Check className="w-3 h-3" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Icon & Color */}
          <div className="space-y-2">
            <div className="text-label-sm font-medium text-[var(--uo-text-primary)]">
              {t("bookModal.iconColorLabel")}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)]">
              <div className="flex items-center gap-1.5 flex-wrap">
                {BOOK_ICON_KEYS.map((icKey) => {
                  const active = icon === icKey;
                  return (
                    <button
                      key={icKey}
                      type="button"
                      onClick={() => setIcon(icKey)}
                      className={`w-7 h-7 rounded-sm flex items-center justify-center border transition-colors ${
                        active
                          ? "border-[var(--uo-accent)] bg-[var(--uo-bg-surface)]"
                          : "border-transparent text-[var(--uo-text-muted)] hover:bg-[var(--uo-bg-muted)]"
                      }`}
                      style={active ? { color } : undefined}
                    >
                      <BookIcon icon={icKey} className="w-3.5 h-3.5" />
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                {BOOK_COLORS.map((c) => {
                  const active = color === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      aria-label={c}
                      className={`w-5 h-5 rounded-full transition-transform ${
                        active ? "scale-110 ring-2 ring-offset-2 ring-[var(--uo-accent)]" : ""
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-label-sm text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)] transition-colors whitespace-nowrap"
          >
            {t("action.cancel")}
          </button>
          <button
            type="submit"
            className="h-8 px-4 rounded-sm bg-[var(--uo-accent)] text-white text-label-sm font-medium hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            {t("bookModal.createBtn")}
          </button>
        </div>
      </form>
    </div>
  );
};
