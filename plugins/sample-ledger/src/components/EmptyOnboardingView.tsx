import React from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { ArrowRight, Plus, Wallet } from "lucide-react";
import { useLedgerI18n, type LedgerMessageKey } from "../i18n";
import { BOOK_TEMPLATES } from "../templates";
import type { BookModuleKey, BookTemplate } from "../types";
import { BookIcon } from "./LedgerPrimitives";

export interface EmptyOnboardingViewProps {
  ctx: HostContext;
  onQuickCreateTemplate: (templateId: BookTemplate["id"]) => void;
  onOpenCustomModal: () => void;
}

const MODULE_ORDER: BookModuleKey[] = [
  "overview",
  "transactions",
  "analytics",
  "budget",
  "reimburse",
];

export const EmptyOnboardingView: React.FC<EmptyOnboardingViewProps> = ({
  ctx,
  onQuickCreateTemplate,
  onOpenCustomModal,
}) => {
  const { t } = useLedgerI18n(ctx);

  return (
    <div className="flex-1 min-w-0 h-full overflow-y-auto bg-[var(--uo-bg-app)] flex items-center justify-center p-6">
      <div className="w-full max-w-[740px] flex flex-col gap-6">
        <div className="flex flex-col items-start gap-2">
          <div className="w-10 h-10 rounded-lg bg-[var(--uo-accent)]/10 text-[var(--uo-accent)] flex items-center justify-center">
            <Wallet className="w-5 h-5" />
          </div>
          <h1 className="text-[22px] leading-snug font-semibold tracking-tight text-[var(--uo-text-primary)]">
            {t("empty.title")}
          </h1>
          <p className="text-body-sm text-[var(--uo-text-secondary)] max-w-[580px]">
            {t("empty.subtitle")}
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <span className="text-label-sm text-[var(--uo-text-muted)]">
            {t("empty.startWithTemplate")}
          </span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {BOOK_TEMPLATES.map((tpl) => {
              const nameKey = `tpl.${tpl.id}.name` as LedgerMessageKey;
              const descKey = `tpl.${tpl.id}.desc` as LedgerMessageKey;
              const activeMods = MODULE_ORDER.filter((m) => tpl.defaultModules[m]);

              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => onQuickCreateTemplate(tpl.id)}
                  className="group p-4 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)] text-left flex flex-col justify-between gap-3 transition-colors"
                >
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-8 h-8 rounded-md flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor: `${tpl.color}1A`,
                            color: tpl.color,
                          }}
                        >
                          <BookIcon icon={tpl.icon} className="w-4 h-4" />
                        </span>
                        <span className="text-body-md font-semibold text-[var(--uo-text-primary)] truncate">
                          {t(nameKey)}
                        </span>
                      </div>
                      <ArrowRight className="w-4 h-4 text-[var(--uo-text-muted)] group-hover:text-[var(--uo-accent)] group-hover:translate-x-0.5 transition-all shrink-0" />
                    </div>
                    <p className="text-label-sm text-[var(--uo-text-secondary)] leading-relaxed">
                      {t(descKey)}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {activeMods.map((mod) => (
                      <span
                        key={mod}
                        className="px-2 py-0.5 rounded-xs text-[11px] bg-[var(--uo-bg-muted)] text-[var(--uo-text-secondary)] whitespace-nowrap"
                      >
                        {t(`module.${mod}.name` as LedgerMessageKey)}
                      </span>
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[var(--uo-border)]">
          <button
            type="button"
            onClick={onOpenCustomModal}
            className="h-9 px-3.5 rounded-md border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)] text-label-lg font-medium text-[var(--uo-text-primary)] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-[var(--uo-accent)]" />
            <span>{t("empty.customBtn")}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
