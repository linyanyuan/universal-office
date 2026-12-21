import React, { useState } from "react";
import type { LayoutMode } from "@uoffice/plugin-sdk";
import { ListTree, X } from "lucide-react";
import type { TocHeading } from "../markdownUtils";
import { useNotesI18n } from "../i18n";

export interface OutlinePanelProps {
  headings: TocHeading[];
  layoutMode?: LayoutMode;
  onSelectHeading: (index: number) => void;
  onClose?: () => void;
}

export const OutlinePanel: React.FC<OutlinePanelProps> = ({
  headings,
  layoutMode = "desktop",
  onSelectHeading,
  onClose,
}) => {
  const isMobile = layoutMode === "mobile";
  const { t } = useNotesI18n();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const handleSelect = (index: number) => {
    setActiveIndex(index);
    onSelectHeading(index);
    if (isMobile) {
      onClose?.();
    }
  };

  return (
    <aside
      aria-label={t("outline.title")}
      className={
        isMobile
          ? "fixed inset-y-0 right-0 z-30 w-[min(80vw,280px)] h-full flex flex-col overflow-hidden border-l border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low shadow-xl"
          : "w-[208px] shrink-0 h-full flex flex-col overflow-hidden border-l border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
      }
    >
      <div className="h-10 shrink-0 px-3 flex items-center justify-between border-b border-light-outline-variant dark:border-dark-outline-variant">
        <span className="flex items-center gap-1.5 text-label-sm font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <ListTree className="w-3.5 h-3.5 shrink-0" />
          <span>{t("outline.title")}</span>
        </span>
        <div className="flex items-center gap-1.5">
          {headings.length > 0 && (
            <span className="font-mono text-[11px] tabular-nums text-light-outline dark:text-dark-outline">
              {headings.length}
            </span>
          )}
          {isMobile && onClose && (
            <button
              type="button"
              onClick={onClose}
              title={t("common.close")}
              aria-label={t("common.close")}
              className="w-8 h-8 rounded-sm flex items-center justify-center text-light-outline dark:text-dark-outline hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2">
        {headings.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-3 py-8 gap-2">
            <div className="w-8 h-8 rounded-sm bg-light-surface-container dark:bg-dark-surface-container flex items-center justify-center text-light-outline dark:text-dark-outline">
              <ListTree className="w-4 h-4 opacity-70" />
            </div>
            <p className="text-label-sm font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("outline.emptyTitle")}
            </p>
            <p className="text-[11px] leading-relaxed text-light-outline dark:text-dark-outline">
              {t("outline.emptyDescPrefix")}
              <span className="font-mono">#</span> /{" "}
              <span className="font-mono">##</span> /{" "}
              <span className="font-mono">###</span>
              {t("outline.emptyDescSuffix")}
            </p>
          </div>
        ) : (
          <nav className="flex flex-col gap-0.5">
            {headings.map((heading) => {
              const isSelected = activeIndex === heading.index;
              const indentClass =
                heading.level <= 1
                  ? "pl-2 font-medium text-light-on-surface dark:text-dark-on-surface"
                  : heading.level === 2
                    ? "pl-5 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    : "pl-8 text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant";

              return (
                <button
                  key={`${heading.index}-${heading.level}-${heading.text}`}
                  type="button"
                  onClick={() => handleSelect(heading.index)}
                  title={heading.text}
                  className={`group w-full text-left pr-2 py-1.5 rounded-sm text-body-sm transition-colors duration-150 flex items-baseline gap-1.5 ${indentClass} ${
                    isSelected
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                      : "hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  <span className="font-mono text-[10px] shrink-0 opacity-45 group-hover:opacity-75">
                    H{Math.min(Math.max(heading.level, 1), 6)}
                  </span>
                  <span className="truncate">{heading.text}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>
    </aside>
  );
};
