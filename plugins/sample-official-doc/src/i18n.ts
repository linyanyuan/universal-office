import { useCallback, useEffect, useState } from "react";
import type { Disposable, HostContext, LocaleCode } from "@uoffice/plugin-sdk";

export type OfficialDocTypeKey = "请示" | "通知" | "纪要" | "函";

const MESSAGES = {
  "zh-CN": {
    "header.title": "公文写作助手",
    "toolbar.proofread": "一键公文格式校对",
    "toolbar.aiPolish": "唤起 AI 润色",
    "toolbar.exportDocx": "导出 .docx",
    "toolbar.exporting": "导出中...",
    "sidebar.templatesTitle": "标准文种模板",
    "sidebar.resetTemplate": "恢复默认模板",
    "docType.request": "请示",
    "docType.notice": "通知",
    "docType.minutes": "纪要",
    "docType.letter": "函",
    "field.header": "发文机关标志",
    "field.docNo": "发文字号",
    "field.title": "公文标题",
    "field.recipient": "主送机关",
    "field.bodyParagraph": "正文第 {index} 段",
    "field.signer": "发文机关署名",
    "field.date": "成文日期",
    "editor.clickToEditParagraph": "点击直接编辑段落",
    "editor.deleteParagraph": "删除段落",
    "editor.addParagraph": "添加段落",
    "editor.newParagraphPlaceholder": "请在此输入新增公文正文段落内容。",
    "proofread.panelTitle": "格式校对批注 ({count})",
    "proofread.recheck": "重新校验",
    "proofread.empty": "当前文稿暂未发现格式问题。",
    "proofread.applySuggestion": "一键采纳建议",
    "proofread.rmbSuggestion":
      "GB/T 9704 校对建议：金额大写建议补充「{amount}」以符合财务报销规范。",
    "proofread.requestClosingPass":
      "格式校验通过：请示结语用语规范，符合党政机关公文标准。",
    "proofread.requestClosingSuggestion":
      "GB/T 9704 校对建议：「请示」正文末尾应附标准结语「妥否，请批示。」。",
    "proofread.noticeClosingSuggestion":
      "GB/T 9704 校对建议：规范性通知正文结尾可补充「特此通知。」以强化公文收束感。",
    "proofread.noticeClosingSuggestionShort":
      "GB/T 9704 校对建议：通知正文结尾可补充「特此通知。」增强正式感。",
    "proofread.docNoPass":
      "格式校验通过：发文字号采用标准六角括号〔〕，版头层级清晰。",
    "proofread.docNoBracketsPass":
      "版头校验通过：发文字号年份规范使用六角括号〔〕。",
    "proofread.docNoBracketsSuggestion":
      "GB/T 9704 规范提示：发文字号年份应使用六角括号「〔〕」，建议改为「{fixed}」。",
    "proofread.letterClosingPass":
      "格式校验通过：商请函结语得体谦恭，符合公文函件行文惯例。",
    "proofread.letterClosingPassShort": "格式校验通过：商请函结语得体规范。",
    "proofread.applied": "已采纳建议：替换为「{replacement}」。",
    "toast.proofreadFoundOne": "已完成 GB/T 9704 校对，发现 1 处可优化建议",
    "toast.proofreadFound": "已完成 GB/T 9704 校对，发现 {count} 处可优化建议",
    "toast.proofreadPassed": "已完成 GB/T 9704 版式与用语校对，格式规范",
    "toast.proofreadRechecked": "已重新执行 GB/T 9704 校对",
    "toast.aiPolishOpened": "已唤起 AI 助手公文润色技能",
    "toast.exportFailed": "导出 .docx 失败：{message}",
    "toast.exportSaved": "已导出标准公文：{name}",
    "toast.exportDownloaded": "已生成并下载标准公文：{name}",
    "toast.annotationApplied": "已一键采纳 GB/T 9704 修订建议",
    "toast.annotationNotFound": "未在当前正文中找到对应待修订片段（可能已手动修改）",
    "toast.templateReset": "已恢复「{type}」默认模板",
    "toast.aiRevisionApplied": "已应用 AI 公文修订至《{title}》",
    "ai.polishPrompt":
      "请依据 GB/T 9704-2012 公文写作规范，读取并润色当前{type}《{title}》，检查发文字号、金额大写与结语规范，并直接应用修订建议。",
    "ai.actionTitle": "应用公文修订建议",
    "ai.actionSummary": "即将更新{type}《{title}》的版式与正文内容",
    "ai.itemUpdateTitle": "更新公文标题",
    "ai.itemUpdateDocNo": "更新发文字号",
    "ai.itemUpdateParagraphs": "更新正文段落",
    "ai.itemParagraphsDetail": "按 GB/T 9704 规范润色",
    "ai.itemParagraphsCountOne": "1 段",
    "ai.itemParagraphsCount": "{count} 段",
    "ai.itemUpdateAnnotations": "更新校对批注",
    "ai.itemAnnotationsCountOne": "1 条",
    "ai.itemAnnotationsCount": "{count} 条",
    "ai.itemFallbackRevision": "公文修订",
    "export.defaultFilename": "标准公文",
    "mobile.title": "公文",
    "mobile.tabEdit": "起草",
    "mobile.tabPreview": "红头预览",
    "mobile.templateAria": "选择公文模板",
    "mobile.paragraphsSection": "正文段落",
    "mobile.aiAssistant": "打开 AI 助手",
    "mobile.proofreadOk": "格式合规",
    "mobile.proofreadIssues": "{count} 项建议",
    "mobile.exportDocxShort": "导出 DOCX",
    "mobile.resetShort": "重置模板",
    "mobile.proofreadShort": "格式校对",
    "mobile.aiPolishShort": "AI 润色",
    "error.unknown": "未知错误",
  },
  "en-US": {
    "header.title": "Official Doc Assistant",
    "toolbar.proofread": "Proofread Format",
    "toolbar.aiPolish": "AI Polish",
    "toolbar.exportDocx": "Export .docx",
    "toolbar.exporting": "Exporting...",
    "sidebar.templatesTitle": "Standard Templates",
    "sidebar.resetTemplate": "Reset Template",
    "docType.request": "Request",
    "docType.notice": "Notice",
    "docType.minutes": "Minutes",
    "docType.letter": "Letter",
    "field.header": "Issuing Authority Header",
    "field.docNo": "Document Number",
    "field.title": "Document Title",
    "field.recipient": "Recipient",
    "field.bodyParagraph": "Body Paragraph {index}",
    "field.signer": "Issuing Authority Signature",
    "field.date": "Document Date",
    "editor.clickToEditParagraph": "Click to edit paragraph",
    "editor.deleteParagraph": "Delete paragraph",
    "editor.addParagraph": "Add Paragraph",
    "editor.newParagraphPlaceholder": "Enter new document body paragraph here.",
    "proofread.panelTitle": "Proofread Notes ({count})",
    "proofread.recheck": "Re-check",
    "proofread.empty": "No format issues found in the current document.",
    "proofread.applySuggestion": "Apply Suggestion",
    "proofread.rmbSuggestion":
      "GB/T 9704 suggestion: Add uppercase RMB \"{amount}\" to meet financial reimbursement standards.",
    "proofread.requestClosingPass":
      "Format check passed: Request closing phrase complies with official document standards.",
    "proofread.requestClosingSuggestion":
      "GB/T 9704 suggestion: A Request document should end with the standard closing \"妥否，请批示。\".",
    "proofread.noticeClosingSuggestion":
      "GB/T 9704 suggestion: Consider appending \"特此通知。\" to close a formal notice.",
    "proofread.noticeClosingSuggestionShort":
      "GB/T 9704 suggestion: Consider appending \"特此通知。\" for a more formal closing.",
    "proofread.docNoPass":
      "Format check passed: Document number uses standard hexagonal brackets 〔〕 with clear header hierarchy.",
    "proofread.docNoBracketsPass":
      "Header check passed: Document number year uses standard hexagonal brackets 〔〕.",
    "proofread.docNoBracketsSuggestion":
      "GB/T 9704 notice: Use hexagonal brackets \"〔〕\" for the year in the document number; suggested: \"{fixed}\".",
    "proofread.letterClosingPass":
      "Format check passed: Official letter closing phrase is polite and follows convention.",
    "proofread.letterClosingPassShort":
      "Format check passed: Official letter closing phrase is appropriate and standard.",
    "proofread.applied": "Suggestion applied: replaced with \"{replacement}\".",
    "toast.proofreadFoundOne": "GB/T 9704 proofread complete: 1 suggestion found",
    "toast.proofreadFound": "GB/T 9704 proofread complete: {count} suggestions found",
    "toast.proofreadPassed": "GB/T 9704 format & phrasing check passed",
    "toast.proofreadRechecked": "Re-ran GB/T 9704 proofread",
    "toast.aiPolishOpened": "Opened AI Assistant official document polishing skill",
    "toast.exportFailed": "Failed to export .docx: {message}",
    "toast.exportSaved": "Exported official document: {name}",
    "toast.exportDownloaded": "Generated and downloaded official document: {name}",
    "toast.annotationApplied": "Applied GB/T 9704 revision suggestion",
    "toast.annotationNotFound":
      "Target snippet not found in document (it may have been edited manually)",
    "toast.templateReset": "Reset \"{type}\" template to defaults",
    "toast.aiRevisionApplied": "Applied AI revisions to \"{title}\"",
    "ai.polishPrompt":
      "Please read and polish the current {type} \"{title}\" according to GB/T 9704-2012 official document standards, check document number brackets, uppercase RMB amounts, and closing formulas, and apply revisions directly.",
    "ai.actionTitle": "Apply Official Document Revisions",
    "ai.actionSummary": "Will update the layout and content of {type} \"{title}\"",
    "ai.itemUpdateTitle": "Update Document Title",
    "ai.itemUpdateDocNo": "Update Document Number",
    "ai.itemUpdateParagraphs": "Update Body Paragraphs",
    "ai.itemParagraphsDetail": "Polished per GB/T 9704 standard",
    "ai.itemParagraphsCountOne": "1 paragraph",
    "ai.itemParagraphsCount": "{count} paragraphs",
    "ai.itemUpdateAnnotations": "Update Proofread Notes",
    "ai.itemAnnotationsCountOne": "1 note",
    "ai.itemAnnotationsCount": "{count} notes",
    "ai.itemFallbackRevision": "Document Revision",
    "export.defaultFilename": "Official-Document",
    "mobile.title": "Docs",
    "mobile.tabEdit": "Draft",
    "mobile.tabPreview": "Red-Header",
    "mobile.templateAria": "Select document template",
    "mobile.paragraphsSection": "Body Paragraphs",
    "mobile.aiAssistant": "Open AI Assistant",
    "mobile.proofreadOk": "Format OK",
    "mobile.proofreadIssues": "{count} issues",
    "mobile.exportDocxShort": "Export DOCX",
    "mobile.resetShort": "Reset",
    "mobile.proofreadShort": "Proofread",
    "mobile.aiPolishShort": "AI Polish",
    "error.unknown": "Unknown error",
  },
} as const;

export type OfficialDocI18nKey = keyof (typeof MESSAGES)["zh-CN"];

const DOC_TYPE_KEYS: Record<OfficialDocTypeKey, OfficialDocI18nKey> = {
  请示: "docType.request",
  通知: "docType.notice",
  纪要: "docType.minutes",
  函: "docType.letter",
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

export function getDocTypeLabel(
  type: OfficialDocTypeKey,
  locale?: LocaleCode
): string {
  const key = DOC_TYPE_KEYS[type];
  return key ? ot(key, undefined, locale) : type;
}

export function useOfficialDocI18n(ctx: HostContext) {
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

  const docTypeLabel = useCallback(
    (type: OfficialDocTypeKey) => getDocTypeLabel(type, locale),
    [locale]
  );

  return { locale, t, docTypeLabel };
}
