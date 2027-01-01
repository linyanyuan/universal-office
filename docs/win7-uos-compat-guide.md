# Universal Office — Windows 7 与统信 UOS 兼容部署与运维指南

> 本文档面向最终部署、内网打包及发版运维人员，涵盖全平台选型、Windows 7 SP1 兼容壳部署、统信 UOS / 银河麒麟（含飞腾/龙芯）安装与构建、18 MB 软件内增量自更新机制及排障手册。

---

## 1. 全平台选型速查表

| 操作系统 / 架构 | 推荐安装包 | 运行外壳 | 渲染内核 | 与主线数据互通 | 软件内更新体积 |
| :--- | :--- | :--- | :--- | :---: | :---: |
| **Windows 10 / 11 (x64)** | `*_x64-setup.exe` / `.msi` / `*_x64-portable.exe` | Tauri 2 主线 | 系统 WebView2 | 原生互通 | 主线安装包 / 便携版 |
| **Windows 7 SP1 (x64)** | 首次：`*_win7-x64-full.zip`<br>升级：`*_win7-x64-compat.exe` | `office-compat-shell` | 便携 Supermium (`--app`) | **100% 互通**<br>`%APPDATA%\com.uoffice.desktop` | **~18 MB**（仅替换核心 `.exe`） |
| **新版统信 UOS / 银河麒麟**<br>*(含 `libwebkit2gtk-4.1-0`，x64/ARM64/LoongArch 新世界)* | 原生 `*.deb` | Tauri 2 主线 | 系统 WebKitGTK 4.1 | 原生互通 | 原生 `.deb` |
| **低版统信 UOS 20 / 银河麒麟 V10**<br>*(缺 WebKitGTK 4.1 或低 GLIBC，x64/ARM64/LoongArch)* | `*_linux-<arch>-compat` *(静态 musl)*<br>或 `*_linux-<arch>-compat.deb` | `office-compat-shell` | 系统浏览器 `--app`<br>*(UOS 浏览器/奇安信/Chromium)* | **100% 互通**<br>`~/.local/share/com.uoffice.desktop` | **~18 MB**（原地原子自替换） |
| **macOS (ARM64 / Intel)** | `*.dmg` | Tauri 2 主线 | WKWebView | 原生互通 | `.dmg` |
| **Android (ARM64 / x86_64)** | `*_android-*.apk` | Tauri 2 Mobile | Android WebView | 云同步互通 | 应用内 APK 更新 |

---

## 2. Windows 7 SP1 (x64) 部署与打包

### 2.1 系统前置补丁
- 必须为 **Windows 7 SP1 64 位**（`6.1.7601`）。
- 建议安装微软 SHA-2 代码签名支持更新 **KB4474419**（解决 HTTPS 证书链与现代驱动/签名校验）。
- 无需预装 Edge WebView2；由于编译期启用了 `UOFFICE_TARGET_WIN7=1`、`--features win7-thunk`（`thunk-rs` / `YY-Thunks`，亦支持离线环境变量 `UOFFICE_WIN7_THUNK_OBJ` 指定本地 `YY_Thunks_for_Win7.obj`）与静态 CRT（`-C target-feature=+crt-static`），目标机亦无需预装 VC++ 2015–2022 运行库。

### 2.2 便携 Supermium 运行时放置规范
兼容壳按以下优先级自动定位浏览器运行时（`chrome.exe`）：
1. **程序同级目录（绿色便携包推荐）**：`<exe 所在目录>\runtime\supermium\chrome.exe`
2. **用户数据目录（自解压/共享安装推荐）**：`%APPDATA%\com.uoffice.desktop\runtime\supermium\chrome.exe`
3. 系统已安装的 Supermium / Thorium Legacy 路径。

浏览器会以独立隔离 Profile（`--user-data-dir="%APPDATA%\com.uoffice.desktop\compat-browser-profile"`）和 `--app=` 无地址栏窗口启动，不会污染用户日常浏览器数据；关闭应用窗口后，后台 `office-compat-shell.exe` 会自动回收退出。

### 2.3 本地一键构建与 PE 导入表审计

`scripts/build-win7-compat.ps1` 与 CI `build-compat-win7` 统一使用 `npm run build:compat-legacy`（启用 `VITE_COMPAT_LEGACY_CSS=1`）构建前端，确保即使 Win7 未安装 Supermium 而回退系统 Chrome 109 / Edge 109 时界面样式依然 100% 正常；核心单文件命名固定为 `Universal-Office_<ver>_win7-x64-compat.exe`（**刻意不含 `portable`**，防止现网 v0.3.6 及以下 Win10 便携版自动更新串包）。

```powershell
# 仅构建核心单文件（自动执行 build:compat-legacy、Win7 静态 CRT 编译、PE 导入表 + GUI 子系统审计与 SHA-256 校验）
pwsh -File scripts/build-win7-compat.ps1

# 组装含便携 Supermium 的首次交付完整包（产出 Universal-Office_<ver>_win7-x64-full.zip）
pwsh -File scripts/build-win7-compat.ps1 -SupermiumDir D:\path\to\supermium-portable

# 单独审计任意 Windows .exe / .dll 的 Win7 SP1 导入表与 GUI 子系统合规性
node scripts/check-win7-pe-imports.mjs --expect-gui release/win7-compat/Universal-Office_0.3.7_win7-x64-compat.exe
node scripts/check-win7-pe-imports.mjs --expect-gui --strict --json release/win7-compat/Universal-Office_0.3.7_win7-x64-compat.exe
```

审计脚本退出码约定（CI 发版流对任何非 `0` 退出码直接阻断发版）：
- `0`：通过（无 Win8/10+ 阻断级缺失符号、PE `SubsystemVersion <= 6.1`，且 `--expect-gui` 下为 `WINDOWS_GUI (2)`；`--strict` 下同时要求无提示级 API-Set / 动态 CRT）。
- `1`：检出阻断级问题——Win8/10+ 缺失符号（如 `GetPackagesByPackageFamily`、`WaitOnAddress`、`ProcessPrng`、`GetTempPath2W`、`GetDpiForWindow` 等）、PE `SubsystemVersion > 6.1`、`--expect-gui` 下为 `WINDOWS_CUI (3)`（避免 release 弹出 CMD 黑框）或 `--strict` 违规。
- `2`：参数错误、文件不存在或 PE 格式损坏。

---

## 3. 统信 UOS / 银河麒麟安装与构建

### 3.1 新版 UOS / 麒麟（含 `libwebkit2gtk-4.1-0`）
直接安装 Release 中的原生 Tauri 2 `.deb` 包（`tauri.conf.json` 已显式声明 `libgtk-3-0`、`libwebkit2gtk-4.1-0`、`libappindicator3-1` 依赖）：

```bash
sudo apt install ./Universal-Office_<ver>_amd64.deb
# 或 ARM64（飞腾 / 鲲鹏）：
sudo apt install ./Universal-Office_<ver>_arm64.deb
```

如需在本地或龙芯新世界实机编译原生 Tauri 2 `.deb`：
```bash
bash scripts/build-uos-compat.sh --mode tauri --arch amd64
# 龙芯 LoongArch64（新世界 ABI 2.0，需主机已安装 libwebkit2gtk-4.1-dev 与对应 Rust target）：
bash scripts/build-uos-compat.sh --mode tauri --arch loong64
```

### 3.2 低版本 UOS 20 / 银河麒麟 V10（缺 WebKitGTK 4.1 或低 GLIBC）
使用零 WebKit、零 GLIBC 依赖的**静态 `musl`** 兼容壳单文件（CI `build-compat-linux` 使用 `x86_64-unknown-linux-musl` / `aarch64-unknown-linux-musl` + `musl-tools` + `-C target-feature=+crt-static` 构建并执行零 `GLIBC_` 门禁校验，通吃 UOS 20 GLIBC 2.28 / 银河麒麟 V10；同时启用 `npm run build:compat-legacy` 降级 Tailwind v4 的 `oklch()` / `color-mix()` 以适配 Chromium 88–109 国产浏览器）：

```bash
# 直接运行单文件兼容壳（推荐放在 ~/.local/bin 或用户目录，以支持免 sudo 软件内原地自更新）
chmod +x Universal-Office_<ver>_linux-amd64-compat
./Universal-Office_<ver>_linux-amd64-compat
```

浏览器探测优先级：
1. 环境变量 `UOFFICE_BROWSER_BIN`（如 `export UOFFICE_BROWSER_BIN=/usr/bin/qaxbrowser-safe-stable`）
2. 统信 UOS 原生浏览器（`org.deepin.browser` / `/usr/bin/browser` / `/usr/bin/uos-browser`）
3. 国产及开源 Chromium 系浏览器（`qaxbrowser-safe-stable`、`360browser`、`chromium`、`chromium-browser`、`google-chrome`）
4. 兜底：`firefox` / `xdg-open`

本地构建低版 UOS 单文件及极简零 WebKit `.deb`（强烈推荐使用 `--musl` 静态构建，需提前安装 `musl-tools`；若未传 `--musl` 请在 Debian 10 / UOS 20 等低 GLIBC 容器中构建，脚本会自动用 `readelf -V` 检查并在检测到 `GLIBC > 2.28` 时发出醒目警告）：
```bash
# 推荐：x86_64 静态 musl 兼容单文件 + 极简 .deb（零 GLIBC 依赖）
bash scripts/build-uos-compat.sh --mode compat --arch amd64 --musl --deb

# 推荐：飞腾 ARM64 静态 musl 构建（彻底规避低版本 GLIBC 限制）
bash scripts/build-uos-compat.sh --mode compat --arch arm64 --musl --deb

# 龙芯 LoongArch64 静态 musl 构建
bash scripts/build-uos-compat.sh --mode compat --arch loong64 --musl --deb
```

---

## 4. 软件内 ~18 MB 增量自更新机制

兼容壳完全复用 `crates/office-core/src/updater.rs` 的安全更新管线（镜像/GitHub 双源、逐跳重定向白名单、fail-closed SHA-256 校验与 TOCTOU 二次校验）：

| 运行形态 (`InstallKind`) | 匹配的 Release 资产名 | 更新流程 | 资产防串包机制 |
| :--- | :--- | :--- | :--- |
| `WindowsWin7Portable` | `Universal-Office_<ver>_win7-x64-compat.exe` | 复用 `portable_replace`（兼容 Win7 PowerShell 2.0 兜底脚本），等待进程退出后原地覆盖 `.exe` 并重启，**保留 `runtime/supermium/`** | 资产名刻意不含 `portable`（兼容 v0.3.6 及以下旧版 Win10 更新器），且 `latest.json` 强制将 `win7`/`compat` 资产排在所有主线资产之后 |
| `LinuxCompatPortable` | `Universal-Office_<ver>_linux-<arch>-compat` | 下载至同分区临时文件 → 二次 SHA-256 校验 → `chmod 0755` → `rename` 原子覆盖当前二进制 → 重启新进程 | 主线 `LinuxPackage` 显式排除含 `compat` 的资产，且 `latest.json` 将 `compat` 资产排在主线之后 |

> **权限提示**：若 Linux 兼容版通过 `.deb` 安装在 `/opt/universal-office-compat/` 等只读系统目录，软件内自更新检测到无写权限时会引导下载新版 `.deb` 或建议将单文件拷贝至 `~/.local/bin/` 运行。

---

## 5. 常见问题排障

1. **Win7 启动提示缺失 `api-ms-win-crt-*.dll` 或 `vcruntime140.dll`，或提示不是有效 Win32 应用程序**
   - 确认构建时已开启 `UOFFICE_TARGET_WIN7=1` 且 `RUSTFLAGS` 包含 `-C target-feature=+crt-static`，并用 `node scripts/check-win7-pe-imports.mjs --expect-gui --strict <exe>` 复查（同时验证 `SubsystemVersion <= 6.1` 与 `WINDOWS_GUI (2)`）；若为动态链接测试包，请在 Win7 安装微软 KB2999226（Universal CRT）。
2. **Win7 启动提示找不到浏览器或无法打开窗口**
   - 检查 `<exe同目录>\runtime\supermium\chrome.exe` 是否完整解压（勿多套一层嵌套目录），或检查安全软件是否拦截了 `127.0.0.1` 本地回环连接。
3. **统信 UOS 原生 Tauri 版开启悬浮窗出现黑底**
   - 请在 UOS「控制中心 → 个性化 → 通用」中开启「窗口特效」（桌面合成器）。
4. **低版 UOS / Win7 回退浏览器界面配色异常或透明模糊失效**
   - 确认打包时已执行 `npm run build:compat-legacy`（`VITE_COMPAT_LEGACY_CSS=1`；`build-win7-compat.ps1`、`build-uos-compat.sh --mode compat`、CI `build-compat-win7` 与 `build-compat-linux` 均默认启用），或通过 `UOFFICE_BROWSER_BIN` 指定版本较新的 Chromium/奇安信浏览器。
5. **UOS 无法使用中文输入法（Fcitx / IBus）**
   - 兼容壳模式下直接复用系统浏览器输入法栈，通常无额外配置；若在自定义桌面环境异常，请确认环境变量已导出 `GTK_IM_MODULE`、`QT_IM_MODULE`、`XMODIFIERS`。
6. **本地 127.0.0.1 服务端口安全说明**
   - 兼容壳严格绑定 `127.0.0.1:0`（仅本机回环可访问、不监听局域网），并启用 `Host` 白名单、一次性 `boot_token` 换取 `HttpOnly; SameSite=Strict` Cookie 与自定义请求头校验，防止跨站/DNS Rebinding 攻击。
