import { useEffect, useSyncExternalStore } from "react";
import type { HostContext, LocaleCode } from "@uoffice/plugin-sdk";
import type { CurrencyCode, ReimburseStatus } from "./types";
import { getCurrencySymbol } from "./templates";

export type LedgerMessageVars = Record<string, string | number>;

const ZH_MESSAGES = {
  // General & Header
  "app.name": "记账本",
  "sidebar.myBooks": "我的账本",
  "sidebar.newShort": "新建",
  "sidebar.newBookBtn": "新建独立账本",
  "sidebar.monthExpense": "本月 {amount}",
  "sidebar.moduleCount": "{count} 个模块",
  "sidebar.collapse": "收起账本侧栏",
  "sidebar.expand": "展开账本侧栏",

  // Tabs / Modules
  "tab.overview": "概览看板",
  "tab.transactions": "收支流水",
  "tab.analytics": "统计分析",
  "tab.budget": "预算控制",
  "tab.reimburse": "报销闭环",
  "tab.settings": "账本配置",

  // Module descriptions
  "module.overview.name": "概览看板",
  "module.overview.desc": "本月收支指标、每日节奏趋势与构成摘要",
  "module.transactions.name": "收支流水",
  "module.transactions.desc": "一句话智能快记、票据识别、分组流水与详情抽屉",
  "module.analytics.name": "统计分析",
  "module.analytics.desc": "分类占比下钻、近 6 个月趋势对比与大额排行",
  "module.budget.name": "预算控制",
  "module.budget.desc": "月度总预算与分类预算包络、今日刻度与月底结余预测",
  "module.reimburse.name": "报销闭环",
  "module.reimburse.desc": "待提交 → 审批中 → 已核销三态看板，支持一键生成报销单笔记",
  "module.requiredBadge": "核心常驻",
  "module.enabled": "已启用",
  "module.disabled": "未启用",

  // Templates
  "tpl.personal.name": "个人生活账本",
  "tpl.personal.desc": "轻量纯粹，只看概览、流水与统计，无报销与复杂表单干扰",
  "tpl.travel.name": "差旅办公账本",
  "tpl.travel.desc": "开启报销闭环与预算控制，支持会议纪要提取费用与发票归档",
  "tpl.org.name": "单位 / 项目账本",
  "tpl.org.desc": "完整开启预算、报销与多维统计，适合团队经费或专项核算",
  "tpl.event.name": "专项事件账本",
  "tpl.event.desc": "旅行、装修、婚礼等阶段性大额开销，只需概览 + 流水 + 预算",

  // Onboarding Empty State
  "empty.title": "创建你的第一个账本",
  "empty.subtitle": "按生活、差旅或项目场景独立建账，每个账本按需插拔功能模块与专属分类。",
  "empty.startWithTemplate": "点击下方模板立即开启，创建后随时可自由增删模块",
  "empty.customBtn": "自定义新建账本",
  "empty.createNow": "立即创建",

  // Actions
  "action.addTransaction": "记一笔",
  "action.save": "保存",
  "action.saveChanges": "保存修改",
  "action.saveBudget": "保存预算",
  "action.cancel": "取消",
  "action.adjust": "调整",
  "action.delete": "删除",
  "action.deleteTransaction": "删除流水",
  "action.close": "关闭",
  "action.saveTransaction": "保存账单",
  "action.exportCsv": "导出 CSV",
  "action.importCsv": "导入账单",
  "action.importBill": "导入账单 (Excel/CSV)",
  "action.batchReceipt": "批量票据识别",
  "action.aiSmartParse": "AI 解析",
  "action.aiParsing": "AI 解析中...",
  "action.backToCurrentMonth": "回到本月",
  "action.viewAll": "查看全部",
  "action.openNote": "打开笔记",
  "action.generateReimburseNote": "生成报销单笔记",
  "action.addCategory": "添加分类",

  // Book Modal & Settings
  "bookModal.title": "新建账本",
  "bookModal.subtitle": "先选一个场景模板，再按需插拔本账本需要的功能模块",
  "bookModal.nameLabel": "账本名称",
  "bookModal.namePlaceholder": "例如：个人日常、2027装修、差旅办公...",
  "bookModal.currencyLabel": "记账币种",
  "bookModal.iconColorLabel": "图标与主题色",
  "bookModal.stepTemplate": "1. 选择场景预设（自动匹配默认模块与分类）",
  "bookModal.stepModules": "2. 按需插拔功能模块（创建后随时可改）",
  "bookModal.createBtn": "创建账本",

  "bookSettings.title": "账本配置",
  "bookSettings.basicSection": "基础信息",
  "bookSettings.modulesSection": "功能模块插拔",
  "bookSettings.modulesHint": "开关立即作用于当前账本的顶栏视图与录入表单，互不影响其他账本。",
  "bookSettings.categoriesSection": "本账本专属分类",
  "bookSettings.expenseCats": "支出分类",
  "bookSettings.incomeCats": "收入分类",
  "bookSettings.newCatPlaceholder": "输入新分类名回车添加...",
  "bookSettings.dangerSection": "危险操作",
  "bookSettings.deleteBookBtn": "删除此账本",
  "bookSettings.deleteBookDesc": "将同时永久删除本账本下的全部 {count} 笔流水记录，且不可撤销。",
  "bookSettings.deleteConfirmTitle": "确认删除账本「{name}」？",
  "bookSettings.deleteConfirmDesc": "该账本下的 {count} 笔收支流水将被永久清空，是否继续？",

  // KPI & Overview
  "kpi.monthlyExpense": "本月支出",
  "kpi.monthlyIncome": "本月收入",
  "kpi.netBalance": "本月净结余",
  "kpi.budgetProgress": "月度预算执行",
  "kpi.expenseSummary": "共 {count} 笔支出 · 日均 {daily}",
  "kpi.incomeSummary": "{count} 笔入账 · 结余率 {rate}%",
  "kpi.momDelta": "较上月 {delta}",
  "kpi.budgetUnsetBadge": "未开启预算",
  "kpi.enableBudgetHint": "按需开启预算",
  "kpi.netBalanceDesc": "收入 − 支出净额",
  "kpi.budgetLimit": "上限 {amount}",
  "kpi.budgetLimitPrefix": "预算上限",
  "kpi.dailySafe": "余 {days} 天 · 日均可用 {amount}",
  "kpi.overBudgetBy": "已超支 {amount}",

  "overview.rhythmTitle": "每日支出节奏",
  "overview.rhythmSubtitle": "仅统计「{book}」当月支出走势",
  "overview.rhythmPaceLine": "日均安全线 {amount}",
  "overview.categoryTitle": "支出分类构成",
  "overview.activeCategories": "{count} 个活跃分类",
  "overview.clickToDrill": "点击分类查看明细",
  "overview.recentTitle": "近期流水",
  "overview.reimburseTitle": "待报销汇总",
  "overview.pendingCountBadge": "{count} 笔待提",
  "overview.goReimburseBoard": "进入报销看板",
  "overview.emptyMonth": "本月暂无支出记录，点击右上角「记一笔」或去流水页体验一句话快记",

  // Quick Entry & Receipt OCR
  "quick.placeholder": "一句话智能快记，例如：昨天打车去机场 86（按 Enter 记入）",
  "quick.placeholderReimburse": "一句话智能快记，例如：昨天高铁出差 443.5 待报销（按 Enter 记入）",
  "quick.previewLabel": "实时解析：",
  "quick.missingAmount": "待输入金额",
  "quick.submit": "记入 ↵",
  "quick.receiptBtn": "票据识别",
  "quick.receiptDropHint": "松开以识别发票 / 小票图片",
  "quick.ocrRunning": "正在识别票据信息...",
  "quick.ocrNoAi": "当前未配置支持视觉的多模态模型，可在系统设置 → AI 供应商中配置后使用票据自动识别。",
  "quick.ocrSuccess": "已从票据识别出「{title}」{amount}，确认后按 Enter 记入",
  "quick.ocrFailed": "票据识别未能解析出有效金额，请手动补全或更换清晰图片",
  "quick.aiMultiHint": "支持一句话记多笔，按 Enter 或点击右侧「AI 解析」自动拆分",
  "quick.useAiInstead": "改用 AI 解析",
  "quick.crossMonthBadge": "将记入 {month}",
  "quick.aiPreviewTitle": "AI 解析出 {count} 笔流水（合计 {total}）",
  "quick.aiConfirmAll": "一键记入 ({count} 笔)",
  "quick.aiFailed": "AI 未能解析出有效金额，请补充更清晰的描述",

  // Bill Import Modal
  "import.title": "导入账单（支持微信 Excel / 支付宝 CSV）",
  "import.subtitle": "纯本地解析 .xlsx 与 .csv（自动识别 UTF-8 / GBK 编码），自动跳过不计收支与已退款条目。",
  "import.pickBtn": "选择 Excel / CSV 文件",
  "import.dropHint": "拖入微信导出的 .xlsx 或支付宝 .csv 账单文件，或点击下方按钮选择",
  "import.format.wechat": "微信支付账单",
  "import.format.alipay": "支付宝账单",
  "import.format.generic": "通用表格账单",
  "import.summary": "共解析 {total} 笔 · 已选 {selected} 笔 · 跳过中性/退款 {skipped} 笔",
  "import.duplicateBadge": "疑似重复",
  "import.markPendingReimburse": "支出项默认标为待报销",
  "import.confirmBtn": "确认导入 ({count} 笔)",
  "import.selectAll": "全选",
  "import.selectNonDup": "仅选非重复",

  // Batch Receipt Scanner Modal
  "receipt.title": "批量票据识别（支持一次上传多张）",
  "receipt.subtitle": "支持多选或直接拖入多张发票、小票或微信/支付宝账单截图，并发调用多模态 AI 自动提取明细并附带原图凭证。",
  "receipt.addImagesBtn": "添加票据图片（可多选）",
  "receipt.dropZoneHint": "拖入多张发票 / 小票 / 账单截图，或点击选择（支持同时上传多张）",
  "receipt.status.queued": "排队中",
  "receipt.status.scanning": "识别中...",
  "receipt.status.done": "已识别 {count} 笔",
  "receipt.status.error": "识别失败",
  "receipt.retry": "重试",
  "receipt.startScan": "开始识别 ({count} 张)",
  "receipt.confirmAll": "批量记入 ({count} 笔 · {total})",
  "receipt.emptyResults": "上传票据图片后将自动识别，识别出的所有明细可在此核对修改并一键批量入账",

  // Transactions View & Filters
  "tx.searchPlaceholder": "搜索摘要、分类、备注...",
  "tx.allTypes": "全部收支",
  "tx.allCategories": "全部分类",
  "tx.allReimburse": "全部报销状态",
  "tx.onlyPendingReimburse": "仅看待报销",
  "tx.countHint": "共 {count} 笔流水",
  "tx.empty": "暂无匹配的账单流水",
  "tx.selectedSummary": "已选 {count} 笔 · 净额 {amount}",
  "tx.batchMarkSubmitted": "批量提交报销",
  "tx.batchMarkReimbursed": "批量核销",
  "tx.batchDelete": "批量删除",
  "tx.dayExpense": "支出 {amount}",
  "tx.dayIncome": "收入 +{amount}",
  "tx.hasReceipt": "含发票凭证",
  "tx.type.expense": "支出",
  "tx.type.income": "收入",

  // Reimburse Status
  "reimburse.none": "无需报销",
  "reimburse.pending": "待报销",
  "reimburse.submitted": "审批中",
  "reimburse.reimbursed": "已核销",

  // Inspector Drawer
  "drawer.title": "账单详情",
  "drawer.amountLabel": "金额（支持加减算式如 128+35）",
  "drawer.titleLabel": "摘要说明",
  "drawer.categoryLabel": "分类",
  "drawer.dateLabel": "日期",
  "drawer.reimburseLabel": "报销状态",
  "drawer.memoLabel": "备注说明",
  "drawer.memoPlaceholder": "补充行程、事由或项目说明...",
  "drawer.noteRefLabel": "关联来源笔记",
  "drawer.receiptLabel": "发票 / 小票凭证",
  "drawer.receiptUpload": "点击上传或拖入发票图片（本地加密保存）",
  "drawer.receiptRemove": "移除凭证",
  "drawer.sourceLabel": "记录来源",
  "drawer.deleteConfirmTitle": "删除该笔流水？",
  "drawer.deleteConfirmDesc": "确认永久删除「{title}」({amount})？",

  // Analytics View
  "analytics.trendTitle": "近 6 个月收支趋势",
  "analytics.trendSubtitle": "对比每月总收入与总支出，洞察长期结余走势",
  "analytics.categoryRankTitle": "分类支出明细排行",
  "analytics.topExpensesTitle": "当月大额支出 Top 5",
  "analytics.avgDaily": "日均支出",
  "analytics.savingsRate": "当月储蓄率",
  "analytics.maxSingle": "单笔最高支出",
  "analytics.noData": "当月暂无可分析的支出数据",

  // Budget View
  "budget.masterTitle": "月度预算节奏与趋势预测",
  "budget.projectedSurplus": "按当前消耗速率，预计月底结余 +{amount}",
  "budget.projectedOver": "按当前消耗速率，预计月底超支 {amount}",
  "budget.todayMarker": "今日（已过 {pct}%）",
  "budget.editTotal": "调整总预算",
  "budget.categoryEnvelopes": "分类预算包络",
  "budget.categoryHint": "点击任意分类上限可单独设定预算；未设定的分类默认不单独限制",
  "budget.noLimit": "未设上限",
  "budget.setLimit": "设上限",
  "budget.remaining": "剩余 {amount}",
  "budget.over": "超支 {amount}",

  // Reimburse View
  "reimburseView.title": "报销闭环看板",
  "reimburseView.subtitle": "跟踪垫付开支从提交到打款全流程，支持一键汇总生成 Markdown 报销单写回笔记本",
  "reimburseView.colPending": "待提交报销",
  "reimburseView.colSubmitted": "审批中",
  "reimburseView.colReimbursed": "已打款核销",
  "reimburseView.actionSubmit": "提交审批",
  "reimburseView.actionSettle": "确认打款",
  "reimburseView.actionRevert": "退回待提",
  "reimburseView.emptyCol": "暂无条目",
  "reimburseView.settledTag": "已打款核销",
  "reimburseView.noteGenerated": "已生成《{title}》并切换至笔记本查看",
  "reimburseView.noPendingToExport": "当前没有待提交或审批中的报销条目",

  // Add Modal
  "modal.addTitle": "记一笔流水",
  "modal.titlePlaceholderIncome": "摘要说明（例如：月薪 / 项目拨款）",
  "modal.titlePlaceholderExpense": "摘要说明（例如：高铁差旅 / 工作午餐）",
  "modal.amountPlaceholder": "金额（支持 120+35）",

  // Mobile
  "mobile.switchBook": "切换账本",
  "mobile.aiAssistant": "打开 AI 助手",
  "mobile.prevMonth": "上个月",
  "mobile.nextMonth": "下个月",
  "mobile.clearSearch": "清空搜索",
  "mobile.budgetLeft": "预算剩余 {amount}",
  "mobile.budgetOver": "超支 {amount}",
  "mobile.scanReceipt": "拍发票",
  "mobile.batchReceiptShort": "拍票识别",
  "mobile.quickRecordHint": "记一笔收支...",
  "mobile.done": "完成",
  "mobile.notePlaceholder": "写点备注（可选）...",
  "mobile.sparkbarAria": "近 7 日支出趋势",

  // Toasts
  "toast.invalidInput": "请输入有效的摘要说明和正数金额",
  "toast.addedExpense": "已记入支出 {amount}",
  "toast.addedExpenseMonth": "已记入支出 {amount}（{month}）",
  "toast.addedIncome": "已记入收入 {amount}",
  "toast.addedIncomeMonth": "已记入收入 {amount}（{month}）",
  "toast.updated": "已保存账单修改",
  "toast.deleted": "已删除流水「{title}」",
  "toast.batchDeleted": "已批量删除 {count} 笔流水",
  "toast.batchUpdated": "已更新 {count} 笔流水状态",
  "toast.budgetUpdated": "月度预算已更新为 {amount}",
  "toast.categoryBudgetUpdated": "「{category}」预算已更新",
  "toast.bookCreated": "已创建账本「{name}」",
  "toast.bookDeleted": "已删除账本「{name}」",
  "toast.moduleToggled": "已{state}「{module}」模块",
  "toast.categoryAdded": "已添加分类「{name}」",
  "toast.categoryRemoved": "已移除分类「{name}」",
  "toast.csvExported": "已导出 {count} 笔流水为 CSV",
  "toast.csvImported": "已成功导入 {count} 笔流水至当前账本",
  "toast.csvEmpty": "未在 CSV 中解析到有效的流水记录",
  "toast.aiSynced": "已安全写入 {count} 笔流水至「{book}」（合计 {total}）",
  "toast.aiSyncedMonth": "已安全写入 {count} 笔流水至「{book}」（{month} · 合计 {total}）",

  // AI Tools & Context
  "status.pending": "待入账",
  "skill.name": "多账本记账与报销解析",
  "skill.description": "支持多账本收支查询、从笔记或文本提取费用安全写入、报销状态流转及预算进度分析。",
  "context.title": "记账本 · {book}",
  "context.snippet": "当前账本「{book}」（{month}）：本月支出 {expense}，收入 {income}，结余 {balance}{budgetPart}{reimbursePart}。",
  "tool.list.description": "查询本地记账本的账本列表、指定账本及月份的收支统计概览与流水明细。",
  "tool.list.param.bookId": "可选，指定账本 ID 或名称，默认当前活跃账本",
  "tool.list.param.month": "可选，月份 YYYY-MM，默认当前查看月份",
  "tool.list.param.category": "可选，按分类筛选",
  "tool.list.param.type": "可选，筛选支出或收入",
  "tool.list.param.reimburseStatus": "可选，按报销状态筛选（none/pending/submitted/reimbursed）",
  "tool.list.param.limit": "返回条数上限，默认 20",
  "tool.parse.description": "从给定的 Markdown 表格或自然语言文本中提取结构化费用明细（摘要、分类、日期、金额），默认仅提取待入账项。",
  "tool.parse.param.text": "包含费用明细的文本或 Markdown 表格",
  "tool.parse.param.onlyPending": "是否忽略已入账条目，默认 true",
  "tool.add.description": "将一笔或多笔结构化收支流水写入本地记账本，并触发 ledger:synced 事件同步源笔记状态。",
  "tool.add.param.bookId": "可选，目标账本 ID 或名称，默认写入当前活跃账本（无账本时自动创建差旅办公账本）",
  "tool.add.param.noteId": "可选，来源笔记 ID，用于同步更新该笔记中的费用入账状态",
  "tool.add.param.noteTitle": "可选，来源笔记标题，用于建立账单与笔记的溯源关联",
  "tool.add.param.items": "待写入的流水列表",
  "tool.add.param.title": "摘要说明",
  "tool.add.param.amount": "金额（正数）",
  "tool.add.param.category": "分类名称",
  "tool.add.param.type": "收支类型，默认 expense",
  "tool.add.param.date": "日期 YYYY-MM-DD",
  "tool.add.param.source": "来源标记，默认 AI 助手同步",
  "tool.add.param.reimburseStatus": "可选报销状态：none/pending/submitted/reimbursed",
  "tool.add.confirmTitle": "写入记账本流水",
  "tool.add.confirmSummary": "即将向「{book}」写入 {count} 笔流水，合计 {total}",
  "tool.add.untitled": "未命名流水",
  "tool.reimburse.description": "批量更新记账本中指定流水的报销状态（如提交审批或标记已打款核销）。",
  "tool.reimburse.param.ids": "要更新的流水 ID 数组",
  "tool.reimburse.param.status": "目标报销状态：none/pending/submitted/reimbursed",
  "tool.reimburse.confirmTitle": "更新报销状态",
  "tool.reimburse.confirmSummary": "即将把 {count} 笔流水的报销状态更新为「{status}」",
} as const;

export type LedgerMessageKey = keyof typeof ZH_MESSAGES;

const EN_MESSAGES: Record<LedgerMessageKey, string> = {
  "app.name": "Ledger",
  "sidebar.myBooks": "My Ledgers",
  "sidebar.newShort": "New",
  "sidebar.newBookBtn": "New Ledger Book",
  "sidebar.monthExpense": "Month {amount}",
  "sidebar.moduleCount": "{count} modules",
  "sidebar.collapse": "Collapse sidebar",
  "sidebar.expand": "Expand sidebar",

  "tab.overview": "Overview",
  "tab.transactions": "Transactions",
  "tab.analytics": "Analytics",
  "tab.budget": "Budgets",
  "tab.reimburse": "Reimburse",
  "tab.settings": "Book Settings",

  "module.overview.name": "Overview",
  "module.overview.desc": "Monthly cash flow metrics, daily rhythm, and category breakdown",
  "module.transactions.name": "Transactions",
  "module.transactions.desc": "One-line quick entry, receipt OCR, grouped feed, and detail drawer",
  "module.analytics.name": "Analytics",
  "module.analytics.desc": "Category drill-down, 6-month trend comparison, and top expenses",
  "module.budget.name": "Budgets",
  "module.budget.desc": "Monthly total and category envelopes with pace marker & forecast",
  "module.reimburse.name": "Reimbursements",
  "module.reimburse.desc": "3-stage Kanban (Pending -> Submitted -> Settled) + export claim note",
  "module.requiredBadge": "Core",
  "module.enabled": "Enabled",
  "module.disabled": "Disabled",

  "tpl.personal.name": "Personal Life",
  "tpl.personal.desc": "Clean & lightweight: Overview, Transactions, and Analytics only",
  "tpl.travel.name": "Travel & Office",
  "tpl.travel.desc": "Includes Budgets & Reimbursements with note sync and receipts",
  "tpl.org.name": "Team / Project",
  "tpl.org.desc": "Full suite with Budgets, Reimbursements, and Analytics",
  "tpl.event.name": "Event / Project",
  "tpl.event.desc": "Great for renovation, trips, or events: Overview + Feed + Budget",

  "empty.title": "Create your first ledger book",
  "empty.subtitle": "Keep personal, travel, or project finances neatly isolated with pluggable modules and custom categories.",
  "empty.startWithTemplate": "Pick a preset below to start immediately—modules can be toggled anytime",
  "empty.customBtn": "Custom Ledger",
  "empty.createNow": "Create Now",

  "action.addTransaction": "New Entry",
  "action.save": "Save",
  "action.saveChanges": "Save Changes",
  "action.saveBudget": "Save budget",
  "action.cancel": "Cancel",
  "action.adjust": "Edit",
  "action.delete": "Delete",
  "action.deleteTransaction": "Delete entry",
  "action.close": "Close",
  "action.saveTransaction": "Save Entry",
  "action.exportCsv": "Export CSV",
  "action.importCsv": "Import Bills",
  "action.importBill": "Import Excel / CSV",
  "action.batchReceipt": "Batch Scan Receipts",
  "action.aiSmartParse": "AI Parse",
  "action.aiParsing": "AI Parsing...",
  "action.backToCurrentMonth": "Today",
  "action.viewAll": "View all",
  "action.openNote": "Open note",
  "action.generateReimburseNote": "Create Claim Note",
  "action.addCategory": "Add category",

  "bookModal.title": "New Ledger Book",
  "bookModal.subtitle": "Choose a preset template and customize which modules are active",
  "bookModal.nameLabel": "Book Name",
  "bookModal.namePlaceholder": "e.g. Personal Life, 2027 Renovation, Travel...",
  "bookModal.currencyLabel": "Currency",
  "bookModal.iconColorLabel": "Icon & Color",
  "bookModal.stepTemplate": "1. Choose a preset (sets default modules & categories)",
  "bookModal.stepModules": "2. Toggle pluggable modules (editable anytime)",
  "bookModal.createBtn": "Create Book",

  "bookSettings.title": "Book Settings",
  "bookSettings.basicSection": "General",
  "bookSettings.modulesSection": "Pluggable Modules",
  "bookSettings.modulesHint": "Changes apply immediately to this book's tabs and entry form without affecting other books.",
  "bookSettings.categoriesSection": "Book Categories",
  "bookSettings.expenseCats": "Expense Categories",
  "bookSettings.incomeCats": "Income Categories",
  "bookSettings.newCatPlaceholder": "Type category name and press Enter...",
  "bookSettings.dangerSection": "Danger Zone",
  "bookSettings.deleteBookBtn": "Delete Book",
  "bookSettings.deleteBookDesc": "Permanently deletes this book and all {count} transactions inside it.",
  "bookSettings.deleteConfirmTitle": 'Delete ledger "{name}"?',
  "bookSettings.deleteConfirmDesc": "All {count} transactions in this book will be permanently deleted.",

  "kpi.monthlyExpense": "Monthly Expense",
  "kpi.monthlyIncome": "Monthly Income",
  "kpi.netBalance": "Net Balance",
  "kpi.budgetProgress": "Budget Usage",
  "kpi.expenseSummary": "{count} expenses · Avg {daily}/day",
  "kpi.incomeSummary": "{count} inflows · Savings {rate}%",
  "kpi.momDelta": "{delta} vs last mo",
  "kpi.budgetUnsetBadge": "Budget off",
  "kpi.enableBudgetHint": "Enable budget",
  "kpi.netBalanceDesc": "Income minus expense",
  "kpi.budgetLimit": "Limit {amount}",
  "kpi.budgetLimitPrefix": "Limit",
  "kpi.dailySafe": "{days}d left · Safe {amount}/day",
  "kpi.overBudgetBy": "Over by {amount}",

  "overview.rhythmTitle": "Daily Spending Rhythm",
  "overview.rhythmSubtitle": 'Daily outflow trend for "{book}"',
  "overview.rhythmPaceLine": "Daily pace {amount}",
  "overview.categoryTitle": "Category Breakdown",
  "overview.activeCategories": "{count} active",
  "overview.clickToDrill": "Click to filter feed",
  "overview.recentTitle": "Recent Entries",
  "overview.reimburseTitle": "Pending Reimbursements",
  "overview.pendingCountBadge": "{count} pending",
  "overview.goReimburseBoard": "Open Board",
  "overview.emptyMonth": "No expenses this month yet. Click New Entry or use Quick Entry.",

  "quick.placeholder": 'Quick entry, e.g. "Yesterday airport taxi 86" (Press Enter)',
  "quick.placeholderReimburse": 'Quick entry, e.g. "Yesterday HSR to Nanjing 443.5 reimburse" (Enter)',
  "quick.previewLabel": "Parsed:",
  "quick.missingAmount": "Amount needed",
  "quick.submit": "Add ↵",
  "quick.receiptBtn": "Scan Receipt",
  "quick.receiptDropHint": "Drop receipt image to parse with AI",
  "quick.ocrRunning": "Scanning receipt...",
  "quick.ocrNoAi": "No vision-capable AI model configured. Configure a multimodal provider in Settings → AI to scan receipts.",
  "quick.ocrSuccess": 'Extracted "{title}" ({amount}) — press Enter to save',
  "quick.ocrFailed": "Could not detect a valid amount from the receipt image.",
  "quick.aiMultiHint": "Multi-entry supported — press Enter or click AI Parse to split with LLM",
  "quick.useAiInstead": "Use AI Parse",
  "quick.crossMonthBadge": "Saves to {month}",
  "quick.aiPreviewTitle": "AI parsed {count} entries (total {total})",
  "quick.aiConfirmAll": "Save All ({count})",
  "quick.aiFailed": "AI could not extract valid amounts from the text.",

  "import.title": "Import Bills (WeChat Excel / Alipay CSV)",
  "import.subtitle": "Parses .xlsx and .csv locally with auto UTF-8/GBK encoding detection and skips neutral/refunded rows.",
  "import.pickBtn": "Choose Excel / CSV File",
  "import.dropHint": "Drop a WeChat .xlsx or Alipay .csv bill file here, or click to browse",
  "import.format.wechat": "WeChat Pay Bill",
  "import.format.alipay": "Alipay Bill",
  "import.format.generic": "Spreadsheet Bill",
  "import.summary": "{total} parsed · {selected} selected · {skipped} neutral/refunded skipped",
  "import.duplicateBadge": "Possible duplicate",
  "import.markPendingReimburse": "Mark imported expenses as Pending Reimbursement",
  "import.confirmBtn": "Import ({count} entries)",
  "import.selectAll": "Select All",
  "import.selectNonDup": "Non-duplicates Only",

  "receipt.title": "Batch Receipt Scanner (Multi-Image)",
  "receipt.subtitle": "Select or drop multiple invoices, receipts, or bill screenshots to recognize concurrently with multimodal AI.",
  "receipt.addImagesBtn": "Add Images (Multi-Select)",
  "receipt.dropZoneHint": "Drop multiple receipts / invoices / bill screenshots here or click to select",
  "receipt.status.queued": "Queued",
  "receipt.status.scanning": "Scanning...",
  "receipt.status.done": "{count} found",
  "receipt.status.error": "Failed",
  "receipt.retry": "Retry",
  "receipt.startScan": "Scan ({count})",
  "receipt.confirmAll": "Save All ({count} · {total})",
  "receipt.emptyResults": "Upload one or more receipt images — extracted entries will appear here for review and one-click batch save.",

  "tx.searchPlaceholder": "Search description, category, memo...",
  "tx.allTypes": "All Types",
  "tx.allCategories": "All Categories",
  "tx.allReimburse": "All Claims",
  "tx.onlyPendingReimburse": "Pending Claims",
  "tx.countHint": "{count} entries",
  "tx.empty": "No matching transactions",
  "tx.selectedSummary": "{count} selected · Net {amount}",
  "tx.batchMarkSubmitted": "Mark Submitted",
  "tx.batchMarkReimbursed": "Mark Settled",
  "tx.batchDelete": "Delete Selected",
  "tx.dayExpense": "Out {amount}",
  "tx.dayIncome": "In +{amount}",
  "tx.hasReceipt": "Receipt attached",
  "tx.type.expense": "Expense",
  "tx.type.income": "Income",

  "reimburse.none": "None",
  "reimburse.pending": "Pending",
  "reimburse.submitted": "Submitted",
  "reimburse.reimbursed": "Settled",

  "drawer.title": "Entry Details",
  "drawer.amountLabel": "Amount (supports +/- math like 128+35)",
  "drawer.titleLabel": "Description",
  "drawer.categoryLabel": "Category",
  "drawer.dateLabel": "Date",
  "drawer.reimburseLabel": "Reimbursement Status",
  "drawer.memoLabel": "Memo",
  "drawer.memoPlaceholder": "Add notes or context...",
  "drawer.noteRefLabel": "Linked Note",
  "drawer.receiptLabel": "Receipt Attachment",
  "drawer.receiptUpload": "Click or drop receipt image (stored locally)",
  "drawer.receiptRemove": "Remove receipt",
  "drawer.sourceLabel": "Source",
  "drawer.deleteConfirmTitle": "Delete this entry?",
  "drawer.deleteConfirmDesc": 'Permanently delete "{title}" ({amount})?',

  "analytics.trendTitle": "6-Month Cash Flow Trend",
  "analytics.trendSubtitle": "Compare monthly inflows and outflows over time",
  "analytics.categoryRankTitle": "Spending by Category",
  "analytics.topExpensesTitle": "Top 5 Expenses This Month",
  "analytics.avgDaily": "Daily Avg",
  "analytics.savingsRate": "Savings Rate",
  "analytics.maxSingle": "Largest Expense",
  "analytics.noData": "No expense data to analyze for this month",

  "budget.masterTitle": "Monthly Budget Pace & Forecast",
  "budget.projectedSurplus": "At current pace, projected month-end surplus +{amount}",
  "budget.projectedOver": "At current pace, projected month-end overrun {amount}",
  "budget.todayMarker": "Today ({pct}% elapsed)",
  "budget.editTotal": "Edit Total",
  "budget.categoryEnvelopes": "Category Envelopes",
  "budget.categoryHint": "Click any category limit to set an individual monthly budget.",
  "budget.noLimit": "No limit",
  "budget.setLimit": "Set limit",
  "budget.remaining": "{amount} left",
  "budget.over": "Over {amount}",

  "reimburseView.title": "Reimbursement Pipeline",
  "reimburseView.subtitle": "Track expenses from submission to payout and export claim tables directly to Notes.",
  "reimburseView.colPending": "Pending",
  "reimburseView.colSubmitted": "In Review",
  "reimburseView.colReimbursed": "Settled",
  "reimburseView.actionSubmit": "Submit",
  "reimburseView.actionSettle": "Mark Settled",
  "reimburseView.actionRevert": "Move Back",
  "reimburseView.emptyCol": "No items",
  "reimburseView.settledTag": "Settled",
  "reimburseView.noteGenerated": 'Created "{title}" in Notes',
  "reimburseView.noPendingToExport": "No pending or submitted items to export",

  "modal.addTitle": "New Transaction",
  "modal.titlePlaceholderIncome": "Description (e.g. Salary / Project Grant)",
  "modal.titlePlaceholderExpense": "Description (e.g. High-speed rail / Team lunch)",
  "modal.amountPlaceholder": "Amount (supports 120+35)",

  "mobile.switchBook": "Switch Book",
  "mobile.aiAssistant": "Open AI Assistant",
  "mobile.prevMonth": "Previous month",
  "mobile.nextMonth": "Next month",
  "mobile.clearSearch": "Clear search",
  "mobile.budgetLeft": "Left {amount}",
  "mobile.budgetOver": "Over {amount}",
  "mobile.scanReceipt": "Scan",
  "mobile.batchReceiptShort": "Scan",
  "mobile.quickRecordHint": "Quick record entry...",
  "mobile.done": "Done",
  "mobile.notePlaceholder": "Add a note (optional)...",
  "mobile.sparkbarAria": "7-day expense trend",

  "toast.invalidInput": "Please enter a valid description and positive amount",
  "toast.addedExpense": "Recorded expense {amount}",
  "toast.addedExpenseMonth": "Recorded expense {amount} ({month})",
  "toast.addedIncome": "Recorded income {amount}",
  "toast.addedIncomeMonth": "Recorded income {amount} ({month})",
  "toast.updated": "Transaction updated",
  "toast.deleted": 'Deleted "{title}"',
  "toast.batchDeleted": "Deleted {count} entries",
  "toast.batchUpdated": "Updated {count} entries",
  "toast.budgetUpdated": "Monthly budget updated to {amount}",
  "toast.categoryBudgetUpdated": 'Updated budget for "{category}"',
  "toast.bookCreated": 'Created ledger "{name}"',
  "toast.bookDeleted": 'Deleted ledger "{name}"',
  "toast.moduleToggled": '{state} "{module}" module',
  "toast.categoryAdded": 'Added category "{name}"',
  "toast.categoryRemoved": 'Removed category "{name}"',
  "toast.csvExported": "Exported {count} entries to CSV",
  "toast.csvImported": "Imported {count} entries into current book",
  "toast.csvEmpty": "No valid transactions found in CSV",
  "toast.aiSynced": 'Saved {count} entries to "{book}" (total {total})',
  "toast.aiSyncedMonth": 'Saved {count} entries to "{book}" ({month} · total {total})',

  "status.pending": "Pending",
  "skill.name": "Multi-Ledger & Expense Extraction",
  "skill.description": "Query multi-book transactions, extract expenses from notes with safe confirmation, track reimbursements, and analyze budgets.",
  "context.title": "Ledger · {book}",
  "context.snippet": 'Book "{book}" ({month}): expense {expense}, income {income}, net {balance}{budgetPart}{reimbursePart}.',
  "tool.list.description": "Query ledger books, monthly summary statistics, and filtered transaction entries.",
  "tool.list.param.bookId": "Optional book ID or name (defaults to active book)",
  "tool.list.param.month": "Optional month YYYY-MM (defaults to active month)",
  "tool.list.param.category": "Optional category filter",
  "tool.list.param.type": "Optional filter by expense or income",
  "tool.list.param.reimburseStatus": "Optional reimbursement status filter",
  "tool.list.param.limit": "Maximum entries to return (default 20)",
  "tool.parse.description": "Extract structured expense items from a Markdown table or text, filtering pending items by default.",
  "tool.parse.param.text": "Text or Markdown table containing expenses",
  "tool.parse.param.onlyPending": "Ignore already recorded entries (default true)",
  "tool.add.description": "Write structured transactions to a ledger book and emit ledger:synced to update source note status.",
  "tool.add.param.bookId": "Optional target book ID or name (defaults to active book)",
  "tool.add.param.noteId": "Optional source note ID for status sync",
  "tool.add.param.noteTitle": "Optional source note title for cross-linking",
  "tool.add.param.items": "List of transactions to write",
  "tool.add.param.title": "Transaction description",
  "tool.add.param.amount": "Amount (positive number)",
  "tool.add.param.category": "Category name",
  "tool.add.param.type": "Transaction type (default expense)",
  "tool.add.param.date": "Date YYYY-MM-DD",
  "tool.add.param.source": "Source label (default AI Assistant Sync)",
  "tool.add.param.reimburseStatus": "Optional reimbursement status",
  "tool.add.confirmTitle": "Write Ledger Transactions",
  "tool.add.confirmSummary": 'Write {count} entries to "{book}" (total {total})',
  "tool.add.untitled": "Untitled Entry",
  "tool.reimburse.description": "Batch update reimbursement status for specified transactions.",
  "tool.reimburse.param.ids": "Array of transaction IDs",
  "tool.reimburse.param.status": "Target status: none/pending/submitted/reimbursed",
  "tool.reimburse.confirmTitle": "Update Reimbursement Status",
  "tool.reimburse.confirmSummary": 'Update {count} entries to "{status}"',
};

const MESSAGES: Record<LocaleCode, Record<LedgerMessageKey, string>> = {
  "zh-CN": ZH_MESSAGES,
  "en-US": EN_MESSAGES,
};

const CATEGORY_LABELS: Record<string, Record<LocaleCode, string>> = {
  餐饮美食: { "zh-CN": "餐饮美食", "en-US": "Food & Dining" },
  日常购物: { "zh-CN": "日常购物", "en-US": "Shopping" },
  交通出行: { "zh-CN": "交通出行", "en-US": "Transit" },
  居家水电: { "zh-CN": "居家水电", "en-US": "Home & Utilities" },
  休闲娱乐: { "zh-CN": "休闲娱乐", "en-US": "Leisure" },
  医疗健康: { "zh-CN": "医疗健康", "en-US": "Health" },
  差旅交通: { "zh-CN": "差旅交通", "en-US": "Travel & Transit" },
  酒店住宿: { "zh-CN": "酒店住宿", "en-US": "Lodging" },
  商务餐饮: { "zh-CN": "商务餐饮", "en-US": "Business Dining" },
  行政办公: { "zh-CN": "行政办公", "en-US": "Office & Admin" },
  研发算力: { "zh-CN": "研发算力", "en-US": "R&D Compute" },
  项目采购: { "zh-CN": "项目采购", "en-US": "Procurement" },
  外部服务: { "zh-CN": "外部服务", "en-US": "External Services" },
  核心大项: { "zh-CN": "核心大项", "en-US": "Major Items" },
  材料采购: { "zh-CN": "材料采购", "en-US": "Materials" },
  人工服务: { "zh-CN": "人工服务", "en-US": "Labor & Services" },
  交通住宿: { "zh-CN": "交通住宿", "en-US": "Travel & Stay" },
  杂项支出: { "zh-CN": "杂项支出", "en-US": "Misc" },
  其他支出: { "zh-CN": "其他支出", "en-US": "Other Expense" },
  工资薪酬: { "zh-CN": "工资薪酬", "en-US": "Salary" },
  兼职副业: { "zh-CN": "兼职副业", "en-US": "Side Income" },
  理财收益: { "zh-CN": "理财收益", "en-US": "Investment" },
  预算拨入: { "zh-CN": "预算拨入", "en-US": "Budget Allocation" },
  报销打款: { "zh-CN": "报销打款", "en-US": "Reimbursement" },
  项目回款: { "zh-CN": "项目回款", "en-US": "Project Revenue" },
  专项拨款: { "zh-CN": "专项拨款", "en-US": "Special Grant" },
  专项资金: { "zh-CN": "专项资金", "en-US": "Event Fund" },
  成员分摊: { "zh-CN": "成员分摊", "en-US": "Split Contribution" },
  其他收入: { "zh-CN": "其他收入", "en-US": "Other Income" },
};

const CATEGORY_ALIAS_TO_CANONICAL = new Map<string, string>();
for (const [canonical, labels] of Object.entries(CATEGORY_LABELS)) {
  CATEGORY_ALIAS_TO_CANONICAL.set(canonical.toLowerCase(), canonical);
  CATEGORY_ALIAS_TO_CANONICAL.set(labels["zh-CN"].toLowerCase(), canonical);
  CATEGORY_ALIAS_TO_CANONICAL.set(labels["en-US"].toLowerCase(), canonical);
}

const SOURCE_LABELS: Record<string, Record<LocaleCode, string>> = {
  手动录入: { "zh-CN": "手动录入", "en-US": "Manual" },
  智能快记: { "zh-CN": "智能快记", "en-US": "Quick Entry" },
  票据识别: { "zh-CN": "票据识别", "en-US": "Receipt AI" },
  "CSV 导入": { "zh-CN": "CSV 导入", "en-US": "CSV Import" },
  财务系统: { "zh-CN": "财务系统", "en-US": "Finance System" },
  "AI 助手同步": { "zh-CN": "AI 助手同步", "en-US": "AI Assistant Sync" },
  "Pi Agent 同步": { "zh-CN": "AI 助手同步", "en-US": "AI Assistant Sync" },
  "AI 同步": { "zh-CN": "AI 同步", "en-US": "AI Sync" },
  移动端快记: { "zh-CN": "移动端快记", "en-US": "Mobile Quick" },
};

const SOURCE_ALIAS_TO_CANONICAL = new Map<string, string>();
for (const [canonical, labels] of Object.entries(SOURCE_LABELS)) {
  SOURCE_ALIAS_TO_CANONICAL.set(canonical.toLowerCase(), canonical);
  SOURCE_ALIAS_TO_CANONICAL.set(labels["zh-CN"].toLowerCase(), canonical);
  SOURCE_ALIAS_TO_CANONICAL.set(labels["en-US"].toLowerCase(), canonical);
}

let currentLocale: LocaleCode = "zh-CN";
const listeners = new Set<() => void>();

export function getLedgerLocale(): LocaleCode {
  return currentLocale;
}

export function setLedgerLocale(locale: LocaleCode): void {
  const normalized: LocaleCode = locale === "en-US" ? "en-US" : "zh-CN";
  if (normalized === currentLocale) return;
  currentLocale = normalized;
  for (const listener of listeners) {
    listener();
  }
}

function subscribeLedgerLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function lt(
  key: LedgerMessageKey,
  vars?: LedgerMessageVars,
  locale: LocaleCode = currentLocale
): string {
  const template: string = MESSAGES[locale]?.[key] ?? MESSAGES["zh-CN"][key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value !== undefined ? String(value) : match;
  });
}

export function normalizeCategoryKey(category: string): string {
  const trimmed = category.trim();
  if (!trimmed) return "";
  return CATEGORY_ALIAS_TO_CANONICAL.get(trimmed.toLowerCase()) ?? trimmed;
}

export function getCategoryLabel(
  category: string,
  locale: LocaleCode = currentLocale
): string {
  const canonical = normalizeCategoryKey(category);
  const entry = CATEGORY_LABELS[canonical];
  if (entry) return entry[locale];
  return category;
}

export function normalizeSourceKey(source: string): string {
  const trimmed = source.trim();
  if (!trimmed) return "";
  return SOURCE_ALIAS_TO_CANONICAL.get(trimmed.toLowerCase()) ?? trimmed;
}

export function getSourceLabel(
  source: string,
  locale: LocaleCode = currentLocale
): string {
  const canonical = normalizeSourceKey(source);
  const entry = SOURCE_LABELS[canonical];
  if (entry) return entry[locale];
  return source;
}

export function getReimburseLabel(
  status: ReimburseStatus,
  locale: LocaleCode = currentLocale
): string {
  const key = `reimburse.${status}` as LedgerMessageKey;
  return lt(key, undefined, locale);
}

const MONTHS_EN = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

export function formatMonthLabel(monthKey: string, locale: LocaleCode = currentLocale): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const y = Number(match[1]);
  const m = Number(match[2]);
  if (locale === "en-US") {
    return `${MONTHS_EN[m - 1] ?? m} ${y}`;
  }
  return `${y}年${m}月`;
}

export function formatMoney(
  value: number,
  currency: CurrencyCode = "CNY",
  locale: LocaleCode = currentLocale,
  decimals = 2
): string {
  const sym = getCurrencySymbol(currency);
  const formatted = Math.abs(value).toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${sym}${formatted}`;
}

export function useLedgerI18n(ctx?: HostContext) {
  useEffect(() => {
    if (!ctx) return;
    const initial = ctx.ui.getLocale?.();
    if (initial) {
      setLedgerLocale(initial);
    }
    const disp = ctx.ui.onLocaleChange?.((next) => {
      setLedgerLocale(next);
    });
    return () => disp?.dispose();
  }, [ctx]);

  const locale = useSyncExternalStore(
    subscribeLedgerLocale,
    getLedgerLocale,
    getLedgerLocale
  );

  const t = (key: LedgerMessageKey, vars?: LedgerMessageVars) =>
    lt(key, vars, locale);

  return {
    locale,
    t,
    categoryLabel: (category: string) => getCategoryLabel(category, locale),
    sourceLabel: (source: string) => getSourceLabel(source, locale),
    reimburseLabel: (status: ReimburseStatus) => getReimburseLabel(status, locale),
    formatMonth: (monthKey: string) => formatMonthLabel(monthKey, locale),
    formatMoney: (value: number, currency?: CurrencyCode, decimals = 2) =>
      formatMoney(value, currency, locale, decimals),
    formatAmount: (value: number) =>
      value.toLocaleString(locale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    formatInteger: (value: number) => Math.round(value).toLocaleString(locale),
  };
}
