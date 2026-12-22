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
  version: "3.1.0",
  minHostVersion: "0.1.0",
  description:
    "严格遵循 GB/T 9704-2012 党政机关公文格式，提供 10 类文种红头预览、0ms 确定性硬错与 AI 反证去噪/全文一致性双引擎校对、红绿 Diff 润色追改、占位符回填及标准 .docx 导出。",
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
          "依据 GB/T 9704-2012 党政机关公文格式与行文规范起草、润色、校对通知、通报、请示、报告、函、纪要、工作方案、工作总结、讲话稿及通用材料。",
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
description: 依据 GB/T 9704-2012 党政机关公文格式与行政行文规范，起草、校对、润色通知、请示、报告、函、纪要与通用材料，并输出可直接采纳的修订建议。
---

# GB/T 9704 公文写作与校对规范 (Official Writing Skill)

当用户要求起草、润色、校对公文，或依据会议纪要生成标准通知、请示、报告、函、纪要及通用材料时，请严格遵循《党政机关公文格式》（GB/T 9704—2012）与《党政机关公文处理工作条例》。

## 事实准确性红线

- **严禁编造**发文机关全称、领导或经办人姓名、具体日期、发文字号、顺序号、经费明细或会议决议。
- 用户指令或原材料缺失上述要素时，必须使用 \`【待补】\` 占位符（例如 \`【待补：发文机关】\`、\`【待补：文号】\`、\`【待补：成文日期】\`、\`【待补：责任单位】\`、\`【待补：金额明细】\`），并在回复中清晰列出需要用户补全的条目。

## 可用工具

1. \`com.uoffice.official-doc.read_document\`（只读）
   - 读取当前激活公文的结构化数据（\`id\`、\`type\`/\`kind\`、\`header\`、\`docNo\`、\`title\`、\`recipient\`、\`text\`、\`paragraphs\`、\`signer\`、\`date\`、\`redHeaderEnabled\`、\`localIssues\`）及全部稿件摘要 \`drafts\`。若停留在首页，\`document\` 为 \`null\`。
2. \`com.uoffice.official-doc.list_documents\`（只读）
   - 列出公文库内全部稿件的摘要信息（\`id\`、\`title\`、\`kind\`、\`docNo\`、\`charCount\`、\`redHeaderEnabled\`、\`updatedAt\`），便于检索既有稿件或避免重复新建。
3. \`com.uoffice.official-doc.create_document\`（写入，需用户确认）
   - 新建公文稿件并自动打开工作区视图。支持参数：\`kind\`、\`title\`、\`text\` 或 \`paragraphs\`、\`header\`、\`docNo\`、\`recipient\`、\`signer\`、\`date\`、\`redHeaderEnabled\`。
4. \`com.uoffice.official-doc.apply_revisions\`（写入，需用户确认）
   - 对指定 \`docId\`（或当前激活稿件）应用润色与格式修订；若未传 \`docId\` 且当前无激活稿件则自动新建。支持同时或单独传入 \`text\`/\`paragraphs\`、元信息字段及结构化批注 \`annotations\`（含 \`target\`、\`note\`、可选 \`replacement\`、\`level\`），插件会自动定位字符偏移并写入校对面板供用户一键采纳。

## GB/T 9704—2012 核心版式规范

- **页面与版心**：A4 纸型（210mm × 297mm），天头 37mm、地脚 35mm、订口 28mm、切口 26mm；正文 3 号仿宋_GB2312，首行缩进 2 字符，固定行距 28—30 磅。
- **发文机关标志（红头）**：仅在需要红头正式发文时开启 \`redHeaderEnabled: true\`；使用机关全称或规范化简称加“文件”，居中排布。
- **发文字号**：由机关代字 + 六角括号年份 \`〔YYYY〕\` + 发文顺序号 + \`号\` 组成（如 \`万办发〔2026〕18号\`）；**严禁**使用方括号 \`[]\`、圆括号 \`()\`、实心方头括号 \`【】\`，年份不缩略、顺序号不加“第”字且不补虚位零（如不写 \`018号\`）。
- **公文标题**：2 号方正小标宋简体居中；由「发文机关 + 关于 + 事由 + 文种」或「关于 + 事由 + 文种」构成；除法规书名号、引文引号或并列顿号外，标题中一般不使用标点符号。
- **主送机关**：顶格居左，全角冒号 \`：\` 结尾；上行文（\`请示\`/\`报告\`）一般只写一个主送机关。
- **结构层次序数**：严格遵循 \`一、\` → \`（一）\` → \`1.\` → \`（1）\`；一级标题用 3 号黑体、二级用 3 号楷体_GB2312、三四级用 3 号仿宋_GB2312；\`一、\` 后用顿号，\`（一）\` 后不加标点，\`1.\` 后用齐脚小圆点。
- **成文日期**：采用阿拉伯数字标注年月日，不编虚位（如 \`2026年12月22日\`，不写 \`2026年02月08日\` 或汉字年份）。
- **财务金额规范**：涉及报销、预算、采购金额时，在阿拉伯数字后补充中文大写金额（如 \`合计人民币 981.00 元（大写：玖佰捌拾壹元整）\`）。
- **标点与用语**：中文正文统一使用全角标点；剔除重复标点、口语化措辞及常见错别字（如“截止目前”→“截至目前”、“做为”→“作为”、“即然”→“既然”），尽量避免“尽快”“抓紧时间”等模糊时限。

## 常用文种行文规则

1. **通知**：用于发布、传达要求下级机关执行和有关单位周知或者执行的事项。写明发文依据、通知事项、责任分工、完成时限；结尾常用「特此通知。」。
2. **通报**：用于表彰先进、批评错误、传达重要精神和告知重要情况。结构为事实经过 → 评价或原因分析 → 决定或要求，评价克制不情绪化。
3. **请示**：上行文，必须坚持**一文一事**。写明事由、现状/依据、具体方案或经费明细及请示事项；结尾须用「妥否，请批示。」「以上请示当否，请批示。」或「当否，请批复。」。
4. **报告**：上行文，用于汇报工作、反映情况、答复上级询问；**严禁夹带请示事项**（如“妥否，请批示”“请予批准”）。结尾常用「特此报告。」或「以上报告，请审阅。」。
5. **函**：适用于不相隶属机关之间商洽工作、询问和答复问题、请求批准和答复审批事项。语气平等克制；去函常用「盼复。」「特此函达。」或「盼予支持为荷。」，复函常用「特此函复。」。
6. **纪要**：用于记载会议主要情况和议定事项。要素含会议名称、时间、地点、主持人、参会/列席人员、议定事项及督办分工；通常不设主送机关，一般不加红头落款署名。
7. **工作方案**：写清目标要求、重点任务、实施步骤（时间节点）、责任分工与保障措施，强调可执行颗粒度；通常关闭红头。
8. **工作总结**：总体情况 → 主要工作与做法 → 成效与经验 → 问题不足 → 下一步安排，用数据与具体事例说话，避免空泛口号。
9. **讲话稿**：称谓 → 形势与判断 → 重点任务部署 → 落实要求 → 收束，落到具体工作，避免通篇套话。
10. **通用材料**：调研报告、制度草案、汇报提纲等非正式发文文稿。突出结构清晰、数据客观、表述庄重；通常关闭红头（\`redHeaderEnabled: false\`）。

## 跨插件起草流程（结合笔记与会议纪要）

当用户要求「根据当前笔记/会议纪要起草公文」时，按以下标准流程执行：

1. **读取源笔记**：调用 \`com.uoffice.notes.read_current\` 获取当前笔记标题与全文。若返回 \`locked: true\` 或无内容，礼貌提示用户先解锁笔记或提供原文，严禁凭空捏造。
2. **检查既有稿件**：视需要调用 \`list_documents\` 或 \`read_document\` 了解已有稿件风格与避免重复创建。
3. **提取事实与补缺标注**：从笔记中提炼时间、地点、议题、责任单位、金额与截止节点，确定目标 \`kind\`；未出现的机关名称、人名、文号、日期统一写入 \`【待补】\`。
4. **生成或修订**：
   - 起草新稿：调用 \`create_document\`，完整填入结构化字段与正文段落，自动在工作区打开。
   - 润色/校对现有稿件：先通过 \`read_document\` 查看全文与 \`localIssues\`，再调用 \`apply_revisions\`。若仅给出校对建议，优先通过 \`annotations\` 提交精确 \`target\`、\`note\`、\`replacement\` 与 \`level\`，避免未经确认覆盖全文。
5. **结果说明**：向用户简洁汇总已应用的变更、识别出的格式或行文风险，并列出所有仍需补全的 \`【待补】\` 要素。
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
  const localIssues = runLocalProofread(draft, locale);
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

    const skillDisp = ctx.ai.registerSkill?.({
      id: "official-writing",
      name: "GB/T 9704 公文写作与校对规范",
      description:
        "依据 GB/T 9704-2012 党政机关公文格式与行文规范起草、润色、校对通知、通报、请示、报告、函、纪要、工作方案、工作总结、讲话稿及通用材料。",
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

          const localIssues = runLocalProofread(draft, locale);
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
                "公文文种：通知、通报、请示、报告、函、纪要、工作方案、工作总结、讲话稿、通用材料",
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
                "公文文种：通知、通报、请示、报告、函、纪要、工作方案、工作总结、讲话稿、通用材料",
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
    await officialDocStore.dispose();
  },

  views: {
    "official-doc.workspace": OfficialDocView,
  },
});

export default sampleOfficialDocPlugin;
