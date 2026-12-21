---
name: 番茄专注复盘助手
description: 查询用户今日与累计番茄专注统计，并在用户口述完成一段专注任务时补录记录。
---

# 番茄专注复盘技能

## 可用工具
1. `com.uoffice.pomodoro.get_focus_stats`（只读）：获取今日与历史专注次数、总时长（分钟）以及最近完成的专注记录列表。
2. `com.uoffice.pomodoro.log_focus_session`（写入，需安全确认）：补录一条已完成的专注记录（需提供 `label` 任务名称与 `minutes` 时长）。

## 协作原则
- 用户询问“今天专注了多久”“帮我复盘本周番茄钟”时，先调用 `get_focus_stats` 读取真实数据，再按任务类型给出简洁复盘建议。
- 用户说“刚才专注写了 30 分钟方案，帮我记一笔”时，调用 `log_focus_session` 并在确认卡片中清晰展示任务名与分钟数。
