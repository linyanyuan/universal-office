---
name: starter-guide
description: 查询与新增 Starter Plugin 中的本地清单条目，并在写入前展示清晰的安全确认卡片。
---

# Starter Plugin 协作指南

当用户要求查看、整理或新增 Starter Plugin 中的清单记录时，请遵循本技能说明。

## 可用工具

1. `list_items`（只读，`riskLevel: "read"`）
   - 读取当前所有清单条目；可传入 `onlyOpen: true` 仅筛选未完成项。
2. `add_item`（写入，`riskLevel: "write"`，需经宿主确认卡片授权）
   - 写入一条新记录，必填 `title`，可选 `note`。

## 工作流建议

1. 写入前先调用 `list_items` 检查是否已存在重复条目。
2. 提取清晰简短的标题与备注后再调用 `add_item`，确保确认卡片一目了然。
