import type { HostContext } from "@uoffice/plugin-sdk";
import {
  ot,
  setOfficialDocLocale,
  type OfficialDocI18nKey,
} from "./i18n";

export type OfficialDocType = "请示" | "通知" | "纪要" | "函";

export interface ProofreadAnnotation {
  id: string;
  target: string;
  note: string;
  noteKey?: OfficialDocI18nKey;
  noteVars?: Record<string, string | number>;
  level: "suggestion" | "pass";
  replacement?: string;
  applied?: boolean;
}

export interface OfficialDocument {
  id: string;
  type: OfficialDocType;
  docNo: string;
  header: string;
  title: string;
  recipient: string;
  paragraphs: string[];
  signer: string;
  date: string;
  annotations: ProofreadAnnotation[];
}

export interface OfficialDocState {
  docs: OfficialDocument[];
  activeDocId: string;
  proofreadActive: boolean;
  initialized: boolean;
}

const KV_KEY = "official-doc.state.v1";

export function numberToChineseRMB(amount: number): string {
  const digits = ["零", "壹", "贰", "叁", "肆", "伍", "陆", "柒", "捌", "玖"];
  const intUnits = ["", "拾", "佰", "仟"];
  const sectionUnits = ["", "万", "亿"];

  if (!Number.isFinite(amount) || amount < 0) return "";
  const centsTotal = Math.round(amount * 100);
  const intPart = Math.floor(centsTotal / 100);
  const jiao = Math.floor((centsTotal % 100) / 10);
  const fen = centsTotal % 10;

  let intStr = "";
  if (intPart === 0) {
    intStr = "零";
  } else {
    let n = intPart;
    let secIdx = 0;
    let needZero = false;
    while (n > 0) {
      const section = n % 10000;
      if (section > 0) {
        let secStr = "";
        let unitPos = 0;
        let zeroFlag = true;
        let s = section;
        while (s > 0) {
          const d = s % 10;
          if (d === 0) {
            if (!zeroFlag) {
              zeroFlag = true;
              secStr = digits[0] + secStr;
            }
          } else {
            zeroFlag = false;
            secStr = digits[d] + intUnits[unitPos] + secStr;
          }
          unitPos++;
          s = Math.floor(s / 10);
        }
        intStr = secStr + sectionUnits[secIdx] + (needZero ? "零" : "") + intStr;
        needZero = section < 1000;
      } else {
        needZero = intStr.length > 0;
      }
      n = Math.floor(n / 10000);
      secIdx++;
    }
  }

  let decStr = "";
  if (jiao === 0 && fen === 0) {
    decStr = "整";
  } else {
    if (jiao > 0) decStr += `${digits[jiao]}角`;
    else if (intPart > 0) decStr += "零";
    if (fen > 0) decStr += `${digits[fen]}分`;
  }

  return `${intStr}元${decStr}`;
}

export function createSeedDocs(): OfficialDocument[] {
  return [
    {
      id: "tpl-request",
      type: "请示",
      docNo: "万办请〔2026〕18号",
      header: "万能办公软件研究院文件",
      title: "关于申请 2026 年第四季度专项差旅及客户接待费用报销的请示",
      recipient: "财务与行政管理部：",
      paragraphs: [
        "根据公司 2026 年第四季度华东区重点政企客户回访工作安排，研发与产品团队于 12 月 16 日赴上海开展微内核插件化办公平台现场技术交流与试点部署。",
        "本次出差共产生交通及商务餐饮费用合计人民币 981.00 元（其中京沪高铁二等座 553.00 元，客户技术交流工作餐 428.00 元）。所有电子发票及行程单据均已核验无误，并已同步归档至本地账本系统。",
        "妥否，请批示。",
      ],
      signer: "基础软件研发中心",
      date: "2026年12月18日",
      annotations: [
        {
          id: "a1",
          target: "合计人民币 981.00 元",
          replacement: "合计人民币 981.00 元（大写：玖佰捌拾壹元整）",
          noteKey: "proofread.rmbSuggestion",
          noteVars: { amount: "玖佰捌拾壹元整" },
          note: ot("proofread.rmbSuggestion", { amount: "玖佰捌拾壹元整" }),
          level: "suggestion",
          applied: false,
        },
        {
          id: "a2",
          target: "妥否，请批示。",
          noteKey: "proofread.requestClosingPass",
          note: ot("proofread.requestClosingPass"),
          level: "pass",
        },
      ],
    },
    {
      id: "tpl-notice",
      type: "通知",
      docNo: "万办通〔2026〕42号",
      header: "万能办公软件研究院文件",
      title: "关于全面启用 Universal Office v1.0 离线插件沙箱机制的通知",
      recipient: "各研发部门、安全审计组：",
      paragraphs: [
        "为进一步保障本地优先架构下的数据安全与隐私隔离，自 2026 年 12 月 20 日起，所有内部及第三方 .uop 插件均须接入微内核权限声明清单。",
        "请各插件负责人在提交构建前，核查 manifest.json 中的 storage:self 与 ai:register-tools 声明项，确保符合最小权限原则。",
      ],
      signer: "平台架构委员会",
      date: "2026年12月17日",
      annotations: [
        {
          id: "a-notice-1",
          target: "确保符合最小权限原则。",
          replacement: "确保符合最小权限原则。特此通知。",
          noteKey: "proofread.noticeClosingSuggestion",
          note: ot("proofread.noticeClosingSuggestion"),
          level: "suggestion",
          applied: false,
        },
      ],
    },
    {
      id: "tpl-minutes",
      type: "纪要",
      docNo: "万办纪〔2026〕09号",
      header: "万能办公软件研究院会议纪要",
      title: "2026 年第 50 周微内核桌面端产品体验评审会议纪要",
      recipient: "参会人员：产品设计组、Tauri 客户端组、Pi Agent 核心组",
      paragraphs: [
        "会议围绕桌面端五区框架的视觉克制原则达成一致：去除非必要的装饰性动效与高饱和渐变，保持中性纸感分层与 1px 细腻分割线。",
        "会议明确 AI 副驾执行涉及数据写入（如记账本、公文归档）的 Tool 调用前，必须向用户展示可交互的安全确认卡片。",
      ],
      signer: "产品设计办公室",
      date: "2026年12月15日",
      annotations: [
        {
          id: "a-min-1",
          target: "万办纪〔2026〕09号",
          noteKey: "proofread.docNoPass",
          note: ot("proofread.docNoPass"),
          level: "pass",
        },
      ],
    },
    {
      id: "tpl-letter",
      type: "函",
      docNo: "万办函〔2026〕05号",
      header: "万能办公软件研究院函",
      title: "关于商请协助开展国产化桌面终端适配测试的函",
      recipient: "华东政企联合实验室：",
      paragraphs: [
        "我单位研发的 Universal Office（万能办公）已完成跨端微内核核心模块开发，现拟于贵单位开展本地离线公文排版与 AI 辅助校对联合验证。",
        "随函附送安装包及测试规范文档，盼予支持为荷。",
      ],
      signer: "万能办公软件研究院",
      date: "2026年12月12日",
      annotations: [
        {
          id: "a-let-1",
          target: "盼予支持为荷。",
          noteKey: "proofread.letterClosingPass",
          note: ot("proofread.letterClosingPass"),
          level: "pass",
        },
      ],
    },
  ];
}

export function resolveAnnotationNote(
  ann: ProofreadAnnotation,
  translate: (key: OfficialDocI18nKey, vars?: Record<string, string | number>) => string
): string {
  if (ann.noteKey) {
    return translate(ann.noteKey, ann.noteVars);
  }
  if (ann.applied && ann.replacement) {
    return translate("proofread.applied", { replacement: ann.replacement });
  }
  if (ann.id === "a1") {
    return translate("proofread.rmbSuggestion", { amount: "玖佰捌拾壹元整" });
  }
  if (ann.id === "a2" || ann.id.startsWith("auto-close-ok-")) {
    return translate("proofread.requestClosingPass");
  }
  if (ann.id === "a-notice-1") {
    return translate("proofread.noticeClosingSuggestion");
  }
  if (ann.id === "a-min-1") {
    return translate("proofread.docNoPass");
  }
  if (ann.id === "a-let-1") {
    return translate("proofread.letterClosingPass");
  }
  if (ann.id.startsWith("auto-docno-ok-")) {
    return translate("proofread.docNoBracketsPass");
  }
  if (ann.id.startsWith("auto-docno-") && ann.replacement) {
    return translate("proofread.docNoBracketsSuggestion", { fixed: ann.replacement });
  }
  if (ann.id.startsWith("auto-rmb-") && ann.replacement) {
    const match = ann.replacement.match(/（大写：([^）]+)）/);
    if (match) {
      return translate("proofread.rmbSuggestion", { amount: match[1] });
    }
  }
  if (ann.id.startsWith("auto-close-fix-")) {
    return translate("proofread.requestClosingSuggestion");
  }
  if (ann.id.startsWith("auto-notice-close-")) {
    return translate("proofread.noticeClosingSuggestionShort");
  }
  if (ann.id.startsWith("auto-letter-ok-")) {
    return translate("proofread.letterClosingPassShort");
  }
  return ann.note;
}

export function runGBT9704Proofread(doc: OfficialDocument): ProofreadAnnotation[] {
  const results: ProofreadAnnotation[] = [];
  const fullBody = doc.paragraphs.join("\n");

  // 1. Check hexagonal brackets in docNo
  if (/[\[\(（【]\d{4}[\]\)）】]/.test(doc.docNo)) {
    const fixedDocNo = doc.docNo.replace(/[\[\(（【](\d{4})[\]\)）】]/, "〔$1〕");
    results.push({
      id: `auto-docno-${doc.id}`,
      target: doc.docNo,
      replacement: fixedDocNo,
      noteKey: "proofread.docNoBracketsSuggestion",
      noteVars: { fixed: fixedDocNo },
      note: ot("proofread.docNoBracketsSuggestion", { fixed: fixedDocNo }),
      level: "suggestion",
      applied: false,
    });
  } else {
    results.push({
      id: `auto-docno-ok-${doc.id}`,
      target: doc.docNo,
      noteKey: "proofread.docNoBracketsPass",
      note: ot("proofread.docNoBracketsPass"),
      level: "pass",
    });
  }

  // 2. Check RMB numeric amount missing Chinese uppercase
  const moneyRegex = /((?:合计)?人民币\s*(\d+(?:\.\d{1,2})?)\s*元)(?!（大写：)/;
  const moneyMatch = fullBody.match(moneyRegex);
  if (moneyMatch) {
    const fullPhrase = moneyMatch[1];
    const numVal = Number.parseFloat(moneyMatch[2]);
    const upper = numberToChineseRMB(numVal);
    if (upper) {
      results.push({
        id: `auto-rmb-${doc.id}`,
        target: fullPhrase,
        replacement: `${fullPhrase}（大写：${upper}）`,
        noteKey: "proofread.rmbSuggestion",
        noteVars: { amount: upper },
        note: ot("proofread.rmbSuggestion", { amount: upper }),
        level: "suggestion",
        applied: false,
      });
    }
  }

  // 3. Check closing formula by doc type
  const lastParagraph = doc.paragraphs[doc.paragraphs.length - 1] ?? "";
  if (doc.type === "请示") {
    if (/请批示/.test(lastParagraph)) {
      results.push({
        id: `auto-close-ok-${doc.id}`,
        target: lastParagraph.trim(),
        noteKey: "proofread.requestClosingPass",
        note: ot("proofread.requestClosingPass"),
        level: "pass",
      });
    } else if (lastParagraph.trim()) {
      results.push({
        id: `auto-close-fix-${doc.id}`,
        target: lastParagraph.trim(),
        replacement: `${lastParagraph.trim()}\n妥否，请批示。`,
        noteKey: "proofread.requestClosingSuggestion",
        note: ot("proofread.requestClosingSuggestion"),
        level: "suggestion",
        applied: false,
      });
    }
  } else if (doc.type === "通知" && !/特此通知/.test(lastParagraph) && lastParagraph.trim()) {
    results.push({
      id: `auto-notice-close-${doc.id}`,
      target: lastParagraph.slice(-12),
      replacement: `${lastParagraph.slice(-12)}特此通知。`,
      noteKey: "proofread.noticeClosingSuggestionShort",
      note: ot("proofread.noticeClosingSuggestionShort"),
      level: "suggestion",
      applied: false,
    });
  } else if (doc.type === "函" && /盼复|为荷|函达/.test(lastParagraph)) {
    results.push({
      id: `auto-letter-ok-${doc.id}`,
      target: "盼予支持为荷。",
      noteKey: "proofread.letterClosingPassShort",
      note: ot("proofread.letterClosingPassShort"),
      level: "pass",
    });
  }

  return results;
}

class OfficialDocStore {
  private state: OfficialDocState = {
    docs: createSeedDocs(),
    activeDocId: "tpl-request",
    proofreadActive: true,
    initialized: false,
  };
  private listeners = new Set<() => void>();
  private ctx: HostContext | null = null;
  private loadPromise: Promise<void> | null = null;

  getSnapshot = (): OfficialDocState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    for (const l of this.listeners) l();
  }

  private async persist(): Promise<void> {
    if (!this.ctx) return;
    try {
      await this.ctx.storage.kv.set(KV_KEY, {
        docs: this.state.docs,
        activeDocId: this.state.activeDocId,
      });
    } catch {
      // Safe fallback
    }
  }

  async init(ctx: HostContext): Promise<void> {
    this.ctx = ctx;
    const hostLocale = ctx.ui.getLocale?.();
    if (hostLocale) {
      setOfficialDocLocale(hostLocale);
    }
    if (this.state.initialized) return;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = (async () => {
      try {
        const saved = await ctx.storage.kv.get<{
          docs?: OfficialDocument[];
          activeDocId?: string;
        }>(KV_KEY);
        if (saved && Array.isArray(saved.docs) && saved.docs.length > 0) {
          this.state = {
            ...this.state,
            docs: saved.docs,
            activeDocId: saved.docs.some((d) => d.id === saved.activeDocId)
              ? saved.activeDocId!
              : saved.docs[0].id,
            initialized: true,
          };
        } else {
          this.state = {
            ...this.state,
            docs: createSeedDocs(),
            activeDocId: "tpl-request",
            initialized: true,
          };
          await this.persist();
        }
      } catch {
        this.state = {
          ...this.state,
          docs: createSeedDocs(),
          activeDocId: "tpl-request",
          initialized: true,
        };
      }
      this.emit();
    })();

    return this.loadPromise;
  }

  getActiveDoc(): OfficialDocument {
    return (
      this.state.docs.find((d) => d.id === this.state.activeDocId) ?? this.state.docs[0]
    );
  }

  setActiveDocId(docId: string): void {
    if (!this.state.docs.some((d) => d.id === docId)) return;
    this.state = { ...this.state, activeDocId: docId };
    this.emit();
    void this.persist();
  }

  setProofreadActive(active: boolean): void {
    this.state = { ...this.state, proofreadActive: active };
    this.emit();
  }

  runProofreadOnActive(): ProofreadAnnotation[] {
    const doc = this.getActiveDoc();
    const annotations = runGBT9704Proofread(doc);
    this.updateDoc(doc.id, () => ({ annotations }));
    this.state = { ...this.state, proofreadActive: true };
    this.emit();
    return annotations;
  }

  updateDoc(
    docId: string,
    updater: (prev: OfficialDocument) => Partial<OfficialDocument>
  ): OfficialDocument | null {
    let updatedDoc: OfficialDocument | null = null;
    const docs = this.state.docs.map((doc) => {
      if (doc.id !== docId) return doc;
      updatedDoc = { ...doc, ...updater(doc) };
      return updatedDoc;
    });
    if (!updatedDoc) return null;
    this.state = { ...this.state, docs };
    this.emit();
    void this.persist();
    return updatedDoc;
  }

  applyAnnotation(docId: string, annotationId: string): boolean {
    const doc = this.state.docs.find((d) => d.id === docId);
    if (!doc) return false;
    const ann = doc.annotations.find((a) => a.id === annotationId);
    if (!ann || !ann.replacement) return false;

    let changed = false;
    let nextDocNo = doc.docNo;
    let nextTitle = doc.title;

    if (doc.docNo.includes(ann.target)) {
      nextDocNo = doc.docNo.replace(ann.target, ann.replacement);
      changed = true;
    }

    if (!changed && doc.title.includes(ann.target)) {
      nextTitle = doc.title.replace(ann.target, ann.replacement);
      changed = true;
    }

    const nextParagraphs: string[] = [];
    for (const p of doc.paragraphs) {
      if (!changed && p.includes(ann.target)) {
        const replaced = p.replace(ann.target, ann.replacement);
        // Support splitting if replacement introduces a new line (e.g. closing sentence)
        const parts = replaced.split("\n").filter((s) => s.trim().length > 0);
        nextParagraphs.push(...parts);
        changed = true;
      } else {
        nextParagraphs.push(p);
      }
    }

    if (!changed) return false;

    const nextAnnotations: ProofreadAnnotation[] = doc.annotations.map((a) =>
      a.id === annotationId
        ? {
            ...a,
            level: "pass",
            applied: true,
            noteKey: "proofread.applied",
            noteVars: { replacement: ann.replacement! },
            note: ot("proofread.applied", { replacement: ann.replacement! }),
          }
        : a
    );

    this.updateDoc(docId, () => ({
      docNo: nextDocNo,
      title: nextTitle,
      paragraphs: nextParagraphs,
      annotations: nextAnnotations,
    }));
    return true;
  }

  resetActiveTemplate(): OfficialDocument {
    const current = this.getActiveDoc();
    const seed = createSeedDocs().find((d) => d.id === current.id);
    if (!seed) return current;
    this.updateDoc(current.id, () => ({ ...seed }));
    return seed;
  }
}

export const officialDocStore = new OfficialDocStore();
