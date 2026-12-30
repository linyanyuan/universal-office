import { create } from "zustand";
import type {
  Disposable,
  ThemeArtworkDecorationSlot,
  ThemeArtworkFit,
  ThemeMode,
} from "@uoffice/plugin-sdk";
import {
  resolveLocale,
  setActiveLocale,
  translate,
  type LocalePreference,
  type ResolvedLocale,
} from "@/i18n";
import {
  applyCompiledThemeToDom,
  sanitizeCompiledThemeArtwork,
  sanitizeCompiledThemeVars,
  type ActiveThemeRef,
  type CompiledThemeArtwork,
  type CompiledThemeVars,
} from "@/runtime/themeLoader";
import { useAiStore } from "@/stores/aiStore";
import {
  detectClientPlatform,
  isTauriRuntime,
  tauriBridge,
  type AiProtocol,
  type AiProviderConfig,
  type AiProviderView,
  type AutostartState,
  type CliLoginLaunchResult,
  type CliProviderStatus,
  type CloseBehavior,
  type DataDirChangeResult,
  type FetchModelsRequest,
  type FetchModelsResult,
  type LocalProviderDiscovery,
  type SystemFontInfo,
  type SystemInfo,
  type TestConnectionRequest,
  type TestConnectionResult,
  type UpdateChannel,
  type UpdateNotifyMode,
} from "@/services/tauriBridge";

// ============================================================================
// Preference Types & Presets
// ============================================================================

export type ThemePreference = "system" | "light" | "dark";
export type LightPalette = "paper" | "eyecare";
export type AccentColor = "blue" | "emerald" | "indigo" | "amber" | "slate";
export type StartupBehavior = "restore" | "plugin";
export type CopilotStartupMode = "auto" | "open" | "closed";
export type AiSendShortcut = "enter" | "ctrl_enter";
export type UiZoomLevel = 90 | 100 | 110 | 120;
export type MobileReadingFont = "sans" | "serif";
export type MobileFontScale = "compact" | "standard" | "large" | "xlarge";

export const MOBILE_FONT_SCALE_FACTORS: Record<MobileFontScale, number> = {
  compact: 0.94,
  standard: 1,
  large: 1.08,
  xlarge: 1.15,
};

export interface PreviewThemeArtworkOverride {
  mode: ThemeMode;
  backgroundUrl?: string;
  backgroundFit?: ThemeArtworkFit;
  backgroundOpacity?: number;
  surfaceGlassOpacity?: number;
  surfaceBlurPx?: number;
  decorations?: Array<{
    slot: ThemeArtworkDecorationSlot;
    url: string;
    widthPx?: number;
    opacity?: number;
    offsetX?: number;
    offsetY?: number;
  }>;
}

export interface AppPreferences {
  version: 1;
  locale: LocalePreference;
  themePreference: ThemePreference;
  lightPalette: LightPalette;
  accentColor: AccentColor;
  activeThemeRef: ActiveThemeRef | null;
  keepCustomAccent: boolean;
  bootThemeVars: CompiledThemeVars | null;
  bootThemeArtwork: CompiledThemeArtwork | null;
  showThemeArtwork: boolean;
  mobileReadingFont: MobileReadingFont;
  mobileFontScale: MobileFontScale;
  uiFontFamily: string;
  codeFontFamily: string;
  replyFontFamily: string;
  uiFontSize: number;
  replyFontSize: number;
  codeFontSize: number;
  uiZoom: UiZoomLevel;
  reduceMotion: boolean;
  startupBehavior: StartupBehavior;
  startupPluginId: string;
  copilotStartup: CopilotStartupMode;
  aiSendShortcut: AiSendShortcut;
  closeBehavior: CloseBehavior;
  keybindings: Record<string, string>;
  actionRingEnabled: boolean;
  actionRingTrigger: string;
  actionRingMiddleClick: boolean;
  actionRingSlotsByPlugin: Record<string, string[]>;
  updateAutoCheck: boolean;
  updateNotifyMode: UpdateNotifyMode;
  updateChannel: UpdateChannel;
  skippedUpdateVersion: string;
}

export interface FontPresetOption {
  value: string;
  labelZh: string;
  labelEn: string;
  stack: string | null;
}

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  version: 1,
  locale: "system",
  themePreference: "system",
  lightPalette: "paper",
  accentColor: "blue",
  activeThemeRef: null,
  keepCustomAccent: false,
  bootThemeVars: null,
  bootThemeArtwork: null,
  showThemeArtwork: true,
  mobileReadingFont: "sans",
  mobileFontScale: "standard",
  uiFontFamily: "system",
  codeFontFamily: "system",
  replyFontFamily: "inherit",
  uiFontSize: 14,
  replyFontSize: 13,
  codeFontSize: 12,
  uiZoom: 100,
  reduceMotion: false,
  startupBehavior: "restore",
  startupPluginId: "com.uoffice.notes",
  copilotStartup: "auto",
  aiSendShortcut: "enter",
  closeBehavior: "exit",
  keybindings: {},
  actionRingEnabled: true,
  actionRingTrigger: "Alt+Q",
  actionRingMiddleClick: true,
  actionRingSlotsByPlugin: {},
  updateAutoCheck: true,
  updateNotifyMode: "modal",
  updateChannel: "stable",
  skippedUpdateVersion: "",
};

const UI_FALLBACK_STACK =
  '"Segoe UI Variable Text", "Segoe UI", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei UI", "Hiragino Sans GB", "Noto Sans SC", sans-serif';
const CODE_FALLBACK_STACK =
  '"Cascadia Mono", "Cascadia Code", "JetBrains Mono", "SF Mono", "Consolas", "Menlo", "Microsoft YaHei UI", ui-monospace, monospace';

export const UI_FONT_PRESETS: FontPresetOption[] = [
  {
    value: "system",
    labelZh: "系统原生优化（推荐）",
    labelEn: "Native System UI (Recommended)",
    stack: null,
  },
  {
    value: "Microsoft YaHei UI",
    labelZh: "微软雅黑 UI · Microsoft YaHei UI",
    labelEn: "Microsoft YaHei UI",
    stack: `"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", ${UI_FALLBACK_STACK}`,
  },
  {
    value: "PingFang SC",
    labelZh: "苹方 · PingFang SC",
    labelEn: "PingFang SC",
    stack: `"PingFang SC", ${UI_FALLBACK_STACK}`,
  },
  {
    value: "Noto Sans SC",
    labelZh: "思源黑体 · Noto Sans SC",
    labelEn: "Noto Sans SC",
    stack: `"Noto Sans SC", "Source Han Sans SC", ${UI_FALLBACK_STACK}`,
  },
  {
    value: "Inter",
    labelZh: "Inter（西文优先）",
    labelEn: "Inter (Latin First)",
    stack: `"Inter", ${UI_FALLBACK_STACK}`,
  },
  {
    value: "serif",
    labelZh: "优雅衬线宋体 · Serif",
    labelEn: "Elegant Serif",
    stack:
      '"Source Han Serif SC", "Noto Serif CJK SC", "Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif',
  },
  {
    value: "LXGW WenKai",
    labelZh: "霞鹜文楷 · LXGW WenKai",
    labelEn: "LXGW WenKai",
    stack: `"LXGW WenKai", "LXGW WenKai Screen", "Kaiti SC", "STKaiti", "KaiTi", ${UI_FALLBACK_STACK}`,
  },
  {
    value: "monospace",
    labelZh: "系统等宽风格 · Monospace",
    labelEn: "System Monospace",
    stack: `"Cascadia Mono", "Roboto Mono", "Droid Sans Mono", ui-monospace, monospace`,
  },
];

export const MOBILE_UI_FONT_PRESETS: FontPresetOption[] = UI_FONT_PRESETS.filter(
  (p) =>
    p.value === "system" ||
    p.value === "serif" ||
    p.value === "LXGW WenKai" ||
    p.value === "monospace" ||
    p.value === "Noto Sans SC"
);

export const CODE_FONT_PRESETS: FontPresetOption[] = [
  {
    value: "system",
    labelZh: "跟随系统默认",
    labelEn: "Follow System Default",
    stack: null,
  },
  {
    value: "JetBrains Mono",
    labelZh: "JetBrains Mono",
    labelEn: "JetBrains Mono",
    stack: `"JetBrains Mono", ${CODE_FALLBACK_STACK}`,
  },
  {
    value: "Cascadia Code",
    labelZh: "Cascadia Code",
    labelEn: "Cascadia Code",
    stack: `"Cascadia Code", "Cascadia Mono", ${CODE_FALLBACK_STACK}`,
  },
  {
    value: "Fira Code",
    labelZh: "Fira Code",
    labelEn: "Fira Code",
    stack: `"Fira Code", ${CODE_FALLBACK_STACK}`,
  },
  {
    value: "Consolas",
    labelZh: "Consolas",
    labelEn: "Consolas",
    stack: `"Consolas", ${CODE_FALLBACK_STACK}`,
  },
  {
    value: "Sarasa Mono SC",
    labelZh: "更纱黑体等宽 · Sarasa Mono SC",
    labelEn: "Sarasa Mono SC",
    stack: `"Sarasa Mono SC", ${CODE_FALLBACK_STACK}`,
  },
];

export const MOBILE_CODE_FONT_PRESETS: FontPresetOption[] = [
  CODE_FONT_PRESETS[0],
  {
    value: "Roboto Mono",
    labelZh: "Roboto / 系统等宽",
    labelEn: "Roboto / System Mono",
    stack: '"Roboto Mono", "Droid Sans Mono", ui-monospace, monospace',
  },
  CODE_FONT_PRESETS[1],
  CODE_FONT_PRESETS[3],
];

export const REPLY_FONT_PRESETS: FontPresetOption[] = [
  {
    value: "inherit",
    labelZh: "跟随界面字体",
    labelEn: "Follow Interface Font",
    stack: "var(--uo-font-ui)",
  },
  {
    value: "Noto Sans SC",
    labelZh: "思源黑体 · Noto Sans SC",
    labelEn: "Noto Sans SC",
    stack: `"Noto Sans SC", var(--uo-font-ui)`,
  },
  {
    value: "Noto Serif SC",
    labelZh: "思源宋体 · Noto Serif SC",
    labelEn: "Noto Serif SC",
    stack: `"Noto Serif SC", Georgia, serif`,
  },
  {
    value: "LXGW WenKai",
    labelZh: "霞鹜文楷 · LXGW WenKai",
    labelEn: "LXGW WenKai",
    stack: `"LXGW WenKai", var(--uo-font-ui)`,
  },
  {
    value: "Inter",
    labelZh: "Inter",
    labelEn: "Inter",
    stack: `"Inter", var(--uo-font-ui)`,
  },
];

function sanitizeFontFamilyName(raw: string): string {
  return raw.replace(/["';{}<>\\]/g, "").trim().slice(0, 100);
}

export function resolveFontStack(
  slot: "ui" | "code" | "reply",
  family: string
): string | null {
  const cleaned = sanitizeFontFamilyName(family);
  if (slot === "ui") {
    if (!cleaned || cleaned === "system") return null;
    const preset = UI_FONT_PRESETS.find((p) => p.value === cleaned);
    return preset?.stack ?? `"${cleaned}", ${UI_FALLBACK_STACK}`;
  }
  if (slot === "code") {
    if (!cleaned || cleaned === "system") return null;
    const preset =
      CODE_FONT_PRESETS.find((p) => p.value === cleaned) ??
      MOBILE_CODE_FONT_PRESETS.find((p) => p.value === cleaned);
    return preset?.stack ?? `"${cleaned}", ${CODE_FALLBACK_STACK}`;
  }
  // reply slot
  if (!cleaned || cleaned === "inherit" || cleaned === "system") {
    return "var(--uo-font-ui)";
  }
  const preset = REPLY_FONT_PRESETS.find((p) => p.value === cleaned);
  return preset?.stack ?? `"${cleaned}", var(--uo-font-ui)`;
}

// ============================================================================
// Constants & Storage Helpers
// ============================================================================

const HOST_PLUGIN_ID = "com.uoffice.host";
const PREFS_KV_KEY = "preferences.v1";
const PREFS_MIRROR_LS_KEY = "uoffice:preferences_mirror_v1";
const LEGACY_THEME_LS_KEY = "uoffice:theme";
const WRITE_CONFIRM_LS_KEY = "uoffice:require_write_confirmation";
const ALLOW_OFFLINE_DEMO_LS_KEY = "uoffice:allow_offline_demo_mode";

const VALID_LOCALES = new Set<LocalePreference>(["system", "zh-CN", "en-US"]);
const VALID_THEMES = new Set<ThemePreference>(["system", "light", "dark"]);
const VALID_PALETTES = new Set<LightPalette>(["paper", "eyecare"]);
const VALID_ACCENTS = new Set<AccentColor>(["blue", "emerald", "indigo", "amber", "slate"]);
const VALID_MOBILE_FONTS = new Set<MobileReadingFont>(["sans", "serif"]);
const VALID_MOBILE_FONT_SCALES = new Set<MobileFontScale>([
  "compact",
  "standard",
  "large",
  "xlarge",
]);
const VALID_ZOOMS = new Set<UiZoomLevel>([90, 100, 110, 120]);
const VALID_STARTUP_BEHAVIORS = new Set<StartupBehavior>(["restore", "plugin"]);
const VALID_COPILOT_MODES = new Set<CopilotStartupMode>(["auto", "open", "closed"]);
const VALID_SEND_SHORTCUTS = new Set<AiSendShortcut>(["enter", "ctrl_enter"]);
const VALID_CLOSE_BEHAVIORS = new Set<CloseBehavior>(["exit", "tray"]);
const VALID_UPDATE_NOTIFY_MODES = new Set<UpdateNotifyMode>(["modal", "badge"]);
const VALID_UPDATE_CHANNELS = new Set<UpdateChannel>(["stable", "prerelease"]);

const RECOGNIZED_PREF_KEYS = new Set<string>(Object.keys(DEFAULT_APP_PREFERENCES));

const DEFAULT_AUTOSTART_STATE: AutostartState = {
  supported: false,
  enabled: false,
  minimized: false,
  executablePath: "",
  repaired: false,
};

const themeListeners = new Set<(theme: ThemeMode) => void>();
const localeListeners = new Set<(locale: ResolvedLocale) => void>();

function sanitizeKeybindings(
  raw: unknown,
  fallback: Record<string, string>
): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...fallback };
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim().slice(0, 128);
    if (!key || typeof v !== "string") continue;
    out[key] = v.trim().slice(0, 64);
  }
  return out;
}

function sanitizeActionRingSlotsByPlugin(
  raw: unknown,
  fallback: Record<string, string[]>
): Record<string, string[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    const clone: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(fallback)) {
      clone[k] = [...v];
    }
    return clone;
  }
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const pluginKey = k.trim().slice(0, 128);
    if (!pluginKey || !Array.isArray(v)) continue;
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const item of v) {
      if (typeof item !== "string") continue;
      const id = item.trim().slice(0, 128);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      cleaned.push(id);
      if (cleaned.length >= 16) break;
    }
    if (cleaned.length >= 2) {
      out[pluginKey] = cleaned;
    }
  }
  return out;
}

function sanitizePreferences(
  raw: unknown,
  base: AppPreferences = DEFAULT_APP_PREFERENCES
): AppPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ...base,
      version: 1,
      keybindings: { ...base.keybindings },
      actionRingSlotsByPlugin: sanitizeActionRingSlotsByPlugin(base.actionRingSlotsByPlugin, {}),
    };
  }
  const obj = raw as Record<string, unknown>;

  const locale =
    typeof obj.locale === "string" && VALID_LOCALES.has(obj.locale as LocalePreference)
      ? (obj.locale as LocalePreference)
      : base.locale;

  const themePreference =
    typeof obj.themePreference === "string" &&
    VALID_THEMES.has(obj.themePreference as ThemePreference)
      ? (obj.themePreference as ThemePreference)
      : base.themePreference;

  const lightPalette =
    typeof obj.lightPalette === "string" &&
    VALID_PALETTES.has(obj.lightPalette as LightPalette)
      ? (obj.lightPalette as LightPalette)
      : base.lightPalette;

  const accentColor =
    typeof obj.accentColor === "string" &&
    VALID_ACCENTS.has(obj.accentColor as AccentColor)
      ? (obj.accentColor as AccentColor)
      : base.accentColor;

  const rawThemeRef = obj.activeThemeRef as { pluginId?: unknown; themeId?: unknown } | null | undefined;
  const activeThemeRef: ActiveThemeRef | null =
    rawThemeRef &&
    typeof rawThemeRef === "object" &&
    typeof rawThemeRef.pluginId === "string" &&
    rawThemeRef.pluginId.trim().length > 0 &&
    rawThemeRef.pluginId.trim().length <= 128 &&
    typeof rawThemeRef.themeId === "string" &&
    rawThemeRef.themeId.trim().length > 0 &&
    rawThemeRef.themeId.trim().length <= 128
      ? {
          pluginId: rawThemeRef.pluginId.trim(),
          themeId: rawThemeRef.themeId.trim(),
        }
      : obj.activeThemeRef === null
      ? null
      : base.activeThemeRef;

  const keepCustomAccent =
    typeof obj.keepCustomAccent === "boolean"
      ? obj.keepCustomAccent
      : base.keepCustomAccent;

  const themeRefChanged =
    (activeThemeRef?.pluginId ?? null) !== (base.activeThemeRef?.pluginId ?? null) ||
    (activeThemeRef?.themeId ?? null) !== (base.activeThemeRef?.themeId ?? null);

  const bootThemeVars: CompiledThemeVars | null = !activeThemeRef
    ? null
    : obj.bootThemeVars === null
    ? null
    : obj.bootThemeVars !== undefined
    ? sanitizeCompiledThemeVars(obj.bootThemeVars)
    : themeRefChanged
    ? null
    : base.bootThemeVars;

  const rawBootArtwork: CompiledThemeArtwork | null = !activeThemeRef
    ? null
    : obj.bootThemeArtwork === null
    ? null
    : obj.bootThemeArtwork !== undefined
    ? sanitizeCompiledThemeArtwork(obj.bootThemeArtwork)
    : themeRefChanged
    ? null
    : base.bootThemeArtwork;

  const bootThemeArtwork: CompiledThemeArtwork | null =
    rawBootArtwork && activeThemeRef && rawBootArtwork.pluginId === activeThemeRef.pluginId
      ? rawBootArtwork
      : null;

  const showThemeArtwork =
    typeof obj.showThemeArtwork === "boolean"
      ? obj.showThemeArtwork
      : base.showThemeArtwork;

  const mobileReadingFont =
    typeof obj.mobileReadingFont === "string" &&
    VALID_MOBILE_FONTS.has(obj.mobileReadingFont as MobileReadingFont)
      ? (obj.mobileReadingFont as MobileReadingFont)
      : base.mobileReadingFont;

  const mobileFontScale =
    typeof obj.mobileFontScale === "string" &&
    VALID_MOBILE_FONT_SCALES.has(obj.mobileFontScale as MobileFontScale)
      ? (obj.mobileFontScale as MobileFontScale)
      : base.mobileFontScale;

  const uiFontFamily =
    typeof obj.uiFontFamily === "string" && sanitizeFontFamilyName(obj.uiFontFamily)
      ? sanitizeFontFamilyName(obj.uiFontFamily)
      : base.uiFontFamily;

  const codeFontFamily =
    typeof obj.codeFontFamily === "string" && sanitizeFontFamilyName(obj.codeFontFamily)
      ? sanitizeFontFamilyName(obj.codeFontFamily)
      : base.codeFontFamily;

  const replyFontFamily =
    typeof obj.replyFontFamily === "string" && sanitizeFontFamilyName(obj.replyFontFamily)
      ? sanitizeFontFamilyName(obj.replyFontFamily)
      : base.replyFontFamily;

  const uiFontSize =
    typeof obj.uiFontSize === "number" && Number.isFinite(obj.uiFontSize)
      ? Math.max(13, Math.min(16, Math.round(obj.uiFontSize)))
      : base.uiFontSize;

  const replyFontSize =
    typeof obj.replyFontSize === "number" && Number.isFinite(obj.replyFontSize)
      ? Math.max(12, Math.min(16, Math.round(obj.replyFontSize)))
      : base.replyFontSize;

  const codeFontSize =
    typeof obj.codeFontSize === "number" && Number.isFinite(obj.codeFontSize)
      ? Math.max(11, Math.min(15, Math.round(obj.codeFontSize)))
      : base.codeFontSize;

  const uiZoom =
    typeof obj.uiZoom === "number" && VALID_ZOOMS.has(obj.uiZoom as UiZoomLevel)
      ? (obj.uiZoom as UiZoomLevel)
      : base.uiZoom;

  const reduceMotion =
    typeof obj.reduceMotion === "boolean" ? obj.reduceMotion : base.reduceMotion;

  const startupBehavior =
    typeof obj.startupBehavior === "string" &&
    VALID_STARTUP_BEHAVIORS.has(obj.startupBehavior as StartupBehavior)
      ? (obj.startupBehavior as StartupBehavior)
      : base.startupBehavior;

  const startupPluginId =
    typeof obj.startupPluginId === "string" && obj.startupPluginId.trim()
      ? obj.startupPluginId.trim().slice(0, 128)
      : base.startupPluginId;

  const copilotStartup =
    typeof obj.copilotStartup === "string" &&
    VALID_COPILOT_MODES.has(obj.copilotStartup as CopilotStartupMode)
      ? (obj.copilotStartup as CopilotStartupMode)
      : base.copilotStartup;

  const aiSendShortcut =
    typeof obj.aiSendShortcut === "string" &&
    VALID_SEND_SHORTCUTS.has(obj.aiSendShortcut as AiSendShortcut)
      ? (obj.aiSendShortcut as AiSendShortcut)
      : base.aiSendShortcut;

  const closeBehavior =
    typeof obj.closeBehavior === "string" &&
    VALID_CLOSE_BEHAVIORS.has(obj.closeBehavior as CloseBehavior)
      ? (obj.closeBehavior as CloseBehavior)
      : base.closeBehavior;

  const rawKeybindings =
    obj.keybindings !== undefined
      ? sanitizeKeybindings(obj.keybindings, base.keybindings)
      : { ...base.keybindings };
  const isMac =
    typeof navigator !== "undefined" &&
    /mac|iphone|ipad|ipod/i.test(
      `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`
    );
  const keybindings = { ...rawKeybindings };
  if (
    !isMac &&
    keybindings["host.toggleActionRing"]?.trim().toLowerCase() === "alt+space"
  ) {
    keybindings["host.toggleActionRing"] = "Alt+Q";
  }

  const actionRingEnabled =
    typeof obj.actionRingEnabled === "boolean"
      ? obj.actionRingEnabled
      : base.actionRingEnabled;

  const rawRingTrigger =
    typeof obj.actionRingTrigger === "string"
      ? obj.actionRingTrigger.trim().slice(0, 64)
      : base.actionRingTrigger;
  const actionRingTrigger =
    !isMac && rawRingTrigger.toLowerCase() === "alt+space"
      ? "Alt+Q"
      : rawRingTrigger;

  if (
    !Object.prototype.hasOwnProperty.call(keybindings, "host.toggleActionRing") &&
    actionRingTrigger !== base.actionRingTrigger
  ) {
    keybindings["host.toggleActionRing"] = actionRingTrigger;
  }

  const actionRingMiddleClick =
    typeof obj.actionRingMiddleClick === "boolean"
      ? obj.actionRingMiddleClick
      : base.actionRingMiddleClick;

  const actionRingSlotsByPlugin =
    obj.actionRingSlotsByPlugin !== undefined
      ? sanitizeActionRingSlotsByPlugin(obj.actionRingSlotsByPlugin, base.actionRingSlotsByPlugin)
      : sanitizeActionRingSlotsByPlugin(base.actionRingSlotsByPlugin, {});

  const updateAutoCheck =
    typeof obj.updateAutoCheck === "boolean"
      ? obj.updateAutoCheck
      : base.updateAutoCheck;

  const updateNotifyMode =
    typeof obj.updateNotifyMode === "string" &&
    VALID_UPDATE_NOTIFY_MODES.has(obj.updateNotifyMode as UpdateNotifyMode)
      ? (obj.updateNotifyMode as UpdateNotifyMode)
      : base.updateNotifyMode;

  const updateChannel =
    typeof obj.updateChannel === "string" &&
    VALID_UPDATE_CHANNELS.has(obj.updateChannel as UpdateChannel)
      ? (obj.updateChannel as UpdateChannel)
      : base.updateChannel;

  const skippedUpdateVersion =
    typeof obj.skippedUpdateVersion === "string"
      ? obj.skippedUpdateVersion.trim().slice(0, 64)
      : base.skippedUpdateVersion;

  return {
    version: 1,
    locale,
    themePreference,
    lightPalette,
    accentColor,
    activeThemeRef,
    keepCustomAccent,
    bootThemeVars,
    bootThemeArtwork,
    showThemeArtwork,
    mobileReadingFont,
    mobileFontScale,
    uiFontFamily,
    codeFontFamily,
    replyFontFamily,
    uiFontSize,
    replyFontSize,
    codeFontSize,
    uiZoom,
    reduceMotion,
    startupBehavior,
    startupPluginId,
    copilotStartup,
    aiSendShortcut,
    closeBehavior,
    keybindings,
    actionRingEnabled,
    actionRingTrigger,
    actionRingMiddleClick,
    actionRingSlotsByPlugin,
    updateAutoCheck,
    updateNotifyMode,
    updateChannel,
    skippedUpdateVersion,
  };
}

function resolveThemeMode(pref: ThemePreference): ThemeMode {
  if (pref === "light" || pref === "dark") {
    return pref;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return "light";
}

function loadBootMirrorPreferences(): AppPreferences {
  if (typeof window === "undefined") return { ...DEFAULT_APP_PREFERENCES };
  try {
    const rawMirror = window.localStorage.getItem(PREFS_MIRROR_LS_KEY);
    if (rawMirror) {
      return sanitizePreferences(JSON.parse(rawMirror), DEFAULT_APP_PREFERENCES);
    }
    // Migrate legacy theme key on first run after upgrade
    const legacyTheme = window.localStorage.getItem(LEGACY_THEME_LS_KEY);
    if (legacyTheme === "dark" || legacyTheme === "light") {
      return {
        ...DEFAULT_APP_PREFERENCES,
        themePreference: legacyTheme,
      };
    }
  } catch {
    // Ignore corrupt localStorage
  }
  return { ...DEFAULT_APP_PREFERENCES };
}

function writeBootMirrorPreferences(prefs: AppPreferences, resolvedTheme: ThemeMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFS_MIRROR_LS_KEY, JSON.stringify(prefs));
    window.localStorage.setItem(LEGACY_THEME_LS_KEY, resolvedTheme);
  } catch {
    // Ignore storage quota errors
  }
}

function loadInitialBool(key: string, defaultValue: boolean): boolean {
  if (typeof window === "undefined") return defaultValue;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved !== null) return saved === "true";
  } catch {
    // Ignore
  }
  return defaultValue;
}

function applyPreferencesToDom(
  prefs: AppPreferences,
  resolvedTheme: ThemeMode,
  resolvedLocale: ResolvedLocale
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;

  // Theme dark class
  if (resolvedTheme === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }

  // Light palette & accent tokens
  root.setAttribute("data-uo-light-palette", prefs.lightPalette);
  root.setAttribute("data-uo-accent", prefs.accentColor);
  root.removeAttribute("data-uo-mobile-font");
  root.setAttribute("data-uo-mobile-scale", prefs.mobileFontScale);
  root.style.setProperty(
    "--uo-mobile-scale",
    String(MOBILE_FONT_SCALE_FACTORS[prefs.mobileFontScale] ?? 1)
  );
  const activeArtworkCfg =
    prefs.activeThemeRef && prefs.showThemeArtwork
      ? prefs.bootThemeArtwork?.[resolvedTheme]
      : undefined;
  const hasActiveArtwork = Boolean(activeArtworkCfg?.backgroundImage);
  applyCompiledThemeToDom(
    prefs.activeThemeRef ? prefs.bootThemeVars : null,
    resolvedTheme,
    prefs.keepCustomAccent,
    hasActiveArtwork
  );
  if (!root.classList.contains("uo-overlay-mode")) {
    const blurPx = hasActiveArtwork
      ? typeof activeArtworkCfg?.surfaceBlurPx === "number" &&
        Number.isFinite(activeArtworkCfg.surfaceBlurPx)
        ? Math.max(0, Math.min(24, activeArtworkCfg.surfaceBlurPx))
        : 8
      : 0;
    root.style.setProperty("--uo-artwork-blur", `${blurPx}px`);
  } else {
    root.style.setProperty("--uo-artwork-blur", "0px");
  }

  // Reduce motion
  root.classList.toggle("uo-reduce-motion", Boolean(prefs.reduceMotion));

  // Document language
  root.lang = resolvedLocale;

  // Software-level font variables
  const uiStack = resolveFontStack("ui", prefs.uiFontFamily);
  if (uiStack) {
    root.style.setProperty("--uo-font-ui", uiStack);
    root.style.setProperty("--uo-font-sans", uiStack);
    root.style.setProperty("--uo-font-display", uiStack);
  } else {
    root.style.removeProperty("--uo-font-ui");
    root.style.removeProperty("--uo-font-sans");
    root.style.removeProperty("--uo-font-display");
  }

  const codeStack = resolveFontStack("code", prefs.codeFontFamily);
  if (codeStack) {
    root.style.setProperty("--uo-font-mono", codeStack);
  } else {
    root.style.removeProperty("--uo-font-mono");
  }

  const replyStack = resolveFontStack("reply", prefs.replyFontFamily);
  if (replyStack) {
    root.style.setProperty("--uo-font-reply", replyStack);
  } else {
    root.style.setProperty("--uo-font-reply", "var(--uo-font-ui)");
  }

  root.style.setProperty("--uo-font-ui-size", `${prefs.uiFontSize}px`);
  root.style.setProperty("--uo-font-reply-size", `${prefs.replyFontSize}px`);
  root.style.setProperty("--uo-font-code-size", `${prefs.codeFontSize}px`);
}

function notifyThemeListeners(theme: ThemeMode): void {
  themeListeners.forEach((cb) => {
    try {
      cb(theme);
    } catch {
      // Ignore listener error
    }
  });
}

function notifyLocaleListeners(locale: ResolvedLocale): void {
  localeListeners.forEach((cb) => {
    try {
      cb(locale);
    } catch {
      // Ignore listener error
    }
  });
}

function syncTrayLabels(locale: ResolvedLocale): void {
  void tauriBridge.systemUpdateTrayLabels({
    showLabel: translate(locale, "tray.show"),
    settingsLabel: translate(locale, "tray.settings"),
    quitLabel: translate(locale, "tray.quit"),
  });
}

let kvPersistTimer: ReturnType<typeof setTimeout> | null = null;
function persistPreferencesToKv(prefs: AppPreferences): void {
  if (kvPersistTimer !== null) {
    clearTimeout(kvPersistTimer);
  }
  kvPersistTimer = setTimeout(() => {
    kvPersistTimer = null;
    void tauriBridge
      .storageKvSet<AppPreferences>(HOST_PLUGIN_ID, PREFS_KV_KEY, prefs)
      .catch(() => {
        // Boot mirror already saved; ignore transient KV write errors
      });
  }, 80);
}

// ============================================================================
// Synchronous Zero-Flash Boot Paint
// ============================================================================

const initialPreferences = loadBootMirrorPreferences();
const initialTheme = resolveThemeMode(initialPreferences.themePreference);
const initialLocale = resolveLocale(initialPreferences.locale);
setActiveLocale(initialLocale);
applyPreferencesToDom(initialPreferences, initialTheme, initialLocale);

// ============================================================================
// Store Definition
// ============================================================================

export interface ModelOption {
  value: string; // `${providerId}::${modelId}`
  providerId: string;
  providerName: string;
  protocol: AiProtocol;
  defaultModel: string;
  isDefault: boolean;
  modelId: string;
  label: string;
  mode: "cloud" | "local" | "cli";
  hasApiKey: boolean;
}

export interface SettingsState {
  preferences: AppPreferences;
  theme: ThemeMode;
  themePreference: ThemePreference;
  localePreference: LocalePreference;
  resolvedLocale: ResolvedLocale;
  autostart: AutostartState;
  systemFonts: SystemFontInfo[];
  loadingSystemFonts: boolean;
  providers: AiProviderView[];
  loadingProviders: boolean;
  localDiscoveries: LocalProviderDiscovery[];
  discoveringLocal: boolean;
  cliStatuses: CliProviderStatus[];
  detectingCli: boolean;
  requireWriteConfirmation: boolean;
  allowOfflineDemoMode: boolean;
  systemInfo: SystemInfo;
  previewArtworkOverride: PreviewThemeArtworkOverride | null;

  init: (options?: { secondaryWindow?: boolean }) => Promise<void>;
  syncFromMirror: () => void;
  updatePreferences: (patch: Partial<AppPreferences>) => void;
  resetGeneralPreferences: () => void;
  resetAppearancePreferences: () => void;
  resetFontPreferences: () => void;
  exportPreferencesJson: () => string;
  importPreferencesJson: (rawJson: string) => { ok: boolean; error?: string };
  setThemePreference: (pref: ThemePreference) => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  applyCustomTheme: (
    ref: ActiveThemeRef,
    compiled: CompiledThemeVars,
    compiledArtwork?: CompiledThemeArtwork | null
  ) => void;
  clearCustomTheme: () => void;
  setPreviewArtworkOverride: (override: PreviewThemeArtworkOverride | null) => void;
  restoreThemeDom: () => void;
  subscribeTheme: (cb: (theme: ThemeMode) => void) => Disposable;
  setLocalePreference: (pref: LocalePreference) => void;
  subscribeLocale: (cb: (locale: ResolvedLocale) => void) => Disposable;
  setAutostart: (enabled: boolean, minimized: boolean) => Promise<AutostartState>;
  refreshAutostart: () => Promise<AutostartState>;
  loadSystemFonts: (force?: boolean) => Promise<SystemFontInfo[]>;
  resetWindowState: () => Promise<void>;
  setRequireWriteConfirmation: (enabled: boolean) => void;
  setAllowOfflineDemoMode: (enabled: boolean) => void;
  setKeybinding: (commandId: string, combo: string) => void;
  resetKeybinding: (commandId: string) => void;
  resetAllKeybindings: () => void;
  setActionRingEnabled: (enabled: boolean) => void;
  setActionRingTrigger: (combo: string) => void;
  setActionRingMiddleClick: (enabled: boolean) => void;
  setActionRingSlotsForPlugin: (pluginId: string, commandIds: string[]) => void;
  resetActionRingSlotsForPlugin: (pluginId: string) => void;
  loadProviders: () => Promise<void>;
  saveProvider: (
    provider: AiProviderConfig,
    apiKey?: string,
    clearApiKey?: boolean
  ) => Promise<void>;
  toggleProviderEnabled: (providerId: string, enabled: boolean) => Promise<void>;
  deleteProvider: (providerId: string) => Promise<void>;
  fetchProviderModels: (req: FetchModelsRequest) => Promise<FetchModelsResult>;
  testProviderConnection: (req: TestConnectionRequest) => Promise<TestConnectionResult>;
  discoverLocalProviders: () => Promise<LocalProviderDiscovery[]>;
  detectCliProviders: () => Promise<CliProviderStatus[]>;
  launchCliLogin: (
    cliKind: "claude" | "codex" | "gemini",
    customBinary?: string | null,
    proxyUrl?: string | null,
    headers?: Record<string, string> | null
  ) => Promise<CliLoginLaunchResult>;
  getModelOptions: () => ModelOption[];
  refreshSystemInfo: () => Promise<SystemInfo>;
  openDataDir: () => Promise<void>;
  pickDataDir: () => Promise<string | null>;
  setDataDir: (newDir: string, migrateData: boolean) => Promise<DataDirChangeResult>;
  resetDataDir: (migrateData: boolean) => Promise<DataDirChangeResult>;
  restartApp: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  preferences: initialPreferences,
  theme: initialTheme,
  themePreference: initialPreferences.themePreference,
  localePreference: initialPreferences.locale,
  resolvedLocale: initialLocale,
  autostart: { ...DEFAULT_AUTOSTART_STATE },
  systemFonts: [],
  loadingSystemFonts: false,
  providers: [],
  loadingProviders: false,
  localDiscoveries: [],
  discoveringLocal: false,
  cliStatuses: [],
  detectingCli: false,
  requireWriteConfirmation: loadInitialBool(WRITE_CONFIRM_LS_KEY, true),
  allowOfflineDemoMode: loadInitialBool(ALLOW_OFFLINE_DEMO_LS_KEY, false),
  previewArtworkOverride: null,
  systemInfo: {
    appVersion: "0.3.6",
    platform: detectClientPlatform(),
    vaultPath: "~/Documents/UniversalOffice/Vault",
    dataDir: "~/Documents/UniversalOffice/Vault",
    pluginsDir: "~/Documents/UniversalOffice/plugins",
    runtime: isTauriRuntime() ? "tauri" : "browser",
    defaultDataDir: "~/Documents/UniversalOffice/Vault",
    isCustomDataDir: false,
    pendingDataDir: null,
  },

  async init(options) {
    const isSecondaryWindow = Boolean(options?.secondaryWindow);
    const prevTheme = get().theme;
    const prevLocale = get().resolvedLocale;

    const [kvPrefs, info, providers, autostart] = await Promise.all([
      tauriBridge
        .storageKvGet<Partial<AppPreferences>>(HOST_PLUGIN_ID, PREFS_KV_KEY)
        .catch(() => null),
      tauriBridge.systemGetInfo(),
      tauriBridge.aiProviderList(),
      isSecondaryWindow
        ? Promise.resolve({ ...DEFAULT_AUTOSTART_STATE })
        : tauriBridge.systemGetAutostart().catch(() => ({ ...DEFAULT_AUTOSTART_STATE })),
    ]);

    const mergedPrefs = kvPrefs
      ? sanitizePreferences(kvPrefs, DEFAULT_APP_PREFERENCES)
      : get().preferences;
    const nextTheme = resolveThemeMode(mergedPrefs.themePreference);
    const nextLocale = resolveLocale(mergedPrefs.locale);

    setActiveLocale(nextLocale);
    applyPreferencesToDom(mergedPrefs, nextTheme, nextLocale);
    if (!isSecondaryWindow) {
      writeBootMirrorPreferences(mergedPrefs, nextTheme);
    }

    if (!kvPrefs && !isSecondaryWindow) {
      // Seed SQLite KV from boot mirror on first initialization
      void tauriBridge
        .storageKvSet<AppPreferences>(HOST_PLUGIN_ID, PREFS_KV_KEY, mergedPrefs)
        .catch(() => {});
    }

    set({
      preferences: mergedPrefs,
      theme: nextTheme,
      themePreference: mergedPrefs.themePreference,
      localePreference: mergedPrefs.locale,
      resolvedLocale: nextLocale,
      autostart,
      systemInfo: info,
      providers,
      loadingProviders: false,
    });

    if (nextTheme !== prevTheme) {
      notifyThemeListeners(nextTheme);
    }
    if (nextLocale !== prevLocale) {
      notifyLocaleListeners(nextLocale);
    }

    void tauriBridge.windowSetZoom(mergedPrefs.uiZoom / 100);
    if (!isSecondaryWindow) {
      void tauriBridge.systemSetCloseBehavior(mergedPrefs.closeBehavior);
      syncTrayLabels(nextLocale);
    }

    useAiStore.getState().syncSelectedModelWithProviders(providers);
  },

  syncFromMirror() {
    const prev = get();
    const nextPrefs = loadBootMirrorPreferences();
    const nextTheme = resolveThemeMode(nextPrefs.themePreference);
    const nextLocale = resolveLocale(nextPrefs.locale);

    setActiveLocale(nextLocale);
    applyPreferencesToDom(nextPrefs, nextTheme, nextLocale);

    set({
      preferences: nextPrefs,
      theme: nextTheme,
      themePreference: nextPrefs.themePreference,
      localePreference: nextPrefs.locale,
      resolvedLocale: nextLocale,
    });

    if (nextTheme !== prev.theme) {
      notifyThemeListeners(nextTheme);
    }
    if (nextLocale !== prev.resolvedLocale) {
      notifyLocaleListeners(nextLocale);
    }
    if (nextPrefs.uiZoom !== prev.preferences.uiZoom) {
      void tauriBridge.windowSetZoom(nextPrefs.uiZoom / 100);
    }
  },

  updatePreferences(patch) {
    const prev = get();
    const nextPrefs = sanitizePreferences({ ...prev.preferences, ...patch }, prev.preferences);
    const nextTheme = resolveThemeMode(nextPrefs.themePreference);
    const nextLocale = resolveLocale(nextPrefs.locale);

    setActiveLocale(nextLocale);
    applyPreferencesToDom(nextPrefs, nextTheme, nextLocale);
    writeBootMirrorPreferences(nextPrefs, nextTheme);
    persistPreferencesToKv(nextPrefs);

    set({
      preferences: nextPrefs,
      theme: nextTheme,
      themePreference: nextPrefs.themePreference,
      localePreference: nextPrefs.locale,
      resolvedLocale: nextLocale,
    });

    if (nextTheme !== prev.theme) {
      notifyThemeListeners(nextTheme);
    }
    if (nextLocale !== prev.resolvedLocale) {
      notifyLocaleListeners(nextLocale);
      syncTrayLabels(nextLocale);
    }
    if (nextPrefs.uiZoom !== prev.preferences.uiZoom) {
      void tauriBridge.windowSetZoom(nextPrefs.uiZoom / 100);
    }
    if (nextPrefs.closeBehavior !== prev.preferences.closeBehavior) {
      void tauriBridge.systemSetCloseBehavior(nextPrefs.closeBehavior);
    }
  },

  resetGeneralPreferences() {
    get().updatePreferences({
      locale: DEFAULT_APP_PREFERENCES.locale,
      startupBehavior: DEFAULT_APP_PREFERENCES.startupBehavior,
      startupPluginId: DEFAULT_APP_PREFERENCES.startupPluginId,
      copilotStartup: DEFAULT_APP_PREFERENCES.copilotStartup,
      aiSendShortcut: DEFAULT_APP_PREFERENCES.aiSendShortcut,
      closeBehavior: DEFAULT_APP_PREFERENCES.closeBehavior,
      updateAutoCheck: DEFAULT_APP_PREFERENCES.updateAutoCheck,
      updateNotifyMode: DEFAULT_APP_PREFERENCES.updateNotifyMode,
      updateChannel: DEFAULT_APP_PREFERENCES.updateChannel,
      skippedUpdateVersion: "",
    });
  },

  resetAppearancePreferences() {
    get().updatePreferences({
      themePreference: DEFAULT_APP_PREFERENCES.themePreference,
      lightPalette: DEFAULT_APP_PREFERENCES.lightPalette,
      accentColor: DEFAULT_APP_PREFERENCES.accentColor,
      activeThemeRef: null,
      keepCustomAccent: false,
      bootThemeVars: null,
      bootThemeArtwork: null,
      showThemeArtwork: DEFAULT_APP_PREFERENCES.showThemeArtwork,
      mobileReadingFont: DEFAULT_APP_PREFERENCES.mobileReadingFont,
      mobileFontScale: DEFAULT_APP_PREFERENCES.mobileFontScale,
      uiFontFamily: DEFAULT_APP_PREFERENCES.uiFontFamily,
      codeFontFamily: DEFAULT_APP_PREFERENCES.codeFontFamily,
      replyFontFamily: DEFAULT_APP_PREFERENCES.replyFontFamily,
      uiFontSize: DEFAULT_APP_PREFERENCES.uiFontSize,
      replyFontSize: DEFAULT_APP_PREFERENCES.replyFontSize,
      codeFontSize: DEFAULT_APP_PREFERENCES.codeFontSize,
      uiZoom: DEFAULT_APP_PREFERENCES.uiZoom,
      reduceMotion: DEFAULT_APP_PREFERENCES.reduceMotion,
    });
  },

  resetFontPreferences() {
    get().updatePreferences({
      mobileReadingFont: DEFAULT_APP_PREFERENCES.mobileReadingFont,
      mobileFontScale: DEFAULT_APP_PREFERENCES.mobileFontScale,
      uiFontFamily: DEFAULT_APP_PREFERENCES.uiFontFamily,
      codeFontFamily: DEFAULT_APP_PREFERENCES.codeFontFamily,
      replyFontFamily: DEFAULT_APP_PREFERENCES.replyFontFamily,
      uiFontSize: DEFAULT_APP_PREFERENCES.uiFontSize,
      replyFontSize: DEFAULT_APP_PREFERENCES.replyFontSize,
      codeFontSize: DEFAULT_APP_PREFERENCES.codeFontSize,
    });
  },

  exportPreferencesJson() {
    const safePrefs = sanitizePreferences(get().preferences, DEFAULT_APP_PREFERENCES);
    const {
      bootThemeVars: _omittedVars,
      bootThemeArtwork: _omittedArtwork,
      ...exportable
    } = safePrefs;
    return JSON.stringify(exportable, null, 2);
  },

  importPreferencesJson(rawJson) {
    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, error: "JSON root must be an object" };
      }
      const parsedObj = parsed as Record<string, unknown>;
      const keys = Object.keys(parsedObj);
      const hasKnownField = keys.some(
        (k) => k !== "version" && RECOGNIZED_PREF_KEYS.has(k)
      );
      if (!hasKnownField) {
        return { ok: false, error: "No recognized preference fields found" };
      }
      // Never trust raw compiled CSS vars or artwork metadata from an imported preferences JSON file
      const {
        bootThemeVars: _untrustedVars,
        bootThemeArtwork: _untrustedArtwork,
        ...rest
      } = parsedObj;
      const sanitized = sanitizePreferences(rest, get().preferences);
      if (Object.prototype.hasOwnProperty.call(rest, "activeThemeRef")) {
        sanitized.bootThemeVars = null;
        sanitized.bootThemeArtwork = null;
      }
      get().updatePreferences(sanitized);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  applyCustomTheme(ref, compiled, compiledArtwork = null) {
    get().updatePreferences({
      activeThemeRef: ref,
      bootThemeVars: compiled,
      bootThemeArtwork: compiledArtwork ?? null,
    });
  },

  clearCustomTheme() {
    get().updatePreferences({
      activeThemeRef: null,
      bootThemeVars: null,
      bootThemeArtwork: null,
    });
  },

  setPreviewArtworkOverride(override) {
    set({ previewArtworkOverride: override });
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (root.classList.contains("uo-overlay-mode")) {
      root.removeAttribute("data-uo-has-artwork");
      root.style.setProperty("--uo-artwork-blur", "0px");
      return;
    }
    if (override) {
      const hasBg = Boolean(override.backgroundUrl);
      if (hasBg) {
        root.setAttribute("data-uo-has-artwork", "true");
        const blurPx =
          typeof override.surfaceBlurPx === "number" &&
          Number.isFinite(override.surfaceBlurPx)
            ? Math.max(0, Math.min(24, override.surfaceBlurPx))
            : 8;
        root.style.setProperty("--uo-artwork-blur", `${blurPx}px`);
      } else {
        root.removeAttribute("data-uo-has-artwork");
        root.style.setProperty("--uo-artwork-blur", "0px");
      }
    } else {
      const { preferences, theme } = get();
      const activeCfg =
        preferences.activeThemeRef && preferences.showThemeArtwork
          ? preferences.bootThemeArtwork?.[theme]
          : undefined;
      const hasPersistedBg = Boolean(activeCfg?.backgroundImage);
      if (hasPersistedBg) {
        root.setAttribute("data-uo-has-artwork", "true");
        const blurPx =
          typeof activeCfg?.surfaceBlurPx === "number" &&
          Number.isFinite(activeCfg.surfaceBlurPx)
            ? Math.max(0, Math.min(24, activeCfg.surfaceBlurPx))
            : 8;
        root.style.setProperty("--uo-artwork-blur", `${blurPx}px`);
      } else {
        root.removeAttribute("data-uo-has-artwork");
        root.style.setProperty("--uo-artwork-blur", "0px");
      }
    }
  },

  restoreThemeDom() {
    const { preferences, theme, resolvedLocale } = get();
    applyPreferencesToDom(preferences, theme, resolvedLocale);
  },

  setThemePreference(pref) {
    get().updatePreferences({ themePreference: pref });
  },

  setTheme(theme) {
    get().setThemePreference(theme);
  },

  toggleTheme() {
    const next: ThemeMode = get().theme === "light" ? "dark" : "light";
    get().setThemePreference(next);
  },

  subscribeTheme(cb) {
    themeListeners.add(cb);
    return {
      dispose() {
        themeListeners.delete(cb);
      },
    };
  },

  setLocalePreference(pref) {
    get().updatePreferences({ locale: pref });
  },

  subscribeLocale(cb) {
    localeListeners.add(cb);
    return {
      dispose() {
        localeListeners.delete(cb);
      },
    };
  },

  async setAutostart(enabled, minimized) {
    const next = await tauriBridge.systemSetAutostart(enabled, minimized);
    set({ autostart: next });
    return next;
  },

  async refreshAutostart() {
    const next = await tauriBridge
      .systemGetAutostart()
      .catch(() => ({ ...DEFAULT_AUTOSTART_STATE }));
    set({ autostart: next });
    return next;
  },

  async loadSystemFonts(force = false) {
    const cached = get().systemFonts;
    if (!force && cached.length > 0) {
      return cached;
    }
    set({ loadingSystemFonts: true });
    try {
      const fonts = await tauriBridge.systemListFonts();
      set({ systemFonts: fonts, loadingSystemFonts: false });
      return fonts;
    } catch {
      set({ loadingSystemFonts: false });
      return get().systemFonts;
    }
  },

  async resetWindowState() {
    await tauriBridge.systemResetWindowState();
  },

  setRequireWriteConfirmation(enabled) {
    try {
      window.localStorage.setItem(WRITE_CONFIRM_LS_KEY, String(enabled));
    } catch {
      // Ignore
    }
    set({ requireWriteConfirmation: enabled });
  },

  setAllowOfflineDemoMode(enabled) {
    try {
      window.localStorage.setItem(ALLOW_OFFLINE_DEMO_LS_KEY, String(enabled));
    } catch {
      // Ignore
    }
    set({ allowOfflineDemoMode: enabled });
  },

  setKeybinding(commandId, combo) {
    const id = commandId.trim();
    if (!id) return;
    const prevBindings = get().preferences.keybindings;
    const nextBindings = { ...prevBindings, [id]: combo.trim() };
    get().updatePreferences({ keybindings: nextBindings });
  },

  resetKeybinding(commandId) {
    const id = commandId.trim();
    if (!id) return;
    const prevBindings = get().preferences.keybindings;
    if (!(id in prevBindings)) return;
    const nextBindings = { ...prevBindings };
    delete nextBindings[id];
    get().updatePreferences({ keybindings: nextBindings });
  },

  resetAllKeybindings() {
    get().updatePreferences({ keybindings: {} });
  },

  setActionRingEnabled(enabled) {
    get().updatePreferences({ actionRingEnabled: Boolean(enabled) });
  },

  setActionRingTrigger(combo) {
    get().updatePreferences({ actionRingTrigger: combo.trim() });
  },

  setActionRingMiddleClick(enabled) {
    get().updatePreferences({ actionRingMiddleClick: Boolean(enabled) });
  },

  setActionRingSlotsForPlugin(pluginId, commandIds) {
    const key = pluginId.trim() || "global";
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const rawId of commandIds) {
      const id = rawId.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      cleaned.push(id);
      if (cleaned.length >= 16) break;
    }
    if (cleaned.length < 2) return;
    const prevMap = get().preferences.actionRingSlotsByPlugin;
    get().updatePreferences({
      actionRingSlotsByPlugin: {
        ...prevMap,
        [key]: cleaned,
      },
    });
  },

  resetActionRingSlotsForPlugin(pluginId) {
    const key = pluginId.trim() || "global";
    const prevMap = get().preferences.actionRingSlotsByPlugin;
    if (!(key in prevMap)) return;
    const nextMap = { ...prevMap };
    delete nextMap[key];
    get().updatePreferences({ actionRingSlotsByPlugin: nextMap });
  },

  async loadProviders() {
    set({ loadingProviders: true });
    const providers = await tauriBridge.aiProviderList();
    set({ providers, loadingProviders: false });
    useAiStore.getState().syncSelectedModelWithProviders(providers);
  },

  async saveProvider(provider, apiKey, clearApiKey) {
    await tauriBridge.aiProviderSave(provider, apiKey, clearApiKey);
    const providers = await tauriBridge.aiProviderList();
    set({ providers });
    useAiStore.getState().syncSelectedModelWithProviders(providers, provider.id);
  },

  async toggleProviderEnabled(providerId, enabled) {
    const target = get().providers.find((p) => p.id === providerId);
    if (!target) return;
    const config: AiProviderConfig = {
      id: target.id,
      name: target.name,
      protocol: target.protocol,
      baseUrl: target.baseUrl,
      models: target.models,
      defaultModel: target.defaultModel,
      enabled,
      mode: target.mode,
      headers: target.headers,
      timeoutSecs: target.timeoutSecs,
      proxyUrl: target.proxyUrl,
    };
    await tauriBridge.aiProviderSave(config);
    const providers = await tauriBridge.aiProviderList();
    set({ providers });
    useAiStore.getState().syncSelectedModelWithProviders(providers, enabled ? providerId : undefined);
  },

  async deleteProvider(providerId) {
    await tauriBridge.aiProviderDelete(providerId);
    const providers = await tauriBridge.aiProviderList();
    set({ providers });
    useAiStore.getState().syncSelectedModelWithProviders(providers);
  },

  async fetchProviderModels(req) {
    return tauriBridge.aiProviderFetchModels(req);
  },

  async testProviderConnection(req) {
    return tauriBridge.aiProviderTestConnection(req);
  },

  async discoverLocalProviders() {
    set({ discoveringLocal: true });
    try {
      const list = await tauriBridge.aiDiscoverLocalProviders();
      set({ localDiscoveries: list, discoveringLocal: false });
      return list;
    } catch (err) {
      set({ discoveringLocal: false });
      throw err;
    }
  },

  async detectCliProviders() {
    set({ detectingCli: true });
    try {
      const list = await tauriBridge.aiDetectCliProviders();
      set({ cliStatuses: list, detectingCli: false });
      return list;
    } catch (err) {
      set({ detectingCli: false });
      throw err;
    }
  },

  async launchCliLogin(cliKind, customBinary, proxyUrl, headers) {
    return tauriBridge.aiCliLaunchLogin(
      cliKind,
      customBinary?.trim() || undefined,
      proxyUrl?.trim() || null,
      headers ?? null
    );
  },

  getModelOptions() {
    const { providers, allowOfflineDemoMode } = get();
    const opts: ModelOption[] = [];
    for (const p of providers) {
      if (!p.enabled) continue;
      const mode: "cloud" | "local" | "cli" =
        p.mode ??
        (p.protocol.startsWith("cli_")
          ? "cli"
          : p.id === "ollama" ||
            p.baseUrl.includes("localhost") ||
            p.baseUrl.includes("127.0.0.1")
          ? "local"
          : "cloud");
      const isReady =
        mode === "local" || mode === "cli" || p.protocol.startsWith("cli_") || p.hasApiKey;
      if (!isReady && !allowOfflineDemoMode) continue;
      const models = (p.models.length > 0 ? p.models : [p.defaultModel])
        .map((m) => m.trim())
        .filter(Boolean);
      for (const m of models) {
        opts.push({
          value: `${p.id}::${m}`,
          providerId: p.id,
          providerName: p.name,
          protocol: p.protocol,
          defaultModel: p.defaultModel,
          isDefault: m === p.defaultModel,
          modelId: m,
          label: `${p.name} · ${m}`,
          mode,
          hasApiKey: p.hasApiKey,
        });
      }
    }
    return opts;
  },

  async refreshSystemInfo() {
    const info = await tauriBridge.systemGetInfo();
    set({ systemInfo: info });
    return info;
  },

  async openDataDir() {
    await tauriBridge.systemOpenDataDir();
  },

  async pickDataDir() {
    return tauriBridge.systemPickDirectory();
  },

  async setDataDir(newDir, migrateData) {
    const res = await tauriBridge.systemSetDataDir(newDir, migrateData);
    await get().refreshSystemInfo();
    return res;
  },

  async resetDataDir(migrateData) {
    const res = await tauriBridge.systemResetDataDir(migrateData);
    await get().refreshSystemInfo();
    return res;
  },

  async restartApp() {
    await tauriBridge.systemRestartApp();
  },
}));

// Keep resolved theme synced with OS color-scheme changes when themePreference === "system"
if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const handleSystemThemeChange = () => {
    const state = useSettingsStore.getState();
    if (state.preferences.themePreference !== "system") return;
    const nextTheme = resolveThemeMode("system");
    if (nextTheme === state.theme) return;
    applyPreferencesToDom(state.preferences, nextTheme, state.resolvedLocale);
    writeBootMirrorPreferences(state.preferences, nextTheme);
    useSettingsStore.setState({ theme: nextTheme });
    notifyThemeListeners(nextTheme);
  };
  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", handleSystemThemeChange);
  } else if (typeof mediaQuery.addListener === "function") {
    mediaQuery.addListener(handleSystemThemeChange);
  }
}
