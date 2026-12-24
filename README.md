<p align="center"><img src="apps/universal-office/public/app-icon.svg" width="96" alt="Universal Office 图标"></p>

<h1 align="center">Universal Office（万能办公）</h1>

<p align="center"><b>一切皆扩展的本地优先跨平台办公工作台。</b><br>
以极简微内核承载笔记本、AI 副驾与三类扩展生态——应用、AI 技能、外观主题按需装配，离线可用，数据只属于你。</p>

<p align="center">
  <a href="https://github.com/linyanyuan/universal-office/releases/latest"><img src="https://img.shields.io/github/v/release/linyanyuan/universal-office?label=%E7%89%88%E6%9C%AC&color=2563eb" alt="最新版本"></a>
  <a href="https://github.com/linyanyuan/universal-office/stargazers"><img src="https://img.shields.io/github/stars/linyanyuan/universal-office?style=flat&label=Stars&color=2563eb" alt="GitHub Stars"></a>
  <a href="https://github.com/linyanyuan/universal-office/releases"><img src="https://img.shields.io/github/downloads/linyanyuan/universal-office/total?label=%E4%B8%8B%E8%BD%BD&color=2563eb" alt="总下载量"></a>
  <a href="#下载与安装"><img src="https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-2563eb" alt="支持平台"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/%E5%8D%8F%E8%AE%AE-AGPL--3.0-2563eb" alt="AGPL-3.0"></a>
</p>

<p align="center"><b>简体中文</b> · <a href="README.en.md">English</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.ru.md">Русский</a></p>

<p align="center">
  <img src=".github/assets/hero.png" alt="Universal Office 桌面端主界面，展示五区布局、多插件标签页与富文本/Markdown 双模笔记本">
</p>

<div align="center">

## 下载与安装

前往 **[GitHub Releases（最新版）](https://github.com/linyanyuan/universal-office/releases/latest)** 下载对应平台的安装包、免安装便携版与完整性校验文件：

| 平台 | 推荐产物 | 说明 |
| :--- | :--- | :--- |
| **Windows (x64)** | `*_x64-setup.exe` · `*_x64_en-US.msi` · `*_x64-portable.exe` | 标准安装版（NSIS / MSI）与单文件免安装便携版 |
| **macOS** | `*_aarch64.dmg` · `*_x64.dmg` | Apple Silicon（M1–M4）与 Intel 原生版本 |
| **Linux (x64 / ARM64)** | `*.deb` · `*.rpm` · `*.AppImage` | 适用于 `glibc >= 2.35` 与 WebKitGTK 4.1 发行版 |
| **Android** | `*-arm64.apk` · `*-universal.apk` · `*-x86_64.apk` | 常规安卓手机优先选 `arm64`，支持 Android 15+ 16 KB 页对齐 |

[全部历史版本](https://github.com/linyanyuan/universal-office/releases) · [SHA-256 校验文件](https://github.com/linyanyuan/universal-office/releases/latest) · [更新日志](CHANGELOG.md) · [首次启动与系统说明](#常见问题)

</div>

> [!TIP]
> **纯净首次启动**：全新安装默认仅启用内置**笔记本**，保持工作台清爽轻快。点击左侧活动栏底部**「扩展市场」**，即可一键离线安装官方**多账本记账本**与**公文写作助手**，或按需发现更多应用、AI 技能与外观主题。

<table align="center">
  <tr>
    <td align="center" width="25%"><h3>一切皆扩展</h3>应用 · AI 技能 · 外观主题<br><sub>按需装卸，本体永不臃肿</sub></td>
    <td align="center" width="25%"><h3>本地优先</h3>离线 SQLite 全文检索<br><sub>笔记与密钥完全留在本地</sub></td>
    <td align="center" width="25%"><h3>AI 原生</h3>内置副驾 + 原地 AI<br><sub>支持本地模型与 CLI 订阅复用</sub></td>
    <td align="center" width="25%"><h3>0 账号 0 遥测</h3>无广告、无强制登录<br><sub>支持自托管 E2EE 增量同步</sub></td>
  </tr>
</table>

## 核心体验

为什么是「一切皆扩展」？

- **微内核零臃肿**：工作台宿主只提供窗口、多标签、权限沙箱与本地存储，连笔记本、记账本、公文写作助手在内都是独立扩展，不需要的模块随时关闭或卸载。
- **三类一等扩展**：除了功能型**应用插件（`.uop`）**，还可以一键安装零脚本纯文本 **AI 技能（`SKILL.md`）** 与支持插画背景、角饰和毛玻璃质感的**声明式外观主题包**。
- **自由接入你的 AI**：支持主流云端大模型、自动发现本地 Ollama / LM Studio，还支持免 API Key 复用本机已安装的 **Claude Code**、**Codex**、**Gemini CLI** 订阅。
- **数据完全自主**：实体级增量同步，支持本地同步文件夹（纯 Markdown + YAML）、WebDAV 与 S3 兼容对象存储，并可选端到端加密。
- **顺手的桌面效率**：无边框多标签工作区、可拖拽活动栏、命令面板（`Ctrl/Cmd+K`）、自适应快捷圆盘、系统托盘与原生透明置顶浮窗。

如果 Universal Office 对你有帮助，欢迎点一颗 ⭐ 让更多人发现它。

<table>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/feature-marketplace.png" alt="扩展市场发现页，支持应用、AI 技能与外观主题的一键安装及本地扩展管理"><br><b>扩展市场 · 一切皆扩展</b><br>统一管理应用插件、AI 技能与外观主题，支持远程市场一键安装、官方离线包即装即用、本地包导入与开发者热重载。</td>
    <td width="50%" valign="top"><img src=".github/assets/feature-notes.png" alt="内置笔记本左右分屏协同编辑视图，支持多标签页对照与结构化富文本排版"><br><b>纯 Markdown 笔记本 · 分屏协同</b><br>富文本与 Markdown 源码无损双模切换，支持左右分屏多标签、多级目录与级联回收站、Callout、表格、大纲、外部编辑器回写及私密笔记加密。</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/feature-ai.png" alt="内置 AI 助手侧边栏，支持感知当前笔记上下文、跨插件联动与结果一键回写"><br><b>内置 AI 副驾与原地 AI</b><br>独立开关当前笔记上下文与全库检索，输入框 <code>@</code> / <code>/</code> 随时挂载技能，支持跨插件协同与结果一键插入/存为新笔记；写操作必弹安全确认卡片。</td>
    <td width="50%" valign="top"><img src=".github/assets/feature-themes.png" alt="声明式外观主题朱韵鎏金效果，展示定制插画角饰、暖色调界面及主题工坊入口"><br><b>声明式外观主题与主题工坊</b><br>一键切换多款带定制插画、角标装饰与毛玻璃质感的主题包，也可在内置主题工坊中自由微调配色或用 AI 生成专属风格。</td>
  </tr>
</table>

- **更多官方扩展等你探索**：打开扩展市场即可离线一键安装**多账本记账本**（一句话自然语言快记、Excel/CSV 账单导入、批量小票 OCR、预算与报销报表）与**公文写作助手**（GB/T 9704-2012 红头公文 A4 多页排版、AI 校对、`.docx` 双向导入导出），更多惊喜留给你亲自体验。
- **模块化自托管增量同步**：可按需分别同步笔记目录、工作区配置与各插件数据，并发编辑自动保留冲突副本，绝不暴力覆盖数据库文件。
- **桌面与移动协同**：桌面端提供透明置顶浮窗、开机自启与便携版路径自修复；Android 端提供响应式移动体验，方便随时查阅与记录。

## 隐私与数据主权

Universal Office 不收集也不上传任何遥测数据，不需要注册账号，也没有任何广告。

- **默认离线运行**：日常写作、全文检索与离线扩展全部在本地 SQLite 中完成。
- **密钥不落盘前端**：所有大模型 API 密钥均托管在操作系统钥匙串（Windows 凭据管理器 / macOS 钥匙串）中。
- **按需联网与端到端加密**：仅在你主动调用云端大模型、连接自托管同步服务或从远程市场下载扩展时联网；同步支持可选 `UOE1`（PBKDF2-HMAC-SHA256 + AES-256-GCM）端到端加密。

## 常见问题

<details>
<summary><b>使用 AGPL-3.0 协议，我个人或公司日常办公使用有什么限制吗？</b></summary>

没有任何限制。AGPL-3.0 仅在你**修改源码并重新分发**，或将修改后的版本**部署为在线网络服务供他人使用**时要求开源修改内容；个人或公司内部正常下载使用不附带任何义务。

</details>

<details>
<summary><b>我为 Universal Office 开发的第三方扩展也必须使用 AGPL-3.0 吗？</b></summary>

不需要。官方扩展接口包 [`@uoffice/plugin-sdk`](packages/plugin-sdk/LICENSE) 独立采用 **MIT** 协议，你基于官方 SDK 开发的第三方独立扩展（应用插件 `.uop`、AI 技能 `SKILL.md`、外观主题包）不受宿主协议传染，可自由选择任意开源或商业许可证。

</details>

<details>
<summary><b>Windows SmartScreen 或 macOS 提示“无法验证开发者 / 已损坏”怎么办？</b></summary>

当前版本暂未购置商业代码签名证书与 Apple 公证：

- **Windows**：若 SmartScreen 弹出「Windows 已保护你的电脑」，点击 **「更多信息」→「仍要运行」** 即可。
- **macOS**：将 `Universal Office.app` 拖入「应用程序」后，在终端执行一次以下命令解除隔离属性即可正常打开：
  ```bash
  xattr -cr "/Applications/Universal Office.app"
  ```

每次发布均在 Releases 页面附带 `SHA256SUMS.txt`，可用于核验安装包完整性。

</details>

<details>
<summary><b>Linux 支持哪些发行版？老旧信创系统能否运行？</b></summary>

当前 Linux 安装包依赖 **`libwebkit2gtk-4.1-0`** 与 **`glibc >= 2.35`**，支持 Ubuntu 22.04+、Debian 12+、Deepin 23、统信 UOS V25 及新版麒麟系统；**暂不支持**统信 UOS V20（Debian 10 / `glibc 2.28`）与老版本银河麒麟 V10 SP1。

</details>

## 社区致谢

感谢 [LINUX DO](https://linux.do/)，以及所有贡献代码、反馈与建议的朋友。

## 许可证

本项目主体基于 [GNU AGPL-3.0](LICENSE) 协议开源。

扩展接口包 [`packages/plugin-sdk`](packages/plugin-sdk/LICENSE) 独立采用 [MIT License](packages/plugin-sdk/LICENSE)；基于官方 SDK 开发的第三方独立扩展（应用插件、AI 技能、外观主题）可自由选择开源或商业协议，不受宿主 AGPL-3.0 协议限制。
