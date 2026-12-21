import { CheckCircle2, Loader2, ShieldAlert, XCircle } from "lucide-react";
import { useT } from "@/i18n";
import { agentRuntime } from "@/runtime/agentRuntime";
import type { WriteConfirmationCard } from "@/stores/aiStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export interface ToolConfirmCardProps {
  card: WriteConfirmationCard;
}

export function ToolConfirmCard({ card }: ToolConfirmCardProps) {
  const { t } = useT();
  const openPluginView = useWorkspaceStore((s) => s.openPluginView);

  const confirmLabel =
    card.pluginId === "com.uoffice.ledger"
      ? t("ai.confirmLedger")
      : card.pluginId === "com.uoffice.official-doc"
      ? t("ai.confirmDoc")
      : t("ai.confirmGeneric");

  const doneLabel =
    card.pluginId === "com.uoffice.ledger"
      ? t("ai.doneLedger")
      : card.pluginId === "com.uoffice.official-doc"
      ? t("ai.doneDoc")
      : t("ai.doneGeneric");

  const jumpLabel =
    card.pluginId === "com.uoffice.ledger"
      ? t("ai.jumpLedger")
      : card.pluginId === "com.uoffice.official-doc"
      ? t("ai.jumpDoc")
      : t("ai.jumpGeneric");

  return (
    <div className="p-3 rounded bg-light-surface dark:bg-dark-surface border border-office-blue/50 flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-label-sm font-semibold text-light-on-surface dark:text-dark-on-surface min-w-0">
          <ShieldAlert className="w-3.5 h-3.5 text-office-blue shrink-0" />
          <span className="truncate">{card.title}</span>
        </span>
        {card.items.length > 0 && (
          <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
            {t("ai.confirmItemsCount", { count: card.items.length })}
          </span>
        )}
      </div>

      {card.items.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {card.items.map((item, idx) => (
            <div
              key={`${idx}-${item.label}`}
              className="p-2 rounded-xs bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2 text-[12px]"
            >
              <div className="min-w-0">
                <div className="font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                  {item.label}
                </div>
                {item.detail && (
                  <div className="text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                    {item.detail}
                  </div>
                )}
              </div>
              {item.value && (
                <span className="font-mono font-medium tabular-nums text-light-on-surface dark:text-dark-on-surface shrink-0">
                  {item.value}
                </span>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {card.summary}
        </p>
      )}

      {card.status === "pending" && (
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => agentRuntime.rejectAction(card.id)}
            className="h-7 px-2.5 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-label-sm whitespace-nowrap shrink-0 text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors"
          >
            {t("ai.reject")}
          </button>
          <button
            type="button"
            onClick={() => void agentRuntime.confirmAction(card.id)}
            className="h-7 px-3 rounded-sm bg-office-blue text-white text-label-sm font-medium whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity"
          >
            {confirmLabel}
          </button>
        </div>
      )}

      {card.status === "executing" && (
        <div className="flex items-center gap-1.5 pt-1 text-[12px] text-office-blue dark:text-dark-primary">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>{t("ai.writingLocal")}</span>
        </div>
      )}

      {card.status === "confirmed" && (
        <div className="flex items-center justify-between pt-1 text-[12px] text-light-success dark:text-dark-success font-medium">
          <span className="flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{doneLabel}</span>
          </span>
          {card.targetPluginId && (
            <button
              type="button"
              onClick={() => openPluginView(card.targetPluginId!)}
              className="text-office-blue dark:text-dark-primary hover:underline whitespace-nowrap shrink-0"
            >
              {jumpLabel}
            </button>
          )}
        </div>
      )}

      {card.status === "rejected" && (
        <div className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant pt-1">
          {t("ai.rejectedWrite")}
        </div>
      )}

      {card.status === "error" && (
        <div className="flex items-center justify-between gap-2 pt-1 text-[12px] text-light-error dark:text-dark-error">
          <span className="flex items-center gap-1 truncate">
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{card.errorMessage ?? t("ai.execFailed")}</span>
          </span>
        </div>
      )}
    </div>
  );
}
