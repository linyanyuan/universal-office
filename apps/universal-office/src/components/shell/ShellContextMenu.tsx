import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export interface ShellContextMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export interface ShellContextMenuSection {
  id: string;
  items: ShellContextMenuItem[];
}

export interface ShellContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  sections: ShellContextMenuSection[];
  onClose: () => void;
}

const VIEWPORT_PADDING = 8;

export function ShellContextMenu({
  open,
  x,
  y,
  sections,
  onClose,
}: ShellContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const visibleSections = useMemo(
    () => sections.filter((section) => section.items.length > 0),
    [sections]
  );

  const flatItems = useMemo(
    () => visibleSections.flatMap((section) => section.items),
    [visibleSections]
  );

  const flatItemsRef = useRef(flatItems);
  flatItemsRef.current = flatItems;

  const [position, setPosition] = useState<{ left: number; top: number }>({
    left: x,
    top: y,
  });
  const [focusedIndex, setFocusedIndex] = useState<number>(-1);
  const focusedIndexRef = useRef(focusedIndex);
  focusedIndexRef.current = focusedIndex;

  useEffect(() => {
    if (open) {
      setFocusedIndex(-1);
    }
  }, [open, x, y]);

  useLayoutEffect(() => {
    if (!open) return;
    const el = menuRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const maxLeft = Math.max(
      VIEWPORT_PADDING,
      window.innerWidth - rect.width - VIEWPORT_PADDING
    );
    const maxTop = Math.max(
      VIEWPORT_PADDING,
      window.innerHeight - rect.height - VIEWPORT_PADDING
    );

    const rawLeft =
      x + rect.width > window.innerWidth - VIEWPORT_PADDING
        ? x - rect.width
        : x;
    const rawTop =
      y + rect.height > window.innerHeight - VIEWPORT_PADDING
        ? y - rect.height
        : y;

    setPosition({
      left: Math.max(VIEWPORT_PADDING, Math.min(rawLeft, maxLeft)),
      top: Math.max(VIEWPORT_PADDING, Math.min(rawTop, maxTop)),
    });
    el.focus({ preventScroll: true });
  }, [open, x, y, visibleSections]);

  useEffect(() => {
    if (!open) return;

    const findNextEnabledIndex = (
      current: number,
      direction: 1 | -1
    ): number => {
      const items = flatItemsRef.current;
      const total = items.length;
      if (total === 0) return -1;

      const start =
        current < 0 || current >= total
          ? direction === 1
            ? 0
            : total - 1
          : (current + direction + total) % total;

      for (let step = 0; step < total; step++) {
        const candidate = (start + step * direction + total) % total;
        if (!items[candidate]?.disabled) {
          return candidate;
        }
      }
      return -1;
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (
        menuRef.current &&
        e.target instanceof Node &&
        menuRef.current.contains(e.target)
      ) {
        return;
      }
      onCloseRef.current();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex((prev) => findNextEnabledIndex(prev, 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex((prev) => findNextEnabledIndex(prev, -1));
        return;
      }
      if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex(findNextEnabledIndex(-1, 1));
        return;
      }
      if (e.key === "End") {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex(findNextEnabledIndex(-1, -1));
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        const idx = focusedIndexRef.current;
        const item = idx >= 0 ? flatItemsRef.current[idx] : undefined;
        if (item && !item.disabled) {
          onCloseRef.current();
          item.onSelect();
        }
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        onCloseRef.current();
      }
    };

    const handleBlur = () => {
      onCloseRef.current();
    };

    const handleResize = () => {
      onCloseRef.current();
    };

    const handleScroll = (e: Event) => {
      if (
        menuRef.current &&
        e.target instanceof Node &&
        menuRef.current.contains(e.target)
      ) {
        return;
      }
      onCloseRef.current();
    };

    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleScroll, true);

    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [open]);

  if (!open || visibleSections.length === 0 || typeof document === "undefined") {
    return null;
  }

  let runningIndex = 0;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
      }}
      className="fixed z-[9999] min-w-[196px] py-1.5 rounded-[10px] border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-high shadow-xl select-none outline-none"
    >
      {visibleSections.map((section, sectionIndex) => (
        <div key={section.id}>
          {sectionIndex > 0 && (
            <div
              role="separator"
              className="my-1.5 h-px bg-light-outline-variant/75 dark:bg-dark-outline-variant/75"
            />
          )}
          <div className="px-1">
            {section.items.map((item) => {
              const itemIndex = runningIndex++;
              const isFocused = itemIndex === focusedIndex && !item.disabled;

              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  aria-disabled={item.disabled || undefined}
                  onMouseEnter={() => {
                    if (!item.disabled) setFocusedIndex(itemIndex);
                  }}
                  onMouseLeave={() => {
                    setFocusedIndex((prev) => (prev === itemIndex ? -1 : prev));
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (item.disabled) return;
                    onClose();
                    item.onSelect();
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-[6px] text-left flex items-center justify-between gap-4 text-[13px] leading-[18px] transition-colors ${
                    item.disabled
                      ? "opacity-40 cursor-not-allowed text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      : item.danger
                      ? isFocused
                        ? "bg-light-error/12 dark:bg-dark-error/18 text-light-error dark:text-dark-error"
                        : "text-light-error dark:text-dark-error hover:bg-light-error/10 dark:hover:bg-dark-error/15"
                      : isFocused
                      ? "bg-black/[0.06] dark:bg-white/[0.09] text-light-on-surface dark:text-dark-on-surface"
                      : "text-light-on-surface dark:text-dark-on-surface hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {item.icon && (
                      <span className="w-3.5 h-3.5 shrink-0 flex items-center justify-center opacity-80">
                        {item.icon}
                      </span>
                    )}
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.shortcut && (
                    <span className="text-[11px] font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant opacity-75 shrink-0">
                      {item.shortcut}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>,
    document.body
  );
}
