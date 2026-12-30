import {
  definePlugin,
  type Disposable,
  type HostContext,
  type LocaleCode,
  type PluginManifest,
} from "@uoffice/plugin-sdk";
import { exportOfficialDocumentToDocx } from "./exportDocx";
import {
  bindOfficialDocLocale,
  getDocKindLabel,
  getOfficialDocLocale,
} from "./i18n";
import { OfficialDocView } from "./OfficialDocView";
import {
  formatUnitProfilePromptBlock,
  unitProfileStore,
} from "./profileStore";
import {
  computeIssueFingerprint,
  mergeAndFilterIssues,
  runLocalProofread,
} from "./proofread";
import { officialDocStore } from "./store";
import {
  countBodyCharacters,
  normalizeDocKind,
  type OfficialDocKind,
  type OfficialDocMeta,
  type OfficialDraft,
  type ProofreadIssue,
  type ProofreadIssueCategory,
  type ProofreadIssueField,
  type ProofreadIssueSeverity,
} from "./types";
import "./style.css";

export const SAMPLE_OFFICIAL_DOC_MANIFEST: PluginManifest = {
  schemaVersion: 1,
  id: "com.uoffice.official-doc",
  name: "公文写作助手",
  version: "4.0.0",
  minHostVersion: "0.1.0",
  description:
    "严格遵循 GB/T 9704-2012 党政机关公文格式，覆盖 15 类法定与事务文种、单位档案与禁用词库、0ms 涉密/合规/减负/去 AI 味硬错校对与 AI 反证一致性双引擎、大纲先行起草、事实冻结卫士及标准 .docx 导出。",
  category: "文档办公",
  sizeLabel: "4.6 MB",
  author: {
    name: "Universal Office",
  },
  platforms: ["windows", "macos", "android"],
  entry: {
    module: "src/index.ts",
  },
  contributes: {
    views: [
      {
        id: "official-doc.workspace",
        title: "公文写作",
        icon: "file-badge",
        location: "sidebar",
        mobileTab: true,
      },
    ],
    fileHandlers: [
      {
        extensions: [".docx"],
        viewId: "official-doc.workspace",
        modes: ["view", "edit"],
        priority: 100,
      },
    ],
    commands: [
      {
        id: "official-doc.export",
        title: "导出标准公文 .docx",
        shortcut: "Mod+Shift+E",
        icon: "file-down",
        category: "plugin",
      },
      {
        id: "official-doc.new",
        title: "新建公文稿件",
        icon: "file-plus",
        category: "plugin",
      },
      {
        id: "official-doc.proofread",
        title: "执行当前公文校对",
        icon: "check-check",
        category: "plugin",
      },
    ],
    radialCommands: [
      "official-doc.export",
      "official-doc.new",
      "host.commandPalette",
      "host.toggleCopilot",
    ],
    skills: [
      {
        id: "official-writing",
        path: "skills/official-writing/SKILL.md",
        name: "GB/T 9704 公文写作与校对规范",
        description:
          "依据 GB/T 9704-2012、单位档案规范与事实冻结原则，起草、去 AI 味、润色并校对 15 类法定与事务公文（通知、通报、请示、报告、批复、决定、意见、函、纪要、工作方案、工作总结、调研报告、简报、讲话稿、通用材料）。",
      },
    ],
  },
  permissions: [
    "storage:self",
    "files:open-handled-types",
    "files:.txt,.md",
    "ai:register-tools",
    "ai:register-skills",
    "ai:read-active-context",
    "cross-plugin:com.uoffice.notes:read",
  ],
};

export const SAMPLE_OFFICIAL_DOC_SKILL_MD = `---
name: official-writing
description: 依据 GB/T 9704-2012 党政机关公文格式、单位档案约束与去 AI 味/基层减负/保密红线，起草、润色与校对 15 类法定及事务公文，并输出可直接采纳的修订建议。
---

# GB/T 9704 公文写作与校对规范 (Official Writing Skill)

当用户要求起草、润色、去 AI 味、去防御腔或校对公文时，请严格遵循《党政机关公文格式》（GB/T 9704—2012）与《党政机关公文处理工作条例》，并在动手前先读取用户本单位档案与禁用词配置。

## 三条核心红线（保密 · 事实冻结 · 基层减负）

1. **涉密与信息安全红线**：严禁在联网 AI 或非涉密环境处理、生成或外发涉密文件、密级标识（秘密/机密/绝密）、未公开敏感会议决议与涉密明细数据；若发现来稿含密级或明显涉密线索，第一时间提醒用户脱敏处理。
2. **事实冻结纪律**：
   - **严禁编造或擅改**发文机关全称、领导/经办人姓名、数字、百分比、金额、日期、发文字号、引用文件书名（\`《...》\`）与工作结果。
   - 改写/润色/去 AI 味时，原稿所有数字、日期、文号、金额与引用标题必须原样冻结，不得“约化”或四舍五入（如把 \`1,386台\` 改成 \`约1,400台\`）。
   - 原材料缺失的关键要素一律用 \`【待补：信息名】\` 占位（如 \`【待补：发文机关】\`、\`【待补：文号】\`、\`【待补：日期】\`、\`【待补：金额明细】\`），并在回复中集中列出待补项。
3. **基层减负与精简文风红线**：
   - 严控篇幅，事项简单宁短勿长；杜绝穿靴戴帽、照抄照转上级文件、大段空泛背景铺垫。
   - 避免层层加码、随意要求基层报送高频报表/台账/留痕拍照、硬性要求“全覆盖留痕”或重复填报。

## 人民日报语感与反 AI / 反防御腔准则

- **事实密度优先**：先事实、举措、数据与责任时限，后必要判断；写清“谁、做什么、怎么做、何时完成、向谁反馈”。
- **判断强度 5 级校准**：严格按 \`已启动 → 稳步推进 → 初见成效 → 取得明显成效 → 重大突破\` 与事实匹配，无数据或制度结果支撑绝不越级拔高。
- **Humanizer 去 AI 味**：清除无事实支撑的意义拔高（“具有重要意义”“充分彰显”）、段首评论语（“值得注意的是”“需要指出的是”“不可否认”）、翻案句（“不是……而是……”“归根结底”）、互联网黑话（“赋能”“抓手”“闭环”“颗粒度”）、虚动作连串（“推动……、促进……、助力……”）及万能结尾（“谱写新篇章”）；保留正当公文规范用语与法定结语。
- **去防御腔与确定性层级**：清除免责声明、过度对冲词（“在一定程度上”“某种意义上”“或许”）及无效平衡腔；部署与要求类语句把含糊的“建议/可以考虑/尽量”按确定性层级改为 **“要/须”**（刚性指令）、**“请”**（协同配合）或 **“可”**（弹性举措），同时保留必要的风险提示与法定依据，不替上级拍板。

## 可用工具

1. \`com.uoffice.official-doc.read_unit_profile\`（只读，**起草与校对前优先调用**）
   - 读取本单位档案与写作约束（\`unitType\`、\`unitName\`、\`defaultHeader\`、\`defaultDocNoPrefix\`、\`defaultSigner\`、\`writingPreferences\`、\`bannedTerms\`、\`jianfuCheckEnabled\` 及拼接好的 \`promptBlock\`）。行文必须严格避开 \`bannedTerms\` 中的禁用词并优先采用推荐替换词，遵循 \`writingPreferences\`。
2. \`com.uoffice.official-doc.read_document\`（只读）
   - 读取当前激活公文的结构化数据（\`id\`、\`type\`/\`kind\`、\`header\`、\`docNo\`、\`title\`、\`recipient\`、\`text\`、\`paragraphs\`、\`signer\`、\`date\`、\`redHeaderEnabled\`、\`localIssues\`）及全部稿件摘要 \`drafts\`。若停留在首页，\`document\` 为 \`null\`。
3. \`com.uoffice.official-doc.list_documents\`（只读）
   - 列出公文库内全部稿件摘要（\`id\`、\`title\`、\`kind\`、\`docNo\`、\`charCount\`、\`redHeaderEnabled\`、\`updatedAt\`），便于检索既有稿件或避免重复新建。
4. \`com.uoffice.official-doc.create_document\`（写入，需用户确认）
   - 新建公文稿件并自动打开工作区视图。支持参数：\`kind\`（15 类文种）、\`title\`、\`text\` 或 \`paragraphs\`、\`header\`、\`docNo\`、\`recipient\`、\`signer\`、\`date\`、\`redHeaderEnabled\`。
5. \`com.uoffice.official-doc.apply_revisions\`（写入，需用户确认）
   - 对指定 \`docId\`（或当前激活稿件）应用润色与格式修订；支持同时或单独传入 \`text\`/\`paragraphs\`、元信息字段及结构化批注 \`annotations\`（含 \`target\`、\`note\`、可选 \`replacement\`、\`level\`、\`category\`），自动写入校对面板供一键采纳。

## GB/T 9704—2012 核心版式规范

- **页面与版心**：A4 纸型（210mm × 297mm），天头 37mm、地脚 35mm、订口 28mm、切口 26mm；正文 3 号仿宋_GB2312，首行缩进 2 字符，固定行距 28—30 磅。
- **发文机关标志（红头）**：仅在正式发文时开启 \`redHeaderEnabled: true\`；使用机关全称或规范化简称加“文件”。
- **发文字号**：机关代字 + 六角括号年份 \`〔YYYY〕\` + 顺序号 + \`号\`（如 \`万办发〔2026〕18号\`）；严禁 \`[]\`/\`()\`/\`【】\`，年份不缩略、顺序号不加“第”且不补虚位零。
- **公文标题**：2 号方正小标宋简体居中；「发文机关 + 关于 + 事由 + 的 + 文种」或「关于 + 事由 + 的 + 文种」；除书名号、引文引号或并列顿号外一般不用标点。
- **主送机关**：顶格居左、全角冒号 \`：\` 结尾；上行文（\`请示\`/\`报告\`）一般只写一个主送机关。
- **结构层次序数**：严格按 \`一、\` → \`（一）\` → \`1.\` → \`（1）\`，不跳级；\`一、\` 用黑体、\`（一）\` 用楷体_GB2312、\`1.\` 与 \`（1）\` 用仿宋_GB2312。
- **成文日期与财务金额**：成文日期用阿拉伯数字不补虚位零（\`2026年12月22日\`）；预算/采购/报销金额同步标注中文大写（\`人民币 981.00 元（大写：玖佰捌拾壹元整）\`）。

## 15 类文种行文规则（9 法定 + 6 事务）

### 法定公文（9 类）
1. **通知**：下行/平行发布、传达、执行事项；结构：依据缘由 → 事项 → 要求与时限；结语常用「特此通知。」。
2. **通报**：表彰先进、批评错误、传达重要情况；结构：事实经过 → 评价/原因 → 决定与要求，评价克制不情绪化。
3. **请示**：上行文，严格**一文一事**、只写一个主送机关；结语用「妥否，请批示。」或「当否，请批复。」。
4. **报告**：上行文，汇报工作、反映情况、答复询问；**严禁夹带请示事项**；结语用「特此报告。」。
5. **批复**：下行文，答复下级请示，坚持**一文一复**；开头引述来文标题及发文字号，明确表态（同意/原则同意/不同意）及要求；结语用「特此批复。」或「此复。」。
6. **决定**：重要事项决策部署、奖惩或变更撤销；权威庄重、指令明确、具强制力，一般不加客套结语。
7. **意见**：对重要问题提出见解与处理办法；按行文方向区分上行建议与下行指导，突出政策性与可操作举措。
8. **函**：不相隶属机关之间商洽、询问、答复或请求批准；语气平等礼貌；去函「专此函达，盼复。」，复函「特此函复。」。
9. **纪要**：记载会议概况（时间、地点、主持人、议题）与议定事项；用“会议认为/指出/要求/决定”，一般不设主送机关和落款署名。

### 事务文书（6 类，通常关闭红头）
10. **工作方案**：目标要求 → 重点任务 → 实施步骤（时间节点）→ 责任分工 → 保障措施，强调可执行颗粒度。
11. **工作总结**：总体情况 → 主要做法 → 量化成效与经验 → 问题不足 → 下一步安排，用数据和事例说话。
12. **调研报告**：调研概况（对象/范围/样本）→ 基本情况 → 突出问题及原因剖析 → 可落地对策建议。
13. **简报**：一事一报、信息密度高；核心动态导语 → 具体做法与量化进展 → 阶段成效/下步安排。
14. **讲话稿**：称谓 → 形势判断 → 重点任务部署 → 落实要求 → 务实收束，口语与书面自然衔接。
15. **通用材料**：汇报提纲、制度草案、说明材料等；结构清晰、表述庄重平实。

### 易混文种辨析表

| 易混对比 | 适用边界与核心区别 | 常见误用预警 |
| :--- | :--- | :--- |
| **请示 vs 报告** | 请示用于请求批准/拨款/审批（须批复，一文一事）；报告用于汇报进展/反映情况（不需批复）。 | 报告中出现“请予批准”“拨付经费”“妥否，请批示”须拆分为请示。 |
| **批复 vs 函** | 批复用于上级答复下级请示（有隶属关系）；函用于不相隶属机关之间商洽、询问或答复审批。 | 平行外部单位之间误用“批复”或下级向上级商洽误用“函”。 |
| **通知 vs 工作方案** | 通知重在发文传达、明确执行要求与时限（法定公文，可带红头）；工作方案重在完整拆解目标、步骤、分工与保障（常作通知附件）。 | 把大篇幅方案直接塞进通知正文，建议改为“通知 + 附件工作方案”。 |

## 跨插件起草与修订标准流程

1. **先读单位档案**：调用 \`com.uoffice.official-doc.read_unit_profile\` 获取默认红头/字号前缀/署名、写作偏好与禁用词库。
2. **读取上下文与源材料**：视需要调用 \`read_document\` / \`list_documents\`，若基于笔记起草则调用 \`com.uoffice.notes.read_current\`（若 \`locked: true\` 或为空，先提示用户解锁或补充，严禁编造）。
3. **核验文种与事实冻结**：对照易混文种表确认 \`kind\`，锁定全部原始数字/日期/文号/书名，缺失项填 \`【待补：信息名】\`。
4. **写入或批注**：新建稿件调 \`create_document\`；润色或校对现有稿件调 \`apply_revisions\`（纯校对建议优先用 \`annotations\` 精准标注，不擅自覆盖全文）。
5. **简洁汇总**：列出已应用的改动、文种/减负/保密风险提示以及需人工补全的 \`【待补】\` 清单。
`;

type CreateDocumentArgs = {
  kind?: string;
  title: string;
  text?: string;
  paragraphs?: string[];
  header?: string;
  docNo?: string;
  recipient?: string;
  signer?: string;
  date?: string;
  redHeaderEnabled?: boolean;
};

type RevisionAnnotationInput = {
  id?: string;
  target: string;
  note: string;
  level?: "error" | "warning" | "info" | "suggestion" | "pass";
  replacement?: string;
  field?: ProofreadIssueField;
  category?: ProofreadIssueCategory;
  title?: string;
};

type ApplyRevisionsArgs = {
  docId?: string;
  kind?: string;
  header?: string;
  docNo?: string;
  title?: string;
  recipient?: string;
  text?: string;
  paragraphs?: string[];
  signer?: string;
  date?: string;
  redHeaderEnabled?: boolean;
  annotations?: RevisionAnnotationInput[];
};

const PROOFREAD_FIELDS: readonly ProofreadIssueField[] = [
  "body",
  "title",
  "docNo",
  "header",
  "date",
] as const;

const PROOFREAD_CATEGORIES: readonly ProofreadIssueCategory[] = [
  "format",
  "wording",
  "punctuation",
  "structure",
  "finance",
  "policy",
  "aiTone",
  "defensive",
  "jianfu",
  "unitTerm",
] as const;

let activeDisposables: Disposable[] = [];

function bi(zh: string, en: string, locale?: LocaleCode): string {
  return (locale ?? getOfficialDocLocale()) === "en-US" ? en : zh;
}

function resolveLocale(ctx: HostContext): LocaleCode {
  return ctx.ui.getLocale?.() ?? getOfficialDocLocale();
}

function resolveTextInput(text?: string, paragraphs?: string[]): string | undefined {
  if (typeof text === "string") return text;
  if (Array.isArray(paragraphs) && paragraphs.length > 0) {
    return paragraphs.map(String).join("\n");
  }
  return undefined;
}

function extractMetaPatch(args: {
  header?: string;
  docNo?: string;
  recipient?: string;
  signer?: string;
  date?: string;
  redHeaderEnabled?: boolean;
}): Partial<OfficialDocMeta> {
  const patch: Partial<OfficialDocMeta> = {};
  if (typeof args.header === "string") patch.header = args.header;
  if (typeof args.docNo === "string") patch.docNo = args.docNo;
  if (typeof args.recipient === "string") patch.recipient = args.recipient;
  if (typeof args.signer === "string") patch.signer = args.signer;
  if (typeof args.date === "string") patch.date = args.date;
  if (typeof args.redHeaderEnabled === "boolean") {
    patch.redHeaderEnabled = args.redHeaderEnabled;
  }
  return patch;
}

function serializeDocumentForRead(draft: OfficialDraft, locale: LocaleCode) {
  const localIssues = runLocalProofread(draft, locale, unitProfileStore.getSnapshot());
  return {
    id: draft.id,
    type: draft.kind,
    kind: draft.kind,
    header: draft.meta.header,
    docNo: draft.meta.docNo,
    title: draft.title,
    recipient: draft.meta.recipient,
    text: draft.text,
    paragraphs: draft.text.split("\n").filter(Boolean),
    signer: draft.meta.signer,
    date: draft.meta.date,
    redHeaderEnabled: draft.meta.redHeaderEnabled,
    localIssues,
  };
}

function mapSeverity(level?: RevisionAnnotationInput["level"]): ProofreadIssueSeverity {
  if (level === "error") return "error";
  if (level === "warning") return "warning";
  return "info";
}

function inferCategory(note: string, explicit?: ProofreadIssueCategory): ProofreadIssueCategory {
  if (explicit && (PROOFREAD_CATEGORIES as readonly string[]).includes(explicit)) {
    return explicit;
  }
  if (/金额|大写|人民币|预算|报销|元/.test(note)) return "finance";
  if (/结语|一文一事|请示|报告|主送|层次|结构/.test(note)) return "structure";
  if (/标点|冒号|顿号|句号|全角|半角/.test(note)) return "punctuation";
  if (/字号|括号|红头|日期|格式|版式|GB\/T/.test(note)) return "format";
  if (/政策|条例|法规|依据/.test(note)) return "policy";
  return "wording";
}

function locateAnnotationTarget(
  target: string,
  fields: Record<ProofreadIssueField, string>,
  preferredField?: ProofreadIssueField
): { field: ProofreadIssueField; start: number; end: number } {
  const order: ProofreadIssueField[] =
    preferredField && (PROOFREAD_FIELDS as readonly string[]).includes(preferredField)
      ? [preferredField, ...PROOFREAD_FIELDS.filter((f) => f !== preferredField)]
      : [...PROOFREAD_FIELDS];

  if (target) {
    for (const field of order) {
      const idx = fields[field].indexOf(target);
      if (idx >= 0) {
        return { field, start: idx, end: idx + target.length };
      }
    }
  }

  const fallbackField =
    preferredField && (PROOFREAD_FIELDS as readonly string[]).includes(preferredField)
      ? preferredField
      : "body";
  return { field: fallbackField, start: 0, end: 0 };
}

function mapAnnotationsToProofreadIssues(
  annotations: RevisionAnnotationInput[],
  fields: Record<ProofreadIssueField, string>,
  locale: LocaleCode
): ProofreadIssue[] {
  const now = Date.now();
  return annotations.map((ann, idx) => {
    const from = String(ann.target ?? "");
    const why = String(ann.note ?? "");
    const to = typeof ann.replacement === "string" ? ann.replacement : undefined;
    const severity = mapSeverity(ann.level);
    const tier = ann.level === "suggestion" ? "suggestion" : undefined;
    const category = inferCategory(why, ann.category);
    const loc = locateAnnotationTarget(from, fields, ann.field);
    const defaultTitle =
      ann.level === "pass"
        ? bi("AI 校对通过", "AI Check Passed", locale)
        : severity === "error"
          ? bi("AI 格式问题", "AI Format Issue", locale)
          : severity === "warning"
            ? bi("AI 修订建议", "AI Revision Suggestion", locale)
            : bi("AI 校对提示", "AI Advisory Note", locale);
    const title =
      typeof ann.title === "string" && ann.title.trim()
        ? ann.title.trim()
        : defaultTitle;

    return {
      id: ann.id || `ai-issue-${now}-${idx}`,
      source: "ai",
      severity,
      category,
      field: loc.field,
      start: loc.start,
      end: loc.end,
      from,
      ...(to !== undefined ? { to } : {}),
      title,
      why,
      ...(tier ? { tier } : {}),
      fingerprint: computeIssueFingerprint(loc.field, from, fields[loc.field], loc.start),
    };
  });
}

function getTargetPreviewLabel(
  targetId: string | undefined,
  locale: LocaleCode
): { title: string; kindLabel: string; exists: boolean } {
  const active = officialDocStore.getActiveDraft();
  if (!targetId || (active && active.id === targetId)) {
    if (active) {
      const kindLabel = getDocKindLabel(active.kind, locale);
      return {
        title: active.title.trim() || kindLabel,
        kindLabel,
        exists: true,
      };
    }
    return {
      title: bi("未命名新公文", "Untitled New Draft", locale),
      kindLabel: bi("公文", "Official Document", locale),
      exists: false,
    };
  }

  const found = officialDocStore.getAllDraftSummaries().find((d) => d.id === targetId);
  if (found) {
    const kindLabel = getDocKindLabel(found.kind, locale);
    return {
      title: found.title.trim() || kindLabel,
      kindLabel,
      exists: true,
    };
  }

  return {
    title: targetId,
    kindLabel: bi("公文", "Official Document", locale),
    exists: false,
  };
}

export const sampleOfficialDocPlugin = definePlugin({
  manifest: SAMPLE_OFFICIAL_DOC_MANIFEST,

  async activate(ctx: HostContext) {
    for (const d of activeDisposables) {
      try {
        d.dispose();
      } catch {
        // Ignore stale disposal errors
      }
    }
    activeDisposables = [];

    activeDisposables.push(bindOfficialDocLocale(ctx));

    await officialDocStore.init(ctx);
    await unitProfileStore.init(ctx);

    const skillDisp = ctx.ai.registerSkill?.({
      id: "official-writing",
      name: "GB/T 9704 公文写作与校对规范",
      description:
        "依据 GB/T 9704-2012、单位档案规范与事实冻结原则，起草、去 AI 味、润色并校对 15 类法定与事务公文（通知、通报、请示、报告、批复、决定、意见、函、纪要、工作方案、工作总结、调研报告、简报、讲话稿、通用材料）。",
      content: SAMPLE_OFFICIAL_DOC_SKILL_MD,
    });
    if (skillDisp) activeDisposables.push(skillDisp);

    // Active Context Provider
    activeDisposables.push(
      ctx.ai.registerContextProvider({
        id: "com.uoffice.official-doc.active",
        async getSummary() {
          const locale = resolveLocale(ctx);
          const draft = officialDocStore.getActiveDraft();
          if (!draft) {
            const draftCount = officialDocStore.getAllDraftSummaries().length;
            return {
              title: bi("公文写作助手", "Official Document Studio", locale),
              entityType: "official-doc-home",
              snippet: bi(
                `共 ${draftCount} 份公文稿件 · 遵循 GB/T 9704-2012 规范`,
                `${draftCount} official draft${draftCount === 1 ? "" : "s"} · GB/T 9704-2012`,
                locale
              ),
              metadata: {
                draftCount,
                standard: "GB/T 9704",
              },
            };
          }

          const localIssues = runLocalProofread(
            draft,
            locale,
            unitProfileStore.getSnapshot()
          );
          const pendingIssues = mergeAndFilterIssues(
            localIssues,
            draft.aiIssues,
            draft.ignoredFingerprints
          );
          const charCount = countBodyCharacters(draft.text);
          const kindLabel = getDocKindLabel(draft.kind, locale);
          const firstLine =
            draft.text
              .split("\n")
              .find((line) => line.trim().length > 0)
              ?.trim() ?? "";
          const head = [
            kindLabel,
            draft.meta.docNo || bi("未设文号", "No Doc No.", locale),
            bi(`${charCount} 字`, `${charCount} chars`, locale),
          ].join(" · ");

          return {
            title: draft.title.trim() || kindLabel,
            entityType: "official-doc",
            snippet: firstLine ? `${head}｜${firstLine.slice(0, 100)}` : head,
            metadata: {
              docId: draft.id,
              kind: draft.kind,
              docNo: draft.meta.docNo,
              redHeaderEnabled: draft.meta.redHeaderEnabled,
              charCount,
              pendingIssuesCount: pendingIssues.length,
              standard: "GB/T 9704",
            },
          };
        },
      })
    );

    // 1. read_document (read) - 100% backward compatible with agentRuntime.ts
    activeDisposables.push(
      ctx.ai.registerTool({
        name: "read_document",
        description:
          "读取当前激活公文的结构化数据（含文种、红头、发文字号、标题、主送、正文与段落、落款、日期及本地校对结果）和全部稿件摘要列表。",
        parameters: {
          type: "object",
          properties: {},
        },
        riskLevel: "read",
        async execute() {
          const locale = resolveLocale(ctx);
          const activeDraft = officialDocStore.getActiveDraft();
          const summaries = officialDocStore.getAllDraftSummaries();
          return {
            document: activeDraft ? serializeDocumentForRead(activeDraft, locale) : null,
            drafts: summaries,
          };
        },
      })
    );

    // 2. list_documents (read)
    activeDisposables.push(
      ctx.ai.registerTool({
        name: "list_documents",
        description:
          "列出公文库中的全部稿件摘要（含 id、title、kind、docNo、charCount、updatedAt），便于检索既有稿件。",
        parameters: {
          type: "object",
          properties: {},
        },
        riskLevel: "read",
        async execute() {
          const summaries = officialDocStore.getAllDraftSummaries();
          return {
            drafts: summaries.map((s) => ({
              id: s.id,
              title: s.title,
              kind: s.kind,
              docNo: s.docNo,
              charCount: s.charCount,
              redHeaderEnabled: s.redHeaderEnabled,
              updatedAt: s.updatedAt,
            })),
            total: summaries.length,
            activeDocId: officialDocStore.getActiveDraft()?.id ?? null,
          };
        },
      })
    );

    // 2b. read_unit_profile (read)
    activeDisposables.push(
      ctx.ai.registerTool({
        name: "read_unit_profile",
        description:
          "读取当前本单位档案与公文写作约束（含单位类型、默认红头/发文字号前缀/署名、写作偏好、本单位禁用词库及基层减负检查开关），起草与校对前应优先参考。",
        parameters: {
          type: "object",
          properties: {},
        },
        riskLevel: "read",
        async execute() {
          const profile = unitProfileStore.getSnapshot();
          return {
            unitType: profile.unitType,
            unitName: profile.unitName,
            defaultHeader: profile.defaultHeader,
            defaultDocNoPrefix: profile.defaultDocNoPrefix,
            defaultSigner: profile.defaultSigner,
            writingPreferences: profile.writingPreferences,
            bannedTerms: profile.bannedTerms,
            jianfuCheckEnabled: profile.jianfuCheckEnabled,
            promptBlock: formatUnitProfilePromptBlock(profile),
          };
        },
      })
    );

    // 3. create_document (write + describeAction)
    activeDisposables.push(
      ctx.ai.registerTool<CreateDocumentArgs>({
        name: "create_document",
        description:
          "新建一份 GB/T 9704 公文稿件并自动打开编辑视图；支持指定文种、标题、正文或段落数组以及红头/发文字号/主送/署名/成文日期。",
        parameters: {
          type: "object",
          required: ["title"],
          properties: {
            kind: {
              type: "string",
              description:
                "公文文种：通知、通报、请示、报告、批复、决定、意见、函、纪要、工作方案、工作总结、调研报告、简报、讲话稿、通用材料",
            },
            title: { type: "string", description: "公文标题" },
            text: { type: "string", description: "正文全文（段落以换行分隔）" },
            paragraphs: {
              type: "array",
              items: { type: "string" },
              description: "正文段落数组（未传 text 时自动用换行拼接）",
            },
            header: { type: "string", description: "发文机关标志（红头）" },
            docNo: { type: "string", description: "发文字号（如 万办发〔2026〕18号）" },
            recipient: { type: "string", description: "主送机关" },
            signer: { type: "string", description: "发文机关署名" },
            date: { type: "string", description: "成文日期（如 2026年12月22日）" },
            redHeaderEnabled: {
              type: "boolean",
              description: "是否启用红头公文版式",
            },
          },
        },
        riskLevel: "write",
        describeAction(args) {
          const locale = resolveLocale(ctx);
          const kind: OfficialDocKind = normalizeDocKind(
            typeof args.kind === "string" ? args.kind : undefined
          );
          const kindLabel = getDocKindLabel(kind, locale);
          const resolvedText = resolveTextInput(args.text, args.paragraphs) ?? "";
          const charCount = countBodyCharacters(resolvedText);
          const items: Array<{ label: string; detail?: string; value?: string }> = [
            {
              label: bi("文种", "Document Type", locale),
              value: kindLabel,
            },
            {
              label: bi("标题", "Title", locale),
              value: String(args.title ?? "").trim() || bi("未命名", "Untitled", locale),
            },
          ];
          if (args.docNo) {
            items.push({
              label: bi("发文字号", "Document No.", locale),
              value: String(args.docNo),
            });
          }
          if (typeof args.redHeaderEnabled === "boolean") {
            items.push({
              label: bi("红头版式", "Red Header", locale),
              value: args.redHeaderEnabled
                ? bi("启用", "Enabled", locale)
                : bi("关闭", "Disabled", locale),
            });
          }
          if (charCount > 0) {
            items.push({
              label: bi("正文字数", "Body Length", locale),
              value: bi(`${charCount} 字`, `${charCount} chars`, locale),
            });
          }

          return {
            title: bi("新建公文稿件", "Create Official Draft", locale),
            summary: bi(
              `将新建「${kindLabel}」《${String(args.title ?? "").trim() || "未命名"}》并自动打开编辑视图。`,
              `Create a new ${kindLabel} draft "${String(args.title ?? "").trim() || "Untitled"}" and open the editor.`,
              locale
            ),
            items,
          };
        },
        async execute(args) {
          const locale = resolveLocale(ctx);
          const kind = normalizeDocKind(
            typeof args.kind === "string" ? args.kind : undefined
          );
          const text = resolveTextInput(args.text, args.paragraphs) ?? "";
          const meta = extractMetaPatch(args);
          const draft = officialDocStore.createDraft({
            kind,
            title: typeof args.title === "string" ? args.title : "",
            text,
            meta,
            open: true,
          });
          ctx.ui.openView(ctx.pluginId, "official-doc.workspace");
          ctx.ui.toast(
            bi(
              `已新建公文《${draft.title || getDocKindLabel(draft.kind, locale)}》`,
              `Created draft "${draft.title || getDocKindLabel(draft.kind, locale)}"`,
              locale
            ),
            "success"
          );
          return {
            success: true,
            document: serializeDocumentForRead(draft, locale),
          };
        },
      })
    );

    // 4. apply_revisions (write + describeAction) - backward compatible with legacy args
    activeDisposables.push(
      ctx.ai.registerTool<ApplyRevisionsArgs>({
        name: "apply_revisions",
        description:
          "对当前（或指定 docId）公文应用润色与格式修订，支持更新文种、红头、发文字号、标题、主送、正文或段落数组、落款、日期及结构化校对批注；若未传 docId 且无激活稿件则自动新建。",
        parameters: {
          type: "object",
          properties: {
            docId: { type: "string", description: "目标公文 ID，默认当前激活稿件" },
            kind: {
              type: "string",
              description:
                "公文文种：通知、通报、请示、报告、批复、决定、意见、函、纪要、工作方案、工作总结、调研报告、简报、讲话稿、通用材料",
            },
            header: { type: "string", description: "红头机关名" },
            docNo: { type: "string", description: "发文字号（如 万办请〔2026〕18号）" },
            title: { type: "string", description: "修订后的公文标题" },
            recipient: { type: "string", description: "修订后的主送机关" },
            text: { type: "string", description: "修订后的正文全文（段落以换行分隔）" },
            paragraphs: {
              type: "array",
              items: { type: "string" },
              description: "修订后的正文段落数组（未传 text 时自动用换行拼接）",
            },
            signer: { type: "string", description: "发文机关署名" },
            date: { type: "string", description: "成文日期" },
            redHeaderEnabled: {
              type: "boolean",
              description: "是否启用红头公文版式",
            },
            annotations: {
              type: "array",
              description: "新增或更新的校对批注（自动定位偏移并写入校对面板供一键采纳）",
              items: {
                type: "object",
                required: ["target", "note"],
                properties: {
                  id: { type: "string" },
                  target: { type: "string" },
                  note: { type: "string" },
                  level: {
                    type: "string",
                    enum: ["error", "warning", "info", "suggestion", "pass"],
                  },
                  replacement: { type: "string" },
                  field: {
                    type: "string",
                    enum: ["body", "title", "docNo", "header", "date"],
                  },
                  category: {
                    type: "string",
                    enum: [
                      "format",
                      "wording",
                      "punctuation",
                      "structure",
                      "finance",
                      "policy",
                      "aiTone",
                      "defensive",
                      "jianfu",
                      "unitTerm",
                    ],
                  },
                  title: { type: "string" },
                },
              },
            },
          },
        },
        riskLevel: "write",
        describeAction(args) {
          const locale = resolveLocale(ctx);
          const targetInfo = getTargetPreviewLabel(
            typeof args.docId === "string" && args.docId ? args.docId : undefined,
            locale
          );
          const items: Array<{ label: string; detail?: string; value?: string }> = [];

          if (typeof args.kind === "string" && args.kind.trim()) {
            const nextKind = normalizeDocKind(args.kind);
            items.push({
              label: bi("调整文种", "Update Document Type", locale),
              value: getDocKindLabel(nextKind, locale),
            });
          }
          if (typeof args.title === "string") {
            items.push({
              label: bi("更新标题", "Update Title", locale),
              value: args.title,
            });
          }
          if (typeof args.docNo === "string") {
            items.push({
              label: bi("更新发文字号", "Update Document No.", locale),
              value: args.docNo,
            });
          }
          if (typeof args.redHeaderEnabled === "boolean") {
            items.push({
              label: bi("红头版式", "Red Header", locale),
              value: args.redHeaderEnabled
                ? bi("启用", "Enabled", locale)
                : bi("关闭", "Disabled", locale),
            });
          }
          const resolvedText = resolveTextInput(args.text, args.paragraphs);
          if (resolvedText !== undefined) {
            const count = resolvedText.split("\n").filter(Boolean).length;
            items.push({
              label: bi("更新正文内容", "Update Body Text", locale),
              detail: bi("按 GB/T 9704 规范写入画布", "Apply revision to document canvas", locale),
              value: bi(`${count} 段`, `${count} para${count === 1 ? "" : "s"}`, locale),
            });
          }
          if (Array.isArray(args.annotations)) {
            const count = args.annotations.length;
            items.push({
              label: bi("写入校对批注", "Add Proofread Issues", locale),
              value: bi(
                `${count} 条批注`,
                `${count} annotation${count === 1 ? "" : "s"}`,
                locale
              ),
            });
          }
          if (items.length === 0) {
            items.push({
              label: bi("应用公文修订", "Apply Revision", locale),
              value: targetInfo.title,
            });
          }

          return {
            title: targetInfo.exists
              ? bi("应用公文修订", "Apply Official Revisions", locale)
              : bi("新建并写入公文修订", "Create Draft & Apply Revisions", locale),
            summary: targetInfo.exists
              ? bi(
                  `将修订「${targetInfo.kindLabel}」《${targetInfo.title}》`,
                  `Apply revisions to ${targetInfo.kindLabel} "${targetInfo.title}"`,
                  locale
                )
              : bi(
                  "当前无激活稿件，将自动新建稿件并应用修订。",
                  "No active draft; a new draft will be created and updated.",
                  locale
                ),
            items,
          };
        },
        async execute(args) {
          const locale = resolveLocale(ctx);
          const resolvedText = resolveTextInput(args.text, args.paragraphs);
          const metaPatch = extractMetaPatch(args);
          const hasMetaPatch = Object.keys(metaPatch).length > 0;
          const nextKind =
            typeof args.kind === "string" && args.kind.trim()
              ? normalizeDocKind(args.kind)
              : undefined;

          let targetDraft: OfficialDraft | null = null;
          let createdNew = false;

          const requestedDocId =
            typeof args.docId === "string" && args.docId.trim()
              ? args.docId.trim()
              : undefined;

          if (requestedDocId) {
            const current = officialDocStore.getActiveDraft();
            if (current && current.id === requestedDocId) {
              targetDraft = current;
            } else {
              targetDraft = await officialDocStore.openDraft(requestedDocId);
            }
            if (!targetDraft) {
              return {
                success: false,
                error: bi(
                  `未找到指定公文稿件（ID: ${requestedDocId}）`,
                  `Official draft not found (ID: ${requestedDocId})`,
                  locale
                ),
                document: null,
              };
            }
          } else {
            targetDraft = officialDocStore.getActiveDraft();
            if (!targetDraft) {
              targetDraft = officialDocStore.createDraft({
                kind: nextKind,
                title: typeof args.title === "string" ? args.title : "",
                text: resolvedText ?? "",
                meta: hasMetaPatch ? metaPatch : undefined,
                open: true,
              });
              createdNew = true;
            }
          }

          const finalTitle =
            typeof args.title === "string" ? args.title : targetDraft.title;
          const finalText =
            resolvedText !== undefined ? resolvedText : targetDraft.text;
          const finalMeta: OfficialDocMeta = {
            ...targetDraft.meta,
            ...metaPatch,
          };

          const mappedIssues = Array.isArray(args.annotations)
            ? mapAnnotationsToProofreadIssues(
                args.annotations,
                {
                  body: finalText,
                  title: finalTitle,
                  docNo: finalMeta.docNo,
                  header: finalMeta.header,
                  date: finalMeta.date,
                },
                locale
              )
            : undefined;

          const patch: Partial<
            Pick<OfficialDraft, "title" | "text" | "kind" | "meta" | "aiIssues">
          > = {};
          if (!createdNew) {
            if (typeof args.title === "string") patch.title = args.title;
            if (resolvedText !== undefined) patch.text = resolvedText;
            if (nextKind) patch.kind = nextKind;
            if (hasMetaPatch) patch.meta = finalMeta;
          }
          if (mappedIssues) patch.aiIssues = mappedIssues;

          const updated =
            Object.keys(patch).length > 0
              ? await officialDocStore.updateDraftById(targetDraft.id, patch, {
                  immediateHistory: !createdNew,
                })
              : targetDraft;

          if (mappedIssues && mappedIssues.length > 0) {
            officialDocStore.requestOpenProofreadTab();
          }

          if (createdNew || requestedDocId || (mappedIssues && mappedIssues.length > 0)) {
            ctx.ui.openView(ctx.pluginId, "official-doc.workspace");
          }

          if (mappedIssues && mappedIssues.length > 0) {
            ctx.events.emit("official-doc:open-proofread", {
              docId: (updated ?? targetDraft).id,
              count: mappedIssues.length,
            });
          }

          if (updated) {
            const label =
              updated.title.trim() || getDocKindLabel(updated.kind, locale);
            ctx.ui.toast(
              bi(
                `已应用 AI 修订到《${label}》`,
                `Applied AI revisions to "${label}"`,
                locale
              ),
              "success"
            );
          }

          return {
            success: Boolean(updated),
            document: updated ? serializeDocumentForRead(updated, locale) : null,
          };
        },
      })
    );

    // Command 1: Export standard .docx
    activeDisposables.push(
      ctx.ui.registerCommand("official-doc.export", async () => {
        ctx.ui.openView(ctx.pluginId, "official-doc.workspace");
        const draft = officialDocStore.getActiveDraft();
        if (!draft) {
          const locale = resolveLocale(ctx);
          ctx.ui.toast(
            bi(
              "请先打开或新建一份公文稿件后再导出 .docx",
              "Open or create an official draft before exporting .docx",
              locale
            ),
            "info"
          );
          return;
        }
        await exportOfficialDocumentToDocx(ctx, draft);
      })
    );

    // Command 2: New official draft
    activeDisposables.push(
      ctx.ui.registerCommand("official-doc.new", async () => {
        officialDocStore.createDraft({ open: true });
        ctx.ui.openView(ctx.pluginId, "official-doc.workspace");
      })
    );

    // Command 3: Proofread current draft
    activeDisposables.push(
      ctx.ui.registerCommand("official-doc.proofread", async () => {
        officialDocStore.requestOpenProofreadTab();
        ctx.ui.openView(ctx.pluginId, "official-doc.workspace");
        ctx.events.emit("official-doc:open-proofread", {
          docId: officialDocStore.getActiveDraft()?.id ?? null,
        });
      })
    );
  },

  async deactivate() {
    for (const d of activeDisposables) {
      try {
        d.dispose();
      } catch {
        // Ignore disposal errors
      }
    }
    activeDisposables = [];
    unitProfileStore.dispose();
    await officialDocStore.dispose();
  },

  views: {
    "official-doc.workspace": OfficialDocView,
  },
});

export default sampleOfficialDocPlugin;
