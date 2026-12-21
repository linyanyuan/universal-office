# Universal Office 前端架构与项目目录设计（PC 端优先）

> 关联文档：[prd.md](./prd.md) · [architecture-and-plugin-sdk.md](./architecture-and-plugin-sdk.md) · [backend-design.md](./backend-design.md)

## 1. 前端技术栈选型

| 层次 | 选型 | 说明 |
| :--- | :--- | :--- |
| **框架与构建** | React 19 + TypeScript 5 + Vite 6 | 快速 HMR；插件使用 Vite Library Mode 输出 ESM |
| **样式与组件** | Tailwind CSS v4 + shadcn/ui + Lucide Icons | 原子化样式 + 可完全定制的无黑盒组件，通过 CSS Variables 暴露给插件复用 |
| **动效与交互** | Motion (`motion/react`) | 侧边栏折叠、AI 抽屉滑入、命令面板弹层、卡片切换等克制微动效 |
| **状态管理** | Zustand + Immer | 轻量、无 Provider 嵌套地狱，便于与非 React 的 `pi-agent-core` / Plugin Runtime 互操作 |
| **内置笔记编辑** | Tiptap v3（富文本）+ CodeMirror 6（Markdown 源码） | 支持大文档性能、斜杠菜单、表格/代码块与双向切换 |
| **AI 引擎层** | `@mariozechner/pi-agent-core` + `@mariozechner/pi-ai` | 纯 TS 事件循环，注入自定义 Tauri Transport 走 Rust 代理（免 CORS） |
| **包管理** | pnpm Workspace + Cargo Workspace | 统一管理前端包、插件包与 Rust Crate |

---

## 2. 完整 Monorepo 项目目录设计

```text
universal-office/
├── Cargo.toml                              # Rust Workspace 根配置
├── package.json                            # pnpm Workspace 根脚本
├── pnpm-workspace.yaml
├── docs/                                   # 架构、PRD、前后端设计与 UI 提示词
│   ├── architecture-and-plugin-sdk.md
│   ├── prd.md
│   ├── frontend-design.md
│   ├── backend-design.md
│   └── frontend-ui-prompt.md
├── crates/
│   └── office-core/                        # 纯 Rust 核心业务库（与 Tauri 解耦）
│       ├── Cargo.toml
│       └── src/
│           ├── lib.rs
│           ├── error.rs                    # 统一错误码定义
│           ├── storage/                    # SQLite 连接池、插件表隔离、FTS5/vec 检索
│           ├── plugin_mgr/                 # .uop 解压、manifest 校验、权限账本、Skill 扫描
│           ├── llm_proxy/                  # 流式 SSE 代理、系统密钥链读写
│           ├── files/                      # 私有附件与授权文件读写
│           └── sync/                       # P2 预留：WebDAV / S3 同步引擎
├── packages/
│   ├── plugin-sdk/                         # @uoffice/plugin-sdk（宿主与所有插件共用）
│   │   ├── package.json
│   │   └── src/
│   │       ├── index.ts                    # definePlugin 及全部类型导出
│   │       ├── types/                      # manifest / storage / ai / ui / files 契约
│   │       └── hooks/                      # useHostContext / useTheme / useLayoutMode
│   └── ui-tokens/                          # @uoffice/ui-tokens（主题 CSS Variables 与基础样式）
│       └── src/tokens.css
├── plugins/                                # 插件源码区（内置与官方示例同构）
│   ├── builtin-notes/                      # 第 0 号内置插件：笔记本
│   │   ├── manifest.json
│   │   ├── skills/note-organizer/SKILL.md
│   │   └── src/
│   │       ├── index.ts                    # 注册视图、命令、AI Tools 与活跃上下文
│   │       ├── components/                 # 目录树、Tiptap/CodeMirror 双模编辑器、大纲
│   │       └── tools/                      # notes.search / read / create / update
│   ├── sample-ledger/                      # P1 验证插件：记账本（打包为 .uop）
│   └── sample-official-doc/                # P2 验证插件：公文写作（DOCX + 字体 + SKILL.md）
└── apps/
    └── universal-office/                   # Tauri 2 主应用
        ├── src-tauri/                      # Rust 薄壳层
        │   ├── Cargo.toml
        │   ├── tauri.conf.json
        │   └── src/
        │       ├── lib.rs                  # 注册自定义协议 uplugin:// 与全部 Commands
        │       ├── commands/               # 按域拆分：plugin / storage / ai / file / system
        │       └── protocol.rs             # uplugin:// 安全路径解析与 MIME 映射
        └── src/                            # React 主应用前端
            ├── main.tsx
            ├── App.tsx
            ├── styles/
            │   └── globals.css             # 引入 @uoffice/ui-tokens 与 Tailwind v4
            ├── components/
            │   ├── ui/                     # shadcn/ui 基础组件
            │   ├── shell/                  # PC 桌面工作台壳组件
            │   │   ├── TitleBar.tsx        # 定制无边框顶栏 + 多标签页栏
            │   │   ├── ActivityRail.tsx    # 最左侧 48px 可拖拽排序插件图标栏
            │   │   ├── CommandPalette.tsx  # Ctrl/Cmd+K 全局搜索与命令面板
            │   │   └── StatusBar.tsx       # 底部极简状态条
            │   ├── ai/                     # 右侧 AI 副驾面板组件
            │   │   ├── AiSidebar.tsx       # 面板容器（可调宽/折叠/会话切换）
            │   │   ├── ContextBar.tsx      # 上下文切换（当前页面 / 全库 RAG / 自由）
            │   │   ├── MessageStream.tsx   # 流式消息 + 思考折叠 + Skill 激活徽章
            │   │   └── ToolConfirmCard.tsx # 写操作工具调用确认卡片（含变更预览）
            │   ├── marketplace/            # 插件中心与市场视图
            │   │   ├── PluginCenter.tsx    # Tab: 已安装 / 插件市场 / 本地导入 .uop
            │   │   ├── PluginCard.tsx
            │   │   └── PermissionDialog.tsx
            │   └── settings/               # 设置视图（外观 / AI Provider / 数据存储）
            ├── runtime/                    # 核心运行引擎（纯 TS，脱离组件）
            │   ├── pluginRuntime.ts        # uplugin:// 动态加载、activate/deactivate、字体注入
            │   ├── hostContextFactory.ts   # 为每个 pluginId 构造带权限守卫的 HostContext
            │   ├── agentRuntime.ts         # 封装 pi-agent-core、动态汇总 Tools & Skill 索引
            │   └── tauriLlmTransport.ts    # 将 pi-ai 请求桥接到 Rust SSE Channel（免 CORS）
            ├── services/
            │   └── tauriBridge.ts          # 强类型 Tauri invoke / Channel 封装层
            └── stores/
                ├── workspaceStore.ts       # 多标签页、活跃视图、面板宽度/折叠状态
                ├── pluginStore.ts          # 已装插件元数据、启用态、侧边栏排序
                ├── aiStore.ts              # 会话列表、流式消息、待确认 Tool 队列
                └── settingsStore.ts        # 主题、Provider 列表、偏好设置
```

---

## 3. PC 端 UI/UX 布局策略（相对 `nowen-note` 的吸收与改良）

### 3.1 吸收 `nowen-note` 的优点
- **可自由定制的左侧导航**：最左侧窄图标栏支持显示/隐藏与拖拽排序，天然对应“插件按需增减”。
- **清晰的工作区层次**：二级侧栏（如笔记本目录树）+ 中央主内容区 + 右侧 AI 副驾，符合高频知识办公心智。
- **可控的 AI 副驾**：区分「当前文档模式」与「全库知识 RAG 模式」，AI 修改文档前支持逐项确认。

### 3.2 必须改良的差异点（避免做成臃肿全家桶）
1. **去掉 15 项固定全家桶入口**：开箱左侧 Activity Rail 极度克制，仅展示「笔记本」与底部「插件市场」「设置」，真正体现“装什么有什么”。
2. **用“静谧纸感工作台”替代过度磨砂 Bento**：放弃大面积重毛玻璃与高饱和渐变，改用克制的中性灰/暖白分层（类似 Linear / Craft / Notion Desktop），避免长时间写公文、记笔记眼疲劳，同时保证任意第三方插件套用统一 Token 就能视觉和谐。
3. **补强桌面级多标签页与 `Cmd/Ctrl+K` 命令面板**：允许用户在“笔记本草稿”和“记账本/公文插件”间毫秒切换，配合右侧常驻 AI 副驾完成跨插件操作。

### 3.3 PC 端五区布局结构

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ [App]  [ 📝 会议纪要 × ] [ 💰 2026账本 × ] [ + ]        [ 🔍 搜索 Ctrl+K ] [─ □ ×] │  <- 38px 定制顶栏
├──┬──────────────────┬─────────────────────────────────┬─────────────────────┤
│📝│                  │                                 │ ✨ AI 副驾   [+][历史]│
│  │  插件二级侧栏     │         插件主工作区             │─────────────────────│
│💰│  (如笔记本目录树  │   (当前活跃插件渲染槽位：        │ [当前页面|全库|自由] │
│  │   或账本账套筛选) │    笔记本编辑器 / 记账表格 /    │                     │
│📄│  <可折叠/调宽>    │    公文 DOCX 画布)              │  对话流 + Skill徽章 │
│  │                  │                                 │  + Tool确认卡片     │
│──│                  │                                 │─────────────────────│
│🧩│                  │                                 │ [ 输入指令...  发送]│
│⚙️│                  │                                 │ [模型: DeepSeek v3 ]│
├──┴──────────────────┴─────────────────────────────────┴─────────────────────┤
│ 本地离线就绪 · 已启用 3 个插件 · 2 个 AI Skills               UTF-8 · 1,240 字 │  <- 24px 状态栏
└─────────────────────────────────────────────────────────────────────────────┘
 48px    240px(可调)               Flex 主区                  360px(可调/可折叠)
```

---

## 4. 核心设计 Token（宿主与插件共享）

通过 `@uoffice/ui-tokens` 注入统一 CSS Variables，插件禁止硬编码纯黑/纯白：

| 语义角色 | 浅色模式（Light） | 深色模式（Dark） | 用途 |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#FFFFFF` | `#121316` | 主编辑区 / 文档纸面背景 |
| `--bg-surface` | `#F7F7F8` | `#18191D` | 二级侧栏、AI 副驾底色 |
| `--bg-rail` | `#EFEFF1` | `#111214` | 最左侧 48px Plugin Rail 与顶栏 |
| `--bg-elevated` | `#FFFFFF` | `#1F2127` | 弹窗、命令面板、Tool 确认卡片 |
| `--border-subtle` | `rgba(15, 23, 42, 0.08)` | `rgba(255, 255, 255, 0.08)` | 1px 细腻面板分割线 |
| `--text-primary` | `#18181B` | `#F4F4F5` | 正文与主标题 |
| `--text-muted` | `#71717A` | `#A1A1AA` | 辅助信息、时间戳、路径 |
| `--accent-primary` | `#2563EB`（克制办公蓝） | `#3B82F6` | 激活态、主按钮、AI Skill 徽章 |

---

## 5. 前端运行时关键流程

1. **启动引导**：`main.tsx` 初始化主题 Token → 调用 Rust 获取已启用插件清单与 Skill 索引 → 注册第 0 号内置插件「笔记本」→ 懒加载其余外部插件的 `manifest`（点击对应图标或打开关联文件时才真正 `import("uplugin://<id>/ui/index.js")`）。
2. **动态字体注入**：插件激活前，遍历其 `manifest.contributes.fonts`，通过 `FontFace` API 从 `uplugin://<id>/<fontPath>` 加载并注入 `document.fonts`。
3. **跨端兼容预留**：所有插件通过 `useLayoutMode()` 读取 `"desktop" | "mobile"`，PC 端默认展示五区多栏；未来 Android 端只需替换 `components/shell/` 为移动端底栏+抽屉壳，插件内部业务无需重写。
