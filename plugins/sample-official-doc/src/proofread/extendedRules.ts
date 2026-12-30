import type { LocaleCode } from "@uoffice/plugin-sdk";
import {
  countBodyCharacters,
  getOfficialLengthLimit,
  type OfficialDocKind,
  type OfficialDraft,
  type ProofreadErrorType,
  type ProofreadIssue,
  type ProofreadIssueCategory,
  type ProofreadIssueField,
  type ProofreadIssueSeverity,
  type ProofreadIssueTier,
  type UnitProfile,
} from "../types";
import { isSkippedExampleLine } from "./deterministic";
import { computeIssueFingerprint } from "./rules";

const DEPLOYMENT_KINDS = new Set<OfficialDocKind>([
  "通知",
  "决定",
  "意见",
  "工作方案",
  "批复",
]);

const JIANFU_PHOTO_KINDS = new Set<OfficialDocKind>([
  "通知",
  "决定",
  "意见",
  "工作方案",
]);

const JIANFU_REPORTING_KINDS = new Set<OfficialDocKind>([
  "通知",
  "意见",
  "工作方案",
]);

const JIANFU_VETO_KINDS = new Set<OfficialDocKind>([
  "通知",
  "意见",
  "工作方案",
  "通报",
]);

const NEGATION_PREFIX_RE =
  /(?:不得|严禁|不要求|取消|禁止|杜绝|不再|无需|不必|不强制|避免)/;

const NOUN_SUGGESTION_PREFIX_RE =
  /(?:如有|代表|委员|群众的|专家的|大家的|的|其|该|此|意见与|意见和|意见|修改|整改|工作|政策|合理化|提出|征求|收集|汇总|反馈|采纳|有关|相关|具体|宝贵|书面|一条|若干)$/;

function isNegatedWithin8Chars(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 8), index);
  return NEGATION_PREFIX_RE.test(before);
}

/**
 * 0ms 扩展本地校对规则：
 * 1. 逻辑与标点硬错（倍数减少、双重否定、书名号嵌套、会议书名号、省略号+等、并列顿号、AI 残留）
 * 2. AI 腔与网感词提示（默认静默不涂纸）
 * 3. 防御性措辞与软部署提醒
 * 4. 整治形式主义为基层减负合规自检
 * 5. 本单位自定义禁用/慎用词表
 */
export function runExtendedLocalProofread(
  draft: OfficialDraft,
  locale: LocaleCode,
  unitProfile?: UnitProfile
): ProofreadIssue[] {
  const isEn = locale === "en-US";
  const t = (zh: string, en: string) => (isEn ? en : zh);
  const issues: ProofreadIssue[] = [];
  const text = draft.text;
  const title = draft.title;
  const kind = draft.kind;

  const getFieldSource = (field: ProofreadIssueField): string =>
    field === "title" ? title : text;

  const pushIssue = (params: {
    ruleId: string;
    field?: ProofreadIssueField;
    start: number;
    from: string;
    to?: string;
    severity: ProofreadIssueSeverity;
    category: ProofreadIssueCategory;
    tier: ProofreadIssueTier;
    errorType: ProofreadErrorType;
    deterministic?: boolean;
    safeFix?: boolean;
    title: string;
    why: string;
  }) => {
    const field = params.field ?? "body";
    if (!params.from) return;
    if (params.to !== undefined && params.to === params.from) return;
    const sourceText = getFieldSource(field);
    const end = params.start + params.from.length;
    if (params.start < 0 || end > sourceText.length) return;
    if (field === "body" && isSkippedExampleLine(sourceText, params.start, end)) {
      return;
    }

    issues.push({
      id: `local-ext-${params.ruleId}-${field}-${params.start}-${end}`,
      source: "local",
      severity: params.severity,
      category: params.category,
      field,
      start: params.start,
      end,
      from: params.from,
      ...(params.to !== undefined ? { to: params.to } : {}),
      title: params.title,
      why: params.why,
      fingerprint: computeIssueFingerprint(field, params.from, sourceText, params.start),
      tier: params.tier,
      errorType: params.errorType,
      reviewStatus: "deterministic",
      deterministic: params.deterministic ?? (params.tier === "error"),
      safeFix: params.safeFix ?? false,
    });
  };

  /* ---------------------------------------------------------------- *
   * 1. 逻辑与标点硬错（tier: "error"）
   * ---------------------------------------------------------------- */

  // 1.1 减少/降低不能用倍数表述
  for (const m of text.matchAll(
    /(?:减少|降低|下降|缩减|缩短)了?\s*(?:\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*倍/g
  )) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "logic-decrease-multiplier",
      start: m.index,
      from: m[0],
      severity: "error",
      category: "wording",
      tier: "error",
      errorType: "logic",
      deterministic: true,
      safeFix: false,
      title: t("减少/降低不宜使用倍数", "Cannot use multiplier for a decrease"),
      why: t(
        "数值减少、降低或缩短不能用“倍”表述，应改为百分比或分数（如“降低50%”或“减少一半”），请核实准确数值。",
        "Decreases should be expressed as percentages or fractions rather than multiples; verify the exact figure."
      ),
    });
  }

  // 1.2 双重否定语义反转
  for (const m of text.matchAll(
    /(?:杜绝|避免|防止|以免)[^，。；！？\r\n]{0,16}(?:不再发生|不再出现|不发生)/g
  )) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "logic-double-negation",
      start: m.index,
      from: m[0],
      severity: "error",
      category: "wording",
      tier: "error",
      errorType: "logic",
      deterministic: true,
      safeFix: false,
      title: t("双重否定语义反转", "Double negation reverses meaning"),
      why: t(
        "“杜绝/避免/防止/以免”本身已含否定意，再与“不再发生/不发生”连用会导致句意相反，建议删去后一否定词。",
        "Combining verbs like 杜绝/避免/防止 with 不再发生/不发生 creates an unintended double negation."
      ),
    });
  }

  // 1.3 书名号嵌套误用
  for (const m of text.matchAll(/《[^》\r\n]*《/g)) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "punct-nested-book-marks",
      start: m.index,
      from: m[0],
      severity: "error",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: false,
      title: t("书名号嵌套应使用单书名号", "Use single title marks inside nested 《》"),
      why: t(
        "书名号内还需使用书名号时，内层应使用单书名号“〈〉”。见 GB/T 15834—2011。",
        "Use single title marks “〈〉” inside nested double title marks “《》” per GB/T 15834–2011."
      ),
    });
  }

  // 1.4 会议/活动名称误用书名号
  for (const m of text.matchAll(
    /《[^》\r\n]{2,36}(?:会议|大会|座谈会|推进会|研讨会|培训班|论坛|大赛|活动)》/g
  )) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "punct-meeting-book-marks",
      start: m.index,
      from: m[0],
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "norm",
      deterministic: true,
      safeFix: false,
      title: t("会议/活动名称不宜使用书名号", "Avoid title marks for meetings/events"),
      why: t(
        "会议、培训、论坛、比赛、活动等名称一般不使用书名号，需强调时可用引号或直接书写。见 GB/T 15834—2011。",
        "Meetings, workshops, forums, and events should not be enclosed in 《》; use quotation marks or plain text."
      ),
    });
  }

  // 1.5 省略号与“等”并用
  for (const m of text.matchAll(/(?:……|…|\.{3,})\s*等/g)) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "punct-ellipsis-deng",
      start: m.index,
      from: m[0],
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: false,
      title: t("省略号与“等”语义重复", "Redundant ellipsis with “等”"),
      why: t(
        "省略号与“等”均表示列举未尽，不宜连用，建议仅保留其一。",
        "Do not combine an ellipsis with “等”; keep only one."
      ),
    });
  }

  // 1.6 并列书名号/引号间多余顿号
  for (const m of text.matchAll(/》、《|”、“/g)) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "punct-parallel-book-quote-dunhao",
      start: m.index,
      from: m[0],
      to: m[0].replace("、", ""),
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("并列书名号/引号间通常不用顿号", "Omit enumeration comma between adjacent 《》/“”"),
      why: t(
        "相邻的并列书名号或引号之间通常不加顿号。见 GB/T 15834—2011 第 4.5.3.5 条。",
        "Adjacent parallel title marks or quotation marks normally omit “、”. See GB/T 15834–2011."
      ),
    });
  }

  // 1.7 “等”前多余顿号
  for (const m of text.matchAll(
    /、\s*等(?!级|同|效|值|待|候|量|额|比|高|距|分|位|次|价|式|于|差|闲|离子|腰|边|温|压)/g
  )) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "punct-dunhao-before-deng",
      start: m.index,
      from: m[0],
      to: "等",
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("“等”前不应使用顿号", "Remove enumeration comma before “等”"),
      why: t(
        "列举收尾的“等”字前不应加顿号，应直接连接最后一项。",
        "Omit “、” immediately before “等” at the end of a list."
      ),
    });
  }

  // 1.8 AI 对话残留（自称、对话寒暄、Markdown 语法残留）
  for (const m of text.matchAll(
    /(?:作为(?:一个|一名)?\s*(?:AI|人工智能)(?:助手|语言模型|模型)?|我是(?:一个|一名)?人工智能(?:助手|语言模型)?)/gi
  )) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "ai-residue-self-intro",
      start: m.index,
      from: m[0],
      severity: "error",
      category: "wording",
      tier: "error",
      errorType: "norm",
      deterministic: true,
      safeFix: false,
      title: t("检测到 AI 自称残留", "AI self-reference residue detected"),
      why: t(
        "正文中夹杂 AI 模型自称语句，正式行文前必须彻底清除。",
        "Remove leftover AI assistant self-introduction from the document."
      ),
    });
  }

  for (const m of text.matchAll(
    /(?:以下是为您(?:撰写|起草|生成|整理|准备)的[^\r\n。！？]{0,30}|希望以上内容对您有所帮助[^\r\n。！？]{0,16}|如需进一步(?:调整|修改|完善|补充)[^\r\n。！？]{0,24}(?:随时告诉我|请告诉我|请随时联系))/g
  )) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "ai-residue-dialogue-framing",
      start: m.index,
      from: m[0],
      severity: "error",
      category: "wording",
      tier: "error",
      errorType: "norm",
      deterministic: true,
      safeFix: false,
      title: t("检测到 AI 对话套话残留", "AI conversational framing residue"),
      why: t(
        "正文中残留 AI 对话式开场或结束语，正式发文前请删除。",
        "Remove AI chatbot intro/outro phrasing before finalizing the document."
      ),
    });
  }

  for (const m of text.matchAll(/^([ \t]*)(#{1,6}[ \t]+)(?=\S)/gm)) {
    if (m.index === undefined) continue;
    const start = m.index + m[1].length;
    pushIssue({
      ruleId: "ai-residue-markdown-heading",
      start,
      from: m[2],
      severity: "error",
      category: "wording",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: false,
      title: t("存在 Markdown 标题符号残留", "Markdown heading syntax residue"),
      why: t(
        "公文正文中不应出现 Markdown “#”标题符号，请改用公文四级结构层次序数。",
        "Replace Markdown “#” heading markers with standard official document section numbering."
      ),
    });
  }

  for (const m of text.matchAll(/\*\*([^\r\n*]{1,40})\*\*/g)) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "ai-residue-markdown-bold",
      start: m.index,
      from: m[0],
      to: m[1],
      severity: "error",
      category: "wording",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("存在 Markdown 加粗星号残留", "Markdown bold markers residue"),
      why: t(
        "公文正文中不应保留 Markdown “**”符号，建议直接去除星号。",
        "Strip leftover Markdown “**” bold syntax from official text."
      ),
    });
  }

  /* ---------------------------------------------------------------- *
   * 2. AI 腔与网感词规则（category: "aiTone"，默认静默不涂纸）
   * ---------------------------------------------------------------- */

  // 2.1 元评论式过渡开头
  for (const m of text.matchAll(
    /(?:^|[。！？；\n])\s*(值得(?:注意|一提|关注|一说|警惕)的是[，,]?)/g
  )) {
    if (m.index === undefined || !m[1]) continue;
    const phrase = m[1];
    const start = m.index + m[0].lastIndexOf(phrase);
    pushIssue({
      ruleId: "aitone-meta-opening",
      start,
      from: phrase,
      severity: "info",
      category: "aiTone",
      tier: "suggestion",
      errorType: "style",
      deterministic: false,
      safeFix: false,
      title: t("元评论式过渡（轻微 AI 腔）", "Meta-commentary opener (AI tone)"),
      why: t(
        `“${phrase}”常见于大模型生成文本，公文宜直陈事实或核心要求，可直接删去。`,
        `“${phrase}” reads like AI filler; state the point directly.`
      ),
    });
  }

  // 2.2 缺乏论证的武断断言（豁免讲话稿）
  if (kind !== "讲话稿") {
    for (const m of text.matchAll(
      /(?:^|[。！？；\n])\s*((?:显而易见|毋庸置疑|毫无疑问|不可否认|众所周知)[，,])/g
    )) {
      if (m.index === undefined || !m[1]) continue;
      const phrase = m[1];
      const start = m.index + m[0].lastIndexOf(phrase);
      pushIssue({
        ruleId: "aitone-unsupported-assertion",
        start,
        from: phrase,
        severity: "info",
        category: "aiTone",
        tier: "suggestion",
        errorType: "style",
        deterministic: false,
        safeFix: false,
        title: t("武断断言式开头（轻微 AI 腔）", "Unbacked assertion opener (AI tone)"),
        why: t(
          `“${phrase}”主观色彩偏重且缺少事实支撑，建议改为基于数据或实际情况的客观陈述。`,
          `“${phrase}” sounds overly assertive without evidence; prefer factual phrasing.`
        ),
      });
    }
  }

  // 2.3 互联网黑话/网感词（tier: "review"）
  for (const m of text.matchAll(
    /底层逻辑|颗粒度|用户心智|拉通(?!道路|主干道|干道|断头路|路网|管网)|拉齐|增长飞轮|破圈|出圈|降维打击|第一性原理|认知差/g
  )) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "aitone-internet-buzzword",
      start: m.index,
      from: m[0],
      severity: "warning",
      category: "aiTone",
      tier: "review",
      errorType: "style",
      deterministic: false,
      safeFix: false,
      title: t(`互联网黑话“${m[0]}”`, `Internet buzzword “${m[0]}”`),
      why: t(
        `“${m[0]}”属于互联网行话，在正式公文中显得不够庄重平实，建议替换为具体、规范的业务表述。`,
        `“${m[0]}” is tech/internet jargon; replace with plain, formal administrative wording.`
      ),
    });
  }

  // 2.4 宏大空泛开头（豁免讲话稿）
  if (kind !== "讲话稿") {
    for (const m of text.matchAll(/在当今(?:社会|时代|世界)|日新月异的今天/g)) {
      if (m.index === undefined) continue;
      pushIssue({
        ruleId: "aitone-grand-opening",
        start: m.index,
        from: m[0],
        severity: "info",
        category: "aiTone",
        tier: "suggestion",
        errorType: "style",
        deterministic: false,
        safeFix: false,
        title: t("宏大空泛开头（轻微 AI 腔）", "Overly grand opening (AI tone)"),
        why: t(
          `“${m[0]}”属于套路化大背景起句，公文开头宜开门见山说明行文依据、目的或现状。`,
          `“${m[0]}” is a generic cliché opener; start directly with the document's basis or objective.`
        ),
      });
    }
  }

  // 2.5 煽情/抒情式套话结尾（豁免讲话稿）
  if (kind !== "讲话稿") {
    for (const m of text.matchAll(
      /未来可期|奔赴山海|向阳而生|星辰大海|谱写[^，。；！？\r\n]{0,8}新篇章/g
    )) {
      if (m.index === undefined) continue;
      pushIssue({
        ruleId: "aitone-cliche-ending",
        start: m.index,
        from: m[0],
        severity: "info",
        category: "aiTone",
        tier: "suggestion",
        errorType: "style",
        deterministic: false,
        safeFix: false,
        title: t("抒情套话结尾（轻微 AI 腔）", "Cliché motivational ending (AI tone)"),
        why: t(
          `“${m[0]}”偏重网文或抒情口号风格，公文收尾宜落脚到具体落实要求或规范结语。`,
          `“${m[0]}” reads like a motivational cliché; close with concrete action items or standard wording.`
        ),
      });
    }
  }

  // 2.6 “不是…而是…”高频 AI 句式（豁免讲话稿）
  if (kind !== "讲话稿") {
    for (const m of text.matchAll(/不是[^，。；！？\r\n]{1,18}[，,]?而是/g)) {
      if (m.index === undefined) continue;
      pushIssue({
        ruleId: "aitone-not-but-cliche",
        start: m.index,
        from: m[0],
        severity: "info",
        category: "aiTone",
        tier: "suggestion",
        errorType: "style",
        deterministic: false,
        safeFix: false,
        title: t("“不是…而是…”反衬句式（轻微 AI 腔）", "“Not X, but Y” rhetorical pattern (AI tone)"),
        why: t(
          "过度使用“不是……而是……”对比句式易显 AI 腔，公文通常更适合直接正面阐述要求或结论。",
          "Frequent “不是……而是……” contrasts feel AI-generated; consider stating the conclusion directly."
        ),
      });
    }
  }

  // 2.7 新八股词高密度提醒（仅全篇触发一次：次数 >= 3 且密度 > 2.5 / 千字）
  const clicheHits: Array<{ start: number; from: string }> = [];
  for (const m of text.matchAll(/赋能|助力|打造|闭环|链路|矩阵|多维度|全场景/g)) {
    if (m.index === undefined) continue;
    const end = m.index + m[0].length;
    if (isSkippedExampleLine(text, m.index, end)) continue;
    clicheHits.push({ start: m.index, from: m[0] });
  }
  const bodyChars = countBodyCharacters(text);
  if (clicheHits.length >= 3 && bodyChars > 0) {
    const density = (clicheHits.length / bodyChars) * 1000;
    if (density > 2.5) {
      const uniqueWords = Array.from(new Set(clicheHits.map((h) => h.from))).slice(0, 6);
      const first = clicheHits[0];
      pushIssue({
        ruleId: "aitone-new-cliche-density",
        start: first.start,
        from: first.from,
        severity: "info",
        category: "aiTone",
        tier: "suggestion",
        errorType: "style",
        deterministic: false,
        safeFix: false,
        title: t("高频泛化热词偏密（轻微 AI 腔）", "High density of generic buzzwords (AI tone)"),
        why: t(
          `全文出现“${uniqueWords.join("、")}”等泛化热词共 ${clicheHits.length} 次（约 ${density.toFixed(1)} 次/千字），建议替换为具体动词与可量化举措。`,
          `Generic terms (${uniqueWords.join(", ")}) appear ${clicheHits.length} times (${density.toFixed(1)} per 1,000 chars); replace with concrete actions.`
        ),
      });
    }
  }

  /* ---------------------------------------------------------------- *
   * 3. 防御性措辞规则（category: "defensive"）
   * ---------------------------------------------------------------- */

  // 3.1 AI 免责声明（硬错）
  for (const m of text.matchAll(
    /以上内容仅供参考|本(?:文|稿)仅供参考|请根据实际情况自行调整/g
  )) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "defensive-disclaimer",
      start: m.index,
      from: m[0],
      severity: "error",
      category: "defensive",
      tier: "error",
      errorType: "norm",
      deterministic: true,
      safeFix: false,
      title: t("正文中存在免责声明套话", "Disclaimer phrasing inside document"),
      why: t(
        `“${m[0]}”属于 AI 或草稿免责声明，正式公文不得保留此类推责表述，请直接删除。`,
        `“${m[0]}” is a draft/AI disclaimer and must be removed from an official document.`
      ),
    });
  }

  // 3.2 下行部署文种软弱措辞
  if (DEPLOYMENT_KINDS.has(kind)) {
    for (const m of text.matchAll(
      /建议(?!书|稿|案|清单|箱|表)(?:各单位|各部门|各地)?(?:可以)?(?:考虑)?|可以考虑|不妨/g
    )) {
      if (m.index === undefined) continue;
      // 仅匹配到孤立“建议”时，排除“意见建议”“提出建议”等名词用法
      if (m[0] === "建议") {
        const before = text.slice(Math.max(0, m.index - 8), m.index);
        if (NOUN_SUGGESTION_PREFIX_RE.test(before)) continue;
      }
      pushIssue({
        ruleId: "defensive-soft-deployment",
        start: m.index,
        from: m[0],
        severity: "warning",
        category: "defensive",
        tier: "review",
        errorType: "style",
        deterministic: false,
        safeFix: false,
        title: t("部署类公文措辞偏软", "Overly tentative wording in directive"),
        why: t(
          `当前文种为“${kind}”，“${m[0]}”指令性不足，建议改用“要求”“须”“应”“认真落实”等明确部署用语。`,
          `In a directive (${kind}), “${m[0]}” sounds tentative; use clearer imperative wording.`
        ),
      });
    }
  }

  // 3.3 同句多重模糊叠加
  for (const m of text.matchAll(
    /可能[^，。；！？\r\n]{0,8}(?:在一定程度上|或许|似乎|某种意义上)|(?:在一定程度上|某种意义上)[^，。；！？\r\n]{0,8}可能/g
  )) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "defensive-hedging-stack",
      start: m.index,
      from: m[0],
      severity: "warning",
      category: "defensive",
      tier: "review",
      errorType: "style",
      deterministic: false,
      safeFix: false,
      title: t("模糊限定语叠加", "Stacked hedging modifiers"),
      why: t(
        "同一短句叠加多个不确定修饰语会削弱判断力，建议只保留一处审慎限定或直接给出明确结论。",
        "Multiple hedging phrases in one clause weaken clarity; keep at most one qualifier."
      ),
    });
  }

  // 3.4 批复态度含糊
  if (kind === "批复") {
    for (const m of text.matchAll(
      /原则上可行[，,]?待条件成熟|待研究后再行答复/g
    )) {
      if (m.index === undefined) continue;
      pushIssue({
        ruleId: "defensive-wishy-washy-reply",
        start: m.index,
        from: m[0],
        severity: "warning",
        category: "defensive",
        tier: "review",
        errorType: "norm",
        deterministic: false,
        safeFix: false,
        title: t("批复表态不够明确", "Ambiguous stance in official reply"),
        why: t(
          "批复应针对请示事项给予明确答复（同意、原则同意并附条件，或不同意及理由），避免含糊推诿。",
          "An official reply (批复) should clearly approve, conditionally approve, or decline the request."
        ),
      });
    }
  }

  // 3.5 和稀泥式平衡套话（豁免调研报告、纪要）
  if (kind !== "调研报告" && kind !== "纪要") {
    for (const m of text.matchAll(
      /各有利弊[，,]?(?:不能一概而论|需要综合权衡|视具体情况而定)/g
    )) {
      if (m.index === undefined) continue;
      pushIssue({
        ruleId: "defensive-balance-cliche",
        start: m.index,
        from: m[0],
        severity: "warning",
        category: "defensive",
        tier: "review",
        errorType: "style",
        deterministic: false,
        safeFix: false,
        title: t("缺少明确倾向的平衡套话", "Non-committal “both sides” cliché"),
        why: t(
          "公文应体现明确工作导向和结论，“各有利弊、不能一概而论”易显空泛推诿，建议结合本单位实际给出明确取舍。",
          "Avoid non-committal balancing clichés; state a clear recommendation or priority."
        ),
      });
    }
  }

  /* ---------------------------------------------------------------- *
   * 4. 整治形式主义为基层减负合规自检（category: "jianfu"）
   * ---------------------------------------------------------------- */

  const jianfuEnabled = unitProfile?.jianfuCheckEnabled !== false;
  if (jianfuEnabled) {
    // 4.1 篇幅控制提醒
    const lengthRule = getOfficialLengthLimit(kind);
    if (lengthRule && bodyChars > lengthRule.limit && text.length > 0) {
      const nlIdx = text.indexOf("\n");
      const snippetEnd = Math.min(nlIdx > 0 ? nlIdx : text.length, 16);
      const snippet = text.slice(0, Math.max(1, snippetEnd));
      pushIssue({
        ruleId: "jianfu-length-limit",
        start: 0,
        from: snippet,
        severity: "warning",
        category: "jianfu",
        tier: "review",
        errorType: "norm",
        deterministic: false,
        safeFix: false,
        title: t("文件篇幅偏长（基层减负提醒）", "Document length exceeds concise guideline"),
        why: t(
          `当前正文约 ${bodyChars} 字，超过“${lengthRule.labelZh}”参考上限，建议压减穿靴戴帽与重复表述，短实新行文。`,
          `Body is ${bodyChars} characters, exceeding the concise-document guideline (${lengthRule.labelEn}); consider trimming boilerplate.`
        ),
      });
    }

    // 4.2 拍照留痕 / 上传照片轨迹
    if (JIANFU_PHOTO_KINDS.has(kind)) {
      for (const m of text.matchAll(
        /拍照留痕|上传[^，。；！？\r\n]{0,6}(?:工作)?(?:照片|视频|轨迹)/g
      )) {
        if (m.index === undefined) continue;
        if (isNegatedWithin8Chars(text, m.index)) continue;
        pushIssue({
          ruleId: "jianfu-photo-trace",
          start: m.index,
          from: m[0],
          severity: "warning",
          category: "jianfu",
          tier: "review",
          errorType: "norm",
          deterministic: false,
          safeFix: false,
          title: t("疑似要求拍照留痕（基层减负提醒）", "Potential photo/trace burden"),
          why: t(
            `“${m[0]}”可能增加基层过度留痕负担，请核实是否确有必要；如非法定取证需求，建议删去或改为重实效核验。`,
            `“${m[0]}” may create unnecessary documentation burden; verify whether it is strictly required.`
          ),
        });
      }
    }

    // 4.3 层层报送落实情况 / 制定配套文件
    if (JIANFU_REPORTING_KINDS.has(kind)) {
      for (const m of text.matchAll(
        /报送(?:贯彻)?落实情况|制定(?:配套文件|实施细则)/g
      )) {
        if (m.index === undefined) continue;
        if (isNegatedWithin8Chars(text, m.index)) continue;
        pushIssue({
          ruleId: "jianfu-layer-reporting",
          start: m.index,
          from: m[0],
          severity: "warning",
          category: "jianfu",
          tier: "review",
          errorType: "norm",
          deterministic: false,
          safeFix: false,
          title: t("疑似要求层层配套或报送（基层减负提醒）", "Potential cascading reporting requirement"),
          why: t(
            `“${m[0]}”可能引发基层层层发文、多头报送，建议核实是否可由本级直接落实或依托现有台账共享。`,
            `“${m[0]}” may cause redundant cascading paperwork; verify if direct implementation suffices.`
          ),
        });
      }
    }

    // 4.4 千分制 / 一票否决 / 签订责任状
    if (JIANFU_VETO_KINDS.has(kind)) {
      for (const m of text.matchAll(
        /千分制|一票否决|签订[^，。；！？\r\n]{0,6}责任状/g
      )) {
        if (m.index === undefined) continue;
        if (isNegatedWithin8Chars(text, m.index)) continue;
        pushIssue({
          ruleId: "jianfu-qianfenzhi-veto",
          start: m.index,
          from: m[0],
          severity: "warning",
          category: "jianfu",
          tier: "review",
          errorType: "norm",
          deterministic: false,
          safeFix: false,
          title: t("疑似加重考核与责任转嫁（基层减负提醒）", "Excessive accountability / veto phrasing"),
          why: t(
            `按整治形式主义为基层减负要求，一般不得随意设置“${m[0]}”等考核或层层签订责任状，请审慎核查依据。`,
            `Avoid “${m[0]}” unless backed by explicit statutory authority, per grassroots burden-reduction rules.`
          ),
        });
      }
    }
  }

  /* ---------------------------------------------------------------- *
   * 5. 本单位禁用 / 慎用词表（category: "unitTerm"）
   * ---------------------------------------------------------------- */

  const bannedTerms = unitProfile?.bannedTerms ?? [];
  if (bannedTerms.length > 0) {
    for (const entry of bannedTerms) {
      const term = entry.term.trim();
      if (!term) continue;
      const isBanned = entry.level === "banned";
      const replacement = entry.replacement?.trim();
      const validReplacement =
        replacement && replacement !== term ? replacement : undefined;

      for (const [field, source] of [
        ["title", title],
        ["body", text],
      ] as const) {
        if (!source) continue;
        let idx = 0;
        while ((idx = source.indexOf(term, idx)) !== -1) {
          const scopeNote = entry.scope?.trim()
            ? t(`（适用范围：${entry.scope.trim()}）`, ` (Scope: ${entry.scope.trim()})`)
            : "";
          const reasonNote = entry.reason?.trim()
            ? t(`原因：${entry.reason.trim()}。`, `Reason: ${entry.reason.trim()}.`)
            : "";
          const replNote = validReplacement
            ? t(`建议改用“${validReplacement}”。`, `Suggested replacement: “${validReplacement}”.`)
            : "";

          pushIssue({
            ruleId: `unit-term-${entry.id}`,
            field,
            start: idx,
            from: term,
            ...(validReplacement ? { to: validReplacement } : {}),
            severity: isBanned ? "error" : "warning",
            category: "unitTerm",
            tier: isBanned ? "error" : "review",
            errorType: "norm",
            deterministic: isBanned,
            safeFix: false,
            title: isBanned
              ? t(`本单位禁用表述“${term}”`, `Unit banned term “${term}”`)
              : t(`本单位慎用表述“${term}”`, `Unit caution term “${term}”`),
            why:
              `${t(
                isBanned
                  ? `该词已列入本单位禁用词表${scopeNote}。`
                  : `该词已列入本单位慎用词表${scopeNote}，请结合语境复核。`,
                isBanned
                  ? `Listed in your organization's banned terms${scopeNote}.`
                  : `Listed in your organization's caution terms${scopeNote}; please review.`
              )} ${replNote} ${reasonNote}`.trim(),
          });

          idx += term.length;
        }
      }
    }
  }

  return issues;
}
