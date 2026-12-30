import { useCallback, useEffect, useState } from "react";
import type { Disposable, HostContext, LocaleCode } from "@uoffice/plugin-sdk";
import type { OfficialDocKind } from "./types";

const ZH_CN_MESSAGES = {
  // Brand & Document Kinds
  "app.title": "公文写作助手",
  "app.subtitle": "遵循 GB/T 9704-2012 党政机关公文格式，本地优先起草、校对与导出",
  "docKind.notice": "通知",
  "docKind.bulletin": "通报",
  "docKind.request": "请示",
  "docKind.report": "报告",
  "docKind.reply": "批复",
  "docKind.decision": "决定",
  "docKind.opinion": "意见",
  "docKind.letter": "函",
  "docKind.minutes": "纪要",
  "docKind.plan": "工作方案",
  "docKind.summary": "工作总结",
  "docKind.research": "调研报告",
  "docKind.brief": "简报",
  "docKind.speech": "讲话稿",
  "docKind.general": "通用材料",
  "docKind.groupStatutory": "法定公文",
  "docKind.groupPractical": "事务文书",

  // Home
  "home.title": "公文写作助手",
  "home.subtitle": "本地完成起草、规范校对与红头排版，仅在主动调用 AI 时发送所选内容。",
  "home.modeDraft": "起草",
  "home.modeProofread": "校对",
  "home.modeEdit": "直接编辑",
  "home.draftDesc": "输入要点或背景，按标准文种快速生成公文初稿",
  "home.proofreadDesc": "导入或粘贴已有文稿，逐项核查字号、用词、标点与金额",
  "home.editDesc": "新建空白公文稿件，随时切换红头版式与校对面板",
  "home.importDoc": "导入文稿",
  "home.fromNote": "从笔记起草",
  "home.tryExample": "试用示例",
  "home.recentTitle": "最近稿件",
  "home.recentCount": "{count} 篇",
  "home.emptyTitle": "暂无公文稿件",
  "home.emptyDesc": "可以从空白稿件开始，导入 .docx / .txt / .md 文件，或试用一份包含典型问题的 GB/T 9704 示例。",
  "home.newBlank": "新建空白稿件",
  "home.untitled": "未命名公文",
  "home.copySuffix": "（副本）",
  "home.charCount": "{count} 字",
  "home.redHeaderBadge": "红头",
  "home.openDraft": "打开稿件",
  "home.duplicateDraft": "复制副本",
  "home.deleteDraft": "删除稿件",
  "home.deleteConfirmTitle": "删除公文稿件",
  "home.deleteConfirmDesc": "确定删除「{title}」吗？此操作无法撤销。",
  "home.privacyNotice": "所有稿件默认仅保存在本地设备；仅在你点击 AI 写作或 AI 深度校对时，才会向已配置的模型发送对应正文片段。",
  "home.privacyAck": "知道了",
  "home.startButton": "开始",
  "home.kindLabel": "文种",
  "home.promptDraftPlaceholder": "描述发文背景、核心事项、对象与期限……",
  "home.promptProofreadPlaceholder": "粘贴待校对的公文正文，或直接点击下方「导入文稿」……",
  "home.notePickerTitle": "从本地笔记起草",
  "home.notePickerEmpty": "暂无可用笔记",
  "home.notePickerLoading": "正在读取笔记……",
  "home.notePickerSearch": "搜索笔记标题或内容",

  // Toolbar
  "toolbar.backHome": "返回首页",
  "toolbar.drafts": "稿件",
  "toolbar.draftsTitle": "切换或管理稿件",
  "toolbar.newDraft": "新建稿件",
  "toolbar.saved": "已保存",
  "toolbar.saving": "保存中…",
  "toolbar.saveError": "保存失败",
  "toolbar.redHeader": "红头版式",
  "toolbar.redHeaderOn": "已开启红头",
  "toolbar.redHeaderOff": "普通版式",
  "toolbar.undo": "撤销",
  "toolbar.redo": "重做",
  "toolbar.exportDocx": "导出 Word",
  "toolbar.exporting": "导出中…",
  "toolbar.collapsePanel": "收起面板",
  "toolbar.expandPanel": "展开面板",
  "toolbar.importDoc": "导入文稿",
  "toolbar.proofreadTab": "校对",
  "toolbar.aiTab": "AI 写作",
  "toolbar.moreActions": "更多操作",
  "toolbar.duplicate": "创建副本",
  "toolbar.delete": "删除当前稿件",
  "toolbar.charCount": "{count} 字",

  // Fields & Editor
  "field.kind": "文种",
  "field.header": "发文机关标志",
  "field.docNo": "发文字号",
  "field.title": "公文标题",
  "field.recipient": "主送机关",
  "field.body": "正文",
  "field.signer": "发文机关署名",
  "field.date": "成文日期",
  "field.headerPlaceholder": "如：万能办公软件研究院文件",
  "field.docNoPlaceholder": "如：万办通〔2026〕18号",
  "field.titlePlaceholder": "请输入公文标题",
  "field.recipientPlaceholder": "如：各有关单位：",
  "field.signerPlaceholder": "请输入发文机关署名",
  "field.datePlaceholder": "如：2026年12月22日",
  "editor.titlePlaceholder": "输入公文标题……",
  "editor.bodyPlaceholder": "在此输入或粘贴公文正文……",
  "editor.redHeaderSection": "版头信息",
  "editor.footerSection": "落款信息",
  "editor.toggleMeta": "版式要素",
  "editor.highlightToggle": "问题高亮",
  "editor.selectionCount": "已选中 {count} 字",
  "editor.moreRedHeaderFields": "展开版记与附注要素",
  "editor.lessRedHeaderFields": "收起版记与附注要素",

  // Format & Typography Preferences
  "format.oneClick": "一键排版",
  "format.prefsTitle": "排版样式选项",
  "format.fontProfile": "字体配置",
  "format.fontGb2312": "公文国标",
  "format.fontStandard": "系统标准",
  "format.h2Style": "二级标题",
  "format.h2Kaiti": "楷体",
  "format.h2KaitiBold": "楷体加粗",
  "format.h2FangsongBold": "仿宋加粗",
  "format.h2Fangsong": "仿宋",
  "format.h3Style": "三级标题",
  "format.h3Bold": "仿宋加粗",
  "format.h3Regular": "仿宋常规",
  "format.redStar": "红色分隔星",
  "format.redStarOn": "显示 ★",
  "format.redStarOff": "纯红线",
  "format.bannerEditHint": "双击正文或点此编辑",
  "format.bannerExitPreview": "返回编辑",
  "format.fontDetected": "已匹配公文字体",
  "format.fontFallback": "使用系统替代字体",

  // Proofread Panel
  "proofread.panelTitle": "校对与规范检查",
  "proofread.localCheck": "本地检查",
  "proofread.aiCheck": "AI 深度校对",
  "proofread.aiChecking": "AI 校对中…",
  "proofread.aiCheckDesc": "结合语义与公文行文规范排查隐性问题",
  "proofread.filterAll": "全部",
  "proofread.filterError": "错误",
  "proofread.filterWarning": "建议",
  "proofread.filterInfo": "提示",
  "proofread.filterLocal": "本地",
  "proofread.filterAi": "AI",
  "proofread.sourceLocal": "本地",
  "proofread.sourceAi": "AI",
  "proofread.severityError": "错误",
  "proofread.severityWarning": "建议",
  "proofread.severityInfo": "提示",
  "proofread.categoryFormat": "版式",
  "proofread.categoryWording": "用词",
  "proofread.categoryPunctuation": "标点",
  "proofread.categoryStructure": "结构",
  "proofread.categoryFinance": "金额",
  "proofread.categoryPolicy": "合规",
  "proofread.categoryAiTone": "AI 味",
  "proofread.categoryDefensive": "防御腔",
  "proofread.categoryJianfu": "减负",
  "proofread.categoryUnitTerm": "词表",
  "proofread.tabHard": "硬错",
  "proofread.tabStyle": "文风",
  "proofread.tabCompliance": "合规",
  "proofread.checklistTab": "发文清单",
  "ai.actionDeai": "去 AI 味",
  "ai.actionDirect": "去防御腔",
  "ai.factGuardTitle": "数字或事实变动提醒",
  "ai.factGuardRestored": "已还原原稿数字",
  "ai.factGuardRestoreBtn": "还原原稿数字",
  "ai.glossaryTitle": "常用规范用语",
  "unitProfile.title": "单位档案",
  "unitProfile.tabHeader": "默认版头",
  "unitProfile.tabBanned": "禁用词表",
  "unitProfile.tabPrefs": "写作偏好",
  "unitProfile.applyDefault": "套用单位默认红头",
  "unitProfile.saved": "单位档案已保存",
  "security.title": "发送前安全核查",
  "security.secretBlocked": "已阻止发送：正文或页眉包含疑似涉密标识",
  "security.privacyFound": "检测到个人敏感信息",
  "security.redactAndContinue": "脱敏后继续",
  "security.proceedOffline": "确认使用本机模型或非涉密，继续发送",
  "security.cancel": "返回编辑",
  "export.menuLabel": "导出",
  "export.standardDocx": "导出标准公文 .docx",
  "export.copyOa": "复制纯净 OA 文本",
  "export.printPdf": "打印 / 导出 PDF",
  "toast.copiedOa": "已复制纯净公文文本，可直接粘贴至 OA",
  "home.searchPlaceholder": "搜索文稿",
  "home.filterAllKinds": "全部文种",
  "home.pinDraft": "置顶文稿",
  "home.unpinDraft": "取消置顶",
  "home.outlineFirst": "先拟提纲",
  "home.generateOutline": "生成提纲",
  "home.expandOutline": "按此提纲展开成稿",
  "editor.outline": "大纲",
  "editor.references": "参考",
  "editor.find": "查找",
  "editor.headerSettings": "版头设置",
  "proofread.apply": "采纳",
  "proofread.locate": "定位",
  "proofread.ignore": "忽略",
  "proofread.restoreIgnored": "恢复已忽略 ({count})",
  "proofread.ignoredCount": "已忽略 {count} 项",
  "proofread.recheck": "重新检查",
  "proofread.empty": "未发现明显规范问题，格式整洁。",
  "proofread.emptyFiltered": "当前筛选条件下暂无问题。",
  "proofread.issueCount": "{count} 项待核查",
  "proofread.noSuggestion": "人工核实项",
  "proofread.replacePreview": "建议改为",
  "proofread.advisoryOnly": "需结合实际确认",
  "proofread.formatCtaTitle": "版式尚未按国标排版",
  "proofread.formatCtaDesc": "一键规范字号、行距、标题层级与落款缩进",
  "proofread.formatCtaBtn": "一键排版",

  // AI Writing Panel
  "ai.panelTitle": "AI 写作",
  "ai.scopeSelection": "选中文字",
  "ai.scopeFull": "全部正文",
  "ai.scopeHintSelection": "仅改写编辑器当前选中的 {count} 字片段",
  "ai.scopeHintFull": "作用于当前稿件全部正文（{count} 字）",
  "ai.actionPolish": "润色",
  "ai.actionRevise": "改写",
  "ai.actionExpand": "扩写",
  "ai.actionShorten": "精简",
  "ai.actionContinue": "续写",
  "ai.actionPolishDesc": "提升公文庄重感、准确性与行文流畅度",
  "ai.actionReviseDesc": "按你的具体要求定向调整表达与结构",
  "ai.actionExpandDesc": "补充背景依据、工作举措或落实要求",
  "ai.actionShortenDesc": "保留核心要点，删减冗余表述",
  "ai.actionContinueDesc": "衔接上下文自然续写后续段落或结语",
  "ai.instructionPlaceholder": "补充要求（可选），例如：语气更正式、突出截止日期……",
  "ai.runAction": "开始生成",
  "ai.generating": "流式生成中…",
  "ai.stop": "停止",
  "ai.stopped": "已停止生成",
  "ai.accept": "采纳",
  "ai.discard": "放弃",
  "ai.replaceSelection": "替换选中内容",
  "ai.replaceAll": "替换全文",
  "ai.insertAfter": "插入文末",
  "ai.openCopilot": "转到 AI 副驾",
  "ai.previewTitle": "生成预览",
  "ai.emptyResult": "模型未返回有效文本，请重试。",
  "ai.unavailable": "当前宿主未启用内联 AI 能力，可点击「转到 AI 副驾」继续。",
  "ai.failed": "AI 生成失败：{message}",
  "ai.polishPrompt": "请依据 GB/T 9704-2012 公文写作规范，读取并润色当前{type}《{title}》，检查发文字号、金额大写、标点与结语规范。",
  "ai.draftPrompt": "请按{type}体裁与 GB/T 9704-2012 规范起草一份公文，要求如下：{prompt}",
  "ai.proofreadPrompt": "请按 GB/T 9704-2012 逐段校对当前{type}《{title}》，指出格式、用词、标点、金额大写及行文合规问题并给出修订建议。",

  // AI Tool Confirmation Cards (Required Keys)
  "ai.actionTitle": "应用公文修订",
  "ai.actionSummary": "即将更新{type}《{title}》的内容与版式要素",
  "ai.itemUpdateTitle": "更新公文标题",
  "ai.itemUpdateDocNo": "更新发文字号",
  "ai.itemUpdateText": "更新正文内容",
  "ai.itemUpdateMeta": "更新版式要素",
  "ai.itemUpdateAnnotations": "更新校对问题",
  "ai.createTitle": "新建公文稿件",
  "ai.createSummary": "即将创建{type}《{title}》并设为当前编辑稿件",
  "ai.itemCountChars": "{count} 字",
  "ai.itemCountOne": "1 项",
  "ai.itemCount": "{count} 项",
  "ai.itemFallbackRevision": "公文内容修订",

  // Export & Import
  "export.defaultFilename": "标准公文",
  "import.defaultTitle": "导入稿件",
  "import.untitled": "未命名导入稿件",
  "import.unsupportedType": "暂不支持导入 .{ext} 文件，请选择 .docx、.txt 或 .md",
  "import.emptyFile": "文件内容为空，未导入任何正文",
  "import.corruptedDocx": "无法解析 .docx 文件（缺少 word/document.xml 或文件已损坏）",
  "import.readFailed": "读取文件失败：{message}",
  "import.success": "已导入《{title}》",
  "import.cancelled": "已取消导入",

  // Toasts
  "toast.saved": "稿件已保存",
  "toast.created": "已新建稿件《{title}》",
  "toast.duplicated": "已创建副本《{title}》",
  "toast.deleted": "已删除稿件",
  "toast.issueApplied": "已采纳修订建议",
  "toast.issueNotFound": "未找到对应原文片段（可能已手动修改）",
  "toast.issueIgnored": "已忽略该条提示",
  "toast.ignoredCleared": "已恢复全部被忽略的问题",
  "toast.proofreadPassed": "本地检查完成，未发现明显规范问题",
  "toast.proofreadFoundOne": "本地检查完成，发现 1 项待核查问题",
  "toast.proofreadFound": "本地检查完成，发现 {count} 项待核查问题",
  "toast.proofreadRechecked": "已重新执行本地检查",
  "toast.aiCheckDone": "AI 深度校对完成，发现 {count} 项建议",
  "toast.aiCheckPassed": "AI 深度校对完成，未发现额外问题",
  "toast.aiCheckFailed": "AI 深度校对失败：{message}",
  "toast.aiRevisionApplied": "已应用 AI 修订至《{title}》",
  "toast.aiDraftCreated": "已通过 AI 创建《{title}》",
  "toast.aiAccepted": "已采纳 AI 生成内容",
  "toast.aiDiscarded": "已放弃此次 AI 生成内容",
  "toast.aiCopilotOpened": "已转到右侧 AI 副驾",
  "toast.exportSaved": "已导出标准公文：{name}",
  "toast.exportDownloaded": "已生成并下载标准公文：{name}",
  "toast.exportFailed": "导出 Word 失败：{message}",
  "toast.exportFilenameInvalid": "文件名包含非法字符或为空，已改用默认文件名",
  "toast.importSuccess": "已导入《{title}》",
  "toast.importFailed": "导入文稿失败：{message}",
  "toast.undone": "已撤销上一步修改",
  "toast.redone": "已重做修改",
  "toast.saveError": "本地保存失败：{message}",
  "toast.noActiveDraft": "请先打开或新建一篇公文稿件",
  "toast.noteDrafted": "已从笔记创建公文稿件《{title}》",
  "toast.noteLoadFailed": "读取笔记失败：{message}",
  "toast.exampleLoaded": "已加载 GB/T 9704 校对示例",

  // Errors
  "error.unknown": "未知错误",
  "error.loadFailed": "读取本地稿件库失败：{message}",
  "error.saveFailed": "保存稿件失败：{message}",
  "error.draftNotFound": "未找到目标稿件或稿件数据已损坏",
  "error.invalidDocx": "无效的 Word 文档格式",
  "error.emptyContent": "正文内容为空",
} as const;

export type OfficialDocI18nKey = keyof typeof ZH_CN_MESSAGES;

const EN_US_MESSAGES: Record<OfficialDocI18nKey, string> = {
  // Brand & Document Kinds
  "app.title": "Official Doc Assistant",
  "app.subtitle": "Draft, proofread, and export GB/T 9704-2012 documents locally.",
  "docKind.notice": "Notice",
  "docKind.bulletin": "Bulletin",
  "docKind.request": "Request",
  "docKind.report": "Report",
  "docKind.reply": "Reply",
  "docKind.decision": "Decision",
  "docKind.opinion": "Opinion",
  "docKind.letter": "Letter",
  "docKind.minutes": "Minutes",
  "docKind.plan": "Action Plan",
  "docKind.summary": "Summary",
  "docKind.research": "Research Report",
  "docKind.brief": "Briefing",
  "docKind.speech": "Speech",
  "docKind.general": "General",
  "docKind.groupStatutory": "Statutory",
  "docKind.groupPractical": "Practical",

  // Home
  "home.title": "Official Doc Assistant",
  "home.subtitle": "Draft, check standards, and format red-header docs locally. Content is sent to AI only when you invoke it.",
  "home.modeDraft": "Draft",
  "home.modeProofread": "Proofread",
  "home.modeEdit": "Direct Edit",
  "home.draftDesc": "Enter key points to generate a structured first draft by document type.",
  "home.proofreadDesc": "Import or paste an existing draft to check numbers, wording, punctuation, and amounts.",
  "home.editDesc": "Open a blank document with toggleable red-header layout and proofread panel.",
  "home.importDoc": "Import Document",
  "home.fromNote": "Draft from Note",
  "home.tryExample": "Try Example",
  "home.recentTitle": "Recent Drafts",
  "home.recentCount": "{count} drafts",
  "home.emptyTitle": "No drafts yet",
  "home.emptyDesc": "Start from a blank draft, import a .docx / .txt / .md file, or open a GB/T 9704 sample with typical issues.",
  "home.newBlank": "New Blank Draft",
  "home.untitled": "Untitled Document",
  "home.copySuffix": " (Copy)",
  "home.charCount": "{count} chars",
  "home.redHeaderBadge": "Red-Header",
  "home.openDraft": "Open Draft",
  "home.duplicateDraft": "Duplicate",
  "home.deleteDraft": "Delete Draft",
  "home.deleteConfirmTitle": "Delete Draft",
  "home.deleteConfirmDesc": "Delete \"{title}\"? This action cannot be undone.",
  "home.privacyNotice": "All drafts stay on this device by default. Selected text is sent to your configured model only when you run AI Writing or AI Deep Proofread.",
  "home.privacyAck": "Got it",
  "home.startButton": "Start",
  "home.kindLabel": "Type",
  "home.promptDraftPlaceholder": "Describe the background, key items, recipients, and deadlines…",
  "home.promptProofreadPlaceholder": "Paste text to proofread, or click \"Import Document\" below…",
  "home.notePickerTitle": "Draft from Local Note",
  "home.notePickerEmpty": "No notes available",
  "home.notePickerLoading": "Loading notes…",
  "home.notePickerSearch": "Search note titles or content",

  // Toolbar
  "toolbar.backHome": "Home",
  "toolbar.drafts": "Drafts",
  "toolbar.draftsTitle": "Switch or manage drafts",
  "toolbar.newDraft": "New Draft",
  "toolbar.saved": "Saved",
  "toolbar.saving": "Saving…",
  "toolbar.saveError": "Save failed",
  "toolbar.redHeader": "Red-Header",
  "toolbar.redHeaderOn": "Red-Header On",
  "toolbar.redHeaderOff": "Plain Layout",
  "toolbar.undo": "Undo",
  "toolbar.redo": "Redo",
  "toolbar.exportDocx": "Export Word",
  "toolbar.exporting": "Exporting…",
  "toolbar.collapsePanel": "Collapse Panel",
  "toolbar.expandPanel": "Expand Panel",
  "toolbar.importDoc": "Import",
  "toolbar.proofreadTab": "Proofread",
  "toolbar.aiTab": "AI Writing",
  "toolbar.moreActions": "More",
  "toolbar.duplicate": "Duplicate",
  "toolbar.delete": "Delete Draft",
  "toolbar.charCount": "{count} chars",

  // Fields & Editor
  "field.kind": "Type",
  "field.header": "Issuing Authority Header",
  "field.docNo": "Document Number",
  "field.title": "Document Title",
  "field.recipient": "Recipient",
  "field.body": "Body",
  "field.signer": "Issuing Authority Signature",
  "field.date": "Document Date",
  "field.headerPlaceholder": "e.g., 万能办公软件研究院文件",
  "field.docNoPlaceholder": "e.g., 万办通〔2026〕18号",
  "field.titlePlaceholder": "Enter document title",
  "field.recipientPlaceholder": "e.g., 各有关单位：",
  "field.signerPlaceholder": "Enter issuing authority",
  "field.datePlaceholder": "e.g., 2026年12月22日",
  "editor.titlePlaceholder": "Enter document title…",
  "editor.bodyPlaceholder": "Type or paste official document body here…",
  "editor.redHeaderSection": "Header Fields",
  "editor.footerSection": "Footer Fields",
  "editor.toggleMeta": "Layout Fields",
  "editor.highlightToggle": "Highlights",
  "editor.selectionCount": "{count} selected",
  "editor.moreRedHeaderFields": "Show colophon & footnote fields",
  "editor.lessRedHeaderFields": "Hide colophon & footnote fields",

  // Format & Typography Preferences
  "format.oneClick": "One-Click Format",
  "format.prefsTitle": "Typography Preferences",
  "format.fontProfile": "Font Profile",
  "format.fontGb2312": "GB/T 9704",
  "format.fontStandard": "System Std",
  "format.h2Style": "H2 Style",
  "format.h2Kaiti": "KaiTi",
  "format.h2KaitiBold": "KaiTi Bold",
  "format.h2FangsongBold": "FangSong Bold",
  "format.h2Fangsong": "FangSong",
  "format.h3Style": "H3 Style",
  "format.h3Bold": "FangSong Bold",
  "format.h3Regular": "FangSong Regular",
  "format.redStar": "Red Divider Star",
  "format.redStarOn": "Show ★",
  "format.redStarOff": "Line Only",
  "format.bannerEditHint": "Double-click body or click to edit",
  "format.bannerExitPreview": "Edit Body",
  "format.fontDetected": "GB fonts active",
  "format.fontFallback": "Using fallback fonts",

  // Proofread Panel
  "proofread.panelTitle": "Proofread & Standards",
  "proofread.localCheck": "Local Check",
  "proofread.aiCheck": "AI Deep Check",
  "proofread.aiChecking": "Checking…",
  "proofread.aiCheckDesc": "Check subtle semantic, phrasing, and compliance issues with AI",
  "proofread.filterAll": "All",
  "proofread.filterError": "Errors",
  "proofread.filterWarning": "Suggestions",
  "proofread.filterInfo": "Info",
  "proofread.filterLocal": "Local",
  "proofread.filterAi": "AI",
  "proofread.sourceLocal": "Local",
  "proofread.sourceAi": "AI",
  "proofread.severityError": "Error",
  "proofread.severityWarning": "Suggestion",
  "proofread.severityInfo": "Info",
  "proofread.categoryFormat": "Format",
  "proofread.categoryWording": "Wording",
  "proofread.categoryPunctuation": "Punctuation",
  "proofread.categoryStructure": "Structure",
  "proofread.categoryFinance": "Amount",
  "proofread.categoryPolicy": "Compliance",
  "proofread.categoryAiTone": "AI Tone",
  "proofread.categoryDefensive": "Defensive",
  "proofread.categoryJianfu": "Burden",
  "proofread.categoryUnitTerm": "Glossary",
  "proofread.tabHard": "Hard",
  "proofread.tabStyle": "Style",
  "proofread.tabCompliance": "Compliance",
  "proofread.checklistTab": "Checklist",
  "ai.actionDeai": "De-AI",
  "ai.actionDirect": "Direct Tone",
  "ai.factGuardTitle": "Fact Change Alert",
  "ai.factGuardRestored": "Original numbers restored",
  "ai.factGuardRestoreBtn": "Restore Numbers",
  "ai.glossaryTitle": "Official Phrases",
  "unitProfile.title": "Unit Profile",
  "unitProfile.tabHeader": "Default Header",
  "unitProfile.tabBanned": "Banned Terms",
  "unitProfile.tabPrefs": "Preferences",
  "unitProfile.applyDefault": "Apply Unit Default",
  "unitProfile.saved": "Unit profile saved",
  "security.title": "Pre-send Security Check",
  "security.secretBlocked": "Blocked: potential classified or internal marking detected",
  "security.privacyFound": "Personal sensitive information detected",
  "security.redactAndContinue": "Redact & Continue",
  "security.proceedOffline": "Confirm local model / non-classified and proceed",
  "security.cancel": "Back to Edit",
  "export.menuLabel": "Export",
  "export.standardDocx": "Export Official .docx",
  "export.copyOa": "Copy Plain OA Text",
  "export.printPdf": "Print / Export PDF",
  "toast.copiedOa": "Copied clean official text for OA",
  "home.searchPlaceholder": "Search drafts",
  "home.filterAllKinds": "All Types",
  "home.pinDraft": "Pin Draft",
  "home.unpinDraft": "Unpin Draft",
  "home.outlineFirst": "Outline First",
  "home.generateOutline": "Draft Outline",
  "home.expandOutline": "Expand into Draft",
  "editor.outline": "Outline",
  "editor.references": "Refs",
  "editor.find": "Find",
  "editor.headerSettings": "Header",
  "proofread.apply": "Apply",
  "proofread.locate": "Locate",
  "proofread.ignore": "Ignore",
  "proofread.restoreIgnored": "Restore ignored ({count})",
  "proofread.ignoredCount": "{count} ignored",
  "proofread.recheck": "Re-check",
  "proofread.empty": "No obvious standard issues found.",
  "proofread.emptyFiltered": "No issues match the current filter.",
  "proofread.issueCount": "{count} to review",
  "proofread.noSuggestion": "Manual check",
  "proofread.replacePreview": "Suggested",
  "proofread.advisoryOnly": "Confirm in context",
  "proofread.formatCtaTitle": "Apply GB/T 9704 layout",
  "proofread.formatCtaDesc": "Normalize fonts, spacing, heading levels, and sign-off",
  "proofread.formatCtaBtn": "Format Now",

  // AI Writing Panel
  "ai.panelTitle": "AI Writing",
  "ai.scopeSelection": "Selection",
  "ai.scopeFull": "Full Body",
  "ai.scopeHintSelection": "Applies only to the selected {count} characters",
  "ai.scopeHintFull": "Applies to the entire body ({count} characters)",
  "ai.actionPolish": "Polish",
  "ai.actionRevise": "Revise",
  "ai.actionExpand": "Expand",
  "ai.actionShorten": "Shorten",
  "ai.actionContinue": "Continue",
  "ai.actionPolishDesc": "Improve formality, clarity, and official tone",
  "ai.actionReviseDesc": "Adjust wording and structure per your instruction",
  "ai.actionExpandDesc": "Add rationale, concrete measures, or follow-up steps",
  "ai.actionShortenDesc": "Keep core points while trimming redundant phrasing",
  "ai.actionContinueDesc": "Continue seamlessly with next paragraphs or closing",
  "ai.instructionPlaceholder": "Optional instruction (e.g., more formal, add deadline)…",
  "ai.runAction": "Generate",
  "ai.generating": "Streaming…",
  "ai.stop": "Stop",
  "ai.stopped": "Generation stopped",
  "ai.accept": "Accept",
  "ai.discard": "Discard",
  "ai.replaceSelection": "Replace Selection",
  "ai.replaceAll": "Replace Full Body",
  "ai.insertAfter": "Append to Body",
  "ai.openCopilot": "Open in AI Copilot",
  "ai.previewTitle": "Generated Preview",
  "ai.emptyResult": "Model returned no text. Please try again.",
  "ai.unavailable": "Inline AI is unavailable in this host. Use \"Open in AI Copilot\" instead.",
  "ai.failed": "AI generation failed: {message}",
  "ai.polishPrompt": "Please read and polish the current {type} \"{title}\" according to GB/T 9704-2012, checking document number brackets, uppercase RMB amounts, punctuation, and closing formula.",
  "ai.draftPrompt": "Please draft an official {type} following GB/T 9704-2012 based on these instructions: {prompt}",
  "ai.proofreadPrompt": "Please proofread the current {type} \"{title}\" against GB/T 9704-2012, identifying format, wording, punctuation, RMB amount, and compliance issues with suggested fixes.",

  // AI Tool Confirmation Cards (Required Keys)
  "ai.actionTitle": "Apply Official Doc Revisions",
  "ai.actionSummary": "Will update content and layout fields of {type} \"{title}\"",
  "ai.itemUpdateTitle": "Update Document Title",
  "ai.itemUpdateDocNo": "Update Document Number",
  "ai.itemUpdateText": "Update Body Text",
  "ai.itemUpdateMeta": "Update Layout Metadata",
  "ai.itemUpdateAnnotations": "Update Proofread Issues",
  "ai.createTitle": "Create Official Document",
  "ai.createSummary": "Will create {type} \"{title}\" and open it in the editor",
  "ai.itemCountChars": "{count} chars",
  "ai.itemCountOne": "1 item",
  "ai.itemCount": "{count} items",
  "ai.itemFallbackRevision": "Document Revision",

  // Export & Import
  "export.defaultFilename": "Official-Document",
  "import.defaultTitle": "Imported Document",
  "import.untitled": "Untitled Import",
  "import.unsupportedType": "Unsupported file type .{ext}. Choose .docx, .txt, or .md.",
  "import.emptyFile": "The selected file is empty.",
  "import.corruptedDocx": "Unable to parse .docx (missing word/document.xml or corrupted file).",
  "import.readFailed": "Failed to read file: {message}",
  "import.success": "Imported \"{title}\"",
  "import.cancelled": "Import cancelled",

  // Toasts
  "toast.saved": "Draft saved",
  "toast.created": "Created \"{title}\"",
  "toast.duplicated": "Duplicated \"{title}\"",
  "toast.deleted": "Draft deleted",
  "toast.issueApplied": "Applied suggestion",
  "toast.issueNotFound": "Target snippet not found (it may have been edited manually)",
  "toast.issueIgnored": "Issue ignored",
  "toast.ignoredCleared": "Restored all ignored issues",
  "toast.proofreadPassed": "Local check complete: no obvious issues found",
  "toast.proofreadFoundOne": "Local check complete: 1 issue found",
  "toast.proofreadFound": "Local check complete: {count} issues found",
  "toast.proofreadRechecked": "Re-ran local check",
  "toast.aiCheckDone": "AI deep check complete: {count} suggestions found",
  "toast.aiCheckPassed": "AI deep check complete: no additional issues",
  "toast.aiCheckFailed": "AI deep check failed: {message}",
  "toast.aiRevisionApplied": "Applied AI revisions to \"{title}\"",
  "toast.aiDraftCreated": "Created \"{title}\" with AI",
  "toast.aiAccepted": "Accepted AI output",
  "toast.aiDiscarded": "Discarded AI output",
  "toast.aiCopilotOpened": "Opened AI Copilot",
  "toast.exportSaved": "Exported official document: {name}",
  "toast.exportDownloaded": "Generated and downloaded: {name}",
  "toast.exportFailed": "Failed to export Word file: {message}",
  "toast.exportFilenameInvalid": "Invalid or empty filename; using default filename",
  "toast.importSuccess": "Imported \"{title}\"",
  "toast.importFailed": "Import failed: {message}",
  "toast.undone": "Undid last change",
  "toast.redone": "Redid change",
  "toast.saveError": "Local save failed: {message}",
  "toast.noActiveDraft": "Open or create a draft first",
  "toast.noteDrafted": "Created draft \"{title}\" from note",
  "toast.noteLoadFailed": "Failed to load notes: {message}",
  "toast.exampleLoaded": "Loaded GB/T 9704 sample document",

  // Errors
  "error.unknown": "Unknown error",
  "error.loadFailed": "Failed to load local drafts: {message}",
  "error.saveFailed": "Failed to save draft: {message}",
  "error.draftNotFound": "Draft not found or data is corrupted",
  "error.invalidDocx": "Invalid Word document format",
  "error.emptyContent": "Document body is empty",
};

const MESSAGES: Record<LocaleCode, Record<OfficialDocI18nKey, string>> = {
  "zh-CN": ZH_CN_MESSAGES,
  "en-US": EN_US_MESSAGES,
};

const DOC_KIND_KEYS: Record<OfficialDocKind, OfficialDocI18nKey> = {
  通知: "docKind.notice",
  通报: "docKind.bulletin",
  请示: "docKind.request",
  报告: "docKind.report",
  批复: "docKind.reply",
  决定: "docKind.decision",
  意见: "docKind.opinion",
  函: "docKind.letter",
  纪要: "docKind.minutes",
  工作方案: "docKind.plan",
  工作总结: "docKind.summary",
  调研报告: "docKind.research",
  简报: "docKind.brief",
  讲话稿: "docKind.speech",
  通用材料: "docKind.general",
};

let currentLocale: LocaleCode = "zh-CN";
const localeListeners = new Set<() => void>();

export function getOfficialDocLocale(): LocaleCode {
  return currentLocale;
}

export function setOfficialDocLocale(locale: LocaleCode): void {
  if (locale === currentLocale) return;
  currentLocale = locale;
  for (const listener of localeListeners) listener();
}

export function bindOfficialDocLocale(ctx: HostContext): Disposable {
  const initial = ctx.ui.getLocale?.();
  if (initial) {
    setOfficialDocLocale(initial);
  }
  const disp = ctx.ui.onLocaleChange?.((next) => {
    setOfficialDocLocale(next);
  });
  return {
    dispose() {
      disp?.dispose();
    },
  };
}

export function ot(
  key: OfficialDocI18nKey,
  vars?: Record<string, string | number>,
  locale?: LocaleCode
): string {
  const activeLocale = locale ?? currentLocale;
  const dict = MESSAGES[activeLocale] ?? MESSAGES["zh-CN"];
  let text: string = dict[key] ?? MESSAGES["zh-CN"][key] ?? key;
  if (vars) {
    for (const [varName, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${varName}}`, String(value));
    }
  }
  return text;
}

export function getDocKindLabel(
  kind: OfficialDocKind,
  locale?: LocaleCode
): string {
  const key = DOC_KIND_KEYS[kind];
  return key ? ot(key, undefined, locale) : kind;
}

export function useOfficialDocI18n(ctx: HostContext): {
  locale: LocaleCode;
  isEn: boolean;
  t: (key: OfficialDocI18nKey, vars?: Record<string, string | number>) => string;
  kindLabel: (kind: OfficialDocKind) => string;
} {
  const [locale, setLocale] = useState<LocaleCode>(
    () => ctx.ui.getLocale?.() ?? currentLocale
  );

  useEffect(() => {
    const initial = ctx.ui.getLocale?.();
    if (initial) {
      setOfficialDocLocale(initial);
      setLocale(initial);
    }

    const onMirrorChange = () => {
      setLocale(currentLocale);
    };
    localeListeners.add(onMirrorChange);

    const disp = ctx.ui.onLocaleChange?.((next) => {
      setOfficialDocLocale(next);
      setLocale(next);
    });

    return () => {
      localeListeners.delete(onMirrorChange);
      disp?.dispose();
    };
  }, [ctx]);

  const t = useCallback(
    (key: OfficialDocI18nKey, vars?: Record<string, string | number>) =>
      ot(key, vars, locale),
    [locale]
  );

  const kindLabel = useCallback(
    (kind: OfficialDocKind) => getDocKindLabel(kind, locale),
    [locale]
  );

  return {
    locale,
    isEn: locale === "en-US",
    t,
    kindLabel,
  };
}
