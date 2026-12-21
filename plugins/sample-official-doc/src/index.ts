import {
  definePlugin,
  type Disposable,
  type HostContext,
  type PluginManifest,
} from "@uoffice/plugin-sdk";
import { exportOfficialDocumentToDocx } from "./exportDocx";
import {
  bindOfficialDocLocale,
  getDocTypeLabel,
  getOfficialDocLocale,
  ot,
} from "./i18n";
import { OfficialDocView } from "./OfficialDocView";
import { officialDocStore, type ProofreadAnnotation } from "./store";

export const SAMPLE_OFFICIAL_DOC_MANIFEST: PluginManifest = {
  schemaVersion: 1,
  id: "com.uoffice.official-doc",
  name: "公文写作助手",
  version: "2.1.0",
  minHostVersion: "0.1.0",
  description:
    "严格遵循 GB/T 9704-2012 党政机关公文格式，提供红头预览、一键校对批注、AI 润色修订与标准 .docx 导出。",
  category: "文档办公",
  sizeLabel: "4.6 MB",
  author: {
    name: "Universal Office",
  },
  platforms: ["windows", "macos"],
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
      },
    ],
    skills: [
      {
        id: "official-writing",
        path: "skills/official-writing/SKILL.md",
        name: "GB/T 9704 公文写作与校对规范",
        description:
          "依据 GB/T 9704-2012 党政机关公文格式与行文规范起草、润色、校对请示、通知、纪要与函。",
      },
    ],
  },
  permissions: [
    "storage:self",
    "files:open-handled-types",
    "ai:register-tools",
    "ai:register-skills",
    "ai:read-active-context",
    "cross-plugin:com.uoffice.notes:read",
  ],
};

export const SAMPLE_OFFICIAL_DOC_SKILL_MD = `---
name: official-writing
description: 依据 GB/T 9704-2012 党政机关公文格式与行政行文规范，起草、校对、润色请示、通知、纪要、函并输出可直接采纳的修订建议。
---

# GB/T 9704 公文写作与校对规范 (Official Writing Skill)

当用户要求起草、润色、校对公文，或依据会议纪要生成标准请示/通知/纪要/函时，请严格遵循《党政机关公文格式》（GB/T 9704-2012）。

## 可用工具

1. \`com.uoffice.official-doc.read_document\`（只读）
   - 读取当前激活公文的完整结构化 JSON（文种、红头机关名、发文字号、标题、主送机关、正文段落、落款机关、成文日期及校对批注）。
2. \`com.uoffice.official-doc.apply_revisions\`（写入，需用户确认）
   - 直接更新当前公文的标题、发文字号、主送机关、正文段落或写入新的校对批注（支持附带 \`replacement\` 供用户一键采纳）。

## 核心版式与行文规则

- **发文字号**：年份须使用六角括号 \`〔〕\`（如 \`万办请〔2026〕18号\`）。
- **财务金额规范**：请示、报告涉及经费报销金额时，建议补充中文大写金额（如 \`合计人民币 981.00 元（大写：玖佰捌拾壹元整）\`）。
- **文种结语**：\`请示\` 结尾使用「妥否，请批示。」；\`通知\` 结尾可补充「特此通知。」；\`函\` 结尾使用「盼予支持为荷。」或「盼复。」。
- **成文日期**：采用阿拉伯数字标注年月日，如 \`2026年12月18日\`。
`;

type ApplyRevisionsArgs = {
  docId?: string;
  header?: string;
  docNo?: string;
  title?: string;
  recipient?: string;
  paragraphs?: string[];
  signer?: string;
  date?: string;
  annotations?: Array<{
    id?: string;
    target: string;
    note: string;
    level?: "suggestion" | "pass";
    replacement?: string;
  }>;
};

let activeDisposables: Disposable[] = [];

export const sampleOfficialDocPlugin = definePlugin({
  manifest: SAMPLE_OFFICIAL_DOC_MANIFEST,

  async activate(ctx: HostContext) {
    for (const d of activeDisposables) d.dispose();
    activeDisposables = [];

    activeDisposables.push(bindOfficialDocLocale(ctx));

    await officialDocStore.init(ctx);

    const skillDisp = ctx.ai.registerSkill?.({
      id: "official-writing",
      name: "GB/T 9704 公文写作与校对规范",
      description:
        "依据 GB/T 9704-2012 党政机关公文格式与行文规范起草、润色、校对请示、通知、纪要与函。",
      content: SAMPLE_OFFICIAL_DOC_SKILL_MD,
    });
    if (skillDisp) activeDisposables.push(skillDisp);

    // Active Context Provider
    activeDisposables.push(
      ctx.ai.registerContextProvider({
        id: "com.uoffice.official-doc.active",
        async getSummary() {
          const doc = officialDocStore.getActiveDoc();
          const locale = ctx.ui.getLocale?.() ?? getOfficialDocLocale();
          return {
            title: doc.title,
            entityType: "official-doc",
            snippet: `${getDocTypeLabel(doc.type, locale)} · ${doc.docNo}｜${doc.paragraphs[0]?.slice(0, 100) ?? ""}`,
            metadata: {
              docId: doc.id,
              type: doc.type,
              docNo: doc.docNo,
              header: doc.header,
              paragraphCount: doc.paragraphs.length,
              annotationCount: doc.annotations.length,
            },
          };
        },
      })
    );

    // 1. read_document (read)
    activeDisposables.push(
      ctx.ai.registerTool({
        name: "read_document",
        description:
          "读取当前正在编辑的 GB/T 9704 公文完整结构化 JSON（含红头、字号、标题、主送、段落、落款、日期与校对批注）。",
        parameters: {
          type: "object",
          properties: {},
        },
        riskLevel: "read",
        async execute() {
          const doc = officialDocStore.getActiveDoc();
          return {
            document: doc,
            availableTemplates: officialDocStore
              .getSnapshot()
              .docs.map((d) => ({ id: d.id, type: d.type, docNo: d.docNo, title: d.title })),
          };
        },
      })
    );

    // 2. apply_revisions (write + describeAction)
    activeDisposables.push(
      ctx.ai.registerTool<ApplyRevisionsArgs>({
        name: "apply_revisions",
        description:
          "对当前（或指定 docId）公文应用润色与格式修订，支持实时更新标题、发文字号、正文段落、落款及校对批注。",
        parameters: {
          type: "object",
          properties: {
            docId: { type: "string", description: "目标公文 ID，默认当前公文" },
            header: { type: "string", description: "红头机关名" },
            docNo: { type: "string", description: "发文字号（如 万办请〔2026〕18号）" },
            title: { type: "string", description: "修订后的公文标题" },
            recipient: { type: "string", description: "修订后的主送机关" },
            paragraphs: {
              type: "array",
              items: { type: "string" },
              description: "修订后的正文段落数组",
            },
            signer: { type: "string", description: "发文机关署名" },
            date: { type: "string", description: "成文日期" },
            annotations: {
              type: "array",
              description: "更新或新增的格式校对批注",
              items: {
                type: "object",
                required: ["target", "note"],
                properties: {
                  id: { type: "string" },
                  target: { type: "string" },
                  note: { type: "string" },
                  level: { type: "string", enum: ["suggestion", "pass"] },
                  replacement: { type: "string" },
                },
              },
            },
          },
        },
        riskLevel: "write",
        describeAction(args) {
          const curr = officialDocStore.getActiveDoc();
          const locale = ctx.ui.getLocale?.() ?? getOfficialDocLocale();
          const docType = getDocTypeLabel(curr.type, locale);
          const items: Array<{ label: string; detail?: string; value?: string }> = [];
          if (args.title) {
            items.push({
              label: ot("ai.itemUpdateTitle", undefined, locale),
              value: String(args.title),
            });
          }
          if (args.docNo) {
            items.push({
              label: ot("ai.itemUpdateDocNo", undefined, locale),
              value: String(args.docNo),
            });
          }
          if (Array.isArray(args.paragraphs)) {
            const count = args.paragraphs.length;
            items.push({
              label: ot("ai.itemUpdateParagraphs", undefined, locale),
              detail: ot("ai.itemParagraphsDetail", undefined, locale),
              value:
                count === 1
                  ? ot("ai.itemParagraphsCountOne", undefined, locale)
                  : ot("ai.itemParagraphsCount", { count }, locale),
            });
          }
          if (Array.isArray(args.annotations)) {
            const count = args.annotations.length;
            items.push({
              label: ot("ai.itemUpdateAnnotations", undefined, locale),
              value:
                count === 1
                  ? ot("ai.itemAnnotationsCountOne", undefined, locale)
                  : ot("ai.itemAnnotationsCount", { count }, locale),
            });
          }
          if (items.length === 0) {
            items.push({
              label: ot("ai.itemFallbackRevision", undefined, locale),
              value: curr.title,
            });
          }
          return {
            title: ot("ai.actionTitle", undefined, locale),
            summary: ot("ai.actionSummary", { type: docType, title: curr.title }, locale),
            items,
          };
        },
        async execute(args) {
          const targetId =
            typeof args.docId === "string" && args.docId
              ? args.docId
              : officialDocStore.getActiveDoc().id;

          if (targetId !== officialDocStore.getActiveDoc().id) {
            officialDocStore.setActiveDocId(targetId);
          }

          const mappedAnnotations: ProofreadAnnotation[] | undefined = Array.isArray(
            args.annotations
          )
            ? args.annotations.map((ann, idx) => ({
                id: ann.id || `ai-ann-${Date.now()}-${idx}`,
                target: String(ann.target ?? ""),
                note: String(ann.note ?? ""),
                level: ann.level === "pass" ? "pass" : "suggestion",
                replacement: ann.replacement ? String(ann.replacement) : undefined,
                applied: false,
              }))
            : undefined;

          const updated = officialDocStore.updateDoc(targetId, () => ({
            ...(typeof args.header === "string" ? { header: args.header } : {}),
            ...(typeof args.docNo === "string" ? { docNo: args.docNo } : {}),
            ...(typeof args.title === "string" ? { title: args.title } : {}),
            ...(typeof args.recipient === "string" ? { recipient: args.recipient } : {}),
            ...(Array.isArray(args.paragraphs) && args.paragraphs.length > 0
              ? { paragraphs: args.paragraphs.map(String) }
              : {}),
            ...(typeof args.signer === "string" ? { signer: args.signer } : {}),
            ...(typeof args.date === "string" ? { date: args.date } : {}),
            ...(mappedAnnotations ? { annotations: mappedAnnotations } : {}),
          }));

          if (mappedAnnotations && mappedAnnotations.length > 0) {
            officialDocStore.setProofreadActive(true);
          }

          if (updated) {
            const locale = ctx.ui.getLocale?.() ?? getOfficialDocLocale();
            ctx.ui.toast(
              ot("toast.aiRevisionApplied", { title: updated.title }, locale),
              "success"
            );
          }

          return {
            success: Boolean(updated),
            document: updated,
          };
        },
      })
    );

    // Command registration
    activeDisposables.push(
      ctx.ui.registerCommand("official-doc.export", async () => {
        ctx.ui.openView(SAMPLE_OFFICIAL_DOC_MANIFEST.id, "official-doc.workspace");
        await exportOfficialDocumentToDocx(ctx, officialDocStore.getActiveDoc());
      })
    );
  },

  deactivate() {
    for (const d of activeDisposables) d.dispose();
    activeDisposables = [];
  },

  views: {
    "official-doc.workspace": OfficialDocView,
  },
});

export default sampleOfficialDocPlugin;
