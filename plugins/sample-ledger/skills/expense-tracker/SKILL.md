---
name: expense-tracker
description: 支持多账本收支查询、从笔记或文本提取费用安全写入、报销状态流转与预算节奏分析。
---

# 多账本记账与报销解析规范 (Expense Tracker Skill)

当用户要求查询收支流水、分析预算进度、更新报销状态，或从笔记/纪要中提取费用写入记账本时，请遵循本技能规范。

## 可用工具

1. `com.uoffice.ledger.list_transactions`（只读）
   - 查询多账本列表、指定账本（`bookId`）与月份（`month`）的收支统计概览、预算进度、报销汇总与流水明细。
2. `com.uoffice.ledger.parse_expenses`（只读）
   - 从 Markdown 费用表或自然语言文本中自动解析出结构化费用条目（摘要、金额、分类、日期），默认过滤已入账项。
3. `com.uoffice.ledger.add_transactions`（写入，需用户确认卡片授权）
   - 批量写入一笔或多笔收支流水至指定或当前活跃账本（支持 `bookId`、`noteId`、`noteTitle`、`reimburseStatus`），并广播 `ledger:synced` 事件通知笔记本同步报销状态。
4. `com.uoffice.ledger.update_reimburse_status`（写入，需用户确认卡片授权）
   - 批量将指定流水的报销状态推进至 `pending`（待报销）、`submitted`（审批中）或 `reimbursed`（已核销）。

## 跨插件联动流程

1. 当用户说「把笔记里的费用记入账本」时，先调用 `com.uoffice.notes.read_current` 获取当前笔记内容。
2. 筛选状态为「待入账」的费用（或调用 `parse_expenses` 解析非结构化文本），避免重复录入已入账条目。
3. 若目标账本开启了「报销闭环」模块，可默认设置 `reimburseStatus: "pending"`。
4. 调用 `com.uoffice.ledger.add_transactions` 提交写入请求，向用户展示包含每笔摘要与金额的安全确认卡片，待用户确认后落盘并自动同步笔记状态。
