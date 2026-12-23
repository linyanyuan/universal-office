# Universal Office 插件市场部署与分发方案

> 状态：**主流程已落地（阶段 1–2 + 阶段 3 轻量治理已上线，R2 包体分离与 Ed25519 签名待后续演进）**  
> 关联文档：[architecture-and-plugin-sdk.md](./architecture-and-plugin-sdk.md) · [backend-design.md](./backend-design.md) · [../registry/README.md](../registry/README.md) · [../registry/worker/README.md](../registry/worker/README.md) · [theme-plugin-and-marketplace-taxonomy-design.md](./theme-plugin-and-marketplace-taxonomy-design.md)

---

## 1. 行业参考与当前落地架构

主流插件化桌面软件普遍采用 **「索引清单与插件包分发解耦」** 的轻运维架构：

| 软件 | 索引托管 | 插件包托管 | 上架流程 |
| :--- | :--- | :--- | :--- |
| **Obsidian** | GitHub `community-plugins.json` | 开发者仓库 GitHub Releases | 提 PR 审核合并 |
| **Logseq** | GitHub `logseq/marketplace` | 开发者 GitHub Releases (`.zip`) | 提 PR + Actions 自动校验 |
| **Joplin** | 官方静态 JSON 索引 | GitHub Releases 单文件包 (`.jpl`) | 提 PR 登记 |
| **Zed** | GitHub 源仓库 + 轻量 API 缓存 | GitHub Releases / 对象存储 | 提 PR 审核同步 |
| **Universal Office（当前）** | GitHub `universal-office-registry` `dist/registry.json` + Cloudflare Worker `/mirror/*` | 仓库 `releases/*.uop`（经 Worker 加速代理；兼容外部 Release 直链） | 客户端双通道一键自动开 PR（免登录网关 / GitHub PAT 自动 Fork）或手动 PR |

**核心原则**：以 GitHub 仓库 `linyanyuan/universal-office-registry` 作为版本、审计与 PR 治理单一事实源；前面挂一层 **Cloudflare Worker (`market.universaloffice.cc`) + D1**，同时解决国内免梯子访问/投稿、实时统计、评分、异常反馈与就地治理问题。客户端同时支持**自定义多市场源 URL**（兼容 GitHub raw 备用源、镜像源与企业内网静态源）。

---

## 2. 实际投稿与分发链路（双通道一键发布）

> **打包边界**：客户端 Rust 内核（`crates/office-core/src/plugin_publish.rs`）打包的 `.uop` 仅包含运行产物（`manifest.json`、`ui/`［纯技能包禁带］、`skills/`、`assets/`、`entry.module`/`entry.style` 与可选 `README.md`/`LICENSE`），**绝不上传 `src/` 或 `node_modules/` 源码**。`repoUrl` 仅为选填展示元数据，不要求开发者自建 GitHub Release。

```mermaid
flowchart LR
    Dev["开发者在客户端选择目录 / .uop / AI Skill 草稿"] --> Prep["本地打包与预检 (manifest / SHA-256 / ≤15MB)"]
    Prep -->|"默认：免登录通道"| GW["Cloudflare Worker POST /v1/submit"]
    Prep -->|"备选：GitHub PAT 通道"| Fork["自动 Fork 官方市场仓库并建 submit/ 分支"]
    Prep -.->|"兼容：手动 PR"| Manual["自托管 Release 直链 + 手动提交 JSON PR"]
    GW --> Branch["用 GITHUB_BOT_TOKEN 建 submit/ 分支并提交 releases/ + assets/ + plugins/"]
    GW --> D1["写入 D1 plugin_submissions / 签发 manageToken"]
    Branch --> PR["自动向 universal-office-registry 发起 PR"]
    Fork --> PR
    Manual --> PR
    PR --> CI["verify-submission.mjs + audit-pr.mjs 分级安全体检"]
    CI -->|"低风险重复升级"| Merge["自动 Squash Merge"]
    CI -->|"首次功能插件 / 高权限 / 外链"| Review["维护者审核合并或客户端治理面板审批"]
    Merge --> Index["build-registry.mjs 更新 dist/registry.json"]
    Review --> Index
    Index --> Client["客户端拉取 market.universaloffice.cc/mirror/dist/registry.json"]
```

- **免登录投稿网关（`gateway`，默认）**：`https://market.universaloffice.cc/v1/submit`。首次提交非官方包时签发 32 字节 `manageToken`（仅存 SHA-256 哈希于 D1 `plugin_owners`，明文存开发者本机 OS Keyring），用于后续更新所有权校验、撤回待审 PR（`/v1/submissions/withdraw`）与紧急下架（`/v1/unpublish`）。
- **GitHub 直连自动 PR（`github`，备选）**：开发者输入个人 GitHub PAT，由 Rust 端自动 Fork 官方市场仓库 `linyanyuan/universal-office-registry` 到开发者账号下，推送 `releases/<id>-<version>.uop`、`assets/<id>/icon.<ext>`、`plugins/<id>.json` 至 Fork 的 `submit/` 分支，再向上游发起 PR（同样提交的是编译产物而非源码仓库）。
- **离线镜像与备用源**：默认市场源为 `https://market.universaloffice.cc/mirror/dist/registry.json`（Edge Cache 20s，实时合并 D1 统计并迁移 `yanked` 条目至 `yankedPlugins`），本地保留缓存用于离线降级；备用直连地址为 `https://raw.githubusercontent.com/linyanyuan/universal-office-registry/main/dist/registry.json`。
- **已知演进债（包体仓库膨胀）**：当前两种一键通道均将 `.uop` 二进制直接提交到 Git 仓库的 `releases/` 目录，早期零对象存储运维成本；生态规模增长后应将二进制包迁移至 Cloudflare R2（免下行流量费）或 GitHub Releases，Git 仓库仅保留 `plugins/*.json` 与索引。

---

## 3. `registry.json` 索引规范（现行 v1）

```json
{
  "registryVersion": 1,
  "registryName": "Universal Office 官方插件市场",
  "updatedAt": "2026-12-22T02:00:00Z",
  "plugins": [
    {
      "id": "com.uoffice.pomodoro",
      "kind": "plugin",
      "name": "番茄专注钟",
      "nameEn": "Pomodoro Focus",
      "tagline": "简洁无打扰的本地番茄专注计时器，支持 AI 副驾复盘与补录",
      "description": "提供 25/5/15 分钟专注与休息预设、自定义专注任务标签与本地统计。",
      "category": "效率工具",
      "tags": ["番茄钟", "专注"],
      "trustTier": "official",
      "icon": "timer",
      "iconUrl": "https://market.universaloffice.cc/mirror/assets/com.uoffice.pomodoro/icon.svg",
      "latestVersion": "1.0.0",
      "minHostVersion": "0.1.0",
      "releasedAt": "2026-12-21T12:00:00Z",
      "platforms": ["windows", "macos", "android"],
      "permissions": ["storage:self", "ai:register-tools", "ai:register-skills", "ai:read-active-context"],
      "hasAiTools": true,
      "hasAiSkills": true,
      "downloadUrl": "https://market.universaloffice.cc/mirror/releases/com.uoffice.pomodoro-1.0.0.uop",
      "sha256": "<64位hex校验值>",
      "sizeBytes": 7876,
      "repoUrl": "https://github.com/linyanyuan/universal-office-registry",
      "license": "MIT"
    }
  ]
}
```

> - 当前已支持 `kind: "plugin" | "skill"`（`skill` 为零脚本纯 Markdown 技能包，省略 `kind` 时默认 `"plugin"`）。
> - Worker `/mirror/dist/registry.json` 会在响应时实时合并 D1 的 `downloads`、`ratingAvg`、`ratingCount`、`ratingDist`、`topTags`、`reportCount7d`、`healthStatus` 与顶层 `yankedPlugins`。
> - `kind: "theme"` 与市场文案去重名演进方案见 [theme-plugin-and-marketplace-taxonomy-design.md](./theme-plugin-and-marketplace-taxonomy-design.md)。

---

## 4. 工程状态清单

### 已完成
- [x] 插件/技能打包 CLI（`scripts/uoffice-plugin-cli.mjs`）与 Rust 打包预检（`crates/office-core/src/plugin_publish.rs`）
- [x] Rust 远程市场拉取（`plugin_fetch_registry`，限 `5 MB` + 离线缓存）、流式下载与 SHA-256 强校验（`plugin_download_and_preview`，限 `50 MB`）
- [x] 前端插件中心多源管理、更新检测、评分反馈、异常上报与管理面板（`apps/universal-office/src/components/marketplace/`）
- [x] Cloudflare Worker 投稿网关、镜像加速、D1 6 表与全生命周期治理接口（`registry/worker/src/index.js`）
- [x] CI 分级审计与治理工作流（`registry/scripts/{verify-submission,audit-pr,build-registry}.mjs`、`registry/workflows/moderate-plugin.yml`）

### 待后续演进
- [ ] **包体存储外移（R2 / 对象存储）**：将 `releases/*.uop` 与图标从 Git 历史剥离至 Cloudflare R2 或 GitHub Releases，保持市场仓库轻量化。
- [ ] **安全签名强化**：启用 `ed25519-dalek` 校验官方/社区签名，逐步推进第三方代码插件的隔离 `iframe` / Worker 沙箱。
- [ ] **扩展类型与命名升级**：落地 `kind: "theme"` 纯声明式主题包、补齐 `manifest.schema.json` 漂移字段，并将市场用户可见命名升级为「扩展中心 / 扩展市场」。
