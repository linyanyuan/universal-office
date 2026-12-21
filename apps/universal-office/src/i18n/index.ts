import { useCallback } from "react";
import { zhCN, type I18nKey } from "./zh-CN";
import { enUS } from "./en-US";
import { useSettingsStore } from "@/stores/settingsStore";

export type LocalePreference = "system" | "zh-CN" | "en-US";
export type ResolvedLocale = "zh-CN" | "en-US";
export type { I18nKey };
export { zhCN, enUS };

// Use `var` so early module-init callers (e.g. settingsStore boot mirror) never hit TDZ.
var activeLocaleMirror: ResolvedLocale | undefined;

export function resolveLocale(pref: LocalePreference): ResolvedLocale {
  if (pref === "zh-CN" || pref === "en-US") {
    return pref;
  }
  if (typeof navigator !== "undefined") {
    const lang = (navigator.language || "").toLowerCase();
    if (lang.startsWith("en")) {
      return "en-US";
    }
  }
  return "zh-CN";
}

export function getCurrentLocale(): ResolvedLocale {
  return activeLocaleMirror ?? "zh-CN";
}

export function setActiveLocale(locale: ResolvedLocale): void {
  activeLocaleMirror = locale;
}

export function translate(
  locale: ResolvedLocale,
  key: I18nKey,
  vars?: Record<string, string | number>
): string {
  const dict = locale === "en-US" ? enUS : zhCN;
  let template: string = dict[key] ?? zhCN[key] ?? key;
  if (vars) {
    for (const [varKey, varVal] of Object.entries(vars)) {
      template = template.replace(
        new RegExp(`\\{${varKey}\\}`, "g"),
        String(varVal)
      );
    }
  }
  return template;
}

export function useT(): {
  t: (key: I18nKey, vars?: Record<string, string | number>) => string;
  locale: ResolvedLocale;
} {
  const locale = useSettingsStore((s) => s.resolvedLocale);
  const t = useCallback(
    (key: I18nKey, vars?: Record<string, string | number>) =>
      translate(locale, key, vars),
    [locale]
  );
  return { t, locale };
}
