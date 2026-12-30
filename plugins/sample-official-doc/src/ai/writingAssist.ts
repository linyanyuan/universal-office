import type {
  AiRewriteActionId,
  ComposeLengthKey,
  OfficialDocKind,
  OfficialDraft,
  OutlineHeadingStyle,
  OutlineProposal,
  OutlineSectionItem,
  TextRange,
} from "../types";
import {
  COMPOSE_LENGTH_OPTIONS,
  COMPOSE_SYSTEM,
  formatDocKindGuideBlock,
} from "./docGuide";

const POLISH_BEFORE_CHARS = 600;
const POLISH_AFTER_CHARS = 300;
const CONTINUE_BEFORE_CHARS = 1500;
const CONTINUE_AFTER_CHARS = 400;
const CONTINUE_MAX_CHARS = 360;
const TOOL_INPUT_MAX_CHARS = 6000;
export const COMPOSE_REFERENCE_MAX = 12000;

const CONTEXT_RULE = "（仅供理解语境，不要修改、不要输出）";
const KEEP_FACTS =
  "不增删、不改动事实、数据、日期、人名、机关名称、文号、政策提法和专有名词";
const OUTPUT_ONLY =
  "只输出结果本身，不要任何解释、开场白、前后缀、引号或 Markdown。";
const PARAGRAPH_RULE =
  "段与段之间用一个换行分隔，不空行；保留段首的「一、」「（一）」「1.」等序号。";

const LABEL_PREFIX_RE =
  /^\s*(?:(?:润色|修改|重写|改写|扩写|缩写)后(?:的(?:文字|内容|正文|版本))?|(?:续写|扩写|缩写|重写)(?:内容|部分|结果)?|输出|结果|正文)\s*[：:]\s*/;

const QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["“", "”"],
  ['"', '"'],
  ["「", "」"],
  ["『", "』"],
  ["‘", "’"],
];

function tailText(text: string, limit: number): string {
  return text.length > limit ? text.slice(text.length - limit) : text;
}

function headText(text: string, limit: number): string {
  return text.length > limit ? text.slice(0, limit) : text;
}

export function buildDraftBrief(draft: OfficialDraft): string {
  const parts = [
    `文种：${draft.kind}`,
    draft.title.trim() ? `标题：${draft.title.trim()}` : "",
    draft.meta.docNo.trim() ? `发文字号：${draft.meta.docNo.trim()}` : "",
  ].filter(Boolean);
  return parts.join("；");
}

/**
 * 查找光标所在的非空自然段范围 [start, end]（未划词时用于按段改写）。
 */
export function resolveParagraphRangeAtCaret(
  text: string,
  caretPos: number
): TextRange | null {
  if (!text.trim()) return null;
  const safePos = Math.max(0, Math.min(caretPos, text.length));
  const prevNl = text.lastIndexOf("\n", Math.max(0, safePos - 1));
  const start = prevNl === -1 ? 0 : prevNl + 1;
  const nextNl = text.indexOf("\n", safePos);
  const end = nextNl === -1 ? text.length : nextNl;
  if (end > start && text.slice(start, end).trim()) {
    return { start, end };
  }
  return null;
}

function formatUnitProfileSection(unitProfileBlock?: string): string {
  const block = (unitProfileBlock ?? "").trim();
  if (!block) return "";
  if (block.startsWith("【本单位档案")) return block;
  return `【本单位档案与写作约束】\n${block}`;
}

/* ------------------------------------------------------------------ *
 * 1. 首页成篇起草提示词与大纲先行（两步起草）
 * ------------------------------------------------------------------ */

export function buildComposePrompt(params: {
  kind: OfficialDocKind;
  topic: string;
  length: ComposeLengthKey;
  reference?: string;
  unitProfileBlock?: string;
}): { instruction: string; content: string } {
  const size =
    COMPOSE_LENGTH_OPTIONS.find((item) => item.key === params.length) ??
    COMPOSE_LENGTH_OPTIONS[1];

  const parts: string[] = [
    formatDocKindGuideBlock(params.kind),
    `【篇幅】正文约 ${size.chars} 字，可上下浮动两成；事项简单时宁短勿长。`,
  ];

  const profileSection = formatUnitProfileSection(params.unitProfileBlock);
  if (profileSection) parts.push(profileSection);

  const refText = (params.reference ?? "").trim().slice(0, COMPOSE_REFERENCE_MAX);
  if (refText) {
    parts.push(
      `【参考材料】（事实、依据、数据以此为准，未提及的关键信息用【待补：信息名】占位，不得编造）\n${refText}`
    );
  }

  parts.push(`【写作要求】\n${params.topic.trim()}`);
  parts.push("【输出】首行为公文标题，次行起为正文段落，只输出公文本身。");

  return {
    instruction: COMPOSE_SYSTEM,
    content: parts.join("\n\n"),
  };
}

const OUTLINE_SYSTEM = [
  "你是资深的党政机关公文写作策划专家。任务：根据【目标文种】与【写作要求】，一次性拟定 3 套不同标题风格的结构大纲方案，供用户择优确认后再成文。",
  "要求：",
  "1. 3 套方案必须严格对应 3 种标题风格：",
  '   - "action"（动宾式）：以动词+具体宾语构题，务实直接、突出动作与任务抓手（如“一、明确排查范围与重点”）。',
  '   - "parallel"（对仗式）：前后结构工整对称、气势端庄，适合总结、意见、讲话等（如“一、聚焦源头治理，筑牢安全防线”）。',
  '   - "progressive"（递进式）：按逻辑层层推进，从依据/现状到举措再到保障落实（如“一、准确把握当前形势”）。',
  "2. 每套方案包含 3 至 5 个一级结构模块，标题使用规范层次序数「一、」「二、」「三、」；每个模块写明 1 句话要点摘要（summary）和建议字数（approxChars）。",
  "3. 严禁编造数字、日期、文号、人名、机构或结果；缺失关键要素标注【待补：信息名】。",
  "4. 严格只输出单个合法 JSON 对象，不要 Markdown 代码块、不要 <think> 标签、不要任何前后解释，格式如下：",
  '{"title":"拟定公文标题","proposals":[{"style":"action","title":"拟定公文标题","sections":[{"heading":"一、……","summary":"本部分要点","approxChars":200}]}]}',
].join("\n");

export function buildOutlinePrompt(params: {
  kind: OfficialDocKind;
  topic: string;
  length: ComposeLengthKey;
  reference?: string;
  unitProfileBlock?: string;
}): { instruction: string; content: string } {
  const size =
    COMPOSE_LENGTH_OPTIONS.find((item) => item.key === params.length) ??
    COMPOSE_LENGTH_OPTIONS[1];

  const parts: string[] = [
    formatDocKindGuideBlock(params.kind),
    `【目标总篇幅】约 ${size.chars} 字（各节 approxChars 之和应大致匹配）。`,
  ];

  const profileSection = formatUnitProfileSection(params.unitProfileBlock);
  if (profileSection) parts.push(profileSection);

  const refText = (params.reference ?? "").trim().slice(0, COMPOSE_REFERENCE_MAX);
  if (refText) {
    parts.push(
      `【参考材料】（事实与数据以此为准，不得编造）\n${refText}`
    );
  }

  parts.push(`【写作要求】\n${params.topic.trim()}`);
  parts.push(
    '【输出】只输出严格 JSON 对象，包含 title 和 3 个 style 分别为 "action"、"parallel"、"progressive" 的 proposals。'
  );

  return {
    instruction: OUTLINE_SYSTEM,
    content: parts.join("\n\n"),
  };
}

const OUTLINE_STYLE_ORDER: readonly OutlineHeadingStyle[] = [
  "action",
  "parallel",
  "progressive",
];

function normalizeOutlineStyle(
  raw: unknown,
  fallbackIndex: number
): OutlineHeadingStyle {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (s === "action" || s.includes("动宾")) return "action";
  if (s === "parallel" || s.includes("对仗")) return "parallel";
  if (s === "progressive" || s.includes("递进")) return "progressive";
  return OUTLINE_STYLE_ORDER[fallbackIndex % OUTLINE_STYLE_ORDER.length];
}

function extractJsonSlice(raw: string): string {
  let text = String(raw || "").replace(/\r\n?/g, "\n");
  text = text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^\s*<think>[\s\S]*$/i, "")
    .trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  }
  const objStart = text.indexOf("{");
  const objEnd = text.lastIndexOf("}");
  const arrStart = text.indexOf("[");
  const arrEnd = text.lastIndexOf("]");

  if (objStart >= 0 && objEnd > objStart) {
    if (arrStart >= 0 && arrStart < objStart && arrEnd > arrStart) {
      return text.slice(arrStart, arrEnd + 1);
    }
    return text.slice(objStart, objEnd + 1);
  }
  if (arrStart >= 0 && arrEnd > arrStart) {
    return text.slice(arrStart, arrEnd + 1);
  }
  return text;
}

export function parseOutlineProposals(
  raw: string,
  fallbackTitle = ""
): OutlineProposal[] {
  const slice = extractJsonSlice(raw);
  if (!slice) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(slice);
  } catch {
    return [];
  }

  let rootTitle = fallbackTitle.trim();
  let rawList: unknown[] = [];

  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.title === "string" && obj.title.trim()) {
      rootTitle = obj.title.trim();
    }
    if (Array.isArray(obj.proposals)) {
      rawList = obj.proposals;
    } else if (Array.isArray(obj.outlines)) {
      rawList = obj.outlines;
    } else if (Array.isArray(obj.sections)) {
      rawList = [obj];
    }
  }

  const results: OutlineProposal[] = [];
  const usedStyles = new Set<OutlineHeadingStyle>();

  for (let i = 0; i < rawList.length && results.length < 3; i += 1) {
    const item = rawList[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const rawSections = Array.isArray(rec.sections) ? rec.sections : [];

    const sections: OutlineSectionItem[] = [];
    for (const sec of rawSections) {
      if (!sec || typeof sec !== "object") continue;
      const s = sec as Record<string, unknown>;
      const heading = String(s.heading ?? "").trim();
      const summary = String(s.summary ?? "").trim();
      if (!heading) continue;
      const numChars = Number(s.approxChars);
      const entry: OutlineSectionItem = {
        heading,
        summary,
        ...(Number.isFinite(numChars) && numChars > 0
          ? { approxChars: Math.round(numChars) }
          : {}),
      };
      sections.push(entry);
    }

    if (sections.length === 0) continue;

    let style = normalizeOutlineStyle(rec.style, i);
    if (usedStyles.has(style)) {
      const alt = OUTLINE_STYLE_ORDER.find((st) => !usedStyles.has(st));
      if (alt) style = alt;
    }
    usedStyles.add(style);

    const itemTitle =
      typeof rec.title === "string" && rec.title.trim()
        ? rec.title.trim()
        : rootTitle;

    results.push({
      style,
      title: itemTitle,
      sections,
    });
  }

  return results;
}

export function buildComposeFromOutlinePrompt(params: {
  kind: OfficialDocKind;
  topic: string;
  length: ComposeLengthKey;
  proposal: OutlineProposal;
  reference?: string;
  unitProfileBlock?: string;
}): { instruction: string; content: string } {
  const size =
    COMPOSE_LENGTH_OPTIONS.find((item) => item.key === params.length) ??
    COMPOSE_LENGTH_OPTIONS[1];

  const outlineLines = params.proposal.sections.map((sec, idx) => {
    const charsNote = sec.approxChars ? `（约 ${sec.approxChars} 字）` : "";
    return `${idx + 1}. ${sec.heading}${charsNote}${
      sec.summary ? `\n   要点：${sec.summary}` : ""
    }`;
  });

  const parts: string[] = [
    formatDocKindGuideBlock(params.kind),
    `【篇幅】正文约 ${size.chars} 字，可上下浮动两成；事项简单时宁短勿长。`,
  ];

  const profileSection = formatUnitProfileSection(params.unitProfileBlock);
  if (profileSection) parts.push(profileSection);

  parts.push(
    [
      "【已选定大纲】（成文必须严格采用以下标题与各节结构顺序，不得擅自删改小标题）",
      params.proposal.title.trim()
        ? `拟定标题：${params.proposal.title.trim()}`
        : "",
      ...outlineLines,
    ]
      .filter(Boolean)
      .join("\n")
  );

  const refText = (params.reference ?? "").trim().slice(0, COMPOSE_REFERENCE_MAX);
  if (refText) {
    parts.push(
      `【参考材料】（事实、依据、数据以此为准，未提及的关键信息用【待补：信息名】占位，不得编造）\n${refText}`
    );
  }

  parts.push(`【写作要求】\n${params.topic.trim()}`);
  parts.push(
    "【输出】首行严格输出已选定大纲的公文标题，次行起严格按已选定大纲的各节小标题顺序展开正文，只输出公文本身。"
  );

  return {
    instruction: `${COMPOSE_SYSTEM}\n4. 若提供了【已选定大纲】，必须严格沿用大纲标题和各节小标题，按序展开内容，不跳过、不擅自合并或改写既定层级。`,
    content: parts.join("\n\n"),
  };
}

/* ------------------------------------------------------------------ *
 * 2. 8 大写作改写动作提示词（全动作带前后文语境窗与单位档案约束）
 * ------------------------------------------------------------------ */

const ACTION_SYSTEMS: Record<AiRewriteActionId, string> = {
  polish: [
    "你是资深的党政机关公文写作与文字润色专家。任务：润色【待润色文字】，使其更准确、简洁、规范、得体，符合公文语体。",
    "要求：",
    `1. 不改变原意；${KEEP_FACTS}。`,
    "2. 修正错别字、语病、搭配不当和标点误用，删去口语化、重复和冗余表达，语气庄重平实。",
    `3. 保持原有段落数量与顺序：原文有几段就输出几段；${PARAGRAPH_RULE}`,
    "4. 篇幅与原文大体相当，不扩写，不添加标题、小结或客套话。",
    `5. ${OUTPUT_ONLY}原文已无需修改时，原样输出。`,
  ].join("\n"),

  deai: [
    "你是资深的党政机关公文审稿与“去 AI 味”专家。任务：对【待去AI味文字】进行深度去 AI 味改写，恢复平实、具体、克制的真实机关文风。",
    "要求：",
    `1. 事实冻结：${KEEP_FACTS}；绝不编造任何数据、案例、文件依据或工作成果。`,
    "2. 清除典型 AI 腔：删去宏大开头（如“随着……深入推进”“在新时代背景下”）、段首评论语（“值得注意的是”“需要指出的是”“不可否认”）、翻案句（“不是……而是……”“归根结底”）、译文腔与互联网黑话（“赋能”“抓手”“闭环”“颗粒度”“底层逻辑”）、无事实支撑的空泛拔高（“具有重要意义”“充分彰显”）及虚动作连串（“推动……、促进……、助力……”）。",
    "3. 保留正当公文写法：保留规范的发文依据、法定结语（如“现就有关事项通知如下”“妥否，请批示”“特此报告”）、主送/落款习惯和层次序数，不要改成口语或散文。",
    "4. 评价词强度按「已启动 → 稳步推进 → 初见成效 → 取得明显成效 → 重大突破」与事实对齐，宁稳勿浮。",
    `5. 保持原有段落数量与顺序；${PARAGRAPH_RULE}`,
    `6. ${OUTPUT_ONLY}原文已自然平实无需修改时，原样输出。`,
  ].join("\n"),

  direct: [
    "你是资深的党政机关公文审稿专家。任务：清除【待去防御腔文字】中的防御性套话与无效对冲，让观点、指令与权责边界清晰直给。",
    "要求：",
    `1. 事实冻结：${KEEP_FACTS}；不得替用户或上级擅自拍板，不得凭空扩大授权或编造结论。`,
    "2. 清除免责声明与对冲腔：删去“在一定程度上”“某种意义上”“或许”“可能存在一定”“总体而言但也不排除”等模糊修饰，以及各打五十大板的平衡腔（如无实质信息的“既要看到……也要看到……”）。",
    "3. 按确定性层级校准部署措辞：对明确的工作部署和要求，把含糊的“建议/可以考虑/不妨/尽量”改按确定性层级表达——刚性指令用“要/须”，协同事项用“请”，弹性举措用“可”。",
    "4. 保留真正必要的风险提示、前置条件与法定依据，不删去合法合规的限定条件。",
    `5. 保持原有段落数量与顺序；${PARAGRAPH_RULE}`,
    `6. ${OUTPUT_ONLY}原文已直截了当无需修改时，原样输出。`,
  ].join("\n"),

  rewrite: [
    "你是资深的党政机关公文写作专家。任务：把【待重写文字】换一种表达方式重写。",
    "要求：",
    `1. 意思不变，${KEEP_FACTS}。`,
    "2. 句式、语序和措辞要有实质变化，不是只换几个近义词；保持公文语体，庄重平实，不用口语和网络用语。",
    `3. 篇幅与原文大体相当，段落数量不变；${PARAGRAPH_RULE}`,
    `4. ${OUTPUT_ONLY}`,
  ].join("\n"),

  expand: [
    "你是资深的党政机关公文写作专家。任务：把【待扩写文字】写得更充实，篇幅约为原文的 1.5 到 2 倍。",
    "要求：",
    "1. 只能沿着原文已有的要点展开：补足对象、做法、步骤、责任和要求，把笼统的说法写具体。",
    `2. ${KEEP_FACTS}；不得编造数字、日期、文号、人名、机构、会议和结果，确需而原文没有的信息用【待补：信息名】占位。`,
    "3. 不靠套话凑字数：不堆砌四字词，不连用“要……要……要……”，不添加意义拔高和万能结尾。",
    `4. 原文是一段的仍以一段为宜，确需分段时再分；${PARAGRAPH_RULE}`,
    `5. ${OUTPUT_ONLY}`,
  ].join("\n"),

  shorten: [
    "你是资深的党政机关公文写作专家。任务：把【待缩写文字】压缩到原文一半左右的篇幅。",
    "要求：",
    "1. 保留全部实质信息：事项、数据、时限、责任主体、要求一条都不能丢；删掉重复、铺垫、修饰和空话。",
    `2. ${KEEP_FACTS}；不改变原意和语气。`,
    `3. 可以合并段落，但不要打乱顺序；${PARAGRAPH_RULE}`,
    `4. ${OUTPUT_ONLY}原文已经很精炼时，原样输出。`,
  ].join("\n"),

  revise: [
    "你是资深的党政机关公文写作专家。任务：按【修改要求】修改【待修改文字】。",
    "要求：",
    "1. 围绕修改要求改；要求没有涉及的内容尽量不动。",
    `2. ${KEEP_FACTS}，除非修改要求明确指出要改哪一处；确需补充而原文没有的信息用【待补：信息名】占位，不得编造。`,
    "3. 保持公文语体，庄重平实；修改要求与公文规范冲突时（如编造数据、使用网络用语），以规范为准。",
    `4. ${PARAGRAPH_RULE}`,
    `5. ${OUTPUT_ONLY}`,
  ].join("\n"),

  continue: [
    "你是资深的党政机关公文写作专家。任务：根据上下文，从【续写起点】紧接着往下写。",
    "要求：",
    "1. 紧接上文最后一个字或段落自然续写，绝不重复已有内容；语气、人称、文风与上文保持一致。",
    "2. 写 1 到 3 句或 1 个自然段（一般不超过 200 字）；若上文停在句子中间，先把该句写完整。",
    "3. 若存在【下文参考】，续写要与之自然衔接，不要重复下文。",
    "4. 不得编造具体数字、日期、文号、人名或机构名称，确需时用【待补：信息名】占位。",
    `5. ${OUTPUT_ONLY}`,
  ].join("\n"),
};

const ACTION_HEADINGS: Record<AiRewriteActionId, string> = {
  polish: "待润色文字",
  deai: "待去AI味文字",
  direct: "待去防御腔文字",
  rewrite: "待重写文字",
  expand: "待扩写文字",
  shorten: "待缩写文字",
  revise: "待修改文字",
  continue: "上文内容",
};

export function buildRewritePrompt(params: {
  action: AiRewriteActionId;
  draft: OfficialDraft;
  range: TextRange;
  instruction?: string;
  unitProfileBlock?: string;
}): { instruction: string; content: string } {
  const { action, draft, range, instruction = "", unitProfileBlock } = params;
  const brief = buildDraftBrief(draft);
  const note = instruction.trim().slice(0, 500);
  const profileSection = formatUnitProfileSection(unitProfileBlock);

  if (action === "continue") {
    const before = tailText(draft.text.slice(0, range.end), CONTINUE_BEFORE_CHARS);
    const after = headText(draft.text.slice(range.end), CONTINUE_AFTER_CHARS);
    const parts: string[] = [];
    if (brief) parts.push(`【全局背景】${brief}`);
    if (profileSection) parts.push(profileSection);
    if (note) parts.push(`【补充续写要求】\n${note}`);
    parts.push(`【上文内容】\n${before}`);
    parts.push(
      after.trim()
        ? `【下文参考】${CONTEXT_RULE}\n${after}`
        : "【下文参考】（无，当前位于文末）"
    );
    parts.push("【输出】只输出从【上文内容】末尾紧接续写的新增文字。");
    return {
      instruction: ACTION_SYSTEMS.continue,
      content: parts.join("\n\n"),
    };
  }

  const targetText = draft.text.slice(range.start, range.end);
  const before = tailText(draft.text.slice(0, range.start), POLISH_BEFORE_CHARS);
  const after = headText(draft.text.slice(range.end), POLISH_AFTER_CHARS);
  const heading = ACTION_HEADINGS[action];
  const lineCount = targetText.split("\n").filter((l) => l.trim()).length;

  const parts: string[] = [];
  if (brief) parts.push(`【全局背景】${brief}`);
  if (profileSection) parts.push(profileSection);
  if (before.trim()) parts.push(`【参考上文】${CONTEXT_RULE}\n${before}`);
  if (note) {
    parts.push(
      action === "revise" ? `【修改要求】\n${note}` : `【补充要求】\n${note}`
    );
  }
  parts.push(`【${heading}】\n${targetText}`);
  if (after.trim()) parts.push(`【参考下文】${CONTEXT_RULE}\n${after}`);
  if (action === "polish" || action === "deai" || action === "direct") {
    parts.push(
      `【输出】只输出处理后的【${heading}】${
        lineCount > 1 ? `，保持 ${lineCount} 段，用换行分隔` : "，保持单段不换行"
      }。`
    );
  } else {
    parts.push(`【输出】只输出处理后的【${heading}】。`);
  }

  return {
    instruction: ACTION_SYSTEMS[action],
    content: parts.join("\n\n"),
  };
}

/**
 * 审阅卡内「追改一句」多轮微调提示词。
 */
export function buildFollowUpPrompt(params: {
  draft: OfficialDraft;
  range: TextRange;
  original: string;
  candidate: string;
  followUpInstruction: string;
  isContinue: boolean;
  unitProfileBlock?: string;
}): { instruction: string; content: string } {
  const {
    draft,
    range,
    original,
    candidate,
    followUpInstruction,
    isContinue,
    unitProfileBlock,
  } = params;
  const brief = buildDraftBrief(draft);
  const profileSection = formatUnitProfileSection(unitProfileBlock);
  const beforeEnd = isContinue ? range.end : range.start;
  const before = tailText(draft.text.slice(0, beforeEnd), POLISH_BEFORE_CHARS);
  const after = headText(draft.text.slice(range.end), POLISH_AFTER_CHARS);

  const parts: string[] = [];
  if (brief) parts.push(`【全局背景】${brief}`);
  if (profileSection) parts.push(profileSection);
  if (before.trim()) parts.push(`【参考上文】${CONTEXT_RULE}\n${before}`);
  if (!isContinue && original.trim()) {
    parts.push(`【原文】\n${original}`);
  }
  parts.push(`【上一版候选稿】\n${candidate}`);
  parts.push(`【进一步修改要求】\n${followUpInstruction.trim().slice(0, 400)}`);
  if (after.trim()) parts.push(`【参考下文】${CONTEXT_RULE}\n${after}`);
  parts.push(
    "【输出】按【进一步修改要求】微调【上一版候选稿】并直接输出最终正文，不要解释或 Markdown。"
  );

  return {
    instruction: ACTION_SYSTEMS.revise,
    content: parts.join("\n\n"),
  };
}

/* ------------------------------------------------------------------ *
 * 3. 高频公文小工具：拟标题（3 选 1）与提炼摘要（200-300 字）
 * ------------------------------------------------------------------ */

export function buildTitlesPrompt(draft: OfficialDraft): {
  instruction: string;
  content: string;
} {
  const source = draft.text.trim().slice(0, TOOL_INPUT_MAX_CHARS);
  return {
    instruction: [
      "你是资深的党政机关公文写作专家。任务：根据【公文正文】拟定 3 个规范的中文公文标题。",
      "要求：",
      "1. 结构遵循「发文机关（正文未提及时可省略）+ 关于 + 事由 + 的 + 文种」，准确简明，一般不超过 50 字。",
      "2. 标题内除书名号外一般不用标点，不得编造正文中没有的机关名称、数字或事项。",
      "3. 3 个标题在侧重点或简繁程度上略有差异，便于选用。",
      "4. 每行输出一个标题，不要编号（如 1.）、不要引号、不要 Markdown 或任何解释。",
    ].join("\n"),
    content: [
      `【目标文种】${draft.kind}`,
      `【公文正文】\n${source}`,
      "【输出】直接输出 3 个备选标题，每行一个。",
    ].join("\n\n"),
  };
}

const TITLE_OUTER_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["“", "”"],
  ['"', '"'],
  ["「", "」"],
  ["『", "』"],
  ["《", "》"],
];

export function parseTitleCandidates(raw: string): string[] {
  return cleanDraftOutput(raw)
    .split("\n")
    .map((line) => {
      let cleaned = line
        .replace(/^\s*(?:[1-9][.．、)）]|[(（][1-9][)）]|[一二三]、)\s*/, "")
        .trim();
      for (const [open, close] of TITLE_OUTER_PAIRS) {
        if (
          cleaned.length > 2 &&
          cleaned.startsWith(open) &&
          cleaned.endsWith(close) &&
          !cleaned.slice(1, -1).includes(open)
        ) {
          cleaned = cleaned.slice(1, -1).trim();
          break;
        }
      }
      return cleaned;
    })
    .filter((line) => line.length >= 4)
    .slice(0, 3);
}

export function buildSummaryPrompt(draft: OfficialDraft): {
  instruction: string;
  content: string;
} {
  const source = draft.text.trim().slice(0, TOOL_INPUT_MAX_CHARS);
  return {
    instruction: [
      "你是资深的党政机关公文写作专家。任务：为领导审阅提炼【公文正文】的核心摘要与要点。",
      "要求：",
      "1. 总字数控制在 200 至 300 字以内。",
      "2. 先用 1 句话概括核心事项与目的，随后用「一、」「二、」「三、」列出 3 条以内的关键举措、责任主体、数据或时限。",
      `3. ${KEEP_FACTS}，不得拔高或编造。`,
      `4. ${OUTPUT_ONLY}`,
    ].join("\n"),
    content: [
      draft.title.trim() ? `【公文标题】${draft.title.trim()}` : "",
      `【公文正文】\n${source}`,
      "【输出】直接输出摘要与要点本身，不要开场白或 Markdown。",
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

/* ------------------------------------------------------------------ *
 * 4. 工业级输出清洗（去 <think> / Markdown / 标签前缀 / 外层引号 / 续写重头）
 * ------------------------------------------------------------------ */

function stripMarkdownLine(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^[-*•]\s+/, "")
    .replace(/^>\s+/, "");
}

export function stripAiWrapping(raw: string, original = ""): string {
  let text = String(raw || "").replace(/\r\n?/g, "\n");
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, "");
  text = text.replace(/^\s*```[a-zA-Z]*\s*\n?/, "").replace(/\n?\s*```\s*$/, "");
  const src = original.trim();
  text = text.trim();
  if (!LABEL_PREFIX_RE.test(src)) {
    text = text.replace(LABEL_PREFIX_RE, "").trim();
  }

  for (const [open, close] of QUOTE_PAIRS) {
    if (
      text.length > 2 &&
      text.startsWith(open) &&
      text.endsWith(close) &&
      !(src.startsWith(open) && src.endsWith(close)) &&
      !text.slice(1, -1).includes(open)
    ) {
      text = text.slice(1, -1).trim();
      break;
    }
  }
  return text;
}

export function cleanRewriteOutput(
  action: AiRewriteActionId,
  raw: string,
  original: string
): string {
  const cleaned = stripAiWrapping(raw, original);
  const lines = cleaned
    .split("\n")
    .map((line) => stripMarkdownLine(line.trim()).trim())
    .filter(Boolean);

  if (action === "polish" || action === "deai" || action === "direct") {
    const origMulti =
      original.split("\n").filter((line) => line.trim()).length > 1;
    return origMulti ? lines.join("\n") : lines.join("");
  }
  return lines.join("\n");
}

export function cleanContinueOutput(raw: string, before: string): string {
  let text = stripAiWrapping(raw)
    .split("\n")
    .map((line) => stripMarkdownLine(line.trim()).trim())
    .filter(Boolean)
    .join("\n");

  const beforeTrimmed = before.replace(/\s+$/, "");
  for (
    let n = Math.min(beforeTrimmed.length, text.length, 80);
    n >= 4;
    n -= 1
  ) {
    if (text.startsWith(beforeTrimmed.slice(beforeTrimmed.length - n))) {
      text = text.slice(n);
      break;
    }
  }

  text = text.replace(/^[ \t]+/, "");
  if (text.length > CONTINUE_MAX_CHARS) {
    const cut = text.slice(0, CONTINUE_MAX_CHARS);
    const end = Math.max(
      cut.lastIndexOf("。"),
      cut.lastIndexOf("；"),
      cut.lastIndexOf("！"),
      cut.lastIndexOf("？")
    );
    text = end > 20 ? cut.slice(0, end + 1) : cut;
  }
  return text.trimEnd();
}

export function cleanDraftOutput(raw: string): string {
  let text = String(raw || "").replace(/\r\n?/g, "\n");
  text = text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^\s*<think>[\s\S]*$/i, "");

  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^```[a-zA-Z]*$/.test(line))
    .map((line) => stripMarkdownLine(line).trim())
    .filter(Boolean);

  if (
    lines.length > 1 &&
    lines[0].length <= 42 &&
    /^(?:好的|以下是|下面是|根据(?:您|你)的要求)/.test(lines[0]) &&
    /[：:]$/.test(lines[0])
  ) {
    lines.shift();
  }

  const cut = lines.findIndex(
    (line, idx) => idx > 0 && /^需补充(?:的)?信息\s*[：:]/.test(line)
  );
  return (cut > 0 ? lines.slice(0, cut) : lines).join("\n");
}
