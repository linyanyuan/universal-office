export const MARKETPLACE_API_BASE_URL = "https://market.universaloffice.cc";

export const PLUGIN_CATEGORIES = [
  "文档办公",
  "财务效率",
  "效率工具",
  "思维创意",
  "开发辅助",
  "其他",
] as const;

export const SKILL_CATEGORIES = [
  "写作润色",
  "公文与合同",
  "数据分析",
  "会议复盘",
  "代码辅助",
  "通用效率",
] as const;

export const THEME_CATEGORIES = [
  "极简中性",
  "浅色护眼",
  "深色极客",
  "品牌配色",
  "高对比度",
  "季节插画",
] as const;

const LEGACY_CATEGORY_MAP: Record<string, string> = {
  财务管理: "财务效率",
  思维工具: "思维创意",
};

export function normalizeCategory(
  raw?: string,
  kind?: "plugin" | "skill" | "theme"
): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return kind === "skill" ? "通用效率" : kind === "theme" ? "浅色护眼" : "其他";
  }
  return LEGACY_CATEGORY_MAP[trimmed] ?? trimmed;
}

export const RATING_TAG_OPTIONS = [
  { id: "stable", zh: "稳定流畅", en: "Stable" },
  { id: "ai_great", zh: "AI 好用", en: "Great AI" },
  { id: "clean_ui", zh: "界面精致", en: "Clean UI" },
  { id: "time_saver", zh: "开箱省时", en: "Time Saver" },
  { id: "needs_fix", zh: "存在问题", en: "Needs Fix" },
] as const;

export const REPORT_REASON_OPTIONS = [
  { id: "load_error", zh: "加载失败 / 白屏崩溃", en: "Load error / Crash" },
  { id: "broken_ui", zh: "界面错乱 / 主题异常", en: "UI / Theme broken" },
  { id: "feature_broken", zh: "核心功能无法使用", en: "Feature broken" },
  { id: "malicious", zh: "疑似恶意行为 / 隐私风险", en: "Suspicious / Security" },
  { id: "other", zh: "其他问题", en: "Other issue" },
] as const;

export function formatCompactCount(n?: number): string {
  if (n === undefined || n === null || !Number.isFinite(n) || n <= 0) {
    return "0";
  }
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (n >= 1000) {
    return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(n));
}

function fnvHexLane(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Computes a stable SHA-256 hex digest scoped to a plugin or action so raw
 * client UIDs never leave the device. Falls back to multi-lane FNV hex when
 * Web Crypto subtle digest is unavailable (e.g. insecure HTTP preview).
 */
export async function computeDeviceHash(
  clientUid: string,
  scope: string
): Promise<string> {
  const input = `${clientUid}:${scope}`;
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof TextEncoder !== "undefined") {
    try {
      const encoded = new TextEncoder().encode(input);
      const digest = await subtle.digest("SHA-256", encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      // Fallback below
    }
  }
  const seeds = [
    0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35,
    0x27d4eb2f, 0x165667b1, 0xd3a2646c, 0xfd7046c5,
  ];
  return seeds.map((seed, idx) => fnvHexLane(`${idx}:${input}`, seed)).join("");
}
