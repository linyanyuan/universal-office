import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { Disposable, HostContext, LocaleCode } from "@uoffice/plugin-sdk";

export type { LocaleCode };

export type NotesTranslateVars = Record<string, string | number>;

function isLocaleCode(value: unknown): value is LocaleCode {
  return value === "zh-CN" || value === "en-US";
}

function detectInitialLocale(ctx?: HostContext): LocaleCode {
  const hostLocale = ctx?.ui.getLocale?.();
  if (isLocaleCode(hostLocale)) {
    return hostLocale;
  }
  if (typeof document !== "undefined") {
    const lang = document.documentElement.lang || "";
    if (lang.toLowerCase().startsWith("en")) {
      return "en-US";
    }
  }
  return "zh-CN";
}

let currentLocale: LocaleCode = detectInitialLocale();
const localeListeners = new Set<() => void>();

export function getNotesLocale(): LocaleCode {
  return currentLocale;
}

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const source = `${nav.userAgentData?.platform ?? ""} ${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`;
  return /mac|iphone|ipad|ipod/i.test(source);
}

export function getToggleSidebarShortcutLabel(): string {
  return isMacPlatform() ? "⌘⇧B" : "Ctrl+Shift+B";
}

export function setNotesLocale(locale: LocaleCode): void {
  if (!isLocaleCode(locale) || locale === currentLocale) return;
  currentLocale = locale;
  for (const listener of localeListeners) {
    listener();
  }
}

export function subscribeNotesLocale(listener: () => void): () => void {
  localeListeners.add(listener);
  return () => {
    localeListeners.delete(listener);
  };
}

export function bindNotesLocaleHost(ctx: HostContext): Disposable {
  const hostLocale = ctx.ui.getLocale?.();
  if (isLocaleCode(hostLocale)) {
    setNotesLocale(hostLocale);
  }
  const sub = ctx.ui.onLocaleChange?.((next) => {
    if (isLocaleCode(next)) {
      setNotesLocale(next);
    }
  });
  return {
    dispose() {
      sub?.dispose();
    },
  };
}

const MESSAGES = {
  // Common / defaults
  "common.notebook": { "zh-CN": "笔记本", "en-US": "Notes" },
  "common.untitledNote": { "zh-CN": "无标题笔记", "en-US": "Untitled Note" },
  "common.untitledPrivateNote": { "zh-CN": "无标题私密笔记", "en-US": "Untitled Private Note" },
  "common.importedNote": { "zh-CN": "导入笔记", "en-US": "Imported Note" },
  "common.untitledFolder": { "zh-CN": "未命名文件夹", "en-US": "Untitled Folder" },
  "common.newFolder": { "zh-CN": "新建文件夹", "en-US": "New Folder" },
  "common.defaultFolder": { "zh-CN": "我的笔记", "en-US": "My Notes" },
  "common.localKnowledgeBase": { "zh-CN": "本地知识库", "en-US": "Local Vault" },
  "common.uncategorized": { "zh-CN": "未分类", "en-US": "Uncategorized" },
  "common.rootFolder": { "zh-CN": "根目录", "en-US": "Root" },
  "common.currentFolder": { "zh-CN": "当前目录", "en-US": "Current Folder" },
  "common.currentNote": { "zh-CN": "当前笔记", "en-US": "Current Note" },
  "common.copySuffix": { "zh-CN": "副本", "en-US": "Copy" },
  "common.cancel": { "zh-CN": "取消", "en-US": "Cancel" },
  "common.close": { "zh-CN": "关闭", "en-US": "Close" },
  "common.apply": { "zh-CN": "应用", "en-US": "Apply" },
  "common.insert": { "zh-CN": "插入", "en-US": "Insert" },
  "common.copy": { "zh-CN": "复制", "en-US": "Copy" },
  "common.copied": { "zh-CN": "已复制", "en-US": "Copied" },
  "common.retry": { "zh-CN": "重试", "en-US": "Retry" },
  "common.discard": { "zh-CN": "放弃", "en-US": "Discard" },
  "common.stop": { "zh-CN": "停止", "en-US": "Stop" },
  "common.processing": { "zh-CN": "处理中...", "en-US": "Processing..." },

  // Relative time
  "time.justNow": { "zh-CN": "刚刚", "en-US": "Just now" },
  "time.minutesAgo": { "zh-CN": "{count} 分钟前", "en-US": "{count}m ago" },
  "time.today": { "zh-CN": "今天 {time}", "en-US": "Today {time}" },
  "time.yesterday": { "zh-CN": "昨天", "en-US": "Yesterday" },

  // Snapshots
  "snapshot.manual": { "zh-CN": "手动快照", "en-US": "Manual" },
  "snapshot.auto": { "zh-CN": "自动快照", "en-US": "Auto" },
  "snapshot.beforeRestore": { "zh-CN": "恢复前备份", "en-US": "Pre-restore" },
  "snapshot.default": { "zh-CN": "快照", "en-US": "Snapshot" },

  // AI tools, context provider & plugin events (index.ts)
  "ai.lockedNoteMessage": {
    "zh-CN": "该笔记为私密笔记且已锁定，请先输入密码解锁后再访问内容。",
    "en-US": "This private note is locked. Please unlock it with your password first.",
  },
  "ai.lockedContextTitle": {
    "zh-CN": "{title} (已锁定私密笔记)",
    "en-US": "{title} (Locked Private Note)",
  },
  "ai.lockedContextSnippet": {
    "zh-CN": "私密笔记已锁定，内容受密码保护",
    "en-US": "Private note is locked and password-protected",
  },
  "ai.noActiveNote": { "zh-CN": "当前没有打开的笔记", "en-US": "No note is currently open" },
  "ai.noUpdatableNote": { "zh-CN": "未找到可更新的笔记", "en-US": "No target note found to update" },
  "ai.action.createTitle": { "zh-CN": "创建新笔记", "en-US": "Create New Note" },
  "ai.action.createSummary": {
    "zh-CN": "将在「{folder}」中新建笔记《{title}》",
    "en-US": "Create note \"{title}\" in \"{folder}\"",
  },
  "ai.action.noteTitle": { "zh-CN": "笔记标题", "en-US": "Title" },
  "ai.action.targetFolder": { "zh-CN": "目标目录", "en-US": "Folder" },
  "ai.action.bodyLength": { "zh-CN": "正文长度", "en-US": "Length" },
  "ai.action.wordCountApprox": { "zh-CN": "约 {count} 字", "en-US": "~{count} words" },
  "ai.action.tags": { "zh-CN": "标签", "en-US": "Tags" },
  "ai.action.updateLockedTitle": {
    "zh-CN": "更新笔记内容（已锁定）",
    "en-US": "Update Note (Locked)",
  },
  "ai.action.updateLockedSummary": {
    "zh-CN": "笔记《{title}》为已锁定私密笔记，请先输入密码解锁后再访问内容。",
    "en-US": "Note \"{title}\" is a locked private note. Please unlock it first.",
  },
  "ai.action.targetNote": { "zh-CN": "目标笔记", "en-US": "Target Note" },
  "ai.action.lockedValue": { "zh-CN": "{title}（已锁定）", "en-US": "{title} (Locked)" },
  "ai.action.updateTitle": { "zh-CN": "更新标题", "en-US": "Update Title" },
  "ai.action.updateContent": { "zh-CN": "更新正文", "en-US": "Update Content" },
  "ai.action.appendContent": { "zh-CN": "追加内容", "en-US": "Append Content" },
  "ai.action.updateTags": { "zh-CN": "更新标签", "en-US": "Update Tags" },
  "ai.action.clearTags": { "zh-CN": "清空标签", "en-US": "Clear tags" },
  "ai.action.updateNoteTitle": { "zh-CN": "更新笔记内容", "en-US": "Update Note" },
  "ai.action.updateNoteSummary": {
    "zh-CN": "将更新笔记《{title}》",
    "en-US": "Update note \"{title}\"",
  },

  // Toasts & confirms
  "toast.aiCreatedNote": { "zh-CN": "AI 已新建笔记「{title}」", "en-US": "AI created \"{title}\"" },
  "toast.noteUpdated": { "zh-CN": "已更新笔记「{title}」", "en-US": "Updated \"{title}\"" },
  "toast.noteCreated": { "zh-CN": "已新建笔记「{title}」", "en-US": "Created \"{title}\"" },
  "toast.noteCreatedFromTemplate": {
    "zh-CN": "已从模板「{name}」创建笔记",
    "en-US": "Created note from \"{name}\"",
  },
  "toast.privateNoteCreated": {
    "zh-CN": "已新建私密笔记「{title}」",
    "en-US": "Created private note \"{title}\"",
  },
  "toast.appendNoTarget": {
    "zh-CN": "未找到可插入内容的目标笔记",
    "en-US": "No target note found to insert content",
  },
  "toast.appendTrashed": {
    "zh-CN": "目标笔记在回收站中，无法插入内容",
    "en-US": "Cannot insert into a trashed note",
  },
  "toast.appendLocked": {
    "zh-CN": "私密笔记已锁定，请先解锁后再插入内容",
    "en-US": "Private note is locked. Unlock it before inserting content",
  },
  "toast.appendSuccess": {
    "zh-CN": "已插入内容到「{title}」",
    "en-US": "Inserted content into \"{title}\"",
  },
  "toast.appendFailed": {
    "zh-CN": "插入内容到笔记失败",
    "en-US": "Failed to insert content into note",
  },
  "toast.importedSingle": { "zh-CN": "已导入「{title}」", "en-US": "Imported \"{title}\"" },
  "toast.importedNote": { "zh-CN": "已导入笔记「{title}」", "en-US": "Imported \"{title}\"" },
  "toast.importedMultiple": {
    "zh-CN": "已导入 {count} 篇 Markdown 笔记",
    "en-US": "Imported {count} Markdown notes",
  },
  "toast.readFileFailed": {
    "zh-CN": "无法读取文件「{name}」",
    "en-US": "Unable to read \"{name}\"",
  },
  "toast.importFailed": {
    "zh-CN": "导入 Markdown 文件失败",
    "en-US": "Failed to import Markdown file",
  },
  "toast.dropNoteFailed": {
    "zh-CN": "拖入导入笔记失败：{error}",
    "en-US": "Failed to import dropped note: {error}",
  },
  "toast.dropNoteTooLarge": {
    "zh-CN": "文件「{name}」超过 5 MB 上限，无法直接导入",
    "en-US": "\"{name}\" exceeds the 5 MB limit and cannot be imported",
  },
  "toast.dropNoteBinary": {
    "zh-CN": "文件「{name}」似乎是二进制文件，暂不支持作为文本导入",
    "en-US": "\"{name}\" appears to be a binary file and cannot be imported as text",
  },
  "toast.unlockBeforeExport": {
    "zh-CN": "请先解锁私密笔记后再导出",
    "en-US": "Unlock this private note before exporting",
  },
  "toast.unlockBeforePrint": {
    "zh-CN": "请先解锁私密笔记后再打印",
    "en-US": "Unlock this private note before printing",
  },
  "toast.unlockBeforeCopy": {
    "zh-CN": "请先解锁私密笔记后再复制",
    "en-US": "Unlock this private note before copying",
  },
  "toast.exportedFile": { "zh-CN": "已导出「{name}」", "en-US": "Exported \"{name}\"" },
  "toast.exportedHtml": { "zh-CN": "已导出网页「{name}」", "en-US": "Exported HTML \"{name}\"" },
  "toast.exportMdFailed": {
    "zh-CN": "导出 Markdown 文件失败",
    "en-US": "Failed to export Markdown file",
  },
  "toast.exportHtmlFailed": {
    "zh-CN": "导出 HTML 网页失败",
    "en-US": "Failed to export HTML file",
  },
  "toast.copiedRichText": {
    "zh-CN": "已复制富文本，可直接粘贴至微信/邮件",
    "en-US": "Rich text copied (ready for email/chat)",
  },
  "toast.copiedPlainFallback": {
    "zh-CN": "当前环境不支持富文本剪贴板，已复制纯文本",
    "en-US": "Rich clipboard unsupported here; copied plain text",
  },
  "toast.copyFailed": {
    "zh-CN": "复制失败，请手动选中复制",
    "en-US": "Copy failed. Please copy manually",
  },
  "toast.copiedMarkdown": {
    "zh-CN": "已复制 Markdown 源码",
    "en-US": "Markdown source copied",
  },
  "toast.copyMarkdownFailed": {
    "zh-CN": "复制 Markdown 源码失败",
    "en-US": "Failed to copy Markdown source",
  },
  "toast.unpinned": { "zh-CN": "已取消置顶", "en-US": "Note unpinned" },
  "toast.pinned": { "zh-CN": "已置顶笔记", "en-US": "Note pinned" },
  "toast.unstarred": { "zh-CN": "已取消星标收藏", "en-US": "Removed from Favorites" },
  "toast.starred": { "zh-CN": "已加入星标收藏", "en-US": "Added to Favorites" },
  "toast.movedToFolder": { "zh-CN": "已移至「{folder}」", "en-US": "Moved to \"{folder}\"" },
  "toast.noteMovedToFolder": {
    "zh-CN": "已将「{title}」移至「{folder}」",
    "en-US": "Moved \"{title}\" to \"{folder}\"",
  },
  "toast.folderMovedToRoot": {
    "zh-CN": "已将文件夹「{name}」移至根目录",
    "en-US": "Moved folder \"{name}\" to Root",
  },
  "toast.folderMovedToFolder": {
    "zh-CN": "已将文件夹「{name}」移至「{target}」",
    "en-US": "Moved folder \"{name}\" to \"{target}\"",
  },
  "toast.unlockBeforeDuplicate": {
    "zh-CN": "请先解锁私密笔记后再复制副本",
    "en-US": "Unlock this private note before duplicating",
  },
  "toast.duplicatedNote": { "zh-CN": "已复制副本「{title}」", "en-US": "Duplicated \"{title}\"" },
  "toast.duplicateFailed": { "zh-CN": "复制笔记副本失败", "en-US": "Failed to duplicate note" },
  "toast.verifyPrivatePassword": {
    "zh-CN": "请先验证私密密码以启用加密保护",
    "en-US": "Verify your vault password to enable encryption",
  },
  "toast.markedPrivate": {
    "zh-CN": "已将「{title}」设为私密笔记",
    "en-US": "Marked \"{title}\" as private",
  },
  "toast.markPrivateFailed": {
    "zh-CN": "设为私密笔记失败，请重试",
    "en-US": "Failed to mark note as private",
  },
  "toast.removedPrivate": {
    "zh-CN": "已取消「{title}」的私密保护",
    "en-US": "Removed private lock from \"{title}\"",
  },
  "toast.removePrivateFailed": {
    "zh-CN": "取消私密保护失败，请重试",
    "en-US": "Failed to remove private lock",
  },
  "toast.movedToTrash": {
    "zh-CN": "已将「{title}」移入回收站（可在左侧笔记目录「回收站」中查看或恢复）",
    "en-US": "Moved \"{title}\" to Trash (view or restore from Trash in the sidebar)",
  },
  "toast.restoredNote": { "zh-CN": "已恢复笔记「{title}」", "en-US": "Restored \"{title}\"" },
  "toast.deletedPermanently": {
    "zh-CN": "已彻底删除「{title}」",
    "en-US": "Permanently deleted \"{title}\"",
  },
  "toast.lockedNote": { "zh-CN": "已立即锁定该私密笔记", "en-US": "Private note locked" },
  "toast.unlockedNote": { "zh-CN": "已解锁私密笔记", "en-US": "Private note unlocked" },
  "toast.lockedAllPrivate": {
    "zh-CN": "已锁定全部私密笔记",
    "en-US": "All private notes locked",
  },
  "toast.vaultPasswordSetAndProtected": {
    "zh-CN": "已设置私密密码并加密保护「{title}」",
    "en-US": "Vault password set & \"{title}\" encrypted",
  },
  "toast.vaultPasswordSetEncryptFailed": {
    "zh-CN": "私密密码已设置，但加密保护该笔记失败",
    "en-US": "Vault password set, but encrypting this note failed",
  },
  "toast.vaultPasswordSetAndCreated": {
    "zh-CN": "已设置私密密码并新建「{title}」",
    "en-US": "Vault password set & created \"{title}\"",
  },
  "toast.vaultPasswordSet": { "zh-CN": "私密密码已设置", "en-US": "Vault password set" },
  "toast.vaultPasswordChanged": { "zh-CN": "私密密码已更新", "en-US": "Vault password updated" },
  "toast.privateNoSnapshots": {
    "zh-CN": "私密笔记不留存明文历史快照",
    "en-US": "Private notes do not store plaintext snapshots",
  },
  "toast.snapshotSaved": { "zh-CN": "已保存当前版本快照", "en-US": "Version snapshot saved" },
  "toast.snapshotRestored": {
    "zh-CN": "已恢复至所选历史版本（原内容已自动备份）",
    "en-US": "Restored selected version (previous content backed up)",
  },
  "toast.snapshotRestoreFailed": {
    "zh-CN": "恢复历史版本失败",
    "en-US": "Failed to restore version",
  },
  "toast.unlockBeforeAi": {
    "zh-CN": "请先解锁私密笔记后再使用 AI 助手协助",
    "en-US": "Unlock this private note before using AI Assistant",
  },
  "toast.trashEmptied": {
    "zh-CN": "已清空回收站（共 {count} 篇笔记）",
    "en-US": "Emptied Trash ({count} notes removed)",
  },
  "toast.trashAlreadyEmpty": {
    "zh-CN": "回收站已是空的",
    "en-US": "Trash is already empty",
  },
  "toast.subfolderCreated": {
    "zh-CN": "已创建子文件夹「{name}」",
    "en-US": "Created subfolder \"{name}\"",
  },
  "toast.folderCreated": {
    "zh-CN": "已创建文件夹「{name}」",
    "en-US": "Created folder \"{name}\"",
  },
  "toast.folderDeleted": {
    "zh-CN": "已删除文件夹「{name}」",
    "en-US": "Deleted folder \"{name}\"",
  },
  "toast.folderDeletedWithNotes": {
    "zh-CN": "已删除文件夹「{name}」，{count} 篇笔记已移入回收站",
    "en-US": "Deleted folder \"{name}\"; moved {count} note(s) to Trash",
  },
  "toast.dropImageFailed": {
    "zh-CN": "插入拖入图片失败：{error}",
    "en-US": "Failed to insert dropped image: {error}",
  },
  "toast.insertedImages": {
    "zh-CN": "已插入 {count} 张图片",
    "en-US": "Inserted {count} images",
  },
  "toast.insertedImage": {
    "zh-CN": "已插入图片到当前笔记",
    "en-US": "Image inserted into note",
  },
  "toast.cursorInTable": {
    "zh-CN": "请先将光标置于表格内",
    "en-US": "Place the cursor inside a table first",
  },
  "toast.copiedAiContent": {
    "zh-CN": "已复制 AI 生成内容",
    "en-US": "AI output copied",
  },
  "toast.copyManualHint": {
    "zh-CN": "复制失败，请手动选择文本复制",
    "en-US": "Copy failed. Please select and copy manually",
  },

  // Confirm dialogs
  "confirm.deleteNoteTitle": { "zh-CN": "彻底删除笔记", "en-US": "Delete Note Permanently" },
  "confirm.deleteNoteDesc": {
    "zh-CN": "确定要永久删除「{title}」吗？此操作无法撤销。",
    "en-US": "Permanently delete \"{title}\"? This action cannot be undone.",
  },
  "confirm.emptyTrashTitle": { "zh-CN": "清空回收站", "en-US": "Empty Trash" },
  "confirm.emptyTrashDesc": {
    "zh-CN": "确定要永久删除回收站中的 {count} 篇笔记吗？此操作无法撤销。",
    "en-US": "Permanently delete {count} note(s) in Trash? This cannot be undone.",
  },
  "confirm.deleteFolderTitle": { "zh-CN": "删除文件夹", "en-US": "Delete Folder" },
  "confirm.deleteFolderDescBoth": {
    "zh-CN": "确定删除文件夹「{name}」及其下全部 {subfolders} 个子文件夹吗？其中的 {notes} 篇笔记{privatePart}将移入回收站，可随时恢复。",
    "en-US": "Delete folder \"{name}\" and all {subfolders} subfolder(s)? Its {notes} note(s){privatePart} will be moved to Trash and can be restored anytime.",
  },
  "confirm.deleteFolderDescSubfoldersOnly": {
    "zh-CN": "确定删除文件夹「{name}」及其下全部 {subfolders} 个子文件夹吗？此操作将移除这些空目录。",
    "en-US": "Delete folder \"{name}\" and all {subfolders} empty subfolder(s)?",
  },
  "confirm.deleteFolderDescNotesOnly": {
    "zh-CN": "确定删除文件夹「{name}」吗？其中的 {notes} 篇笔记{privatePart}将移入回收站，可随时恢复。",
    "en-US": "Delete folder \"{name}\"? Its {notes} note(s){privatePart} will be moved to Trash and can be restored anytime.",
  },
  "confirm.deleteFolderPrivatePart": {
    "zh-CN": "（含 {count} 篇私密笔记）",
    "en-US": " (including {count} private)",
  },
  "confirm.listJoiner": { "zh-CN": "和 ", "en-US": " and " },

  // NotesView
  "view.trashedBanner": {
    "zh-CN": "此笔记在回收站中，当前为只读状态。",
    "en-US": "This note is in Trash and is read-only.",
  },
  "view.trashedFromPath": {
    "zh-CN": "原目录：{path}",
    "en-US": "Original folder: {path}",
  },
  "view.restoreNote": { "zh-CN": "恢复笔记", "en-US": "Restore" },
  "view.deletePermanently": { "zh-CN": "彻底删除", "en-US": "Delete Forever" },
  "view.emptyTrashAction": { "zh-CN": "清空回收站", "en-US": "Empty Trash" },
  "view.titleAria": { "zh-CN": "笔记标题", "en-US": "Note title" },
  "view.filterTag": { "zh-CN": "筛选 #{tag}", "en-US": "Filter by #{tag}" },
  "view.removeTag": { "zh-CN": "移除标签 #{tag}", "en-US": "Remove tag #{tag}" },
  "view.removeTagAria": { "zh-CN": "移除标签 {tag}", "en-US": "Remove tag {tag}" },
  "view.tagPlaceholder": { "zh-CN": "输入标签...", "en-US": "Add tag..." },
  "view.addTag": { "zh-CN": "添加标签", "en-US": "Add Tag" },
  "view.emptyTrashTitle": { "zh-CN": "回收站暂无笔记", "en-US": "Trash is empty" },
  "view.emptyPrivateTitle": { "zh-CN": "暂无私密笔记", "en-US": "No private notes yet" },
  "view.emptyNotesTitle": { "zh-CN": "暂无笔记", "en-US": "No notes yet" },
  "view.emptyTrashDesc": {
    "zh-CN": "删除的笔记会暂时保留在这里，随时可以恢复。",
    "en-US": "Deleted notes stay here until you restore or permanently remove them.",
  },
  "view.emptyPrivateDesc": {
    "zh-CN": "右键任意笔记选择「设为私密笔记」，或直接新建一篇私密笔记以启用密码保护。",
    "en-US": "Right-click any note to mark it private, or create a new password-protected private note.",
  },
  "view.emptySearchDesc": {
    "zh-CN": "未找到与「{query}」相关的笔记。",
    "en-US": "No notes matched \"{query}\".",
  },
  "view.emptyDefaultDesc": {
    "zh-CN": "用纯粹的 Markdown 自由记录想法、会议纪要与技术沉淀。",
    "en-US": "Capture ideas, meeting notes, and docs in pure Markdown.",
  },
  "view.newPrivateNote": { "zh-CN": "新建私密笔记", "en-US": "New Private Note" },
  "view.newNoteAction": { "zh-CN": "新建一篇笔记", "en-US": "New Note" },
  "view.newFromTemplate": { "zh-CN": "从模板新建", "en-US": "From Template" },
  "view.viewAllNotes": { "zh-CN": "查看全部笔记", "en-US": "View All Notes" },
  "view.dropNoteOverlay": {
    "zh-CN": "松开鼠标即可导入 Markdown / 文本笔记",
    "en-US": "Release to import Markdown / text notes",
  },
  "view.dropNoteOverlayHint": {
    "zh-CN": "支持 .md、.markdown、.txt（可同时拖入多个文件）",
    "en-US": "Supports .md, .markdown, .txt (multiple files supported)",
  },
  "view.aiPromptNoteInstruction": {
    "zh-CN": "针对当前笔记《{title}》：{instruction}",
    "en-US": "For the current note \"{title}\": {instruction}",
  },

  // Sidebar
  "sidebar.navAria": { "zh-CN": "笔记导航与列表", "en-US": "Notes navigation and list" },
  "sidebar.collapseWithShortcut": {
    "zh-CN": "收起侧边栏 ({shortcut})",
    "en-US": "Collapse sidebar ({shortcut})",
  },
  "sidebar.resizeAria": { "zh-CN": "调整侧边栏宽度", "en-US": "Resize sidebar" },
  "sidebar.resizeTooltip": {
    "zh-CN": "拖动调整宽度，双击恢复默认宽度",
    "en-US": "Drag to resize, double-click to reset width",
  },
  "sidebar.searchPlaceholder": {
    "zh-CN": "搜索笔记标题、内容或标签...",
    "en-US": "Search notes, content, or tags...",
  },
  "sidebar.searchAria": { "zh-CN": "搜索笔记", "en-US": "Search notes" },
  "sidebar.clearSearch": { "zh-CN": "清空搜索", "en-US": "Clear search" },
  "sidebar.filterAll": { "zh-CN": "全部笔记", "en-US": "All Notes" },
  "sidebar.filterStarred": { "zh-CN": "星标收藏", "en-US": "Favorites" },
  "sidebar.filterPrivate": { "zh-CN": "私密笔记", "en-US": "Private" },
  "sidebar.filterTrash": { "zh-CN": "回收站", "en-US": "Trash" },
  "sidebar.lockAllTitle": {
    "zh-CN": "锁定全部已解锁的私密笔记",
    "en-US": "Lock all unlocked private notes",
  },
  "sidebar.lockAll": { "zh-CN": "全部上锁", "en-US": "Lock All" },
  "sidebar.tags": { "zh-CN": "标签", "en-US": "Tags" },
  "sidebar.clearTagFilter": { "zh-CN": "清除标签筛选 #{tag}", "en-US": "Clear tag #{tag}" },
  "sidebar.folders": { "zh-CN": "文件夹", "en-US": "Folders" },
  "sidebar.newRootFolder": { "zh-CN": "新建根文件夹", "en-US": "New Root Folder" },
  "sidebar.dropToRoot": { "zh-CN": "拖到此处移至根目录", "en-US": "Drop here to move to Root" },
  "sidebar.newFolderPlaceholder": { "zh-CN": "新文件夹名称...", "en-US": "New folder name..." },
  "sidebar.newSubfolderPlaceholder": { "zh-CN": "新建子文件夹...", "en-US": "New subfolder..." },
  "sidebar.confirmCreate": { "zh-CN": "确认创建", "en-US": "Create" },
  "sidebar.newNoteInFolder": { "zh-CN": "在此文件夹新建笔记", "en-US": "New note in folder" },
  "sidebar.newSubfolder": { "zh-CN": "新建子文件夹", "en-US": "New subfolder" },
  "sidebar.renameFolder": { "zh-CN": "重命名文件夹", "en-US": "Rename folder" },
  "sidebar.deleteFolder": { "zh-CN": "删除文件夹", "en-US": "Delete folder" },
  "sidebar.collapseSubfolders": { "zh-CN": "收起子文件夹", "en-US": "Collapse subfolders" },
  "sidebar.expandSubfolders": { "zh-CN": "展开子文件夹", "en-US": "Expand subfolders" },
  "sidebar.treeHeading": { "zh-CN": "目录树", "en-US": "Explorer" },
  "sidebar.searchResults": { "zh-CN": "搜索结果", "en-US": "Search" },
  "sidebar.emptyTrashBtn": { "zh-CN": "清空回收站", "en-US": "Empty Trash" },
  "sidebar.trashBannerCount": {
    "zh-CN": "共 {count} 篇已删除笔记",
    "en-US": "{count} item(s) in Trash",
  },
  "sidebar.emptyTrashTitle": {
    "zh-CN": "永久删除回收站中的全部笔记",
    "en-US": "Permanently delete all notes in Trash",
  },
  "sidebar.resetFilter": { "zh-CN": "重置", "en-US": "Reset" },
  "sidebar.sortUpdatedAt": { "zh-CN": "最近修改", "en-US": "Modified" },
  "sidebar.sortCreatedAt": { "zh-CN": "创建时间", "en-US": "Created" },
  "sidebar.sortTitle": { "zh-CN": "标题", "en-US": "Title" },
  "sidebar.sortTooltip": { "zh-CN": "排序方式：{label}", "en-US": "Sort by: {label}" },
  "sidebar.sortMenuAria": { "zh-CN": "选择笔记排序方式", "en-US": "Sort notes" },
  "sidebar.viewToggleAria": { "zh-CN": "视图切换", "en-US": "Switch view" },
  "sidebar.treeView": { "zh-CN": "树形视图", "en-US": "Tree view" },
  "sidebar.listView": { "zh-CN": "列表视图", "en-US": "List view" },
  "sidebar.emptyTrash": { "zh-CN": "回收站为空", "en-US": "Trash is empty" },
  "sidebar.emptyPrivate": { "zh-CN": "暂无私密笔记", "en-US": "No private notes" },
  "sidebar.emptySearch": { "zh-CN": "未找到匹配的笔记", "en-US": "No matching notes" },
  "sidebar.emptyNotes": { "zh-CN": "暂无笔记", "en-US": "No notes" },
  "sidebar.lockedSnippet": {
    "zh-CN": "已加密锁定 · 输入密码查看",
    "en-US": "Encrypted · Enter password to view",
  },
  "sidebar.blankNote": { "zh-CN": "空白笔记", "en-US": "Empty note" },
  "sidebar.renameNoteAria": { "zh-CN": "重命名笔记", "en-US": "Rename note" },
  "sidebar.lockedAria": { "zh-CN": "已加密锁定", "en-US": "Locked" },
  "sidebar.unlockedPrivateAria": {
    "zh-CN": "私密笔记（当前已解锁）",
    "en-US": "Private note (unlocked)",
  },
  "sidebar.moreActions": { "zh-CN": "更多操作", "en-US": "More actions" },
  "sidebar.newNoteBtn": { "zh-CN": "新建笔记", "en-US": "New" },
  "sidebar.templateBtn": { "zh-CN": "模板", "en-US": "Template" },
  "sidebar.importTitle": {
    "zh-CN": "导入 .md / .markdown / .txt 文件",
    "en-US": "Import .md / .markdown / .txt files",
  },
  "sidebar.importAria": { "zh-CN": "导入 Markdown 文件", "en-US": "Import Markdown files" },
  "drag.moveToTarget": { "zh-CN": "移至「{target}」", "en-US": "Move to \"{target}\"" },

  // Header
  "header.expandSidebar": { "zh-CN": "展开侧边栏", "en-US": "Expand sidebar" },
  "header.expandSidebarWithShortcut": {
    "zh-CN": "展开侧边栏 ({shortcut})",
    "en-US": "Expand sidebar ({shortcut})",
  },
  "header.collapseSidebar": { "zh-CN": "收起侧边栏", "en-US": "Collapse sidebar" },
  "header.focusMode": { "zh-CN": "专注模式", "en-US": "Focus" },
  "header.escToExit": { "zh-CN": "Esc 退出", "en-US": "Esc" },
  "header.notePathAria": { "zh-CN": "笔记路径", "en-US": "Note path" },
  "header.moveFolderTooltip": {
    "zh-CN": "移动到其他文件夹（当前：{folder}）",
    "en-US": "Move to folder (Current: {folder})",
  },
  "header.moveToFolder": { "zh-CN": "移动到文件夹", "en-US": "Move to Folder" },
  "header.privateLocked": { "zh-CN": "私密已锁定", "en-US": "Locked" },
  "header.changeVaultPassword": { "zh-CN": "修改私密密码", "en-US": "Change vault password" },
  "header.wordCountReadTime": {
    "zh-CN": "{words} 字 · {minutes} 分钟",
    "en-US": "{words} words · {minutes}m",
  },
  "header.lockNowTooltip": { "zh-CN": "立即锁定此私密笔记", "en-US": "Lock this private note now" },
  "header.lockNow": { "zh-CN": "立即锁定", "en-US": "Lock" },
  "header.unpin": { "zh-CN": "取消置顶", "en-US": "Unpin" },
  "header.pin": { "zh-CN": "置顶笔记", "en-US": "Pin note" },
  "header.unstar": { "zh-CN": "取消星标", "en-US": "Remove favorite" },
  "header.star": { "zh-CN": "加入星标", "en-US": "Add to favorites" },
  "header.hideHistory": { "zh-CN": "隐藏历史版本", "en-US": "Hide History" },
  "header.showHistory": { "zh-CN": "历史版本快照", "en-US": "History" },
  "header.editorModeAria": { "zh-CN": "编辑模式", "en-US": "Editor mode" },
  "header.richMode": { "zh-CN": "富文本", "en-US": "Rich" },
  "header.sourceMode": { "zh-CN": "源码", "en-US": "MD" },
  "header.markdownMode": { "zh-CN": "Markdown", "en-US": "Markdown" },
  "header.hideOutline": { "zh-CN": "隐藏文档大纲", "en-US": "Hide Outline" },
  "header.showOutline": { "zh-CN": "显示文档大纲", "en-US": "Outline" },
  "header.exitFocusTooltip": { "zh-CN": "退出专注模式 (Esc)", "en-US": "Exit Focus (Esc)" },
  "header.enterFocusTooltip": { "zh-CN": "进入专注模式", "en-US": "Focus Mode" },
  "header.exitFocusAria": { "zh-CN": "退出专注模式", "en-US": "Exit Focus" },
  "header.enterFocusAria": { "zh-CN": "进入专注模式", "en-US": "Focus Mode" },

  // ExportMenu
  "export.triggerTooltip": { "zh-CN": "导出与复制", "en-US": "Export & Copy" },
  "export.triggerLabel": { "zh-CN": "导出", "en-US": "Export" },
  "export.menuAria": { "zh-CN": "导出与复制菜单", "en-US": "Export and copy menu" },
  "export.sectionFile": { "zh-CN": "导出文件", "en-US": "Export File" },
  "export.markdown": { "zh-CN": "导出 Markdown (.md)", "en-US": "Export Markdown (.md)" },
  "export.html": { "zh-CN": "导出网页 (.html)", "en-US": "Export Web Page (.html)" },
  "export.printPdf": { "zh-CN": "打印 / 导出 PDF", "en-US": "Print / Export PDF" },
  "export.sectionClipboard": { "zh-CN": "复制到剪贴板", "en-US": "Copy to Clipboard" },
  "export.copyRichText": {
    "zh-CN": "复制富文本 (粘贴至微信/邮件)",
    "en-US": "Copy Rich Text (Email / Chat)",
  },
  "export.copyMarkdown": { "zh-CN": "复制 Markdown 源码", "en-US": "Copy Markdown Source" },
  "export.lastUpdated": { "zh-CN": "最后更新：{time}", "en-US": "Last updated: {time}" },

  // NoteContextMenu
  "context.menuAria": { "zh-CN": "笔记操作菜单", "en-US": "Note actions menu" },
  "context.restore": { "zh-CN": "恢复笔记", "en-US": "Restore" },
  "context.deletePermanently": { "zh-CN": "彻底删除", "en-US": "Delete Forever" },
  "context.unstar": { "zh-CN": "取消收藏", "en-US": "Remove Favorite" },
  "context.star": { "zh-CN": "收藏笔记", "en-US": "Add to Favorites" },
  "context.unpin": { "zh-CN": "取消置顶", "en-US": "Unpin" },
  "context.pin": { "zh-CN": "置顶笔记", "en-US": "Pin Note" },
  "context.moveTo": { "zh-CN": "移动到…", "en-US": "Move to..." },
  "context.selectFolderAria": { "zh-CN": "选择目标文件夹", "en-US": "Select target folder" },
  "context.moveToFolder": { "zh-CN": "移动到文件夹", "en-US": "Move to Folder" },
  "context.removePrivate": { "zh-CN": "取消私密保护", "en-US": "Remove Private Lock" },
  "context.makePrivate": { "zh-CN": "设为私密笔记", "en-US": "Make Private" },
  "context.rename": { "zh-CN": "重命名", "en-US": "Rename" },
  "context.duplicate": { "zh-CN": "复制副本", "en-US": "Duplicate" },
  "context.exportMd": { "zh-CN": "导出为 .md", "en-US": "Export as .md" },
  "context.moveToTrash": { "zh-CN": "移入回收站", "en-US": "Move to Trash" },

  // NoteInfoPopover
  "info.tooltip": { "zh-CN": "文档信息与页面设置", "en-US": "Note info & page layout" },
  "info.dialogAria": { "zh-CN": "文档统计与页面设置", "en-US": "Note stats and page layout" },
  "info.title": { "zh-CN": "文档信息", "en-US": "Note Info" },
  "info.words": { "zh-CN": "字数", "en-US": "Words" },
  "info.chars": { "zh-CN": "字符数", "en-US": "Characters" },
  "info.paragraphs": { "zh-CN": "段落数", "en-US": "Paragraphs" },
  "info.readingTime": { "zh-CN": "预计阅读", "en-US": "Read Time" },
  "info.readingMinutes": { "zh-CN": "{minutes} 分钟", "en-US": "{minutes} min" },
  "info.folder": { "zh-CN": "目录", "en-US": "Folder" },
  "info.created": { "zh-CN": "创建", "en-US": "Created" },
  "info.updated": { "zh-CN": "编辑", "en-US": "Updated" },
  "info.pageWidth": { "zh-CN": "页面宽度", "en-US": "Page Width" },
  "info.widthStandard": { "zh-CN": "标准纸面", "en-US": "Standard" },
  "info.widthWide": { "zh-CN": "宽屏视图", "en-US": "Wide" },

  // OutlinePanel
  "outline.title": { "zh-CN": "文档大纲", "en-US": "Outline" },
  "outline.emptyTitle": { "zh-CN": "暂无标题大纲", "en-US": "No headings yet" },
  "outline.emptyDescPrefix": { "zh-CN": "在正文中使用 ", "en-US": "Use " },
  "outline.emptyDescSuffix": {
    "zh-CN": " 添加标题后自动生成目录",
    "en-US": " headings in your note to build an outline automatically",
  },

  // PrivateLockModal
  "lockModal.errMinLen": { "zh-CN": "密码长度至少需要 4 位", "en-US": "Password must be at least 4 characters" },
  "lockModal.errMismatch": { "zh-CN": "两次输入的密码不一致", "en-US": "Passwords do not match" },
  "lockModal.errSetupFailed": { "zh-CN": "设置密码失败，请重试", "en-US": "Failed to set password. Please try again" },
  "lockModal.errEnterPassword": { "zh-CN": "请输入私密密码", "en-US": "Please enter your vault password" },
  "lockModal.errWrongPassword": { "zh-CN": "密码不正确，请重试", "en-US": "Incorrect password. Please try again" },
  "lockModal.errVerifyFailed": { "zh-CN": "验证失败，请重试", "en-US": "Verification failed. Please try again" },
  "lockModal.errEnterCurrent": { "zh-CN": "请输入当前私密密码", "en-US": "Please enter your current password" },
  "lockModal.errNewMinLen": { "zh-CN": "新密码长度至少需要 4 位", "en-US": "New password must be at least 4 characters" },
  "lockModal.errNewMismatch": { "zh-CN": "两次输入的新密码不一致", "en-US": "New passwords do not match" },
  "lockModal.errWrongCurrent": { "zh-CN": "当前密码不正确，请重新输入", "en-US": "Current password is incorrect" },
  "lockModal.errChangeFailed": { "zh-CN": "修改密码失败，请重试", "en-US": "Failed to update password. Please try again" },
  "lockModal.titleSetup": { "zh-CN": "设置私密笔记密码", "en-US": "Set Private Vault Password" },
  "lockModal.titleVerifyRemove": { "zh-CN": "验证私密密码", "en-US": "Verify Vault Password" },
  "lockModal.titleChange": { "zh-CN": "修改私密密码", "en-US": "Change Vault Password" },
  "lockModal.descSetupWithNote": {
    "zh-CN": "首次启用私密保护，请设置解锁密码以保护「{title}」。私密笔记不参与全局搜索，也不会写入 AI 上下文。",
    "en-US": "Set a vault password to encrypt \"{title}\". Private notes are excluded from global search and AI context.",
  },
  "lockModal.descSetup": {
    "zh-CN": "首次启用私密保护，请设置解锁密码。私密笔记不参与全局搜索，也不会写入 AI 上下文。",
    "en-US": "Set a vault password to enable encryption. Private notes are excluded from global search and AI context.",
  },
  "lockModal.descVerifyRemove": {
    "zh-CN": "请输入私密密码以验证身份并继续对「{title}」的操作。",
    "en-US": "Enter your vault password to verify your identity and continue for \"{title}\".",
  },
  "lockModal.descVerifySession": {
    "zh-CN": "请输入私密密码以解锁当前加密会话。",
    "en-US": "Enter your vault password to unlock encryption for this session.",
  },
  "lockModal.descChange": {
    "zh-CN": "修改后的密码将立即应用于所有私密笔记的解锁验证。",
    "en-US": "The new password will immediately re-encrypt all private notes.",
  },
  "lockModal.submitSetup": { "zh-CN": "保存密码并启用", "en-US": "Save & Enable" },
  "lockModal.submitVerifyRemove": { "zh-CN": "确认验证", "en-US": "Verify" },
  "lockModal.submitChange": { "zh-CN": "确认修改密码", "en-US": "Update Password" },
  "lockModal.closeAria": { "zh-CN": "关闭弹窗", "en-US": "Close modal" },
  "lockModal.currentPassword": { "zh-CN": "当前密码", "en-US": "Current Password" },
  "lockModal.hintPrefix": { "zh-CN": "提示：{hint}", "en-US": "Hint: {hint}" },
  "lockModal.currentPlaceholder": { "zh-CN": "输入原私密密码", "en-US": "Enter current password" },
  "lockModal.hidePassword": { "zh-CN": "隐藏密码", "en-US": "Hide password" },
  "lockModal.showPassword": { "zh-CN": "显示密码", "en-US": "Show password" },
  "lockModal.vaultPassword": { "zh-CN": "私密密码", "en-US": "Vault Password" },
  "lockModal.newPassword": { "zh-CN": "新密码", "en-US": "New Password" },
  "lockModal.minCharsHint": { "zh-CN": "至少 4 位字符", "en-US": "Min 4 characters" },
  "lockModal.enterVaultPlaceholder": { "zh-CN": "输入私密密码", "en-US": "Enter vault password" },
  "lockModal.setPasswordPlaceholder": { "zh-CN": "设置 4 位及以上密码", "en-US": "At least 4 characters" },
  "lockModal.confirmNewPassword": { "zh-CN": "确认新密码", "en-US": "Confirm New Password" },
  "lockModal.confirmPassword": { "zh-CN": "确认密码", "en-US": "Confirm Password" },
  "lockModal.confirmPlaceholder": { "zh-CN": "再次输入密码", "en-US": "Re-enter password" },
  "lockModal.newHintLabel": { "zh-CN": "新的密码提示（可选）", "en-US": "New Password Hint (Optional)" },
  "lockModal.hintLabel": { "zh-CN": "密码提示（可选）", "en-US": "Password Hint (Optional)" },
  "lockModal.hintPlaceholder": {
    "zh-CN": "例如：记忆线索（切勿直接写明密码）",
    "en-US": "e.g., a memory clue (never the password itself)",
  },

  // PrivateNoteGate
  "gate.errEmpty": { "zh-CN": "请输入私密密码", "en-US": "Please enter your password" },
  "gate.errWrong": { "zh-CN": "密码不正确，请重试", "en-US": "Incorrect password. Please try again" },
  "gate.errFailed": { "zh-CN": "解锁验证失败，请重试", "en-US": "Unlock failed. Please try again" },
  "gate.subtitle": {
    "zh-CN": "此笔记已启用私密保护 · 仅在当前会话解锁，未写入全局搜索与 AI 上下文",
    "en-US": "Protected private note · Unlocked for this session only; excluded from search & AI context",
  },
  "gate.hint": { "zh-CN": "密码提示：{hint}", "en-US": "Password hint: {hint}" },
  "gate.placeholder": { "zh-CN": "输入私密笔记密码...", "en-US": "Enter vault password..." },
  "gate.passwordAria": { "zh-CN": "私密笔记密码", "en-US": "Private note password" },
  "gate.verifying": { "zh-CN": "正在验证...", "en-US": "Verifying..." },
  "gate.unlock": { "zh-CN": "解锁查看", "en-US": "Unlock Note" },

  // TemplatePickerModal
  "tplModal.title": { "zh-CN": "从模板新建笔记", "en-US": "New Note from Template" },
  "tplModal.subtitle": {
    "zh-CN": "所有模板均为纯 GFM Markdown 结构，创建后可自由编辑调整",
    "en-US": "All templates use pure GFM Markdown and can be freely customized after creation",
  },
  "tplModal.closeAria": { "zh-CN": "关闭模板弹窗", "en-US": "Close template picker" },
  "tplModal.blankName": { "zh-CN": "空白笔记", "en-US": "Blank Note" },
  "tplModal.blankDesc": {
    "zh-CN": "从空白画布自由撰写纯 Markdown 内容",
    "en-US": "Start from a clean canvas in pure Markdown",
  },
  "tplModal.featured": { "zh-CN": "精选办公模板", "en-US": "Featured Templates" },
  "tplModal.blankPreviewTitle": { "zh-CN": "空白 Markdown 笔记", "en-US": "Blank Markdown Note" },
  "tplModal.blankPreviewPrefix": {
    "zh-CN": "没有任何预设格式束缚，随时输入 ",
    "en-US": "Start freely with zero clutter. Type ",
  },
  "tplModal.blankPreviewSuffix": {
    "zh-CN": " 唤出斜杠命令插入标题、表格、任务列表与提示框。",
    "en-US": " anytime to insert headings, tables, checklists, and callouts.",
  },
  "tplModal.tip": {
    "zh-CN": "提示：双击左侧模板卡片也可直接创建",
    "en-US": "Tip: Double-click any template card to create immediately",
  },
  "tplModal.useTemplate": { "zh-CN": "使用此模板创建", "en-US": "Use Template" },
  "tplModal.createBlank": { "zh-CN": "创建空白笔记", "en-US": "Create Blank Note" },

  // VersionHistoryDrawer
  "history.title": { "zh-CN": "历史版本快照", "en-US": "Version History" },
  "history.saveTooltip": { "zh-CN": "保存当前内容为手动快照", "en-US": "Save current state as a snapshot" },
  "history.saveBtn": { "zh-CN": "保存快照", "en-US": "Save" },
  "history.closeAria": { "zh-CN": "关闭历史抽屉", "en-US": "Close version history" },
  "history.privateTitle": { "zh-CN": "私密笔记保护中", "en-US": "Private Note Protected" },
  "history.privateDesc": {
    "zh-CN": "为保障私密性，私密笔记不留存明文历史快照",
    "en-US": "For your privacy, plaintext version snapshots are not saved for private notes.",
  },
  "history.emptyTitle": { "zh-CN": "暂无历史快照", "en-US": "No snapshots yet" },
  "history.emptyDesc": {
    "zh-CN": "编辑过程中会自动留存关键版本，您也可以随时点击上方「保存快照」手动记录当前进度。",
    "en-US": "Snapshots are saved automatically as you edit, or click \"Save\" above anytime.",
  },
  "history.emptySnippet": { "zh-CN": "空白内容", "en-US": "Empty content" },
  "history.previewMeta": { "zh-CN": "版本预览 · {words} 字", "en-US": "Preview · {words} words" },
  "history.restoreBtn": { "zh-CN": "恢复此版本", "en-US": "Restore" },
  "history.emptyBody": { "zh-CN": "该快照正文为空", "en-US": "This snapshot has no content" },

  // CalloutExtension
  "callout.tip.label": { "zh-CN": "提示", "en-US": "Tip" },
  "callout.tip.menuLabel": { "zh-CN": "提示块", "en-US": "Tip Callout" },
  "callout.tip.desc": { "zh-CN": "技巧、灵感与最佳实践", "en-US": "Tips, ideas & best practices" },
  "callout.info.label": { "zh-CN": "注意", "en-US": "Note" },
  "callout.info.menuLabel": { "zh-CN": "注意块", "en-US": "Note Callout" },
  "callout.info.desc": { "zh-CN": "补充说明与背景信息", "en-US": "Additional context & notes" },
  "callout.success.label": { "zh-CN": "结论", "en-US": "Important" },
  "callout.success.menuLabel": { "zh-CN": "结论块", "en-US": "Important Callout" },
  "callout.success.desc": { "zh-CN": "核心结论与确认要点", "en-US": "Key takeaways & decisions" },
  "callout.warning.label": { "zh-CN": "警告", "en-US": "Warning" },
  "callout.warning.menuLabel": { "zh-CN": "警告块", "en-US": "Warning Callout" },
  "callout.warning.desc": { "zh-CN": "风险提醒与关键约束", "en-US": "Risks & critical constraints" },
  "callout.cycleTooltip": {
    "zh-CN": "点击切换提示块类型（提示 / 注意 / 结论 / 警告）",
    "en-US": "Click to cycle callout type (Tip / Note / Important / Warning)",
  },
  "callout.switcherAria": { "zh-CN": "切换提示块类型", "en-US": "Switch callout type" },
  "callout.switchTo": { "zh-CN": "切换为{label}", "en-US": "Switch to {label}" },

  // CodeBlockView
  "code.plainText": { "zh-CN": "纯文本", "en-US": "Plain Text" },
  "code.langAria": { "zh-CN": "代码块语言", "en-US": "Code block language" },
  "code.copiedTooltip": { "zh-CN": "已复制到剪贴板", "en-US": "Copied to clipboard" },
  "code.copyTooltip": { "zh-CN": "复制代码", "en-US": "Copy code" },

  // EditorToolbar & TableContextBar
  "toolbar.color.default": { "zh-CN": "默认颜色", "en-US": "Default" },
  "toolbar.color.blue": { "zh-CN": "办公蓝", "en-US": "Office Blue" },
  "toolbar.color.red": { "zh-CN": "警示红", "en-US": "Alert Red" },
  "toolbar.color.green": { "zh-CN": "森林绿", "en-US": "Forest Green" },
  "toolbar.color.amber": { "zh-CN": "琥珀橙", "en-US": "Amber" },
  "toolbar.color.violet": { "zh-CN": "紫罗兰", "en-US": "Violet" },
  "toolbar.color.cyan": { "zh-CN": "青蓝色", "en-US": "Cyan" },
  "toolbar.color.slate": { "zh-CN": "石板灰", "en-US": "Slate" },
  "toolbar.highlight.yellow": { "zh-CN": "柠檬黄", "en-US": "Lemon" },
  "toolbar.highlight.green": { "zh-CN": "薄荷绿", "en-US": "Mint" },
  "toolbar.highlight.blue": { "zh-CN": "晴空蓝", "en-US": "Sky" },
  "toolbar.highlight.pink": { "zh-CN": "樱花粉", "en-US": "Blossom" },
  "toolbar.highlight.purple": { "zh-CN": "薰衣草紫", "en-US": "Lavender" },
  "toolbar.highlight.orange": { "zh-CN": "暖杏橙", "en-US": "Apricot" },
  "toolbar.insertCallout": { "zh-CN": "插入提示块", "en-US": "Insert Callout" },
  "toolbar.insertCalloutTooltip": { "zh-CN": "插入提示块 (Callout)", "en-US": "Insert Callout" },
  "toolbar.convertToParagraph": { "zh-CN": "转为普通段落", "en-US": "Convert to Paragraph" },
  "toolbar.textColor": { "zh-CN": "文字颜色", "en-US": "Text Color" },
  "toolbar.resetColor": { "zh-CN": "恢复默认颜色", "en-US": "Reset Color" },
  "toolbar.highlightBg": { "zh-CN": "高亮背景色", "en-US": "Highlight Color" },
  "toolbar.clearHighlight": { "zh-CN": "清除高亮", "en-US": "Clear Highlight" },
  "toolbar.linkTitle": { "zh-CN": "插入或编辑链接", "en-US": "Insert or Edit Link" },
  "toolbar.removeLink": { "zh-CN": "移除当前链接", "en-US": "Remove Link" },
  "toolbar.insertImage": { "zh-CN": "插入图片", "en-US": "Insert Image" },
  "toolbar.uploadLocalImage": { "zh-CN": "上传本地图片", "en-US": "Upload Local Image" },
  "toolbar.pasteImageUrl": { "zh-CN": "粘贴图片链接", "en-US": "Paste Image URL" },
  "toolbar.tableHoverTitle": {
    "zh-CN": "插入表格 · {rows} × {cols}",
    "en-US": "Insert Table · {rows} × {cols}",
  },
  "toolbar.selectTableSize": { "zh-CN": "选择表格尺寸", "en-US": "Select Table Size" },
  "toolbar.withHeader": { "zh-CN": "含表头", "en-US": "With header" },
  "toolbar.tableGridAria": { "zh-CN": "选择表格行列数", "en-US": "Select table dimensions" },
  "toolbar.tableCellTitle": { "zh-CN": "{rows} 行 × {cols} 列", "en-US": "{rows} × {cols}" },
  "toolbar.tableCellAria": {
    "zh-CN": "插入 {rows} 行 {cols} 列 表格",
    "en-US": "Insert {rows} by {cols} table",
  },
  "toolbar.rows": { "zh-CN": "行", "en-US": "R" },
  "toolbar.cols": { "zh-CN": "列", "en-US": "C" },
  "toolbar.rowsAria": { "zh-CN": "表格行数", "en-US": "Table rows" },
  "toolbar.colsAria": { "zh-CN": "表格列数", "en-US": "Table columns" },
  "toolbar.mdSourceAria": { "zh-CN": "Markdown 源码工具栏", "en-US": "Markdown source toolbar" },
  "toolbar.mdSourceMode": { "zh-CN": "Markdown 源码模式", "en-US": "Markdown Source" },
  "toolbar.mdSourceHint": {
    "zh-CN": "· 支持 GFM 语法与 Tab 缩进",
    "en-US": "· GFM syntax & Tab indent",
  },
  "toolbar.findReplaceTooltip": { "zh-CN": "查找替换 (Ctrl+F)", "en-US": "Find & Replace (Ctrl+F)" },
  "toolbar.findReplace": { "zh-CN": "查找替换", "en-US": "Find" },
  "toolbar.readOnlyAria": { "zh-CN": "只读工具栏", "en-US": "Read-only toolbar" },
  "toolbar.readOnlyMode": { "zh-CN": "只读预览模式", "en-US": "Read-only Preview" },
  "toolbar.findInNoteTooltip": { "zh-CN": "文档内查找 (Ctrl+F)", "en-US": "Find in Note (Ctrl+F)" },
  "toolbar.find": { "zh-CN": "查找", "en-US": "Find" },
  "toolbar.formatAria": { "zh-CN": "文档格式工具栏", "en-US": "Formatting toolbar" },
  "toolbar.undo": { "zh-CN": "撤销 (Ctrl+Z)", "en-US": "Undo (Ctrl+Z)" },
  "toolbar.redo": { "zh-CN": "重做 (Ctrl+Y)", "en-US": "Redo (Ctrl+Y)" },
  "toolbar.h1Tooltip": { "zh-CN": "一级标题 (Ctrl+Alt+1)", "en-US": "Heading 1 (Ctrl+Alt+1)" },
  "toolbar.h1": { "zh-CN": "一级标题", "en-US": "Heading 1" },
  "toolbar.h2Tooltip": { "zh-CN": "二级标题 (Ctrl+Alt+2)", "en-US": "Heading 2 (Ctrl+Alt+2)" },
  "toolbar.h2": { "zh-CN": "二级标题", "en-US": "Heading 2" },
  "toolbar.h3Tooltip": { "zh-CN": "三级标题 (Ctrl+Alt+3)", "en-US": "Heading 3 (Ctrl+Alt+3)" },
  "toolbar.h3": { "zh-CN": "三级标题", "en-US": "Heading 3" },
  "toolbar.h4Tooltip": { "zh-CN": "四级标题 (Ctrl+Alt+4)", "en-US": "Heading 4 (Ctrl+Alt+4)" },
  "toolbar.h4": { "zh-CN": "四级标题", "en-US": "Heading 4" },
  "toolbar.bodyTooltip": { "zh-CN": "正文段落 (Ctrl+Alt+0)", "en-US": "Normal Text (Ctrl+Alt+0)" },
  "toolbar.body": { "zh-CN": "正文", "en-US": "Text" },
  "toolbar.bold": { "zh-CN": "加粗 (Ctrl+B)", "en-US": "Bold (Ctrl+B)" },
  "toolbar.boldShort": { "zh-CN": "加粗", "en-US": "Bold" },
  "toolbar.italic": { "zh-CN": "斜体 (Ctrl+I)", "en-US": "Italic (Ctrl+I)" },
  "toolbar.italicShort": { "zh-CN": "斜体", "en-US": "Italic" },
  "toolbar.underline": { "zh-CN": "下划线 (Ctrl+U)", "en-US": "Underline (Ctrl+U)" },
  "toolbar.strike": { "zh-CN": "删除线", "en-US": "Strikethrough" },
  "toolbar.inlineCode": { "zh-CN": "行内代码", "en-US": "Inline Code" },
  "toolbar.superscript": { "zh-CN": "上标", "en-US": "Superscript" },
  "toolbar.subscript": { "zh-CN": "下标", "en-US": "Subscript" },
  "toolbar.highlight": { "zh-CN": "背景高亮", "en-US": "Highlight" },
  "toolbar.highlightShort": { "zh-CN": "高亮", "en-US": "Highlight" },
  "toolbar.clearFormatting": { "zh-CN": "清除格式", "en-US": "Clear Formatting" },
  "toolbar.alignLeft": { "zh-CN": "左对齐", "en-US": "Align Left" },
  "toolbar.alignCenter": { "zh-CN": "居中对齐", "en-US": "Align Center" },
  "toolbar.alignRight": { "zh-CN": "右对齐", "en-US": "Align Right" },
  "toolbar.bulletList": { "zh-CN": "无序列表", "en-US": "Bullet List" },
  "toolbar.orderedList": { "zh-CN": "有序列表", "en-US": "Numbered List" },
  "toolbar.taskList": { "zh-CN": "待办清单", "en-US": "Task List" },
  "toolbar.blockquote": { "zh-CN": "引用块", "en-US": "Blockquote" },
  "toolbar.codeBlock": { "zh-CN": "代码块", "en-US": "Code Block" },
  "toolbar.hr": { "zh-CN": "水平分割线", "en-US": "Horizontal Rule" },
  "toolbar.insertTableTooltip": { "zh-CN": "插入表格（自定义行列数）", "en-US": "Insert Table" },
  "toolbar.insertTable": { "zh-CN": "插入表格", "en-US": "Insert Table" },
  "toolbar.formatPainter": { "zh-CN": "格式刷", "en-US": "Format Painter" },
  "toolbar.formatPainterTooltip": {
    "zh-CN": "格式刷（单击刷一次 · 双击锁定连续刷 · Esc 退出）",
    "en-US": "Format Painter (Click once · Double-click to lock · Esc to exit)",
  },
  "toolbar.formatPainterActive": {
    "zh-CN": "格式刷已开启：选中或点击文字即可应用（Esc 退出）",
    "en-US": "Format Painter active: select or click text to apply (Esc to exit)",
  },
  "toolbar.formatPainterLocked": {
    "zh-CN": "格式刷已锁定：可连续应用多处（再点一次或按 Esc 退出）",
    "en-US": "Format Painter locked: apply repeatedly (click again or Esc to exit)",
  },
  "toolbar.moreHeadings": { "zh-CN": "标题与正文", "en-US": "Headings & Text" },
  "toolbar.moreHeadingsTooltip": {
    "zh-CN": "更多标题与正文 (H1–H4 / 正文)",
    "en-US": "More headings & normal text (H1–H4 / Text)",
  },
  "toolbar.moreTextStyles": { "zh-CN": "更多文字样式", "en-US": "More Text Styles" },
  "toolbar.moreTextStylesTooltip": {
    "zh-CN": "更多文字样式（行内代码 / 上标 / 下标）",
    "en-US": "More text styles (Inline Code / Superscript / Subscript)",
  },
  "toolbar.applyLastTextColor": {
    "zh-CN": "一键套用文字颜色（点右侧箭头选色）",
    "en-US": "Apply text color (click arrow for palette)",
  },
  "toolbar.chooseTextColor": { "zh-CN": "选择文字颜色", "en-US": "Choose text color" },
  "toolbar.applyLastHighlight": {
    "zh-CN": "一键套用高亮背景（点右侧箭头选色）",
    "en-US": "Apply highlight color (click arrow for palette)",
  },
  "toolbar.chooseHighlight": { "zh-CN": "选择高亮颜色", "en-US": "Choose highlight color" },
  "toolbar.listsMenu": { "zh-CN": "列表", "en-US": "Lists" },
  "toolbar.listsMenuTooltip": {
    "zh-CN": "列表（无序列表 / 有序列表）",
    "en-US": "Lists (Bullet / Numbered)",
  },
  "toolbar.blocksMenu": { "zh-CN": "引用与区块", "en-US": "Quote & Blocks" },
  "toolbar.blocksMenuTooltip": {
    "zh-CN": "引用 / 提示块 / 分割线",
    "en-US": "Quote / Callout / Divider",
  },
  "toolbar.calloutGroupTitle": { "zh-CN": "提示块 (Callout)", "en-US": "Callout Blocks" },
  "toolbar.alignMenu": { "zh-CN": "对齐方式", "en-US": "Text Alignment" },
  "toolbar.alignMenuTooltip": {
    "zh-CN": "对齐方式（左对齐 / 居中 / 右对齐）",
    "en-US": "Text Alignment (Left / Center / Right)",
  },
  "tableBar.aria": { "zh-CN": "表格编辑操作栏", "en-US": "Table editing toolbar" },
  "tableBar.label": { "zh-CN": "表格", "en-US": "Table" },
  "tableBar.askAiTooltip": {
    "zh-CN": "使用 AI 汇总、核对或优化当前表格",
    "en-US": "Summarize, audit, or polish this table with AI",
  },
  "tableBar.askAi": { "zh-CN": "问 AI", "en-US": "Ask AI" },
  "tableBar.addRowBeforeTitle": { "zh-CN": "在当前行上方插入一行", "en-US": "Insert row above" },
  "tableBar.addRowBefore": { "zh-CN": "+上方行", "en-US": "+Row Above" },
  "tableBar.addRowAfterTitle": { "zh-CN": "在当前行下方插入一行", "en-US": "Insert row below" },
  "tableBar.addRowAfter": { "zh-CN": "+下方行", "en-US": "+Row Below" },
  "tableBar.deleteRowTitle": { "zh-CN": "删除当前行", "en-US": "Delete current row" },
  "tableBar.deleteRow": { "zh-CN": "-删除行", "en-US": "-Row" },
  "tableBar.addColBeforeTitle": { "zh-CN": "在当前列左侧插入一列", "en-US": "Insert column left" },
  "tableBar.addColBefore": { "zh-CN": "+左侧列", "en-US": "+Col Left" },
  "tableBar.addColAfterTitle": { "zh-CN": "在当前列右侧插入一列", "en-US": "Insert column right" },
  "tableBar.addColAfter": { "zh-CN": "+右侧列", "en-US": "+Col Right" },
  "tableBar.deleteColTitle": { "zh-CN": "删除当前列", "en-US": "Delete current column" },
  "tableBar.deleteCol": { "zh-CN": "-删除列", "en-US": "-Col" },
  "tableBar.toggleHeaderTitle": { "zh-CN": "切换首行表头样式", "en-US": "Toggle header row" },
  "tableBar.toggleHeader": { "zh-CN": "切换表头", "en-US": "Header" },
  "tableBar.deleteTableTitle": { "zh-CN": "删除整个表格", "en-US": "Delete entire table" },
  "tableBar.deleteTable": { "zh-CN": "删除表格", "en-US": "Delete" },
  "tableBar.rowMenu": { "zh-CN": "行", "en-US": "Row" },
  "tableBar.colMenu": { "zh-CN": "列", "en-US": "Column" },
  "tableBar.moreMenu": { "zh-CN": "更多表格操作", "en-US": "More table actions" },
  "tableBar.moveRowUp": { "zh-CN": "向上移动行", "en-US": "Move row up" },
  "tableBar.moveRowDown": { "zh-CN": "向下移动行", "en-US": "Move row down" },
  "tableBar.duplicateRow": { "zh-CN": "复制当前行", "en-US": "Duplicate row" },
  "tableBar.moveColLeft": { "zh-CN": "向左移动列", "en-US": "Move column left" },
  "tableBar.moveColRight": { "zh-CN": "向右移动列", "en-US": "Move column right" },
  "tableBar.sortAsc": { "zh-CN": "按当前列升序", "en-US": "Sort column A→Z / 0→9" },
  "tableBar.sortDesc": { "zh-CN": "按当前列降序", "en-US": "Sort column Z→A / 9→0" },
  "tableBar.alignLeft": { "zh-CN": "左对齐", "en-US": "Align left" },
  "tableBar.alignCenter": { "zh-CN": "居中对齐", "en-US": "Align center" },
  "tableBar.alignRight": { "zh-CN": "右对齐", "en-US": "Align right" },
  "tableBar.copyTsv": { "zh-CN": "复制表格 (粘贴到 Excel)", "en-US": "Copy table (Excel / TSV)" },
  "tableBar.copyMarkdown": { "zh-CN": "复制 Markdown 源码", "en-US": "Copy as Markdown" },
  "tableBar.copiedTsv": { "zh-CN": "已复制表格，可直接粘贴到 Excel / WPS", "en-US": "Table copied for Excel / Sheets" },
  "tableBar.copiedMarkdown": { "zh-CN": "已复制 Markdown 表格源码", "en-US": "Markdown table copied" },
  "tableBar.clearCells": { "zh-CN": "清空选中单元格", "en-US": "Clear selected cells" },
  "tableBar.addRowEdgeTitle": { "zh-CN": "在表格末尾追加一行", "en-US": "Append row at bottom" },
  "tableBar.addColEdgeTitle": { "zh-CN": "在表格右侧追加一列", "en-US": "Append column on right" },
  "tableBar.contextMenuAria": { "zh-CN": "表格单元格快捷菜单", "en-US": "Table cell context menu" },
  "tableBar.askAiSelection": { "zh-CN": "问 AI 处理选区", "en-US": "Ask AI on selection" },
  "tableBar.selectionCells": { "zh-CN": "已选 {count} 格", "en-US": "{count} cells selected" },
  "tableBar.selectionCellsWithCol": { "zh-CN": "已选 {count} 格 · {col}", "en-US": "{count} cells · {col}" },
  "tableBar.selectionSingleCell": { "zh-CN": "第 {row} 行 · {col}", "en-US": "Row {row} · {col}" },
  "tableBar.colFallback": { "zh-CN": "第 {col} 列", "en-US": "Col {col}" },

  // FindReplaceBar
  "find.barAria": { "zh-CN": "文档内查找与替换", "en-US": "Find and replace in note" },
  "find.placeholder": { "zh-CN": "查找内容...", "en-US": "Find..." },
  "find.inputAria": { "zh-CN": "查找内容", "en-US": "Find text" },
  "find.prevTooltip": { "zh-CN": "上一个匹配 (Shift+Enter)", "en-US": "Previous match (Shift+Enter)" },
  "find.nextTooltip": { "zh-CN": "下一个匹配 (Enter)", "en-US": "Next match (Enter)" },
  "find.replacePlaceholder": { "zh-CN": "替换为...", "en-US": "Replace with..." },
  "find.replaceInputAria": { "zh-CN": "替换为", "en-US": "Replace text" },
  "find.replace": { "zh-CN": "替换", "en-US": "Replace" },
  "find.replaceAll": { "zh-CN": "全部替换", "en-US": "Replace All" },
  "find.expandReplace": { "zh-CN": "展开替换 (Ctrl+H)", "en-US": "Show replace (Ctrl+H)" },
  "find.collapseReplace": { "zh-CN": "收起替换", "en-US": "Hide replace" },
  "find.closeTooltip": { "zh-CN": "关闭查找栏 (Esc / Ctrl+F)", "en-US": "Close find bar (Esc / Ctrl+F)" },
  "find.closeAria": { "zh-CN": "关闭查找栏", "en-US": "Close find bar" },

  // SelectionBubbleBar
  "bubble.aria": { "zh-CN": "选区快捷工具栏", "en-US": "Selection formatting bar" },
  "bubble.applyLink": { "zh-CN": "应用链接", "en-US": "Apply link" },
  "bubble.removeLink": { "zh-CN": "移除链接", "en-US": "Remove link" },
  "bubble.setLink": { "zh-CN": "设置链接", "en-US": "Link" },
  "bubble.askAiTooltip": {
    "zh-CN": "使用行内 AI 处理选中内容",
    "en-US": "Edit selection with Inline AI",
  },
  "bubble.askAi": { "zh-CN": "问 AI", "en-US": "Ask AI" },
  "bubble.aiQuickActions": { "zh-CN": "AI 助手快捷操作", "en-US": "AI Assistant quick actions" },
  "bubble.aiMenuTitle": { "zh-CN": "AI 助手选段快捷操作", "en-US": "AI Assistant Selection Actions" },
  "bubble.polishLabel": { "zh-CN": "润色选段", "en-US": "Polish Writing" },
  "bubble.polishDesc": { "zh-CN": "优化措辞与表达流畅度", "en-US": "Improve clarity and flow" },
  "bubble.polishPrompt": {
    "zh-CN": "润色该选段的语言表达与流畅度，保持原意不变，直接输出修改后的正文。",
    "en-US": "Polish the wording and flow of this selection while preserving its meaning. Output only the revised text.",
  },
  "bubble.conciseLabel": { "zh-CN": "精简表达", "en-US": "Make Concise" },
  "bubble.conciseDesc": { "zh-CN": "压缩冗余，保留核心信息", "en-US": "Trim fluff, keep key points" },
  "bubble.concisePrompt": {
    "zh-CN": "精简该选段的表达，去除冗余词句并保留核心信息，直接输出修改后的正文。",
    "en-US": "Make this selection more concise by removing redundancy while keeping key points. Output only the revised text.",
  },
  "bubble.translateLabel": { "zh-CN": "翻译为英文", "en-US": "Translate to Chinese" },
  "bubble.translateDesc": { "zh-CN": "译为自然地道的英文", "en-US": "Translate into natural Chinese" },
  "bubble.translatePrompt": {
    "zh-CN": "将该选段准确翻译为地道、自然的英文，直接输出译文。",
    "en-US": "Translate this selection accurately into natural, idiomatic Simplified Chinese. Output only the translation.",
  },

  // ImageBubbleBar
  "imageBar.aria": { "zh-CN": "图片快捷操作栏", "en-US": "Image actions toolbar" },
  "imageBar.askAiTooltip": {
    "zh-CN": "使用 AI 识别或针对此图片提问",
    "en-US": "Analyze or ask AI about this image",
  },
  "imageBar.askAi": { "zh-CN": "AI 识别 / 提问", "en-US": "Ask AI" },
  "imageBar.ocrTooltip": { "zh-CN": "一键提取图片中的文字 (OCR)", "en-US": "Extract text from image (OCR)" },
  "imageBar.ocrLabel": { "zh-CN": "提取文字", "en-US": "Extract Text" },
  "imageBar.ocrPrompt": {
    "zh-CN": "请准确识别并提取图片中的全部文字内容，尽量保留原有段落、列表或表格结构，以标准 Markdown 输出。",
    "en-US": "Accurately extract all text from this image, preserving paragraphs, lists, or tables as standard Markdown.",
  },
  "imageBar.delete": { "zh-CN": "删除图片", "en-US": "Delete" },

  // InlineAiPopover
  "inlineAi.errOpFailed": { "zh-CN": "操作失败", "en-US": "Operation failed" },
  "inlineAi.errGeneric": {
    "zh-CN": "AI 生成失败，请检查模型配置后重试",
    "en-US": "AI generation failed. Check your model configuration and try again.",
  },
  "inlineAi.errUnavailable": {
    "zh-CN": "当前宿主环境暂未启用行内 AI 生成，可点击「转到 AI 助手」继续处理。",
    "en-US": "Inline AI is not enabled in this host. Click \"To Assistant\" instead.",
  },
  "inlineAi.errEmpty": {
    "zh-CN": "模型返回了空内容，请调整指令后重试。",
    "en-US": "The model returned empty output. Try adjusting your prompt.",
  },
  "inlineAi.kindTextTitle": { "zh-CN": "AI 选段助手", "en-US": "AI Writing Assistant" },
  "inlineAi.kindTextPlaceholder": {
    "zh-CN": "告诉 AI 你想做什么（如：改为更正式的语气、提炼要点）...",
    "en-US": "Tell AI what to do (e.g., make more formal, extract key points)...",
  },
  "inlineAi.kindTableTitle": { "zh-CN": "AI 表格助手", "en-US": "AI Table Assistant" },
  "inlineAi.kindTablePlaceholder": {
    "zh-CN": "告诉 AI 如何处理表格（如：增加占比列、按金额降序排列）...",
    "en-US": "Tell AI how to process the table (e.g., add % column, sort descending)...",
  },
  "inlineAi.kindImageTitle": { "zh-CN": "AI 识图助手", "en-US": "AI Vision Assistant" },
  "inlineAi.kindImagePlaceholder": {
    "zh-CN": "针对图片提问（如：提取表格数据、总结图表趋势）...",
    "en-US": "Ask about this image (e.g., extract table data, summarize chart trends)...",
  },
  "inlineAi.preset.polish": { "zh-CN": "润色表达", "en-US": "Polish" },
  "inlineAi.preset.concise": { "zh-CN": "精简压缩", "en-US": "Concise" },
  "inlineAi.preset.translate": { "zh-CN": "翻译为英文", "en-US": "Translate to Chinese" },
  "inlineAi.preset.expand": { "zh-CN": "扩写完善", "en-US": "Expand" },
  "inlineAi.preset.expandPrompt": {
    "zh-CN": "结合上下文适当扩写并完善该选段的细节与逻辑，使其更充实清晰，直接输出正文。",
    "en-US": "Expand this selection with clearer details and supporting logic while staying on topic. Output only the revised text.",
  },
  "inlineAi.preset.tableSum": { "zh-CN": "计算合计行", "en-US": "Add Totals Row" },
  "inlineAi.preset.tableSumPrompt": {
    "zh-CN": "请为该表格计算数值列的合计/汇总行，保持原有表头与列结构，仅输出更新后的完整标准 GFM Markdown 表格。",
    "en-US": "Calculate a totals/summary row for numeric columns in this table, keeping the original headers and columns. Output only the updated standard GFM Markdown table.",
  },
  "inlineAi.preset.tableAudit": { "zh-CN": "核对数值并汇总", "en-US": "Audit & Summarize" },
  "inlineAi.preset.tableAuditPrompt": {
    "zh-CN": "请核对该表格中的数值与计算是否准确，修正错误并补充汇总行，仅输出更新后的完整标准 GFM Markdown 表格。",
    "en-US": "Verify all numbers and calculations in this table, fix any errors, and add a summary row. Output only the updated standard GFM Markdown table.",
  },
  "inlineAi.preset.tableFormat": { "zh-CN": "优化表头与格式", "en-US": "Clean Formatting" },
  "inlineAi.preset.tableFormatPrompt": {
    "zh-CN": "请优化该表格的表头命名、数据格式与表述规范性，保持数据准确，仅输出更新后的完整标准 GFM Markdown 表格。",
    "en-US": "Improve the headers, number formatting, and wording of this table while preserving accuracy. Output only the updated standard GFM Markdown table.",
  },
  "inlineAi.preset.tableInsights": { "zh-CN": "提炼核心结论", "en-US": "Key Insights" },
  "inlineAi.preset.tableInsightsPrompt": {
    "zh-CN": "请分析该表格中的数据并提炼 3-5 条核心结论与关键发现，用简洁要点列出。",
    "en-US": "Analyze this table and summarize 3–5 key insights and takeaways as concise bullet points.",
  },
  "inlineAi.preset.imageOcr": { "zh-CN": "提取图中文字 (OCR)", "en-US": "Extract Text (OCR)" },
  "inlineAi.preset.imageExplain": { "zh-CN": "解读图片内容", "en-US": "Explain Image" },
  "inlineAi.preset.imageExplainPrompt": {
    "zh-CN": "请详细解读这张图片的核心内容、关键信息与要点，以清晰的结构化 Markdown 输出。",
    "en-US": "Explain the key content, information, and takeaways of this image in clear, structured Markdown.",
  },
  "inlineAi.preset.imageCaption": { "zh-CN": "生成图片说明", "en-US": "Write Caption" },
  "inlineAi.preset.imageCaptionPrompt": {
    "zh-CN": "请为这张图片撰写一段简洁专业的图注与内容说明，适合直接插入到笔记正文下方。",
    "en-US": "Write a concise, professional caption and description for this image suitable for inserting below it.",
  },
  "inlineAi.replaceTable": { "zh-CN": "替换表格", "en-US": "Replace Table" },
  "inlineAi.replaceSelection": { "zh-CN": "替换原文", "en-US": "Replace" },
  "inlineAi.charCount": { "zh-CN": "{count} 字", "en-US": "{count} chars" },
  "inlineAi.currentTable": { "zh-CN": "当前表格", "en-US": "Current table" },
  "inlineAi.currentImage": { "zh-CN": "当前图片", "en-US": "Current image" },
  "inlineAi.modelTooltip": { "zh-CN": "模型：{model}", "en-US": "Model: {model}" },
  "inlineAi.closeTooltip": { "zh-CN": "关闭 (Esc)", "en-US": "Close (Esc)" },
  "inlineAi.stopTooltip": { "zh-CN": "停止生成", "en-US": "Stop generating" },
  "inlineAi.sendTooltip": { "zh-CN": "发送给 AI (Enter)", "en-US": "Send to AI (Enter)" },
  "inlineAi.streaming": { "zh-CN": "AI 助手正在生成...", "en-US": "AI Assistant is generating..." },
  "inlineAi.escToAbort": { "zh-CN": "按 Esc 可中止", "en-US": "Press Esc to stop" },
  "inlineAi.stoppedNote": {
    "zh-CN": "已停止生成，可直接使用已生成内容或重试。",
    "en-US": "Generation stopped. You can use the partial output or retry.",
  },
  "inlineAi.insertBelow": { "zh-CN": "插入下方", "en-US": "Insert Below" },
  "inlineAi.continueSidebarTooltip": {
    "zh-CN": "在右侧 AI 助手中继续深入对话",
    "en-US": "Continue this conversation in AI Assistant",
  },
  "inlineAi.toSidebar": { "zh-CN": "转到 AI 助手", "en-US": "To Assistant" },
  "inlineAi.idleHint": {
    "zh-CN": "按 Enter 立即生成，Esc 关闭",
    "en-US": "Enter to generate, Esc to close",
  },
  "inlineAi.semanticMergeFallback": {
    "zh-CN": "改用语义合并内容",
    "en-US": "Merge content into one row",
  },
  "inlineAi.semanticMergePrompt": {
    "zh-CN": "不要尝试物理合并单元格，请将所选单元格/行的有效内容以清晰语义合并整理到同一行（如合并摘要或数值汇总），删除多余空行，仅输出更新后的标准 GFM Markdown 表格。",
    "en-US": "Do not attempt physical cell merging. Semantically consolidate the content of the selected cells/rows into a single clean row (summarizing text or summing numbers), remove redundant empty rows, and output only the updated standard GFM Markdown table.",
  },
  "inlineAi.keepOriginalTable": {
    "zh-CN": "保留原表",
    "en-US": "Keep Table",
  },

  // SlashMenu
  "slash.headerAria": { "zh-CN": "插入内容块", "en-US": "Insert block" },
  "slash.filterHeader": { "zh-CN": "筛选命令: /{query}", "en-US": "Filter: /{query}" },
  "slash.insertHeader": { "zh-CN": "插入内容块", "en-US": "Insert Block" },
  "slash.empty": { "zh-CN": "无匹配命令，按 Esc 关闭", "en-US": "No matching commands (Esc to close)" },
  "slash.aiHeader": { "zh-CN": "AI 助手", "en-US": "AI Assistant" },
  "slash.h1.label": { "zh-CN": "一级标题", "en-US": "Heading 1" },
  "slash.h1.desc": { "zh-CN": "大章节标题 (#)", "en-US": "Large section heading (#)" },
  "slash.h2.label": { "zh-CN": "二级标题", "en-US": "Heading 2" },
  "slash.h2.desc": { "zh-CN": "中章节标题 (##)", "en-US": "Medium section heading (##)" },
  "slash.h3.label": { "zh-CN": "三级标题", "en-US": "Heading 3" },
  "slash.h3.desc": { "zh-CN": "小节标题 (###)", "en-US": "Subsection heading (###)" },
  "slash.h4.label": { "zh-CN": "四级标题", "en-US": "Heading 4" },
  "slash.h4.desc": { "zh-CN": "细分子标题 (####)", "en-US": "Small heading (####)" },
  "slash.bullet.label": { "zh-CN": "无序列表", "en-US": "Bullet List" },
  "slash.bullet.desc": { "zh-CN": "项目符号列表 (-)", "en-US": "Bulleted list (-)" },
  "slash.ordered.label": { "zh-CN": "有序列表", "en-US": "Numbered List" },
  "slash.ordered.desc": { "zh-CN": "数字编号列表 (1.)", "en-US": "Numbered list (1.)" },
  "slash.task.label": { "zh-CN": "待办清单", "en-US": "Task List" },
  "slash.task.desc": { "zh-CN": "可勾选任务项 (- [ ])", "en-US": "Checklist items (- [ ])" },
  "slash.table.label": { "zh-CN": "表格", "en-US": "Table" },
  "slash.table.desc": {
    "zh-CN": "插入 3×3 表格（可输入 /表格 4x5 自定义）",
    "en-US": "Insert 3×3 table (type /table 4x5 for custom size)",
  },
  "slash.table.customLabel": { "zh-CN": "表格 ({rows}×{cols})", "en-US": "Table ({rows}×{cols})" },
  "slash.table.customDesc": {
    "zh-CN": "插入 {rows} 行 × {cols} 列 Markdown 表格",
    "en-US": "Insert {rows} × {cols} Markdown table",
  },
  "slash.quote.label": { "zh-CN": "引用块", "en-US": "Blockquote" },
  "slash.quote.desc": { "zh-CN": "重点摘要或备注 (>)", "en-US": "Quote or callout summary (>)" },
  "slash.callout.label": { "zh-CN": "提示块 (Callout)", "en-US": "Callout" },
  "slash.callout.desc": {
    "zh-CN": "醒目提示 / 注意 / 结论 / 警告卡片",
    "en-US": "Tip / Note / Important / Warning box",
  },
  "slash.code.label": { "zh-CN": "代码块", "en-US": "Code Block" },
  "slash.code.desc": { "zh-CN": "多行代码片段 (```)", "en-US": "Multi-line code snippet (```)" },
  "slash.hr.label": { "zh-CN": "分割线", "en-US": "Divider" },
  "slash.hr.desc": { "zh-CN": "水平内容分隔线 (---)", "en-US": "Horizontal divider (---)" },
  "slash.image.label": { "zh-CN": "插入图片", "en-US": "Image" },
  "slash.image.desc": { "zh-CN": "从本地选择图片嵌入", "en-US": "Embed a local image" },
  "slash.aiPolish.label": { "zh-CN": "AI 助手：润色当前笔记", "en-US": "AI Assistant: Polish Note" },
  "slash.aiPolish.desc": { "zh-CN": "优化语言表达与段落结构", "en-US": "Refine wording and structure" },
  "slash.aiPolish.prompt": {
    "zh-CN": "请润色当前笔记的语言表达与段落结构，保持原意并使其更加专业流畅。",
    "en-US": "Polish the wording and paragraph structure of the current note while keeping the original meaning.",
  },
  "slash.aiSummary.label": { "zh-CN": "AI 助手：提炼核心摘要", "en-US": "AI Assistant: Summarize Note" },
  "slash.aiSummary.desc": { "zh-CN": "提炼关键结论并列出要点", "en-US": "Extract key takeaways as bullets" },
  "slash.aiSummary.prompt": {
    "zh-CN": "请提炼当前笔记的核心摘要与关键结论，并以简洁要点列出。",
    "en-US": "Summarize the current note and list the key takeaways as concise bullet points.",
  },
  "slash.aiTodos.label": { "zh-CN": "AI 助手：提取待办事项", "en-US": "AI Assistant: Extract Tasks" },
  "slash.aiTodos.desc": { "zh-CN": "整理为 Markdown 任务清单", "en-US": "Build a Markdown task checklist" },
  "slash.aiTodos.prompt": {
    "zh-CN": "请从当前笔记中提取所有可执行待办事项，整理为标准 Markdown 任务清单。",
    "en-US": "Extract all actionable to-dos from the current note as a standard Markdown task list.",
  },
  "slash.aiContinue.label": { "zh-CN": "AI 助手：续写当前段落", "en-US": "AI Assistant: Continue Writing" },
  "slash.aiContinue.desc": { "zh-CN": "结合上下文自然续写下文", "en-US": "Continue naturally from context" },
  "slash.aiContinue.prompt": {
    "zh-CN": "请结合当前笔记的上下文与语气，自然续写下一段内容。",
    "en-US": "Naturally continue writing the next paragraph matching the current note's context and tone.",
  },

  // TiptapMarkdownEditor
  "editor.placeholder.body": {
    "zh-CN": "输入正文，或按 / 插入标题、列表、待办、表格...",
    "en-US": "Start writing, or press / for headings, lists, tasks, tables...",
  },
  "editor.placeholder.heading": { "zh-CN": "输入标题...", "en-US": "Heading..." },
  "editor.placeholder.markdown": {
    "zh-CN": "使用标准 GFM Markdown 编写笔记...",
    "en-US": "Write your note in standard GFM Markdown...",
  },
  "editor.dropImageOverlay": {
    "zh-CN": "松开鼠标即可插入图片到当前笔记",
    "en-US": "Release to insert image into this note",
  },
  "editor.inlineAiGeneratedRef": {
    "zh-CN": "参考生成结果",
    "en-US": "Generated draft",
  },

  // Mobile V3
  "mobile.notesTitle": { "zh-CN": "笔记", "en-US": "Notes" },
  "mobile.aiAssistantAria": { "zh-CN": "打开 AI 助手", "en-US": "Open AI Assistant" },
  "mobile.searchPlaceholder": { "zh-CN": "搜索笔记", "en-US": "Search notes" },
  "mobile.tabAll": { "zh-CN": "全部", "en-US": "All" },
  "mobile.tabStarred": { "zh-CN": "收藏", "en-US": "Starred" },
  "mobile.tabPrivate": { "zh-CN": "私密", "en-US": "Private" },
  "mobile.tabTrash": { "zh-CN": "回收站", "en-US": "Trash" },
  "mobile.pinnedBadge": { "zh-CN": "置顶", "en-US": "Pinned" },
  "mobile.lockedExcerpt": {
    "zh-CN": "已加密保护，解锁后查看正文",
    "en-US": "Encrypted — unlock to view content",
  },
  "mobile.backToList": { "zh-CN": "返回笔记列表", "en-US": "Back to notes" },
  "mobile.edit": { "zh-CN": "编辑", "en-US": "Edit" },
  "mobile.done": { "zh-CN": "完成", "en-US": "Done" },
  "mobile.wordCount": { "zh-CN": "{words} 字", "en-US": "{words} words" },
  "mobile.manageTags": { "zh-CN": "标签管理", "en-US": "Manage Tags" },
  "mobile.formatBarAria": { "zh-CN": "移动端格式工具栏", "en-US": "Mobile formatting toolbar" },
  "mobile.doneEditingAria": { "zh-CN": "完成编辑并收起键盘", "en-US": "Done editing" },
  "mobile.findInNoteAria": { "zh-CN": "文档内查找", "en-US": "Find in note" },
  "mobile.newNoteFabAria": { "zh-CN": "新建笔记", "en-US": "New note" },

  // Wave 1 additions: header, history, confirm, toast, linkBar, code, find, lockModal, mobile
  "header.saved": { "zh-CN": "已保存", "en-US": "Saved" },
  "header.saving": { "zh-CN": "保存中...", "en-US": "Saving..." },
  "header.moreActionsAria": { "zh-CN": "当前笔记更多操作", "en-US": "More note actions" },
  "header.moreSectionTitle": { "zh-CN": "当前笔记操作", "en-US": "Note Actions" },

  "history.notePlaceholder": { "zh-CN": "输入快照备注（可选）...", "en-US": "Snapshot note (optional)..." },
  "history.confirmSave": { "zh-CN": "保存", "en-US": "Save" },
  "history.deleteSnapshotTooltip": { "zh-CN": "删除此快照", "en-US": "Delete snapshot" },
  "history.deleteSnapshotAria": { "zh-CN": "删除快照", "en-US": "Delete snapshot" },
  "history.modeDiff": { "zh-CN": "差异对比", "en-US": "Diff" },
  "history.modeRaw": { "zh-CN": "纯净预览", "en-US": "Preview" },
  "history.diffStats": { "zh-CN": "+{added} / -{removed} 行", "en-US": "+{added} / -{removed} lines" },
  "history.noDiff": { "zh-CN": "该快照与当前正文内容一致", "en-US": "Identical to current content" },
  "history.localOnlyHint": { "zh-CN": "快照仅存于本机（单篇上限 15 条）", "en-US": "Stored locally only (max 15 per note)" },

  "confirm.restoreSnapshotTitle": { "zh-CN": "恢复历史版本", "en-US": "Restore Version" },
  "confirm.restoreSnapshotDesc": { "zh-CN": "确定将笔记恢复至「{label}」({time})吗？系统会自动先备份当前内容，随时可撤回。", "en-US": "Restore note to \"{label}\" ({time})? Current content will be backed up automatically." },
  "confirm.deleteSnapshotTitle": { "zh-CN": "删除历史快照", "en-US": "Delete Snapshot" },
  "confirm.deleteSnapshotDesc": { "zh-CN": "确定删除快照「{label}」吗？此操作无法撤销。", "en-US": "Delete snapshot \"{label}\"? This cannot be undone." },

  "toast.snapshotDeleted": { "zh-CN": "已删除该历史快照", "en-US": "Snapshot deleted" },
  "toast.linkCopied": { "zh-CN": "已复制链接地址", "en-US": "Link copied" },
  "toast.imageOptimized": { "zh-CN": "已插入图片（{before} → 优化至 {after}）", "en-US": "Image inserted ({before} → optimized to {after})" },

  "linkBar.aria": { "zh-CN": "链接快捷操作", "en-US": "Link actions" },
  "linkBar.open": { "zh-CN": "打开", "en-US": "Open" },
  "linkBar.openTooltip": { "zh-CN": "在外部浏览器打开链接", "en-US": "Open link" },
  "linkBar.edit": { "zh-CN": "编辑", "en-US": "Edit" },
  "linkBar.copy": { "zh-CN": "复制", "en-US": "Copy" },
  "linkBar.remove": { "zh-CN": "移除", "en-US": "Remove" },

  "code.searchPlaceholder": { "zh-CN": "搜索语言...", "en-US": "Search language..." },
  "code.noMatch": { "zh-CN": "未找到匹配语言", "en-US": "No matching language" },

  "find.caseSensitive": { "zh-CN": "区分大小写", "en-US": "Match case" },
  "find.wholeWord": { "zh-CN": "全字匹配", "en-US": "Match whole word" },

  "lockModal.titleVerifyCreate": { "zh-CN": "验证以新建私密笔记", "en-US": "Verify to Create Private Note" },
  "lockModal.descVerifyCreate": { "zh-CN": "输入私密主密码以激活本次加密会话，新建笔记将以密文落盘。", "en-US": "Enter your vault password to unlock this session. The new note will be saved encrypted." },
  "lockModal.submitVerifyCreate": { "zh-CN": "验证并新建", "en-US": "Verify & Create" },
  "lockModal.titleVerifyEnable": { "zh-CN": "验证并加密当前笔记", "en-US": "Verify & Encrypt Note" },
  "lockModal.descVerifyEnable": { "zh-CN": "输入私密主密码以加密「{title}」，加密后将移出全文检索与 AI 上下文，并清除其明文快照。", "en-US": "Enter your vault password to encrypt \"{title}\". It will be removed from search, AI context, and plaintext snapshots." },
  "lockModal.submitVerifyEnable": { "zh-CN": "确认加密", "en-US": "Confirm & Encrypt" },
  "lockModal.titleVerifyRemoveReal": { "zh-CN": "取消私密保护", "en-US": "Remove Private Protection" },
  "lockModal.descVerifyRemoveReal": { "zh-CN": "输入私密主密码以取消「{title}」的加密保护，取消后将以普通 Markdown 保存并恢复全文搜索。", "en-US": "Enter your vault password to decrypt \"{title}\". It will be stored as a standard note and re-indexed for search." },
  "lockModal.submitVerifyRemoveReal": { "zh-CN": "解除加密", "en-US": "Remove Lock" },

  "mobile.templates": { "zh-CN": "模板", "en-US": "Templates" },
  "mobile.manageFolders": { "zh-CN": "管理文件夹", "en-US": "Manage Folders" },
  "mobile.foldersTitle": { "zh-CN": "文件夹管理", "en-US": "Folders" },
  "mobile.exportSection": { "zh-CN": "导出与复制", "en-US": "Export & Copy" },
  "mobile.newFolderPlaceholder": { "zh-CN": "输入文件夹名称...", "en-US": "Folder name..." },
  "mobile.createFolder": { "zh-CN": "新建", "en-US": "Create" },
  "mobile.allFolders": { "zh-CN": "全部目录", "en-US": "All Folders" },
  "mobile.manageChip": { "zh-CN": "管理", "en-US": "Manage" },
  "mobile.pinnedSection": { "zh-CN": "置顶", "en-US": "Pinned" },
  "mobile.otherNotesSection": { "zh-CN": "笔记", "en-US": "Notes" },
  "mobile.foldersEmpty": { "zh-CN": "还没有文件夹，上方可直接新建", "en-US": "No folders yet. Create one above." },
  "mobile.newSubfolderPlaceholder": { "zh-CN": "在「{parent}」下新建子文件夹...", "en-US": "New subfolder in \"{parent}\"..." },
  "mobile.addSubfolder": { "zh-CN": "新建子文件夹", "en-US": "New subfolder" },
  "mobile.backToTemplates": { "zh-CN": "返回模板", "en-US": "Templates" },
  "mobile.previewTemplate": { "zh-CN": "预览结构", "en-US": "Preview" },
  "mobile.templatePreviewHeading": { "zh-CN": "模板内容预览", "en-US": "Template Preview" },
  "mobile.moreActionsTitle": { "zh-CN": "笔记操作", "en-US": "Note Actions" },
  "mobile.backToActions": { "zh-CN": "返回操作", "en-US": "Back" },
  "mobile.importBtn": { "zh-CN": "导入", "en-US": "Import" },
  "mobile.readingTimeShort": { "zh-CN": "约 {minutes} 分钟", "en-US": "{minutes} min read" },
  "mobile.outlineShort": { "zh-CN": "大纲", "en-US": "Outline" },
  "mobile.historyShort": { "zh-CN": "历史", "en-US": "History" },
  "mobile.pinShort": { "zh-CN": "置顶", "en-US": "Pin" },
  "mobile.starShort": { "zh-CN": "收藏", "en-US": "Star" },
  "mobile.insertImage": { "zh-CN": "插入图片", "en-US": "Insert image" },
  "mobile.allNotesScope": { "zh-CN": "全部笔记", "en-US": "All Notes" },
  "mobile.quickCapturePlaceholder": {
    "zh-CN": "轻点快速记一条想法…",
    "en-US": "Tap to jot down a quick thought…",
  },
  "mobile.quickCapturePrivatePlaceholder": {
    "zh-CN": "轻点快速记录私密笔记…",
    "en-US": "Tap to jot down a private note…",
  },
  "mobile.galleryViewAria": { "zh-CN": "切换画廊视图", "en-US": "Switch to gallery view" },
  "mobile.listViewAria": { "zh-CN": "切换列表视图", "en-US": "Switch to list view" },
  "mobile.toggleSearchAria": { "zh-CN": "搜索笔记", "en-US": "Toggle search" },
  "mobile.pinnedFeatured": { "zh-CN": "置顶精选", "en-US": "Pinned" },
  "mobile.groupToday": { "zh-CN": "今天", "en-US": "Today" },
  "mobile.groupLast7Days": { "zh-CN": "过去 7 天", "en-US": "Past 7 Days" },
  "mobile.groupEarlier": { "zh-CN": "更早", "en-US": "Earlier" },
  "mobile.noteCountSuffix": { "zh-CN": "{count} 篇", "en-US": "{count}" },
  "mobile.aiShort": { "zh-CN": "AI", "en-US": "AI" },
  "mobile.newNoteComposeAria": { "zh-CN": "新建笔记", "en-US": "New note" },
  "mobile.newPrivateComposeAria": { "zh-CN": "新建私密笔记", "en-US": "New private note" },
  "mobile.quickCaptureTextareaPlaceholder": {
    "zh-CN": "记下此刻想法…（首行自动作为标题）",
    "en-US": "Jot down a thought… (first line becomes title)",
  },
  "mobile.quickCaptureSave": { "zh-CN": "保存", "en-US": "Save" },
  "mobile.quickCaptureExpand": { "zh-CN": "全屏编辑", "en-US": "Full Editor" },
  "mobile.quickCaptureSavedToast": {
    "zh-CN": "已快速记下「{title}」",
    "en-US": "Saved \"{title}\"",
  },
  "mobile.swipePin": { "zh-CN": "置顶", "en-US": "Pin" },
  "mobile.swipeUnpin": { "zh-CN": "取消置顶", "en-US": "Unpin" },
  "mobile.swipeMove": { "zh-CN": "移动", "en-US": "Move" },
  "mobile.swipeDelete": { "zh-CN": "删除", "en-US": "Delete" },
  "mobile.swipeRestore": { "zh-CN": "恢复", "en-US": "Restore" },
  "mobile.swipeDeleteForever": { "zh-CN": "彻底删除", "en-US": "Delete" },
  "mobile.moveFolderSheetTitle": { "zh-CN": "移动到文件夹", "en-US": "Move to Folder" },
  "mobile.moveFolderEmpty": {
    "zh-CN": "还没有文件夹，在下方新建即可归类",
    "en-US": "No folders yet — create one below to organize",
  },
  "mobile.moveFolderNewPlaceholder": {
    "zh-CN": "新建文件夹并移入…",
    "en-US": "New folder & move…",
  },

  // Context menu (tabs / split / external open)
  "context.openInNewTab": { "zh-CN": "在新标签页中打开", "en-US": "Open in New Tab" },
  "context.openInSplit": { "zh-CN": "在新的标签组中打开", "en-US": "Open in Split View" },
  "context.revealInExplorer": { "zh-CN": "在资源管理器中显示", "en-US": "Reveal in File Explorer" },
  "context.openWithDefaultApp": { "zh-CN": "使用默认应用打开", "en-US": "Open with Default App" },
  "context.privateExternalDisabled": {
    "zh-CN": "私密笔记已加密，不支持外部打开",
    "en-US": "Encrypted private notes cannot be opened externally",
  },

  // Header capsule tabs & split view
  "tabs.newTabTooltip": { "zh-CN": "在此标签组新建笔记", "en-US": "New note in this group" },
  "tabs.splitRightTooltip": { "zh-CN": "向右拆分对照分屏", "en-US": "Split right" },
  "tabs.splitHorizontal": { "zh-CN": "左右分屏", "en-US": "Split Right" },
  "tabs.splitVertical": { "zh-CN": "上下分屏", "en-US": "Split Down" },
  "tabs.switchToHorizontal": { "zh-CN": "切换为左右分屏", "en-US": "Switch to Side-by-Side" },
  "tabs.switchToVertical": { "zh-CN": "切换为上下分屏", "en-US": "Switch to Top-Bottom" },
  "tabs.lockTab": { "zh-CN": "锁定标签页", "en-US": "Lock Tab" },
  "tabs.unlockTab": { "zh-CN": "取消锁定", "en-US": "Unlock Tab" },
  "tabs.lockedBadge": { "zh-CN": "已锁定，无法关闭", "en-US": "Locked tab" },
  "tabs.closeTab": { "zh-CN": "关闭", "en-US": "Close" },
  "tabs.closeTabAria": { "zh-CN": "关闭标签 {title}", "en-US": "Close tab {title}" },
  "tabs.closeGroupTooltip": { "zh-CN": "关闭此分屏组", "en-US": "Close split group" },
  "tabs.moreTabs": { "zh-CN": "+{count}", "en-US": "+{count}" },
  "tabs.moveToOtherPane": { "zh-CN": "移至另一分屏", "en-US": "Move to Other Pane" },
  "tabs.closeOthers": { "zh-CN": "关闭其他标签页", "en-US": "Close Other Tabs" },
  "tabs.moreActions": { "zh-CN": "更多操作", "en-US": "More Actions" },
  "tabs.dragSplitRightHint": { "zh-CN": "松开以左右分屏", "en-US": "Drop to split right" },
  "tabs.dragSplitDownHint": { "zh-CN": "松开以上下分屏", "en-US": "Drop to split down" },
  "tabs.dragMoveHereHint": { "zh-CN": "松开以移入此分屏", "en-US": "Drop to move here" },
  "tabs.sameNoteSyncBanner": {
    "zh-CN": "同一篇笔记已在分屏中同时打开，编辑实时同步",
    "en-US": "Same note open in both panes — edits sync live",
  },
  "tabs.paneLeftBadge": { "zh-CN": "左", "en-US": "L" },
  "tabs.paneRightBadge": { "zh-CN": "右", "en-US": "R" },
  "tabs.paneTopBadge": { "zh-CN": "上", "en-US": "T" },
  "tabs.paneBottomBadge": { "zh-CN": "下", "en-US": "B" },
  "tabs.paneBothBadge": { "zh-CN": "左·右", "en-US": "L·R" },
  "tabs.paneBothVerticalBadge": { "zh-CN": "上·下", "en-US": "T·B" },

  // External open & focus sync-back
  "external.revealedSynced": {
    "zh-CN": "已在资源管理器中定位本地同步文件",
    "en-US": "Revealed synced file in explorer",
  },
  "external.revealedPreview": {
    "zh-CN": "已导出本地副本并在资源管理器中显示（开启本地同步可长期镜像）",
    "en-US": "Exported local copy and revealed in explorer",
  },
  "external.openedSynced": {
    "zh-CN": "已使用默认应用打开同步文件，保存切回后将自动同步",
    "en-US": "Opened synced file externally — changes sync on focus",
  },
  "external.openedPreview": {
    "zh-CN": "已用默认应用打开副本，保存后切回窗口将自动同步回笔记",
    "en-US": "Opened externally — saves will sync back when you return",
  },
  "external.syncedBack": {
    "zh-CN": "已自动同步外部应用的修改（已备份快照）",
    "en-US": "Synced external edits automatically (snapshot saved)",
  },
  "external.conflictTitle": {
    "zh-CN": "检测到外部应用修改了当前笔记，但应用内也发生了变更",
    "en-US": "External edits detected alongside local changes",
  },
  "external.useExternal": { "zh-CN": "采用外部修改", "en-US": "Use External" },
  "external.keepLocal": { "zh-CN": "保留当前内容", "en-US": "Keep Local" },
  "external.saveAsCopy": { "zh-CN": "另存为副本", "en-US": "Save as Copy" },
  "external.desktopOnly": { "zh-CN": "此功能仅在桌面端可用", "en-US": "Available on desktop only" },
  "external.backupSnapshotLabel": {
    "zh-CN": "外部修改同步前备份",
    "en-US": "Backup before external sync",
  },

  // Quick save toast
  "toast.savedNow": { "zh-CN": "已立即保存", "en-US": "Saved" },
} as const satisfies Record<string, Record<LocaleCode, string>>;

export type NotesMessageKey = keyof typeof MESSAGES;

export function nt(
  key: NotesMessageKey,
  vars?: NotesTranslateVars,
  localeOverride?: LocaleCode
): string {
  const locale = localeOverride ?? currentLocale;
  const entry = MESSAGES[key];
  let template: string = entry[locale] ?? entry["zh-CN"];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const val = vars[name];
    return val !== undefined ? String(val) : `{${name}}`;
  });
}

export function useNotesI18n(ctx?: HostContext) {
  const locale = useSyncExternalStore(
    subscribeNotesLocale,
    getNotesLocale,
    getNotesLocale
  );

  useEffect(() => {
    if (!ctx) return;
    const hostLocale = ctx.ui.getLocale?.();
    if (isLocaleCode(hostLocale)) {
      setNotesLocale(hostLocale);
    }
    const sub = ctx.ui.onLocaleChange?.((next) => {
      if (isLocaleCode(next)) {
        setNotesLocale(next);
      }
    });
    return () => {
      sub?.dispose();
    };
  }, [ctx]);

  const t = useCallback(
    (key: NotesMessageKey, vars?: NotesTranslateVars) => nt(key, vars, locale),
    [locale]
  );

  return { locale, t };
}
