# Universal Office 官方插件市场源 (`universal-office-registry`)

Universal Office 客户端默认拉取 Cloudflare Worker 加速镜像（合并 D1 实时统计与下架状态）：

```text
https://market.universaloffice.cc/mirror/dist/registry.json
```

备用 GitHub 静态原始地址：

```text
https://raw.githubusercontent.com/linyanyuan/universal-office-registry/main/dist/registry.json
```

## 首次推送到 GitHub 仓库（维护者）

如果你在主项目仓库的 `registry/` 目录看到了本模板，按以下命令即可一次性发布到你的 GitHub 仓库：

```bash
cd registry
git init -b main
git add .
git commit -m "feat: initialize universal-office plugin registry with Pomodoro plugin"
git remote add origin https://github.com/linyanyuan/universal-office-registry.git
git push -u origin main
```

推送完成后，打开 Universal Office 客户端的「扩展市场 → 全部 → 刷新」，即可直接拉取并一键下载安装「番茄专注钟」真实 `.uop` 应用！

## 社区开发者投稿上架流程

客户端已内置**双通道一键发布向导**（打包的仅是编译产物 `.uop`，**不上传 `src/` 或 `node_modules/` 等源码**，也不强制开发者将代码托管到自己的 GitHub Release）：

### 方式 A：官方免登录投稿网关（推荐，无需 GitHub 账号与梯子）
1. 在 Universal Office 客户端「扩展市场 → 开发者中心」下载独立模板 `.zip`（或使用 AI 提示词生成器 / 可视化 AI Skill 创作者）完成开发并构建。
2. 点击「发布扩展」，选择应用目录、本地 `.uop` 包或 AI Skill 草稿，客户端本地完成打包、清单与 SHA-256 预检（网关包体上限 `15 MB`）。
3. 选择「官方极速免登录通道」一键提交至 `https://market.universaloffice.cc/v1/submit`。
4. Cloudflare Worker 复核 ZIP 魔数与 SHA-256 后，使用服务端 `GITHUB_BOT_TOKEN` 在本仓库创建 `submit/<pluginId>-<version>-<suffix>` 分支，自动提交：
   - `releases/<pluginId>-<version>.uop`
   - `assets/<pluginId>/icon.<ext>`（可选图标，≤ `512 KB`）
   - `plugins/<pluginId>.json`
   并自动发起 **Pull Request**，同时在 Cloudflare D1 记录审核状态并在首次提交时签发作者 `manageToken`（安全保存在开发者本机系统钥匙串，用于后续更新、撤回与紧急下架）。

### 方式 B：GitHub 账号直连提 PR（零服务器，以本人名义提交）
1. 在发布向导第 3 步选择「GitHub 账号直连提 PR」，填入 GitHub PAT（仅保存在本机系统钥匙串）。
2. 客户端自动 **Fork 本仓库 `linyanyuan/universal-office-registry`** 到开发者账号下（若已是仓库所有者则直接使用原仓库），在 Fork 的 `submit/<pluginId>-<version>-<shortId>` 分支提交相同的 `releases/`、`assets/`、`plugins/` 产物，并向上游发起 PR。

### 方式 C：手动 PR / 外部 Release 直链（兼容高级开发者）
1. 本地执行 `npm run pack` 生成 `<pluginId>-<version>.uop` 并记录 SHA-256，可选上传至自己的 GitHub Release 获取公开直链。
2. Fork 本仓库，在 `plugins/` 新增 `<pluginId>.json`（参考 `plugins/com.uoffice.pomodoro.json`）并提 PR。外部直链 PR 会由 `scripts/audit-pr.mjs` 标记转人工复核。

### 自动校验、审核与上线
- 无论走哪种通道，PR 都会触发 `scripts/verify-submission.mjs` 与 `scripts/audit-pr.mjs` 执行 Schema、SHA-256、权限分级、SVG XSS、纯 AI 技能零脚本约束及 ESM 冒烟测试。
- 低风险重复升级可自动 Squash Merge；首次提交的功能插件、高风险权限或外部直链转维护者人工审核（也可在客户端「管理员就地治理」面板审核/打回/下架/删除）。
- 合并后执行 `scripts/build-registry.mjs` 更新 `dist/registry.json`，客户端刷新市场即可生效（紧急下架/废弃/恢复/删除见 `workflows/moderate-plugin.yml`）。
