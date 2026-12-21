import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Heart,
  Home,
  Plane,
  ShoppingBag,
  Sparkles,
  Wallet,
} from "lucide-react";
import type { BookIconKey, ReimburseStatus } from "../types";
import { getCurrentMonthKey, shiftMonthKey } from "../templates";

export const BookIcon: React.FC<{ icon: BookIconKey; className?: string }> = ({
  icon,
  className = "w-4 h-4",
}) => {
  switch (icon) {
    case "home":
      return <Home className={className} />;
    case "briefcase":
      return <Briefcase className={className} />;
    case "building":
      return <Building2 className={className} />;
    case "sparkles":
      return <Sparkles className={className} />;
    case "plane":
      return <Plane className={className} />;
    case "shopping":
      return <ShoppingBag className={className} />;
    case "heart":
      return <Heart className={className} />;
    case "wallet":
    default:
      return <Wallet className={className} />;
  }
};

export interface LedgerSelectOption {
  value: string;
  label: string;
  dotColor?: string;
}

export interface LedgerSelectProps {
  value: string;
  options: LedgerSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  className?: string;
  compact?: boolean;
}

/**
 * Opaque Portal-rendered custom combobox replacing native <select>
 * to guarantee crisp rendering on Windows WebView2 without clipping.
 */
export const LedgerSelect: React.FC<LedgerSelectProps> = ({
  value,
  options,
  onChange,
  ariaLabel,
  className = "",
  compact = false,
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; minWidth: number; maxHeight: number }>({
    top: 0,
    left: 0,
    minWidth: 140,
    maxHeight: 260,
  });

  const selected = options.find((o) => o.value === value) ?? options[0];

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const estimatedHeight = Math.min(260, options.length * 34 + 12);
    const flipUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    const top = flipUp ? Math.max(8, rect.top - Math.min(estimatedHeight, spaceAbove) - 4) : rect.bottom + 4;
    const maxHeight = Math.max(120, Math.min(260, flipUp ? spaceAbove - 8 : spaceBelow - 4));
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, window.innerWidth - Math.max(rect.width, 160) - 8)
    );
    setPos({
      top,
      left,
      minWidth: Math.max(rect.width, 148),
      maxHeight,
    });
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onScrollOrResize = () => setOpen(false);

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center justify-between gap-2 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-[var(--uo-text-primary)] hover:border-[var(--uo-accent)]/60 transition-colors outline-none ${
          compact ? "h-8 px-2.5 text-label-sm" : "h-9 px-3 text-body-sm"
        } ${className}`}
      >
        <span className="flex items-center gap-2 min-w-0 truncate leading-[20px]">
          {selected?.dotColor && (
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: selected.dotColor }}
            />
          )}
          <span className="truncate">{selected?.label ?? ""}</span>
        </span>
        <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--uo-text-muted)]" />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: "fixed",
              top: `${pos.top}px`,
              left: `${pos.left}px`,
              minWidth: `${pos.minWidth}px`,
              maxHeight: `${pos.maxHeight}px`,
              zIndex: 9999,
            }}
            className="overflow-y-auto py-1 rounded-md border border-[var(--uo-border)] bg-[var(--uo-bg-elevated)] shadow-lg"
          >
            {options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full px-3 py-1.5 text-left text-label-sm flex items-center justify-between gap-2 transition-colors ${
                    isSelected
                      ? "bg-[var(--uo-accent)]/10 text-[var(--uo-accent)] font-medium"
                      : "text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)]"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0 truncate leading-[20px]">
                    {opt.dotColor && (
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: opt.dotColor }}
                      />
                    )}
                    <span className="truncate">{opt.label}</span>
                  </span>
                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
};

export const ReimburseBadge: React.FC<{
  status: ReimburseStatus;
  label: string;
}> = ({ status, label }) => {
  if (status === "none") return null;
  if (status === "pending") {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs text-[11px] font-medium whitespace-nowrap shrink-0 bg-[#B45309]/10 text-[#B45309] dark:bg-[#FBBF24]/15 dark:text-[#FBBF24]">
        <span className="w-1.5 h-1.5 rounded-full bg-current" />
        {label}
      </span>
    );
  }
  if (status === "submitted") {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs text-[11px] font-medium whitespace-nowrap shrink-0 bg-[var(--uo-accent)]/12 text-[var(--uo-accent)]">
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs text-[11px] font-medium whitespace-nowrap shrink-0 bg-[#0F766E]/10 text-[#0F766E] dark:bg-[#34D399]/15 dark:text-[#34D399]">
      {label}
    </span>
  );
};

export const MonthStepper: React.FC<{
  month: string;
  label: string;
  todayLabel: string;
  onChange: (nextMonth: string) => void;
}> = ({ month, label, todayLabel, onChange }) => {
  const currentMonth = getCurrentMonthKey();
  const isCurrent = month === currentMonth;

  return (
    <div className="inline-flex items-center gap-1.5 shrink-0">
      <div className="inline-flex items-center h-7 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-label-sm tabular-nums">
        <button
          type="button"
          onClick={() => onChange(shiftMonthKey(month, -1))}
          aria-label="Previous month"
          className="w-6 h-full inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
        <span className="px-2 font-medium text-[var(--uo-text-primary)] whitespace-nowrap select-none">
          {label}
        </span>
        <button
          type="button"
          onClick={() => onChange(shiftMonthKey(month, 1))}
          aria-label="Next month"
          className="w-6 h-full inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] transition-colors"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
      {!isCurrent && (
        <button
          type="button"
          onClick={() => onChange(currentMonth)}
          className="h-7 px-2 rounded-sm border border-[var(--uo-border)] text-[11px] text-[var(--uo-text-secondary)] hover:text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-subtle)] whitespace-nowrap transition-colors"
        >
          {todayLabel}
        </button>
      )}
    </div>
  );
};
