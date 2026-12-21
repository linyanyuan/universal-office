# Universal Office 插件市场部署与分发方案（规划文档）

> 状态：**待后续排期实施（Deferred）**  
> 关联文档：[architecture-and-plugin-sdk.md](./architecture-and-plugin-sdk.md) · [backend-design.md](./backend-design.md)

---

## 1. 行业参考与设计基调

主流插件化桌面软件（Obsidian、Logseq、Joplin、Zed）普遍采用 **「索引清单与插件包分发解耦」** 的无服务器/轻运维架构：

| 软件 | 索引托管 | 插件包托管 | 上架流程 |
| :--- | :--- | :--- | :--- |
| **Obsidian** | GitHub `community-plugins.json` | 开发者仓库 GitHub Releases | 提 PR 审核合并 |
| **Logseq** | GitHub `logseq/marketplace` | 开发者 GitHub Releases (`.zip`) | 提 PR + Actions 自动校验 |
| **Joplin** | 官方静态 JSON 索引 | GitHub Releases 单文件包 (`.jpl`) | 提 PR 登记 |
| **Zed** | GitHub 源仓库 + 轻量 API 缓存 | GitHub Releases / 对象存储 | 提 PR 审核同步 |

**核心原则**：不提前自建重型后端，优先复用 **GitHub 仓库（版本与审核源头）+ 静态对象存储/CDN（国内外稳定加速分发）**，并保证客户端支持**自定义市场源 URL**（兼容自托管、镜像源与企业内网源）。

---

## 2. 三阶段演进部署路线

### 阶段 1：零运维静态市场（MVP 首选）
1. **建立独立市场源仓库**（如 `universal-office-registry`）：
   - `registry.json`：全量插件索引（含 `id`、`version`、`minHostVersion`、`platforms`、`permissions`、`hasSkills`、`downloadUrl`、`sha256`、`signature`、`sizeBytes`）。
   - 每个官方插件通过打包脚本生成单文件 `.uop`（标准 ZIP，内含 `manifest.json`、`ui/index.js`、`skills/`、`assets/`），发布至 GitHub Releases。
2. **解决国内直连 GitHub 超时问题（静态分发加速层）**：
   - **方案 A（海内外兼顾，近零成本）**：GitHub Actions 监听发布事件，自动将 `registry.json` 与 `.uop` 同步至 **Cloudflare R2**（免下行流量费）并绑定自有域名。
   - **方案 B（国内极致秒开）**：GitHub Actions 自动同步至国内对象存储（**阿里云 OSS / 腾讯云 COS + CDN**）。
3. **客户端多源切换**：
   - 默认内置官方加速源；支持用户在设置/插件中心添加、切换、刷新自定义 `registry.json` 源地址（含本地局域网静态服务器）。

### 阶段 2：社区开放投稿与自动化审核
```mermaid
flowchart LR
    Dev["开发者发布 .uop 至 GitHub Release"] --> PR["向 universal-office-registry 提 PR"]
    PR --> CI["GitHub Actions 自动校验: manifest Schema / SHA-256 / 权限清单 / 安全扫描"]
    CI --> Review["维护者人工 Review 并 Merge"]
    Review --> Sync["Actions 自动生成 registry.json 并同步至 R2 / OSS CDN"]
    Sync --> Client["客户端刷新市场列表并一键下载校验安装"]
```

### 阶段 3：生态成熟期增强（按需引入轻量后端）
- 仅在需要**下载量排行、星级评价、举报下架、商业插件授权**时，在静态分发前引入轻量 Serverless API（如 Cloudflare Workers 或基于 `crates/office-core` 扩展的独立 Rust 服务），完全向后兼容既有 `.uop` 与 `registry.json` 协议。

---

## 3. `registry.json` 索引规范

```json
{
  "registryVersion": 1,
  "registryName": "Universal Office 官方插件市场",
  "updatedAt": "2026-12-18T00:00:00Z",
  "plugins": [
    {
      "id": "com.uoffice.ledger",
      "name": "记账本 Ledger",
      "description": "本地加密收支流水、预算进度管理，支持 Pi Agent 跨插件解析报销单据。",
      "category": "财务效率",
      "latestVersion": "1.4.2",
      "minHostVersion": "0.1.0",
      "platforms": ["windows", "macos", "android"],
      "permissions": ["storage:self", "ai:register-tools", "ai:register-skills"],
      "hasSkills": true,
      "downloadUrl": "https://cdn.example.com/uop/com.uoffice.ledger-1.4.2.uop",
      "sha256": "<64位hex校验值>",
      "signature": "ed25519:<可选签名>",
      "sizeBytes": 1843200,
      "repoUrl": "https://github.com/your-org/uoffice-plugin-ledger"
    }
  ]
}
```

---

## 4. 后续实施时的工程待办清单

当前 Rust 内核 `crates/office-core` 已完成 `.uop` 解压、Zip Slip 防护、SHA-256 校验、权限落盘与 `uplugin://` 加载；后续启用在线市场时只需补齐以下 4 项：

1. **插件打包脚手架（`scripts/pack-uop.mjs`）**：
   - 将指定插件通过 Vite Library Mode 构建为 ESM（externalize `react`、`react-dom`、`@uoffice/plugin-sdk`），与 `manifest.json`、`skills/`、`assets/` 一键打包为 `<id>-<version>.uop` 并输出 `sha256`。
2. **Rust 侧远程下载与预检命令**：
   - 在 `crates/office-core` 与 `src-tauri/src/commands.rs` 新增：
     - `plugin_fetch_registry(url: String)`：免 CORS 拉取远程 `registry.json` 并做本地缓存（`cache/registry.json`）。
     - `plugin_download_and_preview(url: String, expected_sha256: String)`：下载 `.uop` 到临时目录、强校验 SHA-256 一致后，直接复用现有 `plugin_install_local` → 前端权限确认弹窗 → `plugin_confirm_install` 链路。
3. **前端插件中心多源管理 UI**：
   - 在 `PluginCenter.tsx` 增加「刷新市场」「管理市场源（新增/切换/删除自定义 Registry URL）」「检查插件更新」入口。
4. **安全签名强化（开放第三方前）**：
   - 启用 `ed25519-dalek` 校验官方/社区签名；对第三方未签名社区插件在安装确认弹窗展示显式风险提示，并逐步启用 Phase 2 的 `iframe` 沙箱运行隔离。
