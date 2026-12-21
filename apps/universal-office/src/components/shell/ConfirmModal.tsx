import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle } from "lucide-react";
import { useT } from "@/i18n";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export function ConfirmModal() {
  const { t } = useT();
  const dialog = useWorkspaceStore((s) => s.confirmDialog);
  const resolveConfirm = useWorkspaceStore((s) => s.resolveConfirm);

  return (
    <AnimatePresence>
      {dialog && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={() => resolveConfirm(false)}
          className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center px-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 4 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md p-gutter-xl rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-xl flex flex-col gap-gutter-md"
          >
            <div className="flex items-start gap-3">
              {dialog.destructive && (
                <div className="w-8 h-8 rounded-sm bg-light-error-container dark:bg-dark-error-container text-light-error dark:text-dark-error flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
              )}
              <div>
                <h3 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  {dialog.title}
                </h3>
                <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant mt-1">
                  {dialog.description}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => resolveConfirm(false)}
                className="h-8 px-3 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-label-sm whitespace-nowrap shrink-0 text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={() => resolveConfirm(true)}
                className={`h-8 px-4 rounded-sm text-white text-label-sm font-medium whitespace-nowrap shrink-0 hover:opacity-90 ${
                  dialog.destructive ? "bg-light-error" : "bg-office-blue"
                }`}
              >
                {t("common.confirm")}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
