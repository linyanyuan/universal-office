# Universal Office 插件市场网关与统计服务（Cloudflare Worker + D1）

部署本 Worker 并绑定自有域名后，国内开发者在 Universal Office 客户端内即可 **不开梯子、不注册 GitHub 账号** 一键投稿插件/AI 技能；同时提供 `/mirror/*` 代理加速与可选的 Cloudflare D1 实时统计、评分、异常上报和作者管理凭证校验。

## 1. 部署基础网关

### 1.1 准备 GitHub 机器人 Token
1. 打开 GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens**（或 Classic Token）。
2. 仅授权仓库 `universal-office-registry` 的 **Contents (Read & Write)** 与 **Pull requests (Read & Write)** 权限（Classic 勾选 `public_repo`）。
3. 复制生成的 Token（仅存于 Cloudflare 服务端密钥，绝不暴露在客户端）。

### 1.2 登录并部署 Worker
在 `registry/worker` 目录执行：

```bash
npx wrangler login
npx wrangler secret put GITHUB_BOT_TOKEN
# 粘贴上一步复制的 Token 并回车

npx wrangler deploy
```

### 1.3 绑定自定义域名（国内免梯子的关键）
> 默认的 `*.workers.dev` 在国内无法直连，请务必绑定一个托管在 Cloudflare DNS 下的自有域名。

1. 进入 Cloudflare 控制台 → **Workers & Pages** → `universal-office-publish-gateway` → **Settings → Domains & Routes → Add → Custom Domain**。
2. 填入你的子域名，例如：`market.your-domain.com`。
3. 将 `wrangler.toml` 中的 `PUBLIC_MIRROR_BASE_URL` 改为 `"https://market.your-domain.com"` 并重新执行 `npx wrangler deploy`。

## 2. 启用 Cloudflare D1 统计与治理库（3 条命令）

未绑定 D1 时 Worker 仍可正常运行投稿与镜像代理（`/health` 返回 `d1Bound: false`，统计/评分/上报/下架接口返回 `503 DB_NOT_CONFIGURED`）。按以下步骤开启完整功能：

```bash
# 1. 创建 D1 数据库（记录命令输出的 database_id）
npx wrangler d1 create universal-office-market

# 2. 初始化 6 张业务表与索引（含 plugin_submissions 审核跟踪表）
npx wrangler d1 execute universal-office-market --remote --file=./schema.sql

# 3. 取消 wrangler.toml 中 [[d1_databases]] 注释、填入 database_id 后重新部署
npx wrangler deploy
```

部署完成后访问 `https://market.your-domain.com/health`，确认返回 `"d1Bound": true`。

> 已有旧库升级时可直接重新执行 `npx wrangler d1 execute universal-office-market --remote --file=./schema.sql`（全部语句均使用 `CREATE TABLE/INDEX IF NOT EXISTS`，幂等安全）。

### 2.1 启用管理员治理接口（可选但推荐）

配置管理员密钥后，`/v1/admin/*` 系列接口即可通过 `Authorization: Bearer <ADMIN_TOKEN>` 调用，用于审核 PR、打回整改、紧急下架、恢复上架与彻底删除测试/违规包：

```bash
npx wrangler secret put ADMIN_TOKEN
# 粘贴一串高强度随机密钥并回车
```

若同时希望 GitHub Actions 手动运行 `moderate-plugin.yml` 后自动同步 D1 与刷清边缘缓存，请在市场仓库 **Settings → Secrets and variables → Actions** 中可选添加：
- `WORKER_ADMIN_URL`：Worker 根域名（例如 `https://market.your-domain.com`，无末尾斜杠）
- `WORKER_ADMIN_TOKEN`：与上方 `ADMIN_TOKEN` 一致的密钥

## 3. 接口清单
- `GET /health`：健康检查，返回 `ok`、`service`、`upstream` 与 `d1Bound`。
- `GET /mirror/dist/registry.json`：读取市场索引（20s Edge Cache，`?fresh=1` 强制绕过缓存），自动合并 D1 统计数据并将 `yanked` 插件迁移至顶层 `yankedPlugins`。
- `GET /mirror/releases/<file>` / `GET /mirror/assets/<path>`：缓存代理插件包与图标资源；绑定 D1 时异步记录按 IP+日期去重的兜底下载计数。
- `POST /v1/metrics/install`：记录去重安装数（`pluginId`, `version?`, `deviceHash`, `isUpgrade?`）。
- `POST /v1/ratings` / `GET /v1/ratings?pluginId=...&deviceHash=...`：提交/查询 1–5 星评分与白名单标签（`stable`, `ai_great`, `clean_ui`, `time_saver`, `needs_fix`，最多 3 个），自动刷新市场索引缓存。
- `POST /v1/report`：异常反馈上报（24h 去重，7 日内独立设备上报 ≥5 标为 `degraded`，≥15 标为 `broken`，不会覆盖 `yanked`）。
- `POST /v1/submit`：支持 `kind: "plugin" | "skill"` 投稿。绑定 D1 时自动校验已有插件的 `manageToken`，首次提交的社区插件/技能会自动签发 32 字节管理凭证 `manageToken`，并写入 `plugin_submissions` 审核状态表。
- `POST /v1/submissions/status`：作者持 `manageToken` 批量查询投稿审核状态（`{ items: [{ pluginId, manageToken }] }`，最多 50 项）；若状态仍为 `pending_review` 且 PR 已合并/关闭，会自动同步状态并刷新缓存。
- `POST /v1/submissions/withdraw`：作者持 `manageToken` 撤回待审投稿、关闭关联 PR 并删分支；若默认分支不存在该插件清单（从未正式上架），同时删除 `plugin_owners` 释放插件 ID。
- `POST /v1/unpublish`：作者持 `manageToken` 自助紧急下架（拒绝官方插件），立即写入 D1 `yanked` 状态、同步 `plugin_submissions` 并刷新缓存，同时提 PR 同步更新仓库 `plugins/<id>.json`。
- `POST /v1/admin/verify`（需 `Bearer ADMIN_TOKEN`）：验证管理员密钥有效性，返回 `{ ok: true, configured: true }`。
- `GET /v1/admin/queue`（需 `Bearer ADMIN_TOKEN`）：聚合 D1 待审/需修改队列、已下架列表及 GitHub 仓库打开中的 PR，返回 `{ ok: true, pending: [...], yanked: [...] }`。
- `POST /v1/admin/moderate`（需 `Bearer ADMIN_TOKEN`）：执行治理操作 `{ pluginId, action, reason?, prNumber? }`，`action` 支持 `approve`（squash 合并 PR 并上线）、`request_changes`（评论整改意见并关 PR，无打开 PR 时按整改下架处理）、`yank`（立即下架并更新仓库清单/索引）、`restore`（恢复上架并更新仓库清单/索引）、`delete`（拒绝删除 `official` 插件；否则删除仓库清单/包体/图标、直接更新 `dist/registry.json`、原子清空 6 张 D1 表并刷新边缘缓存）。
- `POST /v1/admin/sync-d1`（需 `Bearer ADMIN_TOKEN`）：供 `moderate-plugin.yml` 在 GitHub Actions 执行后回调，根据 `{ pluginId, action, reason? }`（`deprecate` / `yank` / `restore` / `delete`）同步 D1 状态并刷新边缘缓存。
