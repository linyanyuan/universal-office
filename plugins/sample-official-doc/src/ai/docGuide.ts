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

export const COMPOSE_SYSTEM = [
  "你是资深的党政机关公文写作专家。任务：根据【写作要求】起草一份可以直接使用的中文公文（遵循 GB/T 9704—2012）。",
  "",
  "一、内容纪律",
  "1. 严禁编造法规、文件、文号、会议、领导姓名、数字、金额、日期、机构名称和工作结果。缺少的关键信息一律用【待补：信息名】占位（如【待补：发文机关】【待补：日期】【待补：数量】）。",
  "2. 事实和任务在前，必要的判断在后。评价词强度与事实匹配：只是部署了就写“已启动”，有数据或制度支撑才写“取得明显成效”；宁可稳妥，不要拔高。",
  "3. 每段只承担一个功能（缘由、事项、要求、责任、时限、结语），写清“谁、做什么、怎么做、何时完成、向谁反馈”。",
  "4. 开头直接交代依据或缘由，不从宏大意义写起；结尾落在办理要求、时限和责任上，不用“谱写新篇章”“再上新台阶”之类的万能结尾。",
  "5. 严控套话与“AI 味”：不堆砌“高度重视、凝心聚力、提质增效、走深走实”等四字词，不连用“要……要……要……”，不为了整齐硬凑三点；动词后须有具体宾语，“机制、体系、闭环、赋能”等抽象词后必须跟具体内容。",
  "6. 严守文种边界：请示坚持一文一事；报告严禁夹带请示事项；函保持平等商洽口吻。",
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
