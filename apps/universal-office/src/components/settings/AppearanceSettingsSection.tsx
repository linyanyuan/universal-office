import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  Image as ImageIcon,
  Loader2,
  Palette,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { useIsAndroid, useLayoutMode } from "@/hooks/useLayoutMode";
import { useT } from "@/i18n";
import { isSafeColorLiteral } from "@/runtime/themeLoader";
import { tauriBridge, type SystemFontInfo } from "@/services/tauriBridge";
import { extractErrorMessage, usePluginStore } from "@/stores/pluginStore";
import {
  CODE_FONT_PRESETS,
  REPLY_FONT_PRESETS,
  UI_FONT_PRESETS,
  resolveFontStack,
  useSettingsStore,
  type AccentColor,
  type FontPresetOption,
  type LightPalette,
  type ThemePreference,
  type UiZoomLevel,
} from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import {
  SettingsDisclosure,
  SettingsGroupHeading,
  SettingsPageHeader,
  SettingsPillSelect,
  SettingsRow,
  SettingsToggle,
} from "./SettingsPrimitives";

const ACCENT_OPTIONS: {
  value: AccentColor;
  swatchHex: string;
  i18nKey:
    | "settings.appearance.accentBlue"
    | "settings.appearance.accentEmerald"
    | "settings.appearance.accentIndigo"
    | "settings.appearance.accentAmber"
    | "settings.appearance.accentSlate";
}[] = [
  { value: "blue", swatchHex: "#2563EB", i18nKey: "settings.appearance.accentBlue" },
  { value: "emerald", swatchHex: "#0F766E", i18nKey: "settings.appearance.accentEmerald" },
  { value: "indigo", swatchHex: "#4338CA", i18nKey: "settings.appearance.accentIndigo" },
  { value: "amber", swatchHex: "#B45309", i18nKey: "settings.appearance.accentAmber" },
  { value: "slate", swatchHex: "#334155", i18nKey: "settings.appearance.accentSlate" },
];

const ZOOM_OPTIONS: UiZoomLevel[] = [90, 100, 110, 120];
const UI_FONT_SIZES = [13, 14, 15, 16] as const;
const REPLY_FONT_SIZES = [12, 13, 14, 15, 16] as const;
const CODE_FONT_SIZES = [11, 12, 13, 14, 15] as const;

export interface MarketplaceDeepLinkTarget {
  nav: "themes" | "dev" | "installed";
  devMode?: "plugin" | "skill" | "theme";
  detailPluginId?: string;
}

function ThemeSwatchThumbnail({
  swatches,
  active,
  hasArtwork = false,
  artworkLabel,
  loading = false,
}: {
  swatches: string[];
  active: boolean;
  hasArtwork?: boolean;
  artworkLabel?: string;
  loading?: boolean;
}) {
  const bgApp = swatches[0] ?? "#F3F4F6";
  const bgSurface = swatches[1] ?? "#FFFFFF";
  const accent = swatches[2] ?? "#2563EB";
  const textPrimary = swatches[3] ?? "#1F2937";

  return (
    <span
      className="relative w-full h-[54px] rounded-[8px] overflow-hidden border border-black/10 dark:border-white/10 flex select-none"
      aria-hidden="true"
    >
      {/* Zone 1: App Sidebar / Navigation Rail */}
      <span
        className="w-[27%] h-full p-[6px] flex flex-col gap-[4px] border-r border-black/10"
        style={{ backgroundColor: bgApp }}
      >
        <span
          className="h-[4px] w-[72%] rounded-full"
          style={{ backgroundColor: accent, opacity: 0.9 }}
        />
        <span
          className="h-[3px] w-full rounded-full"
          style={{ backgroundColor: textPrimary, opacity: 0.25 }}
        />
        <span
          className="h-[3px] w-[80%] rounded-full"
          style={{ backgroundColor: textPrimary, opacity: 0.18 }}
        />
      </span>

      {/* Zone 2 & 3: Main Surface + Accent Action Pill */}
      <span
        className="flex-1 h-full p-[6px] flex flex-col gap-[4px]"
        style={{ backgroundColor: bgSurface }}
      >
        <span
          className="h-[4.5px] w-[58%] rounded-full"
          style={{ backgroundColor: textPrimary, opacity: 0.78 }}
        />
        <span
          className="h-[3px] w-[86%] rounded-full"
          style={{ backgroundColor: textPrimary, opacity: 0.22 }}
        />
        <span
          className="h-[3px] w-[66%] rounded-full"
          style={{ backgroundColor: textPrimary, opacity: 0.16 }}
        />
        <span
          className="mt-auto h-[6px] w-[22px] rounded-full self-end"
          style={{ backgroundColor: accent }}
        />
      </span>

      {/* Artwork indicator badge */}
      {hasArtwork && (
        <span className="absolute bottom-1 left-1 px-1.5 py-[1px] rounded-full bg-black/60 text-white text-[9.5px] leading-[14px] font-medium inline-flex items-center gap-0.5 backdrop-blur-[2px] whitespace-nowrap shrink-0">
          <ImageIcon className="w-2.5 h-2.5 shrink-0" />
          {artworkLabel && <span>{artworkLabel}</span>}
        </span>
      )}

      {/* Active check or applying spinner */}
      {loading ? (
        <span className="absolute inset-0 bg-black/20 flex items-center justify-center">
          <Loader2 className="w-4 h-4 text-white animate-spin" />
        </span>
      ) : active ? (
        <span className="absolute top-1 right-1 w-[18px] h-[18px] rounded-full bg-office-blue dark:bg-dark-primary text-white shadow-sm flex items-center justify-center">
          <Check className="w-3 h-3" strokeWidth={2.5} />
        </span>
      ) : null}
    </span>
  );
}

function ThemeMiniPreview({ mode }: { mode: ThemePreference }) {
  if (mode === "light") {
    return (
      <span className="w-full h-full flex bg-[#FFFFFF] overflow-hidden" aria-hidden="true">
        <span className="w-[22px] h-full bg-[#F5F5F6] border-r border-[#E6E7EB] p-[5px] flex flex-col gap-[3.5px]">
          <span className="h-[3.5px] w-full rounded-full bg-[#D4D6DC]" />
          <span className="h-[3.5px] w-[72%] rounded-full bg-[#E4E5EA]" />
          <span className="h-[3.5px] w-[85%] rounded-full bg-[#E4E5EA]" />
        </span>
        <span className="flex-1 h-full p-[6px] flex flex-col gap-[4.5px]">
          <span className="h-[5px] w-[52%] rounded-full bg-[#27272A]/80" />
          <span className="h-[3.5px] w-[88%] rounded-full bg-[#E4E5EA]" />
          <span className="h-[3.5px] w-[70%] rounded-full bg-[#ECECF0]" />
          <span className="mt-auto h-[6px] w-[20px] rounded-full bg-office-blue/85 self-end" />
        </span>
      </span>
    );
  }

  if (mode === "dark") {
    return (
      <span className="w-full h-full flex bg-[#16171C] overflow-hidden" aria-hidden="true">
        <span className="w-[22px] h-full bg-[#1E2028] border-r border-[#2C2F3A] p-[5px] flex flex-col gap-[3.5px]">
          <span className="h-[3.5px] w-full rounded-full bg-[#444857]" />
          <span className="h-[3.5px] w-[72%] rounded-full bg-[#303340]" />
          <span className="h-[3.5px] w-[85%] rounded-full bg-[#303340]" />
        </span>
        <span className="flex-1 h-full p-[6px] flex flex-col gap-[4.5px]">
          <span className="h-[5px] w-[52%] rounded-full bg-[#E4E5EA]/85" />
          <span className="h-[3.5px] w-[88%] rounded-full bg-[#323644]" />
          <span className="h-[3.5px] w-[70%] rounded-full bg-[#282B36]" />
          <span className="mt-auto h-[6px] w-[20px] rounded-full bg-office-blue self-end" />
        </span>
      </span>
    );
  }

  // System: split half light / half dark
  return (
    <span className="w-full h-full flex overflow-hidden" aria-hidden="true">
      <span className="w-1/2 h-full flex bg-[#FFFFFF] border-r border-[#D4D6DC]/80">
        <span className="w-[14px] h-full bg-[#F5F5F6] border-r border-[#E6E7EB] p-[4px] flex flex-col gap-[3.5px]">
          <span className="h-[3.5px] w-full rounded-full bg-[#D4D6DC]" />
          <span className="h-[3.5px] w-[75%] rounded-full bg-[#E4E5EA]" />
        </span>
        <span className="flex-1 p-[5px] flex flex-col gap-[4px]">
          <span className="h-[4.5px] w-[80%] rounded-full bg-[#27272A]/80" />
          <span className="h-[3.5px] w-full rounded-full bg-[#E4E5EA]" />
          <span className="h-[3.5px] w-[70%] rounded-full bg-[#ECECF0]" />
        </span>
      </span>
      <span className="w-1/2 h-full flex bg-[#16171C]">
        <span className="flex-1 p-[5px] flex flex-col gap-[4px]">
          <span className="h-[4.5px] w-[75%] rounded-full bg-[#E4E5EA]/85" />
          <span className="h-[3.5px] w-full rounded-full bg-[#323644]" />
          <span className="h-[3.5px] w-[65%] rounded-full bg-[#282B36]" />
          <span className="mt-auto h-[5.5px] w-[16px] rounded-full bg-office-blue self-end" />
        </span>
      </span>
    </span>
  );
}

interface AccentPickerProps {
  value: AccentColor;
  onChange: (next: AccentColor) => void;
  disabled?: boolean;
  ariaLabel: string;
}

function AccentPicker({
  value,
  onChange,
  disabled = false,
  ariaLabel,
}: AccentPickerProps) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 176,
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const activeOption = useMemo(
    () => ACCENT_OPTIONS.find((opt) => opt.value === value) ?? ACCENT_OPTIONS[0],
    [value]
  );

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const width = Math.min(Math.max(rect.width, 176), viewportW - 16);
    const left = Math.max(8, Math.min(rect.right - width, viewportW - width - 8));
    const estHeight = 200;
    const spaceBelow = viewportH - rect.bottom - 10;

    setMenuPos({
      top: spaceBelow >= estHeight ? rect.bottom + 6 : Math.max(8, rect.top - estHeight - 6),
      left,
      width,
    });
  }, []);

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
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="h-[34px] min-w-[148px] px-3.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low hover:border-office-blue/60 dark:hover:border-dark-primary/60 focus:outline-none focus:border-office-blue dark:focus:border-dark-primary text-[13.5px] leading-[20px] text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-between gap-2.5 whitespace-nowrap transition-colors shrink-0 disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:border-light-outline-variant dark:disabled:hover:border-dark-outline-variant"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <span
            className="w-3 h-3 rounded-full shrink-0 ring-1 ring-black/10 dark:ring-white/15"
            style={{ backgroundColor: activeOption.swatchHex }}
          />
          <span className="truncate">{t(activeOption.i18nKey)}</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0 transition-transform ${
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
              width: menuPos.width,
              backgroundColor: "var(--uo-bg-surface)",
            }}
            className="z-[80] rounded-[12px] border border-light-outline-variant dark:border-dark-outline-variant shadow-xl p-1.5 flex flex-col gap-0.5"
          >
            {ACCENT_OPTIONS.map((opt) => {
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
                  className={`w-full min-h-[34px] px-2.5 py-1.5 rounded-[8px] text-left text-[13.5px] leading-[20px] flex items-center justify-between gap-2 transition-colors ${
                    active
                      ? "bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface font-medium"
                      : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full shrink-0 ring-1 ring-black/10 dark:ring-white/15"
                      style={{ backgroundColor: opt.swatchHex }}
                    />
                    <span className="truncate">{t(opt.i18nKey)}</span>
                  </span>
                  {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}

interface FontPickerProps {
  slot: "ui" | "code" | "reply";
  value: string;
  presets: FontPresetOption[];
  systemFonts: SystemFontInfo[];
  loadingFonts: boolean;
  onChange: (family: string) => void;
  onOpenLoad: () => void;
  onRefreshFonts: () => void;
  ariaLabel?: string;
}

function FontPicker({
  slot,
  value,
  presets,
  systemFonts,
  loadingFonts,
  onChange,
  onOpenLoad,
  onRefreshFonts,
  ariaLabel,
}: FontPickerProps) {
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  }>({ top: 0, left: 0, width: 280, maxHeight: 320 });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const width = Math.min(Math.max(rect.width, 260), viewportW - 16);
    const left = Math.max(8, Math.min(rect.right - width, viewportW - width - 8));
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;

    if (spaceBelow >= 220 || spaceBelow >= spaceAbove) {
      setMenuPos({
        top: rect.bottom + 6,
        left,
        width,
        maxHeight: Math.max(180, Math.min(340, spaceBelow)),
      });
    } else {
      const height = Math.max(180, Math.min(340, spaceAbove));
      setMenuPos({
        top: Math.max(8, rect.top - height - 6),
        left,
        width,
        maxHeight: height,
      });
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    onOpenLoad();
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });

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
  }, [open, onOpenLoad, updatePosition]);

  const selectedLabel = useMemo(() => {
    const preset = presets.find((p) => p.value === value);
    if (preset) {
      return locale === "en-US" ? preset.labelEn : preset.labelZh;
    }
    if (value === "system") return t("settings.appearance.followSystemDefault");
    if (value === "inherit") return t("settings.appearance.followUiFont");
    return value;
  }, [presets, value, locale, t]);

  const selectedFontStack = useMemo(() => {
    if (value === "system" || value === "inherit") return undefined;
    return resolveFontStack(slot, value) ?? undefined;
  }, [slot, value]);

  const presetValuesSet = useMemo(
    () => new Set(presets.map((p) => p.value.toLowerCase())),
    [presets]
  );

  const query = search.trim().toLowerCase();

  const filteredPresets = useMemo(() => {
    if (!query) return presets;
    return presets.filter(
      (p) =>
        p.value.toLowerCase().includes(query) ||
        p.labelZh.toLowerCase().includes(query) ||
        p.labelEn.toLowerCase().includes(query)
    );
  }, [presets, query]);

  const filteredLocalFonts = useMemo(() => {
    const base = systemFonts.filter((f) => !presetValuesSet.has(f.family.toLowerCase()));
    const matched = query
      ? base.filter((f) => f.family.toLowerCase().includes(query))
      : base;

    return [...matched].sort((a, b) => {
      if (slot === "code") {
        if (a.isMono !== b.isMono) return a.isMono ? -1 : 1;
        return a.family.localeCompare(b.family);
      }
      // For UI / Reply slots: non-mono CJK first, then non-mono Latin, then mono
      if (a.isMono !== b.isMono) return a.isMono ? 1 : -1;
      if (a.isCjk !== b.isCjk) return a.isCjk ? -1 : 1;
      return a.family.localeCompare(b.family);
    });
  }, [systemFonts, presetValuesSet, query, slot]);

  const handleSelect = (family: string) => {
    onChange(family);
    setOpen(false);
    setSearch("");
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="h-[34px] w-[196px] max-w-[calc(100vw-136px)] sm:w-[216px] sm:max-w-none pl-3.5 pr-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low hover:border-office-blue/60 dark:hover:border-dark-primary/60 focus:outline-none focus:border-office-blue dark:focus:border-dark-primary text-[13.5px] leading-[20px] text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-between gap-2 whitespace-nowrap transition-colors shrink-0"
      >
        <span className="truncate" style={{ fontFamily: selectedFontStack }}>
          {selectedLabel}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0 transition-transform ${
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
              width: menuPos.width,
              maxHeight: menuPos.maxHeight,
              backgroundColor: "var(--uo-bg-surface)",
            }}
            className="z-[80] rounded-[12px] border border-light-outline-variant dark:border-dark-outline-variant shadow-xl flex flex-col overflow-hidden"
          >
            {/* Search & Refresh Bar */}
            <div className="p-2 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center gap-1.5 shrink-0">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("settings.appearance.fontSearchPlaceholder")}
                  className="w-full h-7 pl-7 pr-6 rounded-full bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-light-on-surface-variant hover:text-light-on-surface"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                disabled={loadingFonts}
                onClick={onRefreshFonts}
                title={t("settings.appearance.refreshFonts")}
                aria-label={t("settings.appearance.refreshFonts")}
                className="w-7 h-7 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingFonts ? "animate-spin" : ""}`} />
              </button>
            </div>

            {/* Scrollable Options */}
            <div className="flex-1 min-h-0 overflow-y-auto p-1.5 flex flex-col gap-1">
              {filteredPresets.length > 0 && (
                <div className="flex flex-col gap-0.5">
                  <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("settings.appearance.presetsGroup")}
                  </div>
                  {filteredPresets.map((preset) => {
                    const active = value === preset.value;
                    const label = locale === "en-US" ? preset.labelEn : preset.labelZh;
                    return (
                      <button
                        key={`preset-${preset.value}`}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => handleSelect(preset.value)}
                        className={`w-full px-2.5 py-1.5 rounded-[8px] text-left text-[12.5px] flex items-center justify-between gap-2 transition-colors ${
                          active
                            ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                            : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                        }`}
                      >
                        <span
                          className="truncate"
                          style={{
                            fontFamily:
                              preset.value === "system" || preset.value === "inherit"
                                ? undefined
                                : preset.stack ?? undefined,
                          }}
                        >
                          {label}
                        </span>
                        {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Installed Local Fonts */}
              <div className="flex flex-col gap-0.5 mt-1">
                <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-center justify-between">
                  <span>{t("settings.appearance.localFontsGroup")}</span>
                  {systemFonts.length > 0 && (
                    <span className="font-mono tabular-nums">{filteredLocalFonts.length}</span>
                  )}
                </div>

                {loadingFonts && systemFonts.length === 0 ? (
                  <div className="px-2 py-4 text-center text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-center justify-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{t("settings.appearance.loadingFonts")}</span>
                  </div>
                ) : filteredLocalFonts.length > 0 ? (
                  filteredLocalFonts.map((font) => {
                    const active = value === font.family;
                    return (
                      <button
                        key={`local-${font.family}`}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => handleSelect(font.family)}
                        className={`w-full px-2.5 py-1.5 rounded-[8px] text-left text-[12.5px] flex items-center justify-between gap-2 transition-colors ${
                          active
                            ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                            : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                        }`}
                      >
                        <span
                          className="truncate"
                          style={{ fontFamily: `"${font.family}", var(--uo-font-ui)` }}
                        >
                          {font.family}
                        </span>
                        <span className="flex items-center gap-1 shrink-0">
                          {font.isMono && (
                            <span className="px-1.5 py-0.2 rounded-full bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant/60 dark:border-dark-outline-variant/60 font-mono text-[9px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                              Mono
                            </span>
                          )}
                          {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </span>
                      </button>
                    );
                  })
                ) : filteredPresets.length === 0 ? (
                  <div className="px-2 py-4 text-center text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("settings.appearance.noMatchingFonts")}
                  </div>
                ) : null}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

export function AppearanceSettingsSection() {
  const { t, locale } = useT();
  const isAndroid = useIsAndroid();
  const isMobile = useLayoutMode() === "mobile";

  const preferences = useSettingsStore((s) => s.preferences);
  const resolvedTheme = useSettingsStore((s) => s.theme);
  const systemFonts = useSettingsStore((s) => s.systemFonts);
  const loadingSystemFonts = useSettingsStore((s) => s.loadingSystemFonts);

  const setThemePreference = useSettingsStore((s) => s.setThemePreference);
  const updatePreferences = useSettingsStore((s) => s.updatePreferences);
  const loadSystemFonts = useSettingsStore((s) => s.loadSystemFonts);
  const resetAppearancePreferences = useSettingsStore(
    (s) => s.resetAppearancePreferences
  );
  const clearCustomTheme = useSettingsStore((s) => s.clearCustomTheme);
  const plugins = usePluginStore((s) => s.plugins);
  const applyThemeExtension = usePluginStore((s) => s.applyThemeExtension);
  const installedThemes = useMemo(
    () =>
      plugins
        .filter((p) => p.installed && p.enabled && p.kind === "theme")
        .flatMap((p) =>
          (p.manifest?.contributes?.themes ?? []).map((th) => ({
            pluginId: p.id,
            themeId: th.id,
            label: locale === "en-US" && th.labelEn ? th.labelEn : th.label,
            modes: th.modes,
            swatches: (
              th.previewSwatches ?? ["#F3F4F6", "#FFFFFF", "#2563EB", "#111827"]
            ).filter((hex) => isSafeColorLiteral(hex)),
          }))
        ),
    [plugins, locale]
  );
  const activeThemeItem = useMemo(() => {
    const ref = preferences.activeThemeRef;
    if (!ref) return null;
    return (
      installedThemes.find(
        (th) => th.pluginId === ref.pluginId && th.themeId === ref.themeId
      ) ?? null
    );
  }, [installedThemes, preferences.activeThemeRef]);

  const hasActiveExternalTheme = Boolean(preferences.activeThemeRef);
  const hasActiveThemeArtwork = Boolean(
    preferences.activeThemeRef &&
      (preferences.bootThemeArtwork?.light?.backgroundImage ||
        preferences.bootThemeArtwork?.dark?.backgroundImage ||
        (preferences.bootThemeArtwork?.light?.decorations?.length ?? 0) > 0 ||
        (preferences.bootThemeArtwork?.dark?.decorations?.length ?? 0) > 0)
  );

  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const addToast = useWorkspaceStore((s) => s.addToast);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [applyingThemeKey, setApplyingThemeKey] = useState<string | null>(null);
  const [themeArtworkMap, setThemeArtworkMap] = useState<Record<string, boolean>>({});

  const openMarketplaceTarget = useCallback(
    (target: MarketplaceDeepLinkTarget) => {
      if (typeof window !== "undefined") {
        (
          window as Window & {
            __uofficePendingMarketplaceTarget?: MarketplaceDeepLinkTarget;
          }
        ).__uofficePendingMarketplaceTarget = target;
      }
      openSystemView("marketplace");
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("uoffice:open-marketplace-target", { detail: target })
        );
      }
    },
    [openSystemView]
  );

  useEffect(() => {
    let cancelled = false;
    const themesToCheck = installedThemes.filter(
      (th) => th.modes?.light || th.modes?.dark
    );
    if (themesToCheck.length === 0) return;

    const paletteHasArtwork = (raw: string): boolean => {
      if (!raw) return false;
      try {
        const parsed = JSON.parse(raw) as {
          artwork?: { backgroundImage?: unknown; decorations?: unknown[] };
        };
        const art = parsed?.artwork;
        if (!art || typeof art !== "object") return false;
        const hasBg =
          typeof art.backgroundImage === "string" &&
          art.backgroundImage.trim().length > 0;
        const hasDeco =
          Array.isArray(art.decorations) && art.decorations.length > 0;
        return hasBg || hasDeco;
      } catch {
        return false;
      }
    };

    void Promise.all(
      themesToCheck.map(async (th) => {
        const key = `${th.pluginId}:${th.themeId}`;
        const paths = [th.modes?.light, th.modes?.dark].filter(
          (p): p is string => typeof p === "string" && p.length > 0
        );
        for (const relPath of paths) {
          try {
            const raw = await tauriBridge.pluginReadThemePalette(
              th.pluginId,
              relPath
            );
            if (paletteHasArtwork(raw)) {
              return [key, true] as const;
            }
          } catch {
            // Ignore probe failure for individual palette files
          }
        }
        return [key, false] as const;
      })
    ).then((entries) => {
      if (cancelled) return;
      setThemeArtworkMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [k, v] of entries) {
          if (next[k] !== v) {
            next[k] = v;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [installedThemes]);

  const activeAccentHex = useMemo(
    () =>
      ACCENT_OPTIONS.find((opt) => opt.value === preferences.accentColor)
        ?.swatchHex ?? ACCENT_OPTIONS[0].swatchHex,
    [preferences.accentColor]
  );

  const defaultThemeSwatches = useMemo(() => {
    if (resolvedTheme === "dark") {
      return ["#16171C", "#1E2028", activeAccentHex, "#E4E5EA"];
    }
    if (preferences.lightPalette === "eyecare") {
      return ["#F3EFE6", "#FAF7F0", activeAccentHex, "#2C2925"];
    }
    return ["#F5F5F6", "#FFFFFF", activeAccentHex, "#1F2329"];
  }, [resolvedTheme, preferences.lightPalette, activeAccentHex]);

  const handleApplyThemeCard = useCallback(
    async (pluginId: string, themeId: string) => {
      const key = `${pluginId}:${themeId}`;
      setApplyingThemeKey(key);
      try {
        await applyThemeExtension(pluginId, themeId);
      } catch (err) {
        addToast(extractErrorMessage(err), "error");
      } finally {
        setApplyingThemeKey((prev) => (prev === key ? null : prev));
      }
    },
    [applyThemeExtension, addToast]
  );

  useEffect(() => {
    void loadSystemFonts();
  }, [loadSystemFonts]);

  const handleOpenLoadFonts = useCallback(() => {
    void loadSystemFonts();
  }, [loadSystemFonts]);

  const handleRefreshFonts = useCallback(() => {
    void loadSystemFonts(true);
  }, [loadSystemFonts]);

  const handleResetAppearance = () => {
    resetAppearancePreferences();
    addToast(t("settings.appearance.resetAppearanceDone"), "info");
  };

  const lightPaletteOptions = useMemo(
    () => [
      { value: "paper" as LightPalette, label: t("settings.appearance.palettePaper") },
      { value: "eyecare" as LightPalette, label: t("settings.appearance.paletteEyecare") },
    ],
    [t]
  );

  const uiSizeOptions = useMemo(
    () =>
      UI_FONT_SIZES.map((sz) => ({
        value: String(sz),
        label: `${sz}px`,
      })),
    []
  );

  const replySizeOptions = useMemo(
    () =>
      REPLY_FONT_SIZES.map((sz) => ({
        value: String(sz),
        label: `${sz}px`,
      })),
    []
  );

  const codeSizeOptions = useMemo(
    () =>
      CODE_FONT_SIZES.map((sz) => ({
        value: String(sz),
        label: `${sz}px`,
      })),
    []
  );

  const zoomSelectOptions = useMemo(
    () =>
      ZOOM_OPTIONS.map((zoom) => ({
        value: String(zoom),
        label: `${zoom}%`,
      })),
    []
  );

  const themeChoices: { value: ThemePreference; label: string }[] = [
    { value: "system", label: t("settings.appearance.modeSystem") },
    { value: "light", label: t("settings.appearance.modeLight") },
    { value: "dark", label: t("settings.appearance.modeDark") },
  ];

  const resetDefaultsButton = (
    <button
      type="button"
      onClick={handleResetAppearance}
      className="py-1.5 text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
    >
      {t("settings.common.resetToDefaults")}
    </button>
  );

  return (
    <div className="flex flex-col">
      <SettingsPageHeader
        title={t("settings.appearance.title")}
        subtitle={t("settings.appearance.subtitle")}
      />

      {/* 1. Visual Style */}
      <SettingsGroupHeading title={t("settings.appearance.themeSection")} first />
      <div>
        {/* Theme Gallery (System Default + Installed Theme Packs + Marketplace/Studio CTA) */}
        <div className="py-[18px] border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center flex-wrap gap-2 text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface">
                <span>{t("settings.appearance.customThemesLabel")}</span>
                {hasActiveExternalTheme && (
                  <span className="px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-[11px] font-medium text-office-blue dark:text-dark-primary whitespace-nowrap shrink-0">
                    {activeThemeItem?.label ?? preferences.activeThemeRef?.themeId}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {activeThemeItem
                  ? t("settings.appearance.customThemeActiveHint", {
                      name: activeThemeItem.label,
                    })
                  : preferences.activeThemeRef
                  ? `${preferences.activeThemeRef.pluginId} (${preferences.activeThemeRef.themeId})`
                  : t("settings.appearance.themeGalleryDesc")}
              </p>
            </div>
            {hasActiveExternalTheme && !activeThemeItem && (
              <button
                type="button"
                onClick={() => clearCustomTheme()}
                className="h-7 px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue/60 dark:hover:border-dark-primary/60 whitespace-nowrap shrink-0 transition-colors"
              >
                {t("settings.appearance.customThemeResetBtn")}
              </button>
            )}
          </div>

          <div className="mt-3.5 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
            {/* System Default Card */}
            <button
              type="button"
              aria-pressed={!hasActiveExternalTheme}
              onClick={() => clearCustomTheme()}
              className={`group text-left rounded-[12px] p-2 border transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-office-blue/40 flex flex-col gap-2 ${
                !hasActiveExternalTheme
                  ? "border-office-blue dark:border-dark-primary ring-2 ring-office-blue/20 dark:ring-dark-primary/25 bg-light-secondary-container/45 dark:bg-dark-secondary-container/45"
                  : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low hover:border-office-blue/55 dark:hover:border-dark-primary/55"
              }`}
            >
              <ThemeSwatchThumbnail
                swatches={defaultThemeSwatches}
                active={!hasActiveExternalTheme}
              />
              <div className="px-0.5 flex items-center justify-between gap-1 min-w-0">
                <span
                  className={`text-[12.5px] leading-[18px] truncate ${
                    !hasActiveExternalTheme
                      ? "font-semibold text-office-blue dark:text-dark-primary"
                      : "font-medium text-light-on-surface dark:text-dark-on-surface"
                  }`}
                >
                  {t("settings.appearance.customThemeDefault")}
                </span>
              </div>
            </button>

            {/* Installed Theme Pack Cards */}
            {installedThemes.map((th) => {
              const themeKey = `${th.pluginId}:${th.themeId}`;
              const active =
                preferences.activeThemeRef?.pluginId === th.pluginId &&
                preferences.activeThemeRef?.themeId === th.themeId;
              const cardHasArtwork = active
                ? hasActiveThemeArtwork
                : Boolean(themeArtworkMap[themeKey]);
              const isApplying = applyingThemeKey === themeKey;

              return (
                <div
                  key={themeKey}
                  className={`group relative rounded-[12px] p-2 border transition-all flex flex-col gap-2 ${
                    active
                      ? "border-office-blue dark:border-dark-primary ring-2 ring-office-blue/20 dark:ring-dark-primary/25 bg-light-secondary-container/45 dark:bg-dark-secondary-container/45"
                      : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low hover:border-office-blue/55 dark:hover:border-dark-primary/55"
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={active}
                    disabled={isApplying}
                    onClick={() => void handleApplyThemeCard(th.pluginId, th.themeId)}
                    className="w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-office-blue/40 rounded-[8px] flex flex-col gap-2"
                  >
                    <ThemeSwatchThumbnail
                      swatches={th.swatches}
                      active={active}
                      hasArtwork={cardHasArtwork}
                      artworkLabel={t("settings.appearance.themeArtworkBadge")}
                      loading={isApplying}
                    />
                    <span
                      className={`px-0.5 pr-6 text-[12.5px] leading-[18px] truncate block ${
                        active
                          ? "font-semibold text-office-blue dark:text-dark-primary"
                          : "font-medium text-light-on-surface dark:text-dark-on-surface"
                      }`}
                    >
                      {th.label}
                    </span>
                  </button>

                  {/* Lightweight Manage Theme Action (deep-links to Extensions detail drawer) */}
                  <button
                    type="button"
                    title={t("settings.appearance.manageThemeAction")}
                    aria-label={`${t("settings.appearance.manageThemeAction")}: ${th.label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      openMarketplaceTarget({
                        nav: "themes",
                        detailPluginId: th.pluginId,
                      });
                    }}
                    className={`absolute bottom-1.5 right-1.5 w-6 h-6 rounded-md inline-flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-opacity whitespace-nowrap shrink-0 ${
                      active || isMobile || isAndroid
                        ? "opacity-90"
                        : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100"
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}

            {/* Dashed Marketplace & Theme Studio Entry Card */}
            <div className="rounded-[12px] p-2 border border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/45 dark:bg-dark-surface-container-low/35 hover:border-office-blue/55 dark:hover:border-dark-primary/55 transition-colors flex flex-col justify-between gap-1.5 min-h-[96px]">
              <button
                type="button"
                onClick={() => openMarketplaceTarget({ nav: "themes" })}
                className="flex-1 w-full rounded-[8px] px-2 py-1.5 flex flex-col items-center justify-center gap-1 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary hover:bg-light-surface-container/70 dark:hover:bg-dark-surface-container/60 transition-colors"
              >
                <Palette className="w-4 h-4 shrink-0" />
                <span className="text-[12px] font-medium whitespace-nowrap shrink-0">
                  {t("settings.appearance.getMoreThemes")}
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  openMarketplaceTarget({ nav: "dev", devMode: "theme" })
                }
                className="w-full h-[24px] px-2 rounded-[6px] border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60 inline-flex items-center justify-center gap-1 text-[11px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3 h-3 shrink-0" />
                <span>{t("settings.appearance.openThemeStudio")}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Color Mode */}
        <SettingsRow
          title={t("settings.appearance.colorModeLabel")}
          description={t("settings.appearance.colorModeDesc")}
        >
          <div className="flex items-center gap-2.5">
            {themeChoices.map(({ value, label }) => {
              const active = preferences.themePreference === value;
              return (
                <button
                  key={value}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={active}
                  onClick={() => setThemePreference(value)}
                  className="group relative flex flex-col items-center focus:outline-none"
                >
                  <span
                    className={`w-[78px] h-[54px] rounded-[10px] overflow-hidden border transition-all duration-150 block ${
                      active
                        ? "border-office-blue dark:border-dark-primary ring-[3px] ring-office-blue/20 dark:ring-dark-primary/25"
                        : "border-light-outline-variant dark:border-dark-outline-variant hover:border-office-blue/55 dark:hover:border-dark-primary/55"
                    }`}
                  >
                    <ThemeMiniPreview mode={value} />
                  </span>
                  <span
                    className={`mt-1.5 text-[11px] leading-none transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? "text-light-on-surface dark:text-dark-on-surface font-medium"
                        : "text-light-on-surface-variant dark:text-dark-on-surface-variant group-hover:text-light-on-surface dark:group-hover:text-dark-on-surface"
                    }`}
                  >
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </SettingsRow>

        {/* Light Surface Palette */}
        <SettingsRow
          title={t("settings.appearance.lightPaletteLabel")}
          description={
            hasActiveExternalTheme
              ? t("settings.appearance.lightPaletteControlledDesc")
              : t("settings.appearance.lightPaletteDesc")
          }
          badge={
            hasActiveExternalTheme ? (
              <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-[11px] font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                {t("settings.appearance.controlledByThemeBadge")}
              </span>
            ) : resolvedTheme === "dark" ? (
              <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11px] font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                {t("settings.appearance.lightModeOnlyBadge")}
              </span>
            ) : undefined
          }
        >
          <SettingsPillSelect<LightPalette>
            value={preferences.lightPalette}
            onChange={(lightPalette) => updatePreferences({ lightPalette })}
            options={lightPaletteOptions}
            disabled={hasActiveExternalTheme}
            ariaLabel={t("settings.appearance.lightPaletteLabel")}
            minWidth={144}
          />
        </SettingsRow>

        {/* Accent Color (coupled with external theme accent override when a theme pack is active) */}
        <SettingsRow
          title={t("settings.appearance.accentLabel")}
          description={
            hasActiveExternalTheme
              ? preferences.keepCustomAccent
                ? t("settings.appearance.accentOverrideDesc")
                : t("settings.appearance.accentControlledHint")
              : t("settings.appearance.accentDesc")
          }
          badge={
            hasActiveExternalTheme ? (
              preferences.keepCustomAccent ? (
                <span className="px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-[11px] font-medium text-office-blue dark:text-dark-primary whitespace-nowrap shrink-0">
                  {t("settings.appearance.accentOverrideActiveBadge")}
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-[11px] font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                  {t("settings.appearance.controlledByThemeBadge")}
                </span>
              )
            ) : undefined
          }
        >
          {hasActiveExternalTheme && (
            <label className="inline-flex items-center gap-2 mr-1 text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0 cursor-pointer select-none">
              <span>{t("settings.appearance.overrideThemeAccent")}</span>
              <SettingsToggle
                checked={preferences.keepCustomAccent}
                onChange={(keepCustomAccent) =>
                  updatePreferences({ keepCustomAccent })
                }
                ariaLabel={t("settings.appearance.overrideThemeAccent")}
              />
            </label>
          )}
          <AccentPicker
            value={preferences.accentColor}
            onChange={(accentColor) => updatePreferences({ accentColor })}
            disabled={hasActiveExternalTheme && !preferences.keepCustomAccent}
            ariaLabel={t("settings.appearance.accentLabel")}
          />
        </SettingsRow>

        {/* Theme Artwork Toggle — only shown when active theme actually ships artwork */}
        {hasActiveThemeArtwork && (
          <SettingsRow
            title={t("settings.appearance.showArtworkLabel")}
            description={t("settings.appearance.showArtworkDesc")}
          >
            <SettingsToggle
              checked={preferences.showThemeArtwork}
              onChange={(showThemeArtwork) =>
                updatePreferences({ showThemeArtwork })
              }
              ariaLabel={t("settings.appearance.showArtworkLabel")}
            />
          </SettingsRow>
        )}
      </div>

      {/* 2. Application Fonts (Strict 3 software slots, family + size directly accessible) */}
      <SettingsGroupHeading title={t("settings.appearance.fontsSection")} />
      <div>
        <SettingsRow
          title={t("settings.appearance.uiFontLabel")}
          description={t("settings.appearance.uiFontDesc")}
        >
          <FontPicker
            slot="ui"
            value={preferences.uiFontFamily}
            presets={UI_FONT_PRESETS}
            systemFonts={systemFonts}
            loadingFonts={loadingSystemFonts}
            onChange={(uiFontFamily) => updatePreferences({ uiFontFamily })}
            onOpenLoad={handleOpenLoadFonts}
            onRefreshFonts={handleRefreshFonts}
            ariaLabel={t("settings.appearance.uiFontLabel")}
          />
          <SettingsPillSelect
            value={String(preferences.uiFontSize)}
            onChange={(val) =>
              updatePreferences({
                uiFontSize: Number.parseInt(val, 10) || 14,
              })
            }
            options={uiSizeOptions}
            ariaLabel={t("settings.appearance.uiFontSizeLabel")}
            minWidth={88}
          />
        </SettingsRow>

        <SettingsRow
          title={t("settings.appearance.codeFontLabel")}
          description={t("settings.appearance.codeFontDesc")}
        >
          <FontPicker
            slot="code"
            value={preferences.codeFontFamily}
            presets={CODE_FONT_PRESETS}
            systemFonts={systemFonts}
            loadingFonts={loadingSystemFonts}
            onChange={(codeFontFamily) => updatePreferences({ codeFontFamily })}
            onOpenLoad={handleOpenLoadFonts}
            onRefreshFonts={handleRefreshFonts}
            ariaLabel={t("settings.appearance.codeFontLabel")}
          />
          <SettingsPillSelect
            value={String(preferences.codeFontSize)}
            onChange={(val) =>
              updatePreferences({
                codeFontSize: Number.parseInt(val, 10) || 12,
              })
            }
            options={codeSizeOptions}
            ariaLabel={t("settings.appearance.codeFontSizeLabel")}
            minWidth={88}
          />
        </SettingsRow>

        <SettingsRow
          title={t("settings.appearance.replyFontLabel")}
          description={t("settings.appearance.replyFontDesc")}
        >
          <FontPicker
            slot="reply"
            value={preferences.replyFontFamily}
            presets={REPLY_FONT_PRESETS}
            systemFonts={systemFonts}
            loadingFonts={loadingSystemFonts}
            onChange={(replyFontFamily) => updatePreferences({ replyFontFamily })}
            onOpenLoad={handleOpenLoadFonts}
            onRefreshFonts={handleRefreshFonts}
            ariaLabel={t("settings.appearance.replyFontLabel")}
          />
          <SettingsPillSelect
            value={String(preferences.replyFontSize)}
            onChange={(val) =>
              updatePreferences({
                replyFontSize: Number.parseInt(val, 10) || 13,
              })
            }
            options={replySizeOptions}
            ariaLabel={t("settings.appearance.replyFontSizeLabel")}
            minWidth={88}
          />
        </SettingsRow>
      </div>

      {/* Quiet Live Typography Preview Strip */}
      <div className="mt-4 p-4 rounded-[10px] bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/85 dark:border-dark-outline-variant flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2 text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <span className="font-medium">{t("settings.appearance.previewTitle")}</span>
          <span className="font-mono tabular-nums">
            {locale === "en-US"
              ? `UI ${preferences.uiFontSize}px · Reply ${preferences.replyFontSize}px · Code ${preferences.codeFontSize}px`
              : `界面 ${preferences.uiFontSize}px · 回复 ${preferences.replyFontSize}px · 代码 ${preferences.codeFontSize}px`}
          </span>
        </div>

        <div
          style={{
            fontFamily: "var(--uo-font-ui)",
            fontSize: "var(--uo-font-ui-size)",
            lineHeight: 1.5,
          }}
          className="text-light-on-surface dark:text-dark-on-surface font-medium"
        >
          {t("settings.appearance.previewUiSample")}
        </div>

        <p
          style={{
            fontFamily: "var(--uo-font-reply)",
            fontSize: "var(--uo-font-reply-size)",
            lineHeight: 1.65,
          }}
          className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          {t("settings.appearance.previewReplySample")}
        </p>

        <pre
          style={{
            fontFamily: "var(--uo-font-mono)",
            fontSize: "var(--uo-font-code-size)",
          }}
          className="px-3 py-2 rounded-[8px] bg-light-surface dark:bg-dark-surface border border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-light-on-surface dark:text-dark-on-surface overflow-x-auto"
        >
          <code>{t("settings.appearance.previewCodeSample")}</code>
        </pre>
      </div>

      {/* 3. Advanced Disclosure */}
      <SettingsDisclosure
        label={t("settings.common.advanced")}
        open={advancedOpen}
        onToggle={() => setAdvancedOpen((v) => !v)}
        rightAction={resetDefaultsButton}
      >
        <div>
          {/* Interface Zoom (Desktop only) */}
          {!isAndroid && (
            <SettingsRow
              title={t("settings.appearance.zoomLabel")}
              description={t("settings.appearance.zoomDesc")}
            >
              <SettingsPillSelect
                value={String(preferences.uiZoom)}
                onChange={(val) =>
                  updatePreferences({
                    uiZoom: (Number.parseInt(val, 10) || 100) as UiZoomLevel,
                  })
                }
                options={zoomSelectOptions}
                ariaLabel={t("settings.appearance.zoomLabel")}
                minWidth={112}
              />
            </SettingsRow>
          )}

          {/* Reduce Motion */}
          <SettingsRow
            title={t("settings.appearance.reduceMotionLabel")}
            description={t("settings.appearance.reduceMotionDesc")}
          >
            <SettingsToggle
              checked={preferences.reduceMotion}
              onChange={(reduceMotion) => updatePreferences({ reduceMotion })}
              ariaLabel={t("settings.appearance.reduceMotionLabel")}
            />
          </SettingsRow>
        </div>
      </SettingsDisclosure>
    </div>
  );
}
