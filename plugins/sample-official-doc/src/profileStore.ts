import { useSyncExternalStore } from "react";
import type { Disposable, HostContext } from "@uoffice/plugin-sdk";
import type { UnitBannedTerm, UnitProfile, UnitType } from "./types";

const UNIT_PROFILE_KV_KEY = "official-doc.unit-profile.v1";

export interface UnitTypePreset {
  id: UnitType;
  zh: string;
  en: string;
  descZh: string;
  descEn: string;
  jianfuDefault: boolean;
}

export const UNIT_TYPE_PRESETS: readonly UnitTypePreset[] = [
  {
    id: "dangzheng",
    zh: "党政机关",
    en: "Government & Party",
    descZh: "省市县及部门机关正式行文，默认开启基层减负合规自检",
    descEn: "Formal administrative agencies; burden-reduction checks enabled by default",
    jianfuDefault: true,
  },
  {
    id: "jiceng",
    zh: "乡镇街道",
    en: "Township & Subdistrict",
    descZh: "乡镇政府与街道办事处日常部署、汇报与请示，默认开启减负自检",
    descEn: "Grassroots townships and subdistricts; burden-reduction checks enabled",
    jianfuDefault: true,
  },
  {
    id: "shequ",
    zh: "社区村委",
    en: "Community & Village",
    descZh: "城乡社区与村委会公告通知、群众工作材料，默认开启减负自检",
    descEn: "Community and village committees; burden-reduction checks enabled",
    jianfuDefault: true,
  },
  {
    id: "yiyuan",
    zh: "医疗卫生",
    en: "Hospital & Healthcare",
    descZh: "医院、疾控与卫健机构通知、诊疗制度与院务汇报",
    descEn: "Hospitals and healthcare institutions; clinical & administrative notices",
    jianfuDefault: false,
  },
  {
    id: "gaoxiao",
    zh: "高等院校",
    en: "Higher Education",
    descZh: "高校院系、行政处室通知、请示、方案与会议纪要",
    descEn: "Universities and colleges; academic & administrative documents",
    jianfuDefault: false,
  },
  {
    id: "zhongxiaoxue",
    zh: "中小学幼儿园",
    en: "K-12 Schools",
    descZh: "中小学与幼儿园家校通知、安全提醒、教务总结与活动方案",
    descEn: "Primary, secondary schools & kindergartens; school & parent notices",
    jianfuDefault: false,
  },
  {
    id: "guoqi",
    zh: "国企事业单位",
    en: "SOE & Public Institutions",
    descZh: "国有企业与事业单位正式行文、经营分析、请示与纪要",
    descEn: "State-owned enterprises and public institutions",
    jianfuDefault: false,
  },
] as const;

const VALID_UNIT_TYPES = new Set<UnitType>(UNIT_TYPE_PRESETS.map((p) => p.id));

export function createDefaultUnitProfile(): UnitProfile {
  return {
    unitType: "dangzheng",
    unitName: "",
    defaultHeader: "",
    defaultDocNoPrefix: "",
    defaultSigner: "",
    defaultPrintInfo: "",
    writingPreferences: [],
    bannedTerms: [],
    jianfuCheckEnabled: true,
    updatedAt: 0,
  };
}

function generateTermId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `term-${Date.now().toString(36)}-${rand}`;
}

function cloneProfile(profile: UnitProfile): UnitProfile {
  return {
    ...profile,
    writingPreferences: [...profile.writingPreferences],
    bannedTerms: profile.bannedTerms.map((item) => ({ ...item })),
  };
}

function normalizeBannedTerm(raw: unknown): UnitBannedTerm | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<UnitBannedTerm>;
  const term = typeof obj.term === "string" ? obj.term.trim() : "";
  if (!term) return null;
  const id =
    typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : generateTermId();
  const level = obj.level === "caution" ? "caution" : "banned";
  const replacement =
    typeof obj.replacement === "string" && obj.replacement.trim()
      ? obj.replacement.trim()
      : undefined;
  const scope =
    typeof obj.scope === "string" && obj.scope.trim()
      ? obj.scope.trim()
      : undefined;
  const reason =
    typeof obj.reason === "string" && obj.reason.trim()
      ? obj.reason.trim()
      : undefined;
  return {
    id,
    term,
    level,
    ...(replacement ? { replacement } : {}),
    ...(scope ? { scope } : {}),
    ...(reason ? { reason } : {}),
  };
}

function normalizeUnitProfile(raw: unknown): UnitProfile {
  const fallback = createDefaultUnitProfile();
  if (!raw || typeof raw !== "object") return fallback;
  const obj = raw as Partial<UnitProfile>;

  const unitType: UnitType =
    typeof obj.unitType === "string" && VALID_UNIT_TYPES.has(obj.unitType as UnitType)
      ? (obj.unitType as UnitType)
      : fallback.unitType;

  const preset = UNIT_TYPE_PRESETS.find((p) => p.id === unitType);
  const jianfuCheckEnabled =
    typeof obj.jianfuCheckEnabled === "boolean"
      ? obj.jianfuCheckEnabled
      : (preset?.jianfuDefault ?? fallback.jianfuCheckEnabled);

  const writingPreferences = Array.isArray(obj.writingPreferences)
    ? obj.writingPreferences
        .filter((x): x is string => typeof x === "string")
        .map((x) => x.trim())
        .filter(Boolean)
    : [];

  const bannedTerms = Array.isArray(obj.bannedTerms)
    ? obj.bannedTerms
        .map(normalizeBannedTerm)
        .filter((x): x is UnitBannedTerm => x !== null)
    : [];

  return {
    unitType,
    unitName: typeof obj.unitName === "string" ? obj.unitName : "",
    defaultHeader: typeof obj.defaultHeader === "string" ? obj.defaultHeader : "",
    defaultDocNoPrefix:
      typeof obj.defaultDocNoPrefix === "string" ? obj.defaultDocNoPrefix : "",
    defaultSigner: typeof obj.defaultSigner === "string" ? obj.defaultSigner : "",
    defaultPrintInfo:
      typeof obj.defaultPrintInfo === "string" ? obj.defaultPrintInfo : "",
    writingPreferences,
    bannedTerms,
    jianfuCheckEnabled,
    updatedAt:
      typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt)
        ? obj.updatedAt
        : 0,
  };
}

export function formatUnitProfilePromptBlock(profile: UnitProfile): string {
  const unitName = profile.unitName.trim();
  const prefs = profile.writingPreferences
    .map((p) => p.trim())
    .filter(Boolean);
  const terms = profile.bannedTerms.filter((t) => t.term.trim().length > 0);
  const isDefault =
    profile.unitType === "dangzheng" &&
    !unitName &&
    !profile.defaultHeader.trim() &&
    !profile.defaultSigner.trim() &&
    prefs.length === 0 &&
    terms.length === 0;

  if (isDefault) return "";

  const preset = UNIT_TYPE_PRESETS.find((p) => p.id === profile.unitType);
  const lines: string[] = ["【本单位行文画像】"];
  if (preset) {
    lines.push(`- 单位类型：${preset.zh}`);
  }
  if (unitName) {
    lines.push(`- 单位名称：${unitName}`);
  }
  if (prefs.length > 0) {
    lines.push(`- 行文偏好：${prefs.join("；")}`);
  }
  if (terms.length > 0) {
    lines.push("- 禁用/慎用表述：");
    for (const item of terms) {
      const badge = item.level === "banned" ? "禁用" : "慎用";
      const repl = item.replacement?.trim()
        ? ` → 建议改用“${item.replacement.trim()}”`
        : "";
      const note = item.reason?.trim() ? `（${item.reason.trim()}）` : "";
      lines.push(`  · [${badge}] “${item.term.trim()}”${repl}${note}`);
    }
  }
  return lines.join("\n");
}

class UnitProfileStore {
  private ctx: HostContext | null = null;
  private snapshot: UnitProfile = createDefaultUnitProfile();
  private listeners = new Set<() => void>();
  private syncDisposable: Disposable | null = null;

  private emit() {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private async persist(profile: UnitProfile): Promise<void> {
    if (!this.ctx) return;
    try {
      await this.ctx.storage.kv.set(UNIT_PROFILE_KV_KEY, profile);
    } catch {
      // 忽略持久化瞬态失败，保持内存快照可用
    }
  }

  private async loadFromStorage(ctx: HostContext): Promise<void> {
    try {
      const stored = await ctx.storage.kv.get<unknown>(UNIT_PROFILE_KV_KEY);
      if (this.ctx !== ctx) return;
      this.snapshot = normalizeUnitProfile(stored);
    } catch {
      if (this.ctx !== ctx) return;
      this.snapshot = createDefaultUnitProfile();
    }
    this.emit();
  }

  init = async (ctx: HostContext): Promise<void> => {
    this.syncDisposable?.dispose();
    this.syncDisposable = null;
    this.ctx = ctx;
    await this.loadFromStorage(ctx);
    if (this.ctx !== ctx) return;
    this.syncDisposable = ctx.events.on("sync:completed", () => {
      if (this.ctx === ctx) {
        void this.loadFromStorage(ctx);
      }
    });
  };

  dispose = (): void => {
    this.syncDisposable?.dispose();
    this.syncDisposable = null;
    this.ctx = null;
    this.snapshot = createDefaultUnitProfile();
    this.emit();
  };

  getSnapshot = (): UnitProfile => {
    return this.snapshot;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  update = async (patch: Partial<UnitProfile>): Promise<void> => {
    const merged = normalizeUnitProfile({
      ...this.snapshot,
      ...patch,
      updatedAt: Date.now(),
    });
    this.snapshot = cloneProfile(merged);
    this.emit();
    await this.persist(this.snapshot);
  };

  addBannedTerm = async (term: Omit<UnitBannedTerm, "id">): Promise<void> => {
    const cleaned = term.term.trim();
    if (!cleaned) return;
    const nextItem = normalizeBannedTerm({
      ...term,
      id: generateTermId(),
      term: cleaned,
    });
    if (!nextItem) return;
    await this.update({
      bannedTerms: [...this.snapshot.bannedTerms, nextItem],
    });
  };

  removeBannedTerm = async (id: string): Promise<void> => {
    const nextTerms = this.snapshot.bannedTerms.filter((item) => item.id !== id);
    if (nextTerms.length === this.snapshot.bannedTerms.length) return;
    await this.update({ bannedTerms: nextTerms });
  };

  addPreference = async (pref: string): Promise<void> => {
    const cleaned = pref.trim();
    if (!cleaned) return;
    if (this.snapshot.writingPreferences.includes(cleaned)) return;
    await this.update({
      writingPreferences: [...this.snapshot.writingPreferences, cleaned],
    });
  };

  removePreference = async (index: number): Promise<void> => {
    if (index < 0 || index >= this.snapshot.writingPreferences.length) return;
    const nextPrefs = this.snapshot.writingPreferences.filter((_, i) => i !== index);
    await this.update({ writingPreferences: nextPrefs });
  };

  reset = async (): Promise<void> => {
    this.snapshot = createDefaultUnitProfile();
    this.emit();
    await this.persist(this.snapshot);
  };
}

export const unitProfileStore = new UnitProfileStore();

export function useUnitProfile(): UnitProfile {
  return useSyncExternalStore(
    unitProfileStore.subscribe,
    unitProfileStore.getSnapshot,
    unitProfileStore.getSnapshot
  );
}
