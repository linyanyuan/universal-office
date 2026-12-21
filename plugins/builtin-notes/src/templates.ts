import { getNotesLocale, type LocaleCode } from "./i18n";

export interface NoteTemplate {
  id: string;
  name: string;
  description: string;
  icon: "file-text" | "users" | "calendar" | "target" | "book-open";
  defaultTitle: string;
  tags: string[];
  content: string;
}

const NOTE_TEMPLATES_ZH: NoteTemplate[] = [
  {
    id: "tpl-meeting-minutes",
    name: "会议纪要",
    description: "沉淀会议背景、核心结论、议题决策与可追踪行动项",
    icon: "users",
    defaultTitle: "会议纪要",
    tags: ["会议纪要"],
    content: `> [!NOTE]
> **核心结论**：用 1–2 句话总结本次会议达成的最关键共识与目标。

## 一、会议基本信息

| 项目 | 内容 |
| :--- | :--- |
| 会议主题 | 填写会议名称 |
| 会议时间 | YYYY-MM-DD HH:mm |
| 参会人员 | 主持人 / 与会成员 |
| 记录人 | 填写姓名 |

## 二、核心议题与决策

### 1. 议题名称
- **现状与问题**：简述讨论背景与关键数据。
- **最终决策**：明确拍板方案、边界及负责人。

### 2. 议题名称
- **现状与问题**：简述讨论背景与依赖条件。
- **最终决策**：明确执行路径与验收标准。

## 三、后续行动项

- [ ] **【负责人】** 完成事项描述（截止时间：MM-DD）
- [ ] **【负责人】** 完成事项描述（截止时间：MM-DD）
- [ ] **【负责人】** 同步会议纪要并跟进跨团队依赖
`,
  },
  {
    id: "tpl-weekly-report",
    name: "工作周报",
    description: "结构化汇总本周成果、指标进度、风险阻塞与下周计划",
    icon: "calendar",
    defaultTitle: "工作周报",
    tags: ["工作周报"],
    content: `> [!NOTE]
> **本周概要**：一句话概括本周最重要的交付成果与业务进展。

## 一、本周重点交付

| 工作事项 | 当前状态 | 关键产出 / 量化结果 | 备注 |
| :--- | :--- | :--- | :--- |
| 核心事项一 | 已完成 | 填写交付物链接或核心指标 | — |
| 核心事项二 | 进行中 (80%) | 填写阶段性进展 | 预计下周二完成 |
| 协同支持项 | 已完成 | 填写跨团队支持结果 | — |

## 二、问题与风险

> [!WARNING]
> 若无阻塞项可删除此提示；有风险请明确需要的协助与最晚决策时间。

- **风险点**：说明原因、影响范围及应对方案。

## 三、下周工作计划

- [ ] **P0**：下周必须完成的核心交付目标
- [ ] **P1**：推进中的重点迭代与联调任务
- [ ] **P2**：技术债清理 / 文档沉淀 / 复盘同步
`,
  },
  {
    id: "tpl-project-retro",
    name: "项目复盘",
    description: "对齐目标达成度、提炼成功经验、剖析根因并落地改进措施",
    icon: "target",
    defaultTitle: "项目复盘",
    tags: ["项目复盘"],
    content: `> [!NOTE]
> **复盘摘要**：简述项目周期、总体评价以及最值得团队沉淀的 1 条核心经验。

## 一、目标与结果对比

| 评估维度 | 原定目标 | 实际结果 | 达成情况 |
| :--- | :--- | :--- | :--- |
| 核心指标 | 填写目标值 | 填写实际值 | 达成 / 未达成 |
| 上线节点 | YYYY-MM-DD | YYYY-MM-DD | 按期 / 延期 |
| 质量与稳定性 | 零 P0 故障 | 填写实际表现 | 达标 |

## 二、做得好的地方（Keep）

- 值得在后续项目中继续沿用的协作机制、技术选型或流程实践。

## 三、问题与根因分析（Problem）

- **问题现象**：客观描述偏差事实，不对人只对事。
- **直接原因与根因**：追溯到流程、方案设计或信息同步环节。

## 四、后续改进清单（Try）

- [ ] **【负责人】** 将改进措施沉淀为检查清单或自动化卡点（截止：MM-DD）
- [ ] **【负责人】** 补齐关键文档与监控告警（截止：MM-DD）
`,
  },
  {
    id: "tpl-reading-notes",
    name: "读书笔记",
    description: "记录书籍核心观点、金句摘录、框架拆解与个人行动启发",
    icon: "book-open",
    defaultTitle: "读书笔记",
    tags: ["读书笔记"],
    content: `> [!NOTE]
> **一句话总结**：这本书试图解决什么核心问题？它给出的最关键答案是什么？

## 一、书籍信息

| 字段 | 内容 |
| :--- | :--- |
| 书名 / 作者 | 《书名》 / 作者 |
| 阅读日期 | YYYY-MM-DD |
| 推荐指数 | ★★★★☆ |

## 二、核心观点与章节拆解

| 章节 / 主题 | 核心论点 | 关键案例或证据 |
| :--- | :--- | :--- |
| 第一部分 | 提炼作者底层逻辑 | 记录支撑材料 |
| 第二部分 | 提炼方法论与步骤 | 记录适用边界 |

## 三、精彩摘录

> 在此处粘贴最触动你的原文段落，并标注页码或章节位置。

## 四、思考与实践清单

- **与已有认知的碰撞**：哪些观点刷新了我的看法，或与我当前工作直接相关？
- [ ] 将书中 1 个可落地的方法应用到本周实际工作场景中
- [ ] 整理核心框架并在团队内做一次简短分享
`,
  },
];

const NOTE_TEMPLATES_EN: NoteTemplate[] = [
  {
    id: "tpl-meeting-minutes",
    name: "Meeting Minutes",
    description: "Capture context, key takeaways, decisions, and trackable action items",
    icon: "users",
    defaultTitle: "Meeting Minutes",
    tags: ["Meeting"],
    content: `> [!NOTE]
> **Key Takeaway**: Summarize the main consensus and goal reached in 1–2 sentences.

## 1. Meeting Overview

| Field | Details |
| :--- | :--- |
| Topic | Enter meeting title |
| Date & Time | YYYY-MM-DD HH:mm |
| Attendees | Host / Participants |
| Note-taker | Your name |

## 2. Topics & Decisions

### 1. Topic Name
- **Context**: Briefly describe the background and supporting data.
- **Decision**: State the agreed plan, scope, and owner.

### 2. Topic Name
- **Context**: Briefly describe background and dependencies.
- **Decision**: Define execution steps and acceptance criteria.

## 3. Action Items

- [ ] **[Owner]** Describe deliverable (Due: MM-DD)
- [ ] **[Owner]** Describe deliverable (Due: MM-DD)
- [ ] **[Owner]** Share meeting notes and follow up on cross-team dependencies
`,
  },
  {
    id: "tpl-weekly-report",
    name: "Weekly Report",
    description: "Summarize weekly wins, metrics, risks/blockers, and next week's plan",
    icon: "calendar",
    defaultTitle: "Weekly Report",
    tags: ["Weekly"],
    content: `> [!NOTE]
> **Weekly Summary**: Highlight the most important delivery and progress this week in one sentence.

## 1. Key Deliverables

| Work Item | Status | Output / Metrics | Notes |
| :--- | :--- | :--- | :--- |
| Core Item 1 | Done | Link to deliverable or key metric | — |
| Core Item 2 | In Progress (80%) | Summarize milestone progress | ETA next Tuesday |
| Cross-team Support | Done | Summarize collaboration outcome | — |

## 2. Risks & Blockers

> [!WARNING]
> Remove this block if unblocked; otherwise specify needed support and deadline.

- **Risk**: Describe root cause, impact, and mitigation plan.

## 3. Next Week's Plan

- [ ] **P0**: Must-ship deliverables for next week
- [ ] **P1**: Key ongoing iterations and integration tasks
- [ ] **P2**: Tech debt cleanup / documentation / retro follow-ups
`,
  },
  {
    id: "tpl-project-retro",
    name: "Project Retrospective",
    description: "Review goal attainment, highlight wins, analyze root causes, and list improvements",
    icon: "target",
    defaultTitle: "Project Retrospective",
    tags: ["Retrospective"],
    content: `> [!NOTE]
> **Summary**: Brief project timeline, overall assessment, and the #1 lesson for the team.

## 1. Goals vs. Outcomes

| Dimension | Target | Actual | Status |
| :--- | :--- | :--- | :--- |
| Core Metric | Target value | Actual value | Met / Missed |
| Launch Date | YYYY-MM-DD | YYYY-MM-DD | On Time / Delayed |
| Quality & Stability | Zero P0 incidents | Actual result | Met |

## 2. What Went Well (Keep)

- Collaboration practices, technical choices, or workflows worth repeating.

## 3. Issues & Root Causes (Problem)

- **Observation**: Objectively describe what went off track (focus on process, not people).
- **Root Cause**: Trace back to workflow, design, or communication gaps.

## 4. Follow-up Improvements (Try)

- [ ] **[Owner]** Turn improvements into a checklist or automated guardrail (Due: MM-DD)
- [ ] **[Owner]** Update key documentation and alerting (Due: MM-DD)
`,
  },
  {
    id: "tpl-reading-notes",
    name: "Reading Notes",
    description: "Record core arguments, favorite quotes, chapter breakdowns, and personal takeaways",
    icon: "book-open",
    defaultTitle: "Reading Notes",
    tags: ["Reading"],
    content: `> [!NOTE]
> **One-line Summary**: What core problem does this book tackle, and what is its central answer?

## 1. Book Info

| Field | Details |
| :--- | :--- |
| Title / Author | *Book Title* / Author |
| Date Read | YYYY-MM-DD |
| Rating | ★★★★☆ |

## 2. Core Ideas & Breakdown

| Section / Theme | Core Argument | Evidence / Examples |
| :--- | :--- | :--- |
| Part 1 | Distill the underlying thesis | Key supporting facts |
| Part 2 | Summarize methods and steps | Scope and caveats |

## 3. Favorite Quotes

> Paste memorable passages here with page numbers or chapter references.

## 4. Reflections & Actions

- **New Perspectives**: Which ideas challenged my assumptions or connect to current work?
- [ ] Apply one actionable method from the book this week
- [ ] Share a short summary of the core framework with the team
`,
  },
];

export const NOTE_TEMPLATES: NoteTemplate[] = NOTE_TEMPLATES_ZH;

export function getNoteTemplates(locale?: LocaleCode): NoteTemplate[] {
  const activeLocale = locale ?? getNotesLocale();
  return activeLocale === "en-US" ? NOTE_TEMPLATES_EN : NOTE_TEMPLATES_ZH;
}
