import type {
  AiRewriteActionId,
  ComposeLengthKey,
  OfficialDocKind,
  OfficialDraft,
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

/* ------------------------------------------------------------------ *
 * 1. 首页成篇起草提示词
 * ------------------------------------------------------------------ */

export function buildComposePrompt(params: {
  kind: OfficialDocKind;
  topic: string;
  length: ComposeLengthKey;
  reference?: string;
}): { instruction: string; content: string } {
  const size =
    COMPOSE_LENGTH_OPTIONS.find((item) => item.key === params.length) ??
    COMPOSE_LENGTH_OPTIONS[1];

  const parts: string[] = [
    formatDocKindGuideBlock(params.kind),
    `【篇幅】正文约 ${size.chars} 字，可上下浮动两成；事项简单时宁短勿长。`,
  ];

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

/* ------------------------------------------------------------------ *
 * 2. 6 大写作改写动作提示词（全动作带前后文语境窗）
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
}): { instruction: string; content: string } {
  const { action, draft, range, instruction = "" } = params;
  const brief = buildDraftBrief(draft);
  const note = instruction.trim().slice(0, 500);

  if (action === "continue") {
    const before = tailText(draft.text.slice(0, range.end), CONTINUE_BEFORE_CHARS);
    const after = headText(draft.text.slice(range.end), CONTINUE_AFTER_CHARS);
    const parts: string[] = [];
    if (brief) parts.push(`【全局背景】${brief}`);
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
  if (before.trim()) parts.push(`【参考上文】${CONTEXT_RULE}\n${before}`);
  if (note) {
    parts.push(
      action === "revise" ? `【修改要求】\n${note}` : `【补充要求】\n${note}`
    );
  }
  parts.push(`【${heading}】\n${targetText}`);
  if (after.trim()) parts.push(`【参考下文】${CONTEXT_RULE}\n${after}`);
  if (action === "polish") {
    parts.push(
      `【输出】只输出润色后的【${heading}】${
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
}): { instruction: string; content: string } {
  const { draft, range, original, candidate, followUpInstruction, isContinue } =
    params;
  const brief = buildDraftBrief(draft);
  const beforeEnd = isContinue ? range.end : range.start;
  const before = tailText(draft.text.slice(0, beforeEnd), POLISH_BEFORE_CHARS);
  const after = headText(draft.text.slice(range.end), POLISH_AFTER_CHARS);

  const parts: string[] = [];
  if (brief) parts.push(`【全局背景】${brief}`);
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

  if (action === "polish") {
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
