import {
  definePlugin,
  type Disposable,
  type HostContext,
  type PluginManifest,
} from "@uoffice/plugin-sdk";
import { NotesView } from "./NotesView";
import { bindNotesLocaleHost, nt } from "./i18n";
import {
  countWords,
  estimateReadingMinutes,
  extractSnippet,
  extractTocHeadings,
  formatRelativeTime,
} from "./markdownUtils";
import { notesStore, type NoteRecord } from "./store";

export const BUILTIN_NOTES_MANIFEST: PluginManifest = {
  schemaVersion: 1,
  id: "com.uoffice.notes",
  name: "内置笔记本",
  version: "1.1.0",
  minHostVersion: "0.1.0",
  description:
    "微内核内置纯 Markdown 笔记本，支持所见即所得与源码双模编辑、目录大纲、文件夹与标签管理、全文索引与 AI 协同。",
  category: "文档办公",
  sizeLabel: "内置",
  author: {
    name: "Universal Office",
  },
  platforms: ["windows", "macos", "android"],
  entry: {
    module: "src/index.ts",
  },
  contributes: {
    views: [
      {
        id: "notes.workspace",
        title: "笔记本",
        icon: "file-text",
        location: "sidebar",
        mobileTab: true,
      },
    ],
    fileHandlers: [
      {
        extensions: [".md", ".markdown"],
        viewId: "notes.workspace",
        modes: ["view", "edit"],
        priority: 100,
      },
    ],
    commands: [
      {
        id: "notes.new",
        title: "新建笔记",
        shortcut: "Mod+N",
        icon: "file-plus",
        category: "notes",
      },
      {
        id: "notes.save",
        title: "立即保存笔记",
        shortcut: "Mod+S",
        icon: "save",
        category: "notes",
      },
      {
        id: "notes.find",
        title: "文档内查找",
        shortcut: "Mod+F",
        icon: "search",
        category: "notes",
      },
      {
        id: "notes.replace",
        title: "文档内查找并替换",
        shortcut: "Mod+H",
        icon: "replace",
        category: "notes",
      },
      {
        id: "notes.search",
        title: "搜索笔记库",
        shortcut: "Mod+Shift+F",
        icon: "folder-search",
        category: "notes",
      },
      {
        id: "notes.toggleSidebar",
        title: "切换左侧笔记目录",
        shortcut: "Mod+Shift+B",
        icon: "panel-left",
        category: "notes",
      },
      {
        id: "notes.toggleOutline",
        title: "切换大纲面板",
        shortcut: "Mod+Shift+O",
        icon: "list-tree",
        category: "notes",
      },
      {
        id: "notes.toggleHistory",
        title: "打开历史版本",
        shortcut: "Mod+Shift+H",
        icon: "history",
        category: "notes",
      },
      {
        id: "notes.toggleSourceMode",
        title: "切换源码 / 预览模式",
        shortcut: "Mod+Shift+M",
        icon: "code-2",
        category: "notes",
      },
      {
        id: "notes.toggleFocus",
        title: "切换专注模式",
        shortcut: "Mod+Alt+F",
        icon: "maximize-2",
        category: "notes",
      },
      {
        id: "notes.splitRight",
        title: "在右侧分屏打开",
        shortcut: "Mod+\\",
        icon: "columns-2",
        category: "tabs",
      },
      {
        id: "notes.closeTab",
        title: "关闭当前笔记标签",
        shortcut: "Mod+Shift+W",
        icon: "x",
        category: "tabs",
      },
      {
        id: "notes.reopenTab",
        title: "重新打开关闭的标签",
        shortcut: "Mod+Shift+T",
        icon: "rotate-ccw",
        category: "tabs",
      },
      {
        id: "notes.focusOtherPane",
        title: "切换左右分屏焦点",
        shortcut: "Mod+Alt+ArrowRight",
        icon: "arrow-left-right",
        category: "tabs",
      },
      {
        id: "notes.openTrash",
        title: "打开笔记回收站",
        icon: "trash-2",
        category: "notes",
      },
      {
        id: "notes.emptyTrash",
        title: "清空笔记回收站",
        icon: "trash-2",
        category: "notes",
      },
    ],
    radialCommands: [
      "notes.new",
      "notes.splitRight",
      "notes.toggleHistory",
      "notes.toggleOutline",
      "notes.toggleSourceMode",
      "notes.toggleFocus",
    ],
    skills: [
      {
        id: "note-organizer",
        path: "skills/note-organizer/SKILL.md",
        name: "笔记整理与纪要提炼",
        description:
          "读取、检索、创建与润色纯 Markdown 笔记，提炼会议纪要、待办清单与费用明细并协同其他插件。",
      },
    ],
  },
  permissions: [
    "storage:self",
    "files:open-handled-types",
    "files:.md,.markdown,.txt",
    "ai:register-tools",
    "ai:register-skills",
    "ai:read-active-context",
  ],
};

export const BUILTIN_NOTES_SKILL_MD = `---
name: note-organizer
description: 读取、检索、创建与润色纯 Markdown 笔记，提炼会议纪要、待办清单与费用明细并协同其他插件。
---

# 笔记整理与纪要提炼规范 (Note Organizer Skill)

当用户要求总结、检索、创建、修改或润色笔记本中的纯 Markdown 笔记，或从当前会议纪要中提取费用明细与待办事项时，请遵循本技能规范。

## 可用工具

1. \`com.uoffice.notes.read_current\`（只读）
   - 读取当前激活笔记的元数据与完整 GFM Markdown 正文（包含 \`id\`、\`title\`、\`folderId\`、\`folderName\`、\`tags\`、\`markdown\`、\`wordCount\`、\`updatedAt\`）。
2. \`com.uoffice.notes.search\`（只读）
   - 按标题、标签或 Markdown 正文关键词检索非回收站笔记，返回匹配列表与纯文本摘要片段。
3. \`com.uoffice.notes.create\`（写入，需确认）
   - 创建一篇新的纯 Markdown 笔记并自动打开，支持 \`title\`、\`content\`（或 \`markdown\`）、\`folderName\` / \`folderId\` 与 \`tags\`。
4. \`com.uoffice.notes.update\`（写入，需确认）
   - 更新当前或指定笔记的标题、完整 Markdown 正文（\`content\` / \`markdown\`）、末尾追加 Markdown 片段（\`appendMarkdown\`）或标签（\`tags\`）。

## 推荐工作流

- **跨插件费用同步**：先调用 \`read_current\` 读取当前笔记的 \`markdown\` 文本，定位 Markdown 表格中状态为「待入账」的费用行；再结合记账本插件的 \`parse_expenses\` / \`add_transactions\` 完成入账；入账成功后无需重复写入，笔记本会自动响应 \`ledger:synced\` 事件，将正文中的「待入账」更新为「已同步入账」并勾选对应的 \`- [ ]\` 待办项。
- **纯 Markdown 沉淀**：创建或改写笔记时，优先使用标准 GFM 语法组织内容——开头用 \`>\` 引用块提炼核心结论，使用 \`##\` / \`###\` 划分层次，用 \`- [ ]\` 书写可执行待办，用标准 \`|\` 表格记录结构化数据，并补充 2–3 个清晰标签。
- **措辞风格**：保持简洁、客观的中文职场办公表达，数字金额保留两位小数。
`;

let activeDisposables: Disposable[] = [];

function isProtectedPrivateNote(note: NoteRecord): boolean {
  if (notesStore.isNoteLocked(note)) return true;
  if (
    note.isPrivate &&
    note.encryptedContent &&
    !notesStore.getState().unlockedNoteIds.includes(note.id)
  ) {
    return true;
  }
  return false;
}

function serializeLockedNote(note: NoteRecord) {
  return {
    locked: true,
    id: note.id,
    title: note.title,
    message: nt("ai.lockedNoteMessage"),
  };
}

function serializeNote(note: NoteRecord) {
  const safeContent = isProtectedPrivateNote(note) ? "" : note.content;
  return {
    id: note.id,
    title: note.title,
    folderId: note.folderId,
    folderName: notesStore.getFolderName(note.folderId),
    tags: note.tags,
    markdown: safeContent,
    wordCount: countWords(safeContent),
    updatedAt: note.updatedAt,
  };
}

function serializeActiveNote() {
  const note = notesStore.getActiveNote();
  if (!note) return null;
  if (isProtectedPrivateNote(note)) {
    return serializeLockedNote(note);
  }
  return serializeNote(note);
}

function searchNonTrashedNotes(query: string) {
  const q = query.trim().toLowerCase();
  const state = notesStore.getState();
  const candidates = state.notes.filter((n) => !n.trashed && !isProtectedPrivateNote(n));

  const matched = q
    ? candidates.filter((n) => {
        const folderName = notesStore.getFolderName(n.folderId).toLowerCase();
        return (
          n.title.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q)) ||
          folderName.includes(q)
        );
      })
    : candidates;

  return matched
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    })
    .map((n) => {
      let snippet = extractSnippet(n.content, 120);
      if (q) {
        const idx = n.content.toLowerCase().indexOf(q);
        if (idx >= 0) {
          const start = Math.max(0, idx - 24);
          const end = Math.min(n.content.length, idx + q.length + 72);
          snippet = extractSnippet(n.content.slice(start, end), 120);
        }
      }
      return {
        id: n.id,
        title: n.title,
        folderId: n.folderId,
        folderName: notesStore.getFolderName(n.folderId),
        tags: n.tags,
        starred: n.starred,
        pinned: n.pinned,
        wordCount: countWords(n.content),
        updatedAt: n.updatedAt,
        updatedLabel: formatRelativeTime(n.updatedAt),
        snippet,
      };
    });
}

export const builtinNotesPlugin = definePlugin({
  manifest: BUILTIN_NOTES_MANIFEST,

  async activate(ctx: HostContext) {
    for (const d of activeDisposables) d.dispose();
    activeDisposables = [];

    activeDisposables.push(bindNotesLocaleHost(ctx));

    await notesStore.hydrate(ctx);

    // Register Skill
    const skillDisp = ctx.ai.registerSkill?.({
      id: "note-organizer",
      name: "笔记整理与纪要提炼",
      description:
        "读取、检索、创建与润色纯 Markdown 笔记，提炼会议纪要、待办清单与费用明细并协同其他插件。",
      content: BUILTIN_NOTES_SKILL_MD,
    });
    if (skillDisp) activeDisposables.push(skillDisp);

    // Register Active Context Provider
    activeDisposables.push(
      ctx.ai.registerContextProvider({
        id: "com.uoffice.notes.active",
        async getSummary() {
          const note = notesStore.getActiveNote();
          if (!note) return null;
          if (isProtectedPrivateNote(note)) {
            return {
              title: nt("ai.lockedContextTitle", { title: note.title }),
              entityType: "note",
              snippet: nt("ai.lockedContextSnippet"),
              metadata: {
                noteId: note.id,
                locked: true,
              },
            };
          }
          const wordCount = countWords(note.content);
          const headings = extractTocHeadings(note.content);
          const pendingExpensesMatches = note.content.match(/待入账/g);
          const state = notesStore.getState();
          let secondaryNote:
            | { id: string; title: string; snippet: string; locked: false }
            | undefined;
          if (state.panes.right !== null) {
            const otherGroup =
              state.focusedPane === "left" ? state.panes.right : state.panes.left;
            if (otherGroup && otherGroup.tabs.length > 0) {
              const otherIdx = Math.max(
                0,
                Math.min(otherGroup.activeIndex, otherGroup.tabs.length - 1)
              );
              const otherNoteId = otherGroup.tabs[otherIdx]?.noteId;
              const otherNote = state.notes.find((n) => n.id === otherNoteId);
              if (
                otherNote &&
                otherNote.id !== note.id &&
                !otherNote.isPrivate &&
                !isProtectedPrivateNote(otherNote) &&
                otherNote.content.trim().length > 0
              ) {
                secondaryNote = {
                  id: otherNote.id,
                  title: otherNote.title || "未命名笔记",
                  snippet: otherNote.content.slice(0, 4000),
                  locked: false,
                };
              }
            }
          }
          return {
            title: note.title,
            entityType: "note",
            snippet: extractSnippet(note.content, 120),
            metadata: {
              noteId: note.id,
              folderId: note.folderId,
              folderName: notesStore.getFolderName(note.folderId),
              tags: note.tags,
              wordCount,
              readingMinutes: estimateReadingMinutes(wordCount),
              headingsCount: headings.length,
              pendingExpensesCount: pendingExpensesMatches ? pendingExpensesMatches.length : 0,
              updatedAt: note.updatedAt,
              ...(secondaryNote ? { secondaryNote } : {}),
            },
          };
        },
      })
    );

    // Expose CrossPlugin Services (read-only)
    activeDisposables.push(
      ctx.crossPlugin.expose("readActiveNote", async () => serializeActiveNote())
    );

    activeDisposables.push(
      ctx.crossPlugin.expose("listFolders", async () => {
        const state = notesStore.getState();
        const countsByFolder = new Map<string, number>();
        for (const note of state.notes) {
          if (note.trashed) continue;
          countsByFolder.set(
            note.folderId,
            (countsByFolder.get(note.folderId) ?? 0) + 1
          );
        }
        return state.folders.map((folder) => ({
          id: folder.id,
          name: folder.name,
          parentId: folder.parentId ?? null,
          pathLabel: notesStore.getFolderPathLabel(folder.id),
          noteCount: countsByFolder.get(folder.id) ?? 0,
        }));
      })
    );

    activeDisposables.push(
      ctx.crossPlugin.expose("readFolderSummary", async (folderId: unknown) => {
        const targetId =
          typeof folderId === "string"
            ? folderId.trim()
            : folderId &&
                typeof folderId === "object" &&
                typeof (folderId as { folderId?: unknown }).folderId === "string"
              ? (folderId as { folderId: string }).folderId.trim()
              : "";
        if (!targetId) return null;

        const state = notesStore.getState();
        const folder = state.folders.find((f) => f.id === targetId);
        if (!folder) return null;

        const folderNotes = state.notes.filter(
          (n) => !n.trashed && n.folderId === folder.id
        );
        const sorted = [...folderNotes].sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return b.updatedAt - a.updatedAt;
        });

        let lockedCount = 0;
        const notes: Array<{
          id: string;
          title: string;
          tags: string[];
          snippet: string;
          updatedAt: number;
        }> = [];

        for (const note of sorted) {
          if (isProtectedPrivateNote(note)) {
            lockedCount += 1;
            continue;
          }
          notes.push({
            id: note.id,
            title: note.title,
            tags: note.tags,
            snippet: extractSnippet(note.content, 120),
            updatedAt: note.updatedAt,
          });
        }

        return {
          id: folder.id,
          name: folder.name,
          pathLabel: notesStore.getFolderPathLabel(folder.id),
          totalNotes: folderNotes.length,
          lockedCount,
          notes,
        };
      })
    );

    activeDisposables.push(
      ctx.crossPlugin.expose("listNotes", async (payload: unknown) => {
        const query =
          typeof payload === "string"
            ? payload
            : payload &&
                typeof payload === "object" &&
                typeof (payload as { query?: unknown }).query === "string"
              ? (payload as { query: string }).query
              : "";
        return searchNonTrashedNotes(query);
      })
    );

    activeDisposables.push(
      ctx.crossPlugin.expose("readNoteById", async (noteId: unknown) => {
        const targetId =
          typeof noteId === "string"
            ? noteId.trim()
            : noteId &&
                typeof noteId === "object" &&
                typeof (noteId as { noteId?: unknown }).noteId === "string"
              ? (noteId as { noteId: string }).noteId.trim()
              : "";
        if (!targetId) return null;

        const note = notesStore.getState().notes.find((n) => n.id === targetId);
        if (!note) return null;
        if (isProtectedPrivateNote(note)) {
          return serializeLockedNote(note);
        }
        return serializeNote(note);
      })
    );

    // 1. read_current (read)
    activeDisposables.push(
      ctx.ai.registerTool({
        name: "read_current",
        description:
          "读取当前激活笔记的完整内容与元数据，包含标题、目录、标签、纯 GFM Markdown 正文及字数统计。",
        parameters: {
          type: "object",
          properties: {},
        },
        riskLevel: "read",
        async execute() {
          const note = notesStore.getActiveNote();
          if (!note) {
            return { found: false, message: nt("ai.noActiveNote") };
          }
          if (isProtectedPrivateNote(note)) {
            return serializeLockedNote(note);
          }
          return { found: true, note: serializeNote(note) };
        },
      })
    );

    // 2. search (read)
    activeDisposables.push(
      ctx.ai.registerTool<{ query?: string }>({
        name: "search",
        description:
          "按关键词检索本地知识库中的非回收站笔记（匹配标题、标签、目录与 Markdown 正文），返回摘要与元数据。",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "检索关键词（留空则返回按置顶与更新时间排序的笔记列表）",
            },
          },
        },
        riskLevel: "read",
        async execute(args) {
          const results = searchNonTrashedNotes(String(args.query ?? ""));
          return {
            total: results.length,
            results,
          };
        },
      })
    );

    // 3. create (write + describeAction)
    activeDisposables.push(
      ctx.ai.registerTool<{
        title?: string;
        content?: string;
        markdown?: string;
        folderId?: string;
        folderName?: string;
        tags?: string[];
      }>({
        name: "create",
        description: "在本地知识库中创建一篇新的纯 Markdown 笔记并自动切换打开。",
        parameters: {
          type: "object",
          required: ["title"],
          properties: {
            title: { type: "string", description: "笔记标题" },
            content: { type: "string", description: "GFM Markdown 正文内容" },
            markdown: { type: "string", description: "GFM Markdown 正文内容（content 的别名）" },
            folderId: { type: "string", description: "目标文件夹 ID（可选）" },
            folderName: { type: "string", description: "目标文件夹名称，不存在时自动创建（可选）" },
            tags: {
              type: "array",
              items: { type: "string" },
              description: "可选标签列表",
            },
          },
        },
        riskLevel: "write",
        describeAction(args) {
          const title = String(args.title || nt("sidebar.newNoteBtn"));
          const folder = args.folderName
            ? String(args.folderName)
            : args.folderId
            ? notesStore.getFolderName(String(args.folderId))
            : nt("common.currentFolder");
          const bodyText =
            typeof args.content === "string"
              ? args.content
              : typeof args.markdown === "string"
              ? args.markdown
              : "";
          const wordCount = countWords(bodyText);
          const tags = Array.isArray(args.tags) ? args.tags.map(String).filter(Boolean) : [];
          return {
            title: nt("ai.action.createTitle"),
            summary: nt("ai.action.createSummary", { folder, title }),
            items: [
              { label: nt("ai.action.noteTitle"), value: title },
              { label: nt("ai.action.targetFolder"), value: folder },
              ...(wordCount > 0
                ? [
                    {
                      label: nt("ai.action.bodyLength"),
                      value: nt("ai.action.wordCountApprox", { count: wordCount }),
                    },
                  ]
                : []),
              ...(tags.length > 0
                ? [{ label: nt("ai.action.tags"), value: tags.map((t) => `#${t}`).join(" ") }]
                : []),
            ],
          };
        },
        async execute(args) {
          const content =
            typeof args.content === "string"
              ? args.content
              : typeof args.markdown === "string"
              ? args.markdown
              : "";
          const created = notesStore.createNote({
            title: String(args.title || nt("sidebar.newNoteBtn")),
            content,
            folderId: typeof args.folderId === "string" ? args.folderId : undefined,
            folderName: typeof args.folderName === "string" ? args.folderName : undefined,
            tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
          });
          ctx.ui.toast(nt("toast.aiCreatedNote", { title: created.title }), "success");
          return {
            success: true,
            noteId: created.id,
            note: serializeNote(created),
          };
        },
      })
    );

    // 4. update (write + describeAction)
    activeDisposables.push(
      ctx.ai.registerTool<{
        noteId?: string;
        title?: string;
        content?: string;
        markdown?: string;
        appendMarkdown?: string;
        tags?: string[];
      }>({
        name: "update",
        description:
          "更新当前激活笔记（或指定 noteId）的标题、纯 Markdown 正文、末尾追加 Markdown 内容或标签。",
        parameters: {
          type: "object",
          properties: {
            noteId: { type: "string", description: "目标笔记 ID，默认当前激活笔记" },
            title: { type: "string", description: "更新后的笔记标题" },
            content: { type: "string", description: "替换整篇笔记的 GFM Markdown 正文" },
            markdown: { type: "string", description: "替换整篇笔记的 GFM Markdown 正文（content 的别名）" },
            appendMarkdown: { type: "string", description: "追加到笔记末尾的 Markdown 片段" },
            tags: {
              type: "array",
              items: { type: "string" },
              description: "替换笔记的标签列表",
            },
          },
        },
        riskLevel: "write",
        describeAction(args) {
          const target =
            (typeof args.noteId === "string" && args.noteId
              ? notesStore.getState().notes.find((n) => n.id === args.noteId)
              : undefined) ?? notesStore.getActiveNote();
          if (target && isProtectedPrivateNote(target)) {
            return {
              title: nt("ai.action.updateLockedTitle"),
              summary: nt("ai.action.updateLockedSummary", { title: target.title }),
              items: [
                {
                  label: nt("ai.action.targetNote"),
                  value: nt("ai.action.lockedValue", { title: target.title }),
                },
              ],
            };
          }
          const items: Array<{ label: string; detail?: string; value?: string }> = [];
          if (typeof args.title === "string" && args.title.trim()) {
            items.push({ label: nt("ai.action.updateTitle"), value: args.title.trim() });
          }
          const fullMd =
            typeof args.content === "string"
              ? args.content
              : typeof args.markdown === "string"
              ? args.markdown
              : undefined;
          if (fullMd !== undefined) {
            items.push({
              label: nt("ai.action.updateContent"),
              value: nt("ai.action.wordCountApprox", { count: countWords(fullMd) }),
            });
          }
          if (typeof args.appendMarkdown === "string" && args.appendMarkdown.trim()) {
            items.push({
              label: nt("ai.action.appendContent"),
              value: nt("ai.action.wordCountApprox", { count: countWords(args.appendMarkdown) }),
            });
          }
          if (Array.isArray(args.tags)) {
            items.push({
              label: nt("ai.action.updateTags"),
              value:
                args.tags.length > 0
                  ? args.tags.map((t) => `#${String(t)}`).join(" ")
                  : nt("ai.action.clearTags"),
            });
          }
          return {
            title: nt("ai.action.updateNoteTitle"),
            summary: nt("ai.action.updateNoteSummary", {
              title: target?.title ?? nt("common.currentNote"),
            }),
            items,
          };
        },
        async execute(args) {
          const target =
            (typeof args.noteId === "string" && args.noteId
              ? notesStore.getState().notes.find((n) => n.id === args.noteId)
              : undefined) ?? notesStore.getActiveNote();
          if (!target) {
            return { success: false, message: nt("ai.noUpdatableNote") };
          }
          if (isProtectedPrivateNote(target)) {
            return serializeLockedNote(target);
          }

          const patch: Partial<Pick<NoteRecord, "title" | "content" | "tags">> = {};
          if (typeof args.title === "string" && args.title.trim()) {
            patch.title = args.title.trim();
          }

          const fullMd =
            typeof args.content === "string"
              ? args.content
              : typeof args.markdown === "string"
              ? args.markdown
              : undefined;

          if (fullMd !== undefined) {
            patch.content = fullMd;
          }

          if (typeof args.appendMarkdown === "string" && args.appendMarkdown.trim()) {
            const base = patch.content ?? target.content;
            const appended = args.appendMarkdown.trim();
            patch.content = base.trim() ? `${base.trimEnd()}\n\n${appended}` : appended;
          }

          if (Array.isArray(args.tags)) {
            patch.tags = args.tags.map(String);
          }

          const updated = notesStore.updateNote(target.id, patch);
          if (updated) {
            ctx.ui.toast(nt("toast.noteUpdated", { title: updated.title }), "success");
          }

          return {
            success: Boolean(updated),
            note: updated ? serializeNote(updated) : null,
          };
        },
      })
    );

    // Register Commands
    activeDisposables.push(
      ctx.ui.registerCommand("notes.new", () => {
        const created = notesStore.createNote({ title: nt("common.untitledNote") });
        ctx.ui.openView(BUILTIN_NOTES_MANIFEST.id, "notes.workspace");
        ctx.ui.toast(nt("toast.noteCreated", { title: created.title }), "success");
      })
    );

    const forwardedCommands = [
      "notes.save",
      "notes.find",
      "notes.replace",
      "notes.search",
      "notes.toggleSidebar",
      "notes.toggleOutline",
      "notes.toggleHistory",
      "notes.toggleSourceMode",
      "notes.toggleFocus",
      "notes.splitRight",
      "notes.closeTab",
      "notes.reopenTab",
      "notes.focusOtherPane",
      "notes.openTrash",
      "notes.emptyTrash",
    ] as const;

    for (const commandId of forwardedCommands) {
      activeDisposables.push(
        ctx.ui.registerCommand(commandId, () => {
          notesStore.enqueuePendingCommand(commandId);
          ctx.events.emit("notes:command", { command: commandId });
        })
      );
    }

    // Event Bus Synchronization
    activeDisposables.push(
      ctx.events.on("notes:open", (payload) => {
        const noteId =
          typeof payload === "string"
            ? payload
            : (payload as { noteId?: string } | null)?.noteId;
        if (noteId) {
          notesStore.setActiveNoteId(noteId);
        }
      })
    );

    activeDisposables.push(
      ctx.events.on("notes:create", (payload) => {
        const opts =
          (payload as {
            title?: string;
            folderId?: string;
            content?: string;
            tags?: string[];
          } | null) ?? {};
        notesStore.createNote({
          title: opts.title ?? nt("common.untitledNote"),
          folderId: opts.folderId,
          content: opts.content,
          tags: opts.tags,
        });
      })
    );

    activeDisposables.push(
      ctx.events.on("notes:append", (payload) => {
        let rawMarkdown = "";
        let noteId: string | undefined;

        if (typeof payload === "string") {
          rawMarkdown = payload;
        } else if (payload && typeof payload === "object") {
          const data = payload as {
            markdown?: unknown;
            content?: unknown;
            noteId?: unknown;
          };
          if (typeof data.markdown === "string") {
            rawMarkdown = data.markdown;
          } else if (typeof data.content === "string") {
            rawMarkdown = data.content;
          }
          if (typeof data.noteId === "string" && data.noteId.trim()) {
            noteId = data.noteId.trim();
          }
        }

        if (!rawMarkdown.trim()) return;

        const target =
          (noteId
            ? notesStore.getState().notes.find((n) => n.id === noteId)
            : undefined) ?? notesStore.getActiveNote();

        if (!target) {
          ctx.ui.toast(nt("toast.appendNoTarget"), "warning");
          return;
        }
        if (target.trashed) {
          ctx.ui.toast(nt("toast.appendTrashed"), "warning");
          return;
        }
        if (isProtectedPrivateNote(target)) {
          ctx.ui.toast(nt("toast.appendLocked"), "warning");
          return;
        }

        const updated = notesStore.appendToActiveNote(rawMarkdown, target.id);
        if (updated) {
          ctx.ui.toast(
            nt("toast.appendSuccess", { title: updated.title || nt("common.untitledNote") }),
            "success"
          );
        } else {
          ctx.ui.toast(nt("toast.appendFailed"), "warning");
        }
      })
    );

    activeDisposables.push(
      ctx.events.on("ledger:synced", (payload) => {
        const data = payload as { noteId?: string } | null | undefined;
        notesStore.syncExpensesFromLedger(data?.noteId);
      })
    );

    activeDisposables.push(
      ctx.events.on("sync:completed", () => {
        void notesStore.reloadFromStorage();
      })
    );

    if (typeof window !== "undefined") {
      const handleFlush = () => {
        void notesStore.flushPersistence();
      };
      const handleVisibility = () => {
        if (document.visibilityState === "hidden") {
          void notesStore.flushPersistence();
        }
      };
      window.addEventListener("beforeunload", handleFlush);
      document.addEventListener("visibilitychange", handleVisibility);
      activeDisposables.push({
        dispose() {
          window.removeEventListener("beforeunload", handleFlush);
          document.removeEventListener("visibilitychange", handleVisibility);
        },
      });
    }
  },

  deactivate() {
    void notesStore.flushPersistence().finally(() => {
      notesStore.lockAllPrivateNotes();
    });
    for (const d of activeDisposables) d.dispose();
    activeDisposables = [];
  },

  views: {
    "notes.workspace": NotesView,
  },
});

export default builtinNotesPlugin;
