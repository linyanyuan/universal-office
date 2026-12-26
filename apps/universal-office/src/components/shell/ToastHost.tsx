import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import { useLayoutMode } from "@/hooks/useLayoutMode";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export function ToastHost() {
  const layoutMode = useLayoutMode();
  const toasts = useWorkspaceStore((s) => s.toasts);
  const dismissToast = useWorkspaceStore((s) => s.dismissToast);

  return (
    <div
      className={`fixed ${
        layoutMode === "mobile"
          ? "bottom-[var(--uo-mobile-dock-clearance,calc(84px+env(safe-area-inset-bottom,0px)))]"
          : "bottom-9"
      } left-1/2 -translate-x-1/2 z-[90] flex flex-col items-center gap-2 pointer-events-none w-max max-w-[calc(100vw-2rem)]`}
    >
      <AnimatePresence>
        {toasts.map((t) => {
          const IconComp =
            t.variant === "error"
              ? XCircle
              : t.variant === "warning"
              ? AlertTriangle
              : t.variant === "info"
              ? Info
              : CheckCircle2;
          const iconColor =
            t.variant === "error"
              ? "text-light-error dark:text-dark-error"
              : t.variant === "warning"
              ? "text-light-warning dark:text-dark-warning"
              : t.variant === "info"
              ? "text-office-blue dark:text-dark-primary"
              : "text-light-success dark:text-dark-success";

          return (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.16 }}
              onClick={() => dismissToast(t.id)}
              className="pointer-events-auto cursor-pointer px-3.5 py-2 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-md flex items-center gap-2 text-body-sm text-light-on-surface dark:text-dark-on-surface max-w-sm"
            >
              <IconComp className={`w-4 h-4 shrink-0 ${iconColor}`} />
              <span>{t.message}</span>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
