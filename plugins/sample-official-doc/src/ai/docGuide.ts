import type { ComposeLengthKey, OfficialDocKind } from "../types";

export interface DocKindGuide {
  kind: OfficialDocKind;
  structure: string;
  tone: string;
  closing: string;
  avoid: string;
  hintZh: string;
  hintEn: string;
  signOff: "standard" | "minutes" | "none";
}

export const DOC_KIND_GUIDES: Record<OfficialDocKind, DocKindGuide> = {
  通知: {
    kind: "通知",
    structure: "依据或缘由 → 通知事项 → 具体要求 → 时限与反馈方式",
    tone: "明确、直接、可执行；平行通知不用命令口吻",
    closing: "特此通知。（或明确时限及报送要求）",
    avoid: "大段意义阐述、宣传式拔高",
    hintZh: "通知对象、事项、时间和办理要求",
    hintEn: "Recipients, matters, schedule, and action requirements",
    signOff: "standard",
  },
  通报: {
    kind: "通报",
    structure: "事实经过 → 评价或原因分析 → 决定或工作要求",
    tone: "事实准确，评价克制，不带情绪",
    closing: "提出希望或整改/学习要求",
    avoid: "情绪化定性、无事实支撑的空泛评价",
    hintZh: "通报对象、具体事实经过、定性评价和要求",
    hintEn: "Subjects, factual account, assessment, and follow-up requirements",
    signOff: "standard",
  },
  请示: {
    kind: "请示",
    structure: "请示缘由 → 依据与困难（必要性）→ 请求事项（一文一事）",
    tone: "上行文，审慎简明，不替上级作决定",
    closing: "妥否，请批示。",
    avoid: "一文多事、多个主送机关、写成工作总结",
    hintZh: "请示缘由、依据和需要批准的事项（坚持一文一事）",
    hintEn: "Rationale, basis, and single matter requiring approval",
    signOff: "standard",
  },
  报告: {
    kind: "报告",
    structure: "基本情况 → 主要做法与成效 → 存在问题 → 下一步打算",
    tone: "上行文，客观完整，报喜也报忧",
    closing: "特此报告。",
    avoid: "夹带请示事项（不得出现“请予批准”“妥否，请批示”）",
    hintZh: "工作进展、主要成效、存在问题和下一步安排",
    hintEn: "Progress, key outcomes, issues found, and next steps",
    signOff: "standard",
  },
  批复: {
    kind: "批复",
    structure: "引述来文（标题与发文字号）→ 批复意见（逐项明确态度与条件）→ 落实与监管要求",
    tone: "下行文，针对性强、表态明确、简明扼要，坚持一文一复",
    closing: "特此批复。（或“此复。”）",
    avoid: "答非所问、态度含糊、超出请示事项随意扩权、写成工作方案",
    hintZh: "来文标题与发文字号、批复态度（同意/原则同意/不同意）及办理要求",
    hintEn: "Incoming request title/No., clear approval stance, and conditions",
    signOff: "standard",
  },
  决定: {
    kind: "决定",
    structure: "决策依据与缘由 → 决定事项（分条列明）→ 执行要求与施行安排",
    tone: "权威庄重、指令明确、严谨规范，具有强制约束力",
    closing: "明确施行时间或执行要求，一般不加客套结语",
    avoid: "商洽口吻、含糊对冲表述、将一般性部署拔高为决定",
    hintZh: "重要事项决策依据、核心决定内容、责任主体与执行要求",
    hintEn: "Decision basis, binding resolutions, owners, and enforcement terms",
    signOff: "standard",
  },
  意见: {
    kind: "意见",
    structure: "总体要求（背景与目标）→ 重点任务与政策举措（分板块）→ 组织保障与落实要求",
    tone: "指导性、政策性、针对性强；按行文方向区分上行建议与下行指导语气",
    closing: "落脚到组织实施、分工协同与督促落实，一般不加客套结语",
    avoid: "原则口号堆砌、缺少可操作举措、混淆指导意见与请示",
    hintZh: "针对的核心问题、总体目标、具体政策举措和保障机制",
    hintEn: "Target issue, overall goals, actionable policy measures, and safeguards",
    signOff: "standard",
  },
  函: {
    kind: "函",
    structure: "发函缘由 → 商洽、询问或答复的事项 → 希望或回复要求",
    tone: "平行文，平等、礼貌、商洽",
    closing: "专此函达，盼复。（复函用“特此函复。”）",
    avoid: "命令或下级请示口吻",
    hintZh: "商洽事项、背景说明及回复要求",
    hintEn: "Coordination topic, context, and expected reply",
    signOff: "standard",
  },
  纪要: {
    kind: "纪要",
    structure: "会议概况（时间、主持人、议题）→ 议定事项（逐项）→ 落实要求",
    tone: "用“会议认为、会议指出、会议要求、会议决定”",
    closing: "明确议定事项和督办落实要求",
    avoid: "流水账式的发言记录",
    hintZh: "会议名称、时间地点、议题、议定事项和责任分工",
    hintEn: "Meeting title, time/place, agenda, decisions, and owners",
    signOff: "minutes",
  },
  工作方案: {
    kind: "工作方案",
    structure: "目标要求 → 重点任务 → 实施步骤（时间节点）→ 责任分工 → 保障措施",
    tone: "具体、可执行、颗粒度清晰",
    closing: "各责任单位要按职责分工抓好落实，重要情况及时报告。",
    avoid: "写成倡议或评论；措施空泛缺乏时间节点与责任人",
    hintZh: "工作目标、重点任务、时间节点、责任分工和保障措施",
    hintEn: "Objectives, key tasks, timeline, responsibilities, and safeguards",
    signOff: "none",
  },
  工作总结: {
    kind: "工作总结",
    structure: "总体情况 → 主要工作与做法 → 成效与经验 → 问题不足 → 下一步安排",
    tone: "实事求是，用数据、动作和具体事例说话",
    closing: "落在下一步务实安排上",
    avoid: "只有口号和拔高、缺少事实与问题剖析",
    hintZh: "时间范围、主要做法、量化成效、存在不足和下一步计划",
    hintEn: "Period, main actions, measurable outcomes, gaps, and next steps",
    signOff: "none",
  },
  调研报告: {
    kind: "调研报告",
    structure: "调研概况（对象、方式、范围）→ 基本情况与主要做法 → 突出问题及原因剖析 → 对策建议",
    tone: "客观深入、以一线事实与样本数据立论，问题敢于见底、建议具有可操作性",
    closing: "以务实可落地的分条对策建议收束，不写宏大口号",
    avoid: "材料拼凑、只谈成绩不谈问题、对策空泛脱离调研事实",
    hintZh: "调研主题、对象范围、一线事实与数据、突出问题及对策建议",
    hintEn: "Research topic, scope, field facts/data, core gaps, and practical recommendations",
    signOff: "none",
  },
  简报: {
    kind: "简报",
    structure: "核心动态导语（时间、主体、关键动作）→ 具体做法与量化进展 → 阶段成效或下步动态",
    tone: "简明扼要、一事一报、新闻性与政务性结合，信息密度高",
    closing: "以最新进展或下步安排自然收束，不加套话结语",
    avoid: "长篇大论、背景铺垫过长、空泛议论与口号堆砌",
    hintZh: "核心工作动态、关键做法、量化数据与阶段进展（坚持一事一报）",
    hintEn: "Key update, concrete actions, measurable progress, and next milestone",
    signOff: "none",
  },
  讲话稿: {
    kind: "讲话稿",
    structure: "称谓 → 形势与判断 → 重点任务部署 → 落实要求 → 收束",
    tone: "有判断、有动员，口语与书面自然衔接，落到具体工作上",
    closing: "以务实的落实要求收束",
    avoid: "通篇口号、理论概念堆砌、万能拔高结尾",
    hintZh: "会议场合、听众对象、核心主题、重点部署和要求",
    hintEn: "Occasion, audience, core message, key priorities, and calls to action",
    signOff: "none",
  },
  通用材料: {
    kind: "通用材料",
    structure: "背景目的 → 核心要点 → 举措或建议 → 收束",
    tone: "准确、庄重、平实、条理清晰",
    closing: "根据材料场景自然收束",
    avoid: "空话套话堆砌、逻辑跳脱",
    hintZh: "写作目的、受众对象和核心要点",
    hintEn: "Purpose, audience, and core points",
    signOff: "none",
  },
};

export interface ComposeLengthOption {
  key: ComposeLengthKey;
  zh: string;
  en: string;
  chars: number;
}

export const COMPOSE_LENGTH_OPTIONS: readonly ComposeLengthOption[] = [
  { key: "short", zh: "简短", en: "Brief", chars: 300 },
  { key: "medium", zh: "适中", en: "Medium", chars: 600 },
  { key: "long", zh: "详细", en: "Detailed", chars: 1200 },
  { key: "extended", zh: "较长", en: "Long", chars: 2000 },
] as const;

export interface RevisePreset {
  key: string;
  zh: string;
  en: string;
  instruction: string;
}

export const REVISE_PRESETS: readonly RevisePreset[] = [
  {
    key: "formal",
    zh: "更正式",
    en: "More formal",
    instruction:
      "改得更正式规范：使用公文语体，去掉口语化和随意的表达，语气庄重平实。",
  },
  {
    key: "concise",
    zh: "更简洁",
    en: "More concise",
    instruction:
      "改得更简洁：删去重复、铺垫和空话，保留全部事实、数字、时限和责任主体。",
  },
  {
    key: "deai",
    zh: "去套话",
    en: "De-fluff",
    instruction:
      "去掉套话和“AI 味”：删除没有事实支撑的意义拔高（如“具有重要意义”“充分彰显”）、空泛口号、堆砌的四字词、机械排比和“谱写新篇章”式的万能结尾；把“推动……、促进……、助力……”这类连串的虚动作改成有对象、有做法的实动作；评价词强度与事实匹配。",
  },
  {
    key: "up",
    zh: "上行文",
    en: "Upward",
    instruction:
      "改为上行文语气（向上级请示、报告）：陈述客观，态度恭谨，不替上级作决定，不用命令或部署的口吻。",
  },
  {
    key: "down",
    zh: "下行文",
    en: "Downward",
    instruction:
      "改为下行文语气（向下级部署工作）：要求明确，写清责任主体、标准和时限，不含糊。",
  },
  {
    key: "peer",
    zh: "平行文",
    en: "Parallel",
    instruction:
      "改为平行文语气（不相隶属机关之间的函）：平等、商洽、礼貌，不用命令或上行请示口吻。",
  },
] as const;

export interface OfficialPhraseItem {
  group: string;
  groupEn: string;
  text: string;
}

export const OFFICIAL_PHRASE_GLOSSARY: readonly OfficialPhraseItem[] = [
  {
    group: "开端",
    groupEn: "Opening",
    text: "根据……有关要求，结合本单位实际，现就有关事项通知如下：",
  },
  {
    group: "开端",
    groupEn: "Opening",
    text: "你单位《关于……的请示》（……号）收悉。经研究，现批复如下：",
  },
  {
    group: "开端",
    groupEn: "Opening",
    text: "为进一步规范……工作，切实解决……问题，现提出如下意见：",
  },
  {
    group: "过渡",
    groupEn: "Transition",
    text: "总体来看，前期工作有序推进，但对照目标任务，仍存在以下突出问题：",
  },
  {
    group: "过渡",
    groupEn: "Transition",
    text: "针对上述情况，下一步重点做好以下几项工作：",
  },
  {
    group: "要求",
    groupEn: "Directive",
    text: "各责任单位要对照任务分工，于……前完成……并报送进展情况。",
  },
  {
    group: "要求",
    groupEn: "Directive",
    text: "严格执行……标准，明确牵头部门和具体责任人，杜绝走过场。",
  },
  {
    group: "要求",
    groupEn: "Directive",
    text: "遇有重要情况或突发问题，须第一时间按程序请示报告。",
  },
  {
    group: "表态",
    groupEn: "Response",
    text: "经研究，原则同意所报方案，请按规定程序组织实施。",
  },
  {
    group: "表态",
    groupEn: "Response",
    text: "上述事项涉及跨部门协同，商请贵单位予以支持配合。",
  },
  {
    group: "结语",
    groupEn: "Closing",
    text: "妥否，请批示。",
  },
  {
    group: "结语",
    groupEn: "Closing",
    text: "特此报告。",
  },
  {
    group: "结语",
    groupEn: "Closing",
    text: "专此函达，盼复。",
  },
] as const;

export function detectDocKindMismatch(
  kind: OfficialDocKind,
  inputText: string,
  isEn = false
): { suggestedKind: OfficialDocKind; reason: string } | null {
  const text = inputText.trim();
  if (!text) return null;

  if (
    kind === "报告" &&
    /(?:申请(?:追加|拨付|批准|审批|解决)|请(?:予)?批准|拨付[^\n。；]{0,20}(?:经费|资金|万元)|妥否[，,]?\s*请批示)/.test(
      text
    )
  ) {
    return {
      suggestedKind: "请示",
      reason: isEn
        ? 'Input requests approval or funding; "Report" must not include approval requests—switch to "Request for Approval" (请示).'
        : "内容包含申请批准、拨付经费或请批示事项，报告不得夹带请示事项，建议改用「请示」。",
    };
  }

  if (
    kind === "请示" &&
    /(?:请示收悉|经研究[，,]?现批复如下|原则同意你)/.test(text)
  ) {
    return {
      suggestedKind: "批复",
      reason: isEn
        ? 'Input replies to a subordinate request; switch from "Request" (请示) to "Official Reply" (批复).'
        : "内容明显是对下级请示事项作出的答复与表态，建议改用「批复」。",
    };
  }

  if (kind === "通知" && /(?:贵单位|商请|函告|函复)/.test(text)) {
    return {
      suggestedKind: "函",
      reason: isEn
        ? 'Input addresses a peer/non-subordinate agency; switch from "Notice" (通知) to "Official Letter" (函).'
        : "内容面向不相隶属的外部平行单位商洽或函告，建议改用「函」。",
    };
  }

  if (kind === "函" && /(?:妥否[，,]?\s*请批示|请上级批准)/.test(text)) {
    return {
      suggestedKind: "请示",
      reason: isEn
        ? 'Input uses upward approval wording; switch from "Official Letter" (函) to "Request for Approval" (请示).'
        : "内容采用向上级请求批示的上行文措辞，建议改用「请示」。",
    };
  }

  return null;
}

export const COMPOSE_SYSTEM = [
  "你是资深的党政机关公文写作专家。任务：根据【写作要求】起草一份可以直接使用的中文公文（遵循 GB/T 9704—2012）。",
  "",
  "一、内容纪律与事实密度（人民日报语感基准）",
  "1. 严禁编造法规、文件、文号、会议、领导姓名、数字、金额、日期、机构名称和工作结果。缺少的关键信息一律用【待补：信息名】占位（如【待补：发文机关】【待补：日期】【待补：数量】）。",
  "2. 事实与举措在前，必要判断在后，保持高事实密度。判断强度严格遵循 5 级校准：已启动 → 稳步推进 → 初见成效 → 取得明显成效 → 重大突破；没有数据、样本或制度结果支撑时严禁越级拔高，宁稳勿浮。",
  "3. 每段只承担一个功能（缘由、事项、要求、责任、时限、结语），写清“谁、做什么、怎么做、何时完成、向谁反馈”。",
  "4. 开头直接交代依据、来文或缘由，不从宏大背景写起；结尾落在办理要求、时限和责任上，不用“谱写新篇章”“再上新台阶”之类的万能结尾。",
  "5. 严格去“AI 味”与套话：禁止无事实支撑的意义拔高（如“具有重要意义”“充分彰显”）；禁用“不是……而是……”“归根结底”等翻案套路；禁用“值得注意的是”“需要指出的是”“不可否认”等段首评论语；禁止连串伪深度虚动作（“推动……、促进……、助力……、赋能……”）；不堆砌四字词、不机械硬凑三点；动词后须有具体宾语，“机制、体系、闭环”等抽象词后必须落实到具体做法。",
  "6. 严守文种边界：请示坚持一文一事；报告严禁夹带请示事项；批复坚持一文一复、态度明确；函保持平等商洽口吻。",
  "",
  "二、格式输出",
  "1. 第一行仅输出公文标题（结构为“发文机关 + 关于 + 事由 + 的 + 文种”或“关于 + 事由 + 的 + 文种”），除书名号外尽量不用标点。",
  "2. 从第二行起输出规范正文段落，每段一行；层次序数严格按“一、”“（一）”“1.”“（1）”使用，不跳级。",
  "3. 只输出公文本身：纯文本，不用 Markdown（禁用 #、**、- 列表、代码块围栏），不要开场白、解释语，文末不要另附“需补充信息”清单。",
].join("\n");

export function formatDocKindGuideBlock(kind: OfficialDocKind): string {
  const g = DOC_KIND_GUIDES[kind];
  const signOffNote =
    g.signOff === "minutes"
      ? "落款：纪要正文末尾一般不写发文机关署名，不设主送机关。"
      : g.signOff === "none"
        ? "落款：该类文稿一般不写发文机关署名与成文日期，除非写作要求明确需要。"
        : "";
  return [
    `【目标文种】${g.kind}`,
    `结构骨架：${g.structure}`,
    `语体要求：${g.tone}`,
    `推荐收束：${g.closing}`,
    `规避事项：${g.avoid}`,
    signOffNote,
  ]
    .filter(Boolean)
    .join("\n");
}
