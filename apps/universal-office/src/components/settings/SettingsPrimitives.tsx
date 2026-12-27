import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { useLayoutMode } from "@/hooks/useLayoutMode";

export function SettingsPageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  const isMobile = useLayoutMode() === "mobile";

  if (isMobile) {
    if (!subtitle && !action) return null;
    return (
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1">
        {subtitle && (
          <p className="uo-m-sub text-light-on-surface-variant dark:text-dark-on-surface-variant flex-1 min-w-[200px]">
            {subtitle}
          </p>
        )}
        {action && <div className="shrink-0">{action}</div>}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[26px] leading-[34px] font-semibold tracking-[-0.015em] text-light-on-surface dark:text-dark-on-surface">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1.5 text-[14px] leading-[21px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {subtitle}
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function SettingsGroupHeading({
  title,
  first = false,
  action,
}: {
  title: string;
  first?: boolean;
  action?: ReactNode;
}) {
  const isMobile = useLayoutMode() === "mobile";
  return (
    <div
      className={`${
        first ? (isMobile ? "mt-3" : "mt-7") : isMobile ? "mt-7" : "mt-9"
      } pb-2.5 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-3`}
    >
      <h2
        className={`${
          isMobile ? "uo-m-sec" : "text-[14px] leading-[20px]"
        } font-semibold text-light-on-surface dark:text-dark-on-surface`}
      >
        {title}
      </h2>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function SettingsRow({
  title,
  description,
  badge,
  children,
  borderless = false,
  align = "center",
}: {
  title: ReactNode;
  description?: ReactNode;
  badge?: ReactNode;
  children?: ReactNode;
  borderless?: boolean;
  align?: "center" | "start";
}) {
  const isMobile = useLayoutMode() === "mobile";
  return (
    <div
      className={`py-[18px] ${
        borderless
          ? ""
          : "border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80 last:border-b-0"
      } flex flex-wrap sm:flex-nowrap ${
        align === "start" ? "items-start" : "items-center"
      } justify-between gap-x-6 gap-y-3`}
    >
      <div className="min-w-[180px] sm:min-w-0 flex-1">
        <div
          className={`flex items-center flex-wrap gap-2 ${
            isMobile ? "uo-m-title" : "text-[14px] leading-[20px]"
          } font-medium text-light-on-surface dark:text-dark-on-surface`}
        >
          <span>{title}</span>
          {badge}
        </div>
        {description && (
          <div
            className={`mt-0.5 ${
              isMobile ? "uo-m-sub" : "text-[13px] leading-[20px]"
            } text-light-on-surface-variant dark:text-dark-on-surface-variant`}
          >
            {description}
          </div>
        )}
      </div>
      {children !== undefined && (
        <div className="shrink-0 max-w-full flex flex-wrap items-center gap-2">{children}</div>
      )}
    </div>
  );
}

export function SettingsToggle({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[22px] w-[40px] shrink-0 items-center rounded-full border-0 p-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-office-blue/35 disabled:opacity-45 disabled:cursor-not-allowed ${
        checked
          ? "bg-office-blue dark:bg-dark-primary"
          : "bg-[#D4D4D8] dark:bg-[#3F424D]"
      }`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block h-[18px] w-[18px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-transform duration-150 ${
          checked ? "translate-x-[20px]" : "translate-x-[2px]"
        }`}
      />
    </button>
  );
}

export interface PillSelectOption<T extends string = string> {
  value: T;
  label: string;
}

export function SettingsPillSelect<T extends string = string>({
  value,
  onChange,
  options,
  disabled = false,
  ariaLabel,
  minWidth = 148,
  fullWidth = false,
}: {
  value: T;
  onChange: (value: T) => void;
  options: Array<PillSelectOption<T>>;
  disabled?: boolean;
  ariaLabel?: string;
  minWidth?: number;
  fullWidth?: boolean;
}) {
  const isMobile = useLayoutMode() === "mobile";
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    minWidth: number;
    maxWidth: number;
    maxHeight: number;
  }>({ top: 0, left: 0, minWidth: 168, maxWidth: 300, maxHeight: 280 });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? options[0],
    [options, value]
  );

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const safeMaxWidth = Math.max(160, Math.min(340, viewportW - 16));
    const targetWidth = Math.min(
      safeMaxWidth,
      Math.max(rect.width, fullWidth ? rect.width : minWidth, 168)
    );
    const estHeight = Math.min(280, options.length * 36 + 14);
    const spaceBelow = viewportH - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const openUp = spaceBelow < estHeight && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(280, openUp ? spaceAbove : spaceBelow));
    const top = openUp
      ? Math.max(8, rect.top - Math.min(estHeight, maxHeight) - 6)
      : rect.bottom + 6;
    const left = Math.max(8, Math.min(rect.right - targetWidth, viewportW - targetWidth - 8));

    setMenuPos({
      top,
      left,
      minWidth: targetWidth,
      maxWidth: safeMaxWidth,
      maxHeight,
    });
  }, [fullWidth, minWidth, options.length]);

  useEffect(() => {
    if (!open) return;
    updatePosition();

    const handlePointerDown = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleReposition = () => updatePosition();

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);

    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
    }
  }, [disabled, open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        style={fullWidth ? undefined : { minWidth: `min(${minWidth}px, 100%)` }}
        className={`${
          fullWidth
            ? "w-full min-w-0 max-w-none min-h-[38px] py-1.5 sm:h-[34px] sm:py-0 rounded-xl sm:rounded-full"
            : isMobile
            ? "max-w-full min-h-[36px] py-1.5 rounded-full shrink-0"
            : "max-w-full sm:max-w-[260px] h-[34px] rounded-full shrink-0"
        } px-3.5 border border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low hover:border-[#C8C8CC] dark:hover:border-[#4B4F5C] focus:outline-none focus:border-office-blue dark:focus:border-dark-primary ${
          isMobile ? "uo-m-sub" : "text-[13.5px] leading-[20px]"
        } text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-between gap-2.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed`}
      >
        <span className="truncate">{selectedOption?.label ?? ""}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: "fixed",
              top: menuPos.top,
              left: menuPos.left,
              minWidth: menuPos.minWidth,
              maxWidth: menuPos.maxWidth,
              maxHeight: menuPos.maxHeight,
              backgroundColor: "var(--uo-bg-surface)",
            }}
            className="z-[85] overflow-y-auto rounded-[12px] border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_10px_28px_rgba(15,23,42,0.12),0_2px_8px_rgba(15,23,42,0.06)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.48)] p-1.5 flex flex-col gap-0.5"
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full min-h-[34px] px-2.5 py-1.5 rounded-[8px] text-left text-[13.5px] leading-[20px] flex items-center justify-between gap-3 transition-colors ${
                    active
                      ? "bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface font-medium"
                      : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {active && (
                    <Check className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}

export function SettingsPillButton({
  children,
  onClick,
  disabled = false,
  variant = "default",
  title,
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "default" | "primary" | "danger";
  title?: string;
  type?: "button" | "submit";
}) {
  const isMobile = useLayoutMode() === "mobile";
  const variantClasses =
    variant === "primary"
      ? "bg-office-blue text-white border-transparent hover:opacity-90"
      : variant === "danger"
      ? "bg-transparent text-light-error dark:text-dark-error border-light-error/35 dark:border-dark-error/40 hover:bg-light-error/8 dark:hover:bg-dark-error/12"
      : "bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface border-[#E2E2E2] dark:border-dark-outline-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container";

  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`${
        isMobile ? "min-h-[36px] py-1.5 uo-m-sub" : "h-[32px] text-[13px]"
      } px-3.5 rounded-full border font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${variantClasses}`}
    >
      {children}
    </button>
  );
}

export function SettingsDisclosure({
  label,
  open,
  onToggle,
  rightAction,
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  rightAction?: ReactNode;
  children: ReactNode;
}) {
  const isMobile = useLayoutMode() === "mobile";
  return (
    <div className="mt-6">
      <div className="pt-2 flex items-center justify-between gap-4">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className={`py-1.5 inline-flex items-center gap-1 ${
            isMobile ? "uo-m-body" : "text-[13.5px]"
          } text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors`}
        >
          <span>{label}</span>
          <ChevronRight
            className={`w-3.5 h-3.5 transition-transform duration-150 ${
              open ? "rotate-90" : ""
            }`}
          />
        </button>
        {rightAction && <div className="shrink-0">{rightAction}</div>}
      </div>

      {open && (
        <div className="mt-2 border-t border-light-outline-variant dark:border-dark-outline-variant">
          {children}
        </div>
      )}
    </div>
  );
}
