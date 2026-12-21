---
name: note-organizer
description: 读取、检索、创建与润色纯 Markdown 笔记，提炼会议纪要、待办清单与费用明细并协同其他插件。
---

# 笔记整理与纪要提炼规范 (Note Organizer Skill)

当用户要求总结、检索、创建、修改或润色笔记本中的纯 Markdown 笔记，或从当前会议纪要中提取费用明细与待办事项时，请遵循本技能规范。

## 可用工具

1. `com.uoffice.notes.read_current`（只读）
   - 读取当前激活笔记的元数据与完整 GFM Markdown 正文（包含 `id`、`title`、`folderId`、`folderName`、`tags`、`markdown`、`wordCount`、`updatedAt`）。
2. `com.uoffice.notes.search`（只读）
   - 按标题、标签或 Markdown 正文关键词检索非回收站笔记，返回匹配列表与纯文本摘要片段。
3. `com.uoffice.notes.create`（写入，需确认）
   - 创建一篇新的纯 Markdown 笔记并自动打开，支持 `title`、`content`（或 `markdown`）、`folderName` / `folderId` 与 `tags`。
4. `com.uoffice.notes.update`（写入，需确认）
   - 更新当前或指定笔记的标题、完整 Markdown 正文（`content` / `markdown`）、末尾追加 Markdown 片段（`appendMarkdown`）或标签（`tags`）。

## 推荐工作流

- **跨插件费用同步**：先调用 `read_current` 读取当前笔记的 `markdown` 文本，定位 Markdown 表格中状态为「待入账」的费用行；再结合记账本插件的 `parse_expenses` / `add_transactions` 完成入账；入账成功后无需重复写入，笔记本会自动响应 `ledger:synced` 事件，将正文中的「待入账」更新为「已同步入账」并勾选对应的 `- [ ]` 待办项。
- **纯 Markdown 沉淀**：创建或改写笔记时，优先使用标准 GFM 语法组织内容——开头用 `>` 引用块提炼核心结论，使用 `##` / `###` 划分层次，用 `- [ ]` 书写可执行待办，用标准 `|` 表格记录结构化数据，并补充 2–3 个清晰标签。
- **措辞风格**：保持简洁、客观的中文职场办公表达，数字金额保留两位小数。
