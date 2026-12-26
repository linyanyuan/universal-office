#!/usr/bin/env node
/**
 * Universal Office Plugin CLI (`uoffice-plugin-cli.mjs`)
 * Zero-dependency ESM toolchain for scaffolding, validating, and packing `.uop` plugins.
 *
 * Commands:
 *   init <targetDir> [--id com.example.my-plugin] [--name "My Plugin"] [--force]
 *   validate <pluginDir> [--strict-entry]
 *   pack <pluginDir> [output.uop] [--allow-unbuilt]
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const TEMPLATE_DIR = path.join(REPO_ROOT, "templates", "plugin-starter");
const SCHEMA_FILE = path.join(REPO_ROOT, "packages", "plugin-sdk", "manifest.schema.json");
const SDK_DIR = path.join(REPO_ROOT, "packages", "plugin-sdk");

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9.-]{1,62}$/;
const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const VALID_PLATFORMS = new Set(["windows", "macos", "android"]);
const VALID_KINDS = new Set(["plugin", "skill", "theme"]);
const VALID_CATEGORIES = new Set([
  "文档办公",
  "财务效率",
  "效率工具",
  "思维创意",
  "开发辅助",
  "其他",
  // Legacy aliases kept for backward compatibility
  "思维工具",
  "财务管理",
  // Skill categories
  "写作润色",
  "公文与合同",
  "数据分析",
  "会议复盘",
  "代码辅助",
  "通用效率",
  // Theme categories
  "极简中性",
  "浅色护眼",
  "深色极客",
  "品牌配色",
  "高对比度",
  "季节插画",
]);
const ALLOWED_THEME_EXT_RE = /\.(json|svg|png|webp|jpe?g|md)$/i;
function isSafeColorLiteral(raw) {
  if (typeof raw !== "string") return false;
  const s = raw.trim();
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    return (hex.length === 3 || hex.length === 4 || hex.length === 6 || hex.length === 8) && /^[0-9a-fA-F]+$/.test(hex);
  }
  const lower = s.toLowerCase();
  for (const [prefix, allowAngle] of [["rgb(", false], ["rgba(", false], ["hsl(", true], ["hsla(", true], ["oklch(", true]]) {
    if (lower.startsWith(prefix) && lower.endsWith(")")) {
      const inner = lower.slice(prefix.length, -1).trim();
      if (!inner || inner.includes("//") || inner.includes(",,") || inner.includes("..") || !/[0-9]/.test(inner)) return false;
      const cleaned = allowAngle
        ? inner.replaceAll("grad", "").replaceAll("turn", "").replaceAll("deg", "").replaceAll("rad", "").replaceAll("none", "0")
        : inner.replaceAll("none", "0");
      if (!/[0-9]/.test(cleaned)) return false;
      return /^[0-9.%,/\s]+$/.test(cleaned);
    }
  }
  return false;
}
const REQUIRED_THEME_COLOR_KEYS = [
  "bgApp",
  "bgSurface",
  "bgSubtle",
  "bgMuted",
  "border",
  "textPrimary",
  "textSecondary",
  "textMuted",
  "accent",
];
const ALLOWED_THEME_COLOR_KEYS = new Set([
  ...REQUIRED_THEME_COLOR_KEYS,
  "bgHigh",
  "bgHighest",
  "accentSoft",
  "accentContainer",
  "onAccentContainer",
  "success",
  "warning",
  "error",
]);

function parseHexToRgb(raw) {
  const s = String(raw || "").trim();
  const m = s.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]) {
  const lin = (v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatioHex(fg, bg) {
  const a = parseHexToRgb(fg);
  const b = parseHexToRgb(bg);
  if (!a || !b) return null;
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

function validateThemePaletteFile(paletteAbsPath, relPath, expectedMode, errors, warnings) {
  if (!fs.existsSync(paletteAbsPath) || !fs.statSync(paletteAbsPath).isFile()) {
    errors.push(`Theme palette file "${relPath}" not found — 主题色板文件不存在。`);
    return;
  }
  const size = fs.statSync(paletteAbsPath).size;
  if (size > 256 * 1024) {
    errors.push(`Theme palette file "${relPath}" exceeds 256 KB limit。`);
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(paletteAbsPath, "utf8"));
  } catch (err) {
    errors.push(`Theme palette "${relPath}" is invalid JSON: ${err.message}`);
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    errors.push(`Theme palette "${relPath}" root must be a JSON object。`);
    return;
  }
  if (parsed.mode !== expectedMode) {
    errors.push(
      `Theme palette "${relPath}" mode "${parsed.mode}" does not match declared mode "${expectedMode}"。`
    );
  }
  if (!parsed.colors || typeof parsed.colors !== "object" || Array.isArray(parsed.colors)) {
    errors.push(`Theme palette "${relPath}" must contain a "colors" object。`);
    return;
  }
  for (const key of REQUIRED_THEME_COLOR_KEYS) {
    if (typeof parsed.colors[key] !== "string" || !parsed.colors[key].trim()) {
      errors.push(`Theme palette "${relPath}" missing required color "${key}"。`);
    }
  }
  for (const [key, val] of Object.entries(parsed.colors)) {
    if (!ALLOWED_THEME_COLOR_KEYS.has(key)) {
      errors.push(`Theme palette "${relPath}" contains unknown color token "${key}"。`);
      continue;
    }
    if (typeof val !== "string" || !isSafeColorLiteral(val)) {
      errors.push(
        `Theme palette "${relPath}" color "${key}" has unsafe or invalid literal "${String(val)}" (only #hex/rgb/hsl/oklch allowed)。`
      );
    }
  }
  const primaryRatio = contrastRatioHex(parsed.colors.textPrimary, parsed.colors.bgSurface);
  if (primaryRatio !== null && primaryRatio < 4.5) {
    warnings.push(
      `Theme palette "${relPath}" textPrimary/bgSurface contrast is ${primaryRatio.toFixed(2)}:1 (< 4.5:1 WCAG AA)。`
    );
  }
  const secondaryRatio = contrastRatioHex(parsed.colors.textSecondary, parsed.colors.bgSurface);
  if (secondaryRatio !== null && secondaryRatio < 3.0) {
    warnings.push(
      `Theme palette "${relPath}" textSecondary/bgSurface contrast is ${secondaryRatio.toFixed(2)}:1 (< 3.0:1)。`
    );
  }
}
const EXECUTABLE_OR_WASM_RE = /\.(m?js|cjs|wasm|tsx?)$/i;

const BUILTIN_ICON_NAMES = new Set([
  "notebook-pen", "file-text", "wallet", "file-check-2", "file-check", "file-badge",
  "kanban", "folder-kanban", "git-branch", "scan-text", "blocks", "settings",
  "layers", "bot", "sparkles", "puzzle", "timer", "clock", "calendar",
  "check-square", "list-todo", "table", "database", "code-2", "globe",
  "bookmark", "pen-tool", "bar-chart-3", "music", "film", "calculator",
  "compass", "wrench", "palette",
]);

function validateIconRef(iconValue, fieldLabel, absDir, errors, warnings) {
  if (typeof iconValue !== "string" || !iconValue.trim()) {
    errors.push(`${fieldLabel} must be a non-empty string。`);
    return;
  }
  const trimmed = iconValue.trim();
  const isAssetPath =
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    /\.(svg|png|jpe?g|webp)$/i.test(trimmed);
  if (isAssetPath) {
    if (!isSafeRelativePath(trimmed)) {
      errors.push(`${fieldLabel} "${trimmed}" contains illegal path traversal。`);
      return;
    }
    const absIcon = path.resolve(absDir, trimmed);
    if (!fs.existsSync(absIcon) || !fs.statSync(absIcon).isFile()) {
      errors.push(`${fieldLabel} file "${trimmed}" not found in plugin directory — 图标文件不存在。`);
      return;
    }
    const size = fs.statSync(absIcon).size;
    if (size > 256 * 1024) {
      warnings.push(`${fieldLabel} "${trimmed}" is ${(size / 1024).toFixed(1)} KB (>256 KB); recommend a lightweight 48x48 SVG.`);
    }
  } else if (!BUILTIN_ICON_NAMES.has(trimmed)) {
    warnings.push(
      `${fieldLabel} "${trimmed}" is not in built-in host icons and will fall back to default puzzle icon; consider designing a custom "assets/icon.svg".`
    );
  }
}

const STATIC_PERMISSIONS = new Set([
  "storage:self",
  "files:self",
  "files:open-handled-types",
  "ai:register-tools",
  "ai:register-skills",
  "ai:read-active-context",
  "ai:invoke",
  "ui:overlay-window",
  "notifications:schedule",
]);

const PERMISSION_PATTERNS = [
  /^files:\.[a-zA-Z0-9]+(,\.[a-zA-Z0-9]+)*$/,
  /^net:http:(\*|(\*\.)?[a-zA-Z0-9.-]+(:[0-9]{1,5})?)$/,
  /^cross-plugin:[a-z0-9][a-z0-9.-]{1,62}:(read|write|\*)$/,
];

const FORBIDDEN_NODE_MODULES = new Set([
  "fs",
  "fs/promises",
  "path",
  "path/posix",
  "path/win32",
  "os",
  "child_process",
  "cluster",
  "crypto",
  "dgram",
  "dns",
  "dns/promises",
  "http",
  "http2",
  "https",
  "inspector",
  "module",
  "net",
  "perf_hooks",
  "process",
  "readline",
  "readline/promises",
  "repl",
  "stream",
  "stream/promises",
  "tls",
  "tty",
  "v8",
  "vm",
  "worker_threads",
  "zlib",
  "electron",
  "better-sqlite3",
  "sqlite3",
  "ffi-napi",
  "node-ffi",
  "sharp",
  "canvas",
]);

function printUsage() {
  console.log(`Universal Office Plugin CLI (zero-dependency)

Usage / 用法:
  node scripts/uoffice-plugin-cli.mjs init <targetDir> [--id <pluginId>] [--name <displayName>] [--force]
  node scripts/uoffice-plugin-cli.mjs validate <pluginDir> [--strict-entry]
  node scripts/uoffice-plugin-cli.mjs pack <pluginDir> [output.uop] [--allow-unbuilt]

Examples / 示例:
  npm run plugin:init -- my-plugins/kanban --id com.example.kanban --name "看板助手"
  npm run plugin:validate -- my-plugins/kanban
  npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban.uop
`);
}

function parseFlags(args) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === "--force" || token === "--strict-entry" || token === "--allow-unbuilt") {
      flags[token.slice(2)] = true;
    } else if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx > 2) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else if (i + 1 < args.length && !args[i + 1].startsWith("--")) {
        flags[token.slice(2)] = args[i + 1];
        i += 1;
      } else {
        flags[token.slice(2)] = true;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function toPosixPath(p) {
  return p.split(path.sep).join("/");
}

function isSafeRelativePath(rel) {
  if (typeof rel !== "string" || rel.trim().length === 0) return false;
  if (rel.startsWith("/") || rel.startsWith("\\")) return false;
  if (/^[a-zA-Z]:/.test(rel)) return false;
  const normalized = path.posix.normalize(rel.replace(/\\/g, "/"));
  if (normalized === ".." || normalized.startsWith("../") || normalized.includes("/../")) {
    return false;
  }
  return true;
}

function isValidPermission(perm) {
  if (typeof perm !== "string") return false;
  if (STATIC_PERMISSIONS.has(perm)) return true;
  return PERMISSION_PATTERNS.some((re) => re.test(perm));
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// ============================================================================
// Subcommand: init
// ============================================================================

function copyDirRecursive(srcDir, destDir, transformFile) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath, transformFile);
    } else if (entry.isFile()) {
      const content = fs.readFileSync(srcPath);
      const output = transformFile(destPath, content);
      fs.writeFileSync(destPath, output);
    }
  }
}

function runInit(positional, flags) {
  const targetArg = positional[0];
  if (!targetArg) {
    console.error("[ERROR] Missing <targetDir>. 缺少目标目录参数。");
    printUsage();
    process.exit(1);
  }

  if (!fs.existsSync(TEMPLATE_DIR)) {
    console.error(`[ERROR] Starter template not found: ${TEMPLATE_DIR}`);
    process.exit(1);
  }

  const targetDir = path.resolve(process.cwd(), targetArg);
  const pluginId = String(flags.id ?? "com.example.my-plugin").trim();
  const pluginName = String(flags.name ?? "My Plugin").trim();

  if (!PLUGIN_ID_RE.test(pluginId)) {
    console.error(
      `[ERROR] Invalid plugin ID "${pluginId}". 插件 ID 必须符合正则 ${PLUGIN_ID_RE}（如 com.example.my-plugin）。`
    );
    process.exit(1);
  }

  if (fs.existsSync(targetDir)) {
    const existing = fs.readdirSync(targetDir);
    if (existing.length > 0 && !flags.force) {
      console.error(
        `[ERROR] Target directory is not empty: ${targetDir}\n目标目录非空，如需覆盖请追加 --force 参数。`
      );
      process.exit(1);
    }
  }

  const pkgSlug = pluginId.replace(/[^a-z0-9-]/g, "-");
  const relSchema = toPosixPath(path.relative(targetDir, SCHEMA_FILE));
  const relSdk = toPosixPath(path.relative(targetDir, SDK_DIR));
  const textExts = new Set([".json", ".ts", ".tsx", ".js", ".mjs", ".md", ".css"]);

  copyDirRecursive(TEMPLATE_DIR, targetDir, (destPath, buf) => {
    const ext = path.extname(destPath).toLowerCase();
    if (!textExts.has(ext)) return buf;
    let text = buf.toString("utf8");
    text = text
      .replaceAll("com.example.starter", pluginId)
      .replaceAll("Starter Plugin", pluginName)
      .replaceAll("uoffice-plugin-starter", `uoffice-plugin-${pkgSlug}`);

    if (path.basename(destPath) === "manifest.json") {
      text = text.replace(
        '"$schema": "../../packages/plugin-sdk/manifest.schema.json"',
        `"$schema": "${relSchema}"`
      );
    }
    if (path.basename(destPath) === "package.json") {
      text = text.replace(
        '"@uoffice/plugin-sdk": "file:../../packages/plugin-sdk"',
        `"@uoffice/plugin-sdk": "file:${relSdk}"`
      );
    }
    return Buffer.from(text, "utf8");
  });

  console.log(`[OK] Initialized plugin "${pluginName}" (${pluginId}) at:`);
  console.log(`     ${targetDir}`);
  console.log("\nNext steps / 接下来你可以：");
  console.log(`  1. cd "${targetArg}" && npm install`);
  console.log(`  2. npm run build`);
  console.log(`  3. node scripts/uoffice-plugin-cli.mjs validate "${targetArg}"`);
  console.log(`  4. node scripts/uoffice-plugin-cli.mjs pack "${targetArg}"`);
}

// ============================================================================
// Subcommand: validate
// ============================================================================

function collectCodeFiles(dir, result = []) {
  if (!fs.existsSync(dir)) return result;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectCodeFiles(full, result);
    } else if (entry.isFile() && /\.(m?js|cjs|ts|tsx|jsx)$/.test(entry.name)) {
      result.push(full);
    }
  }
  return result;
}

function scanForbiddenImports(pluginDir, errors) {
  const dirsToScan = [path.join(pluginDir, "src"), path.join(pluginDir, "ui")];
  const importPatterns = [
    /(?:^|[^\w$])(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/gm,
    /(?:^|[^\w$])import\s*\(\s*["']([^"']+)["']\s*\)/gm,
    /(?:^|[^\w$])require\s*\(\s*["']([^"']+)["']\s*\)/gm,
  ];

  for (const dir of dirsToScan) {
    const files = collectCodeFiles(dir);
    for (const filePath of files) {
      const raw = fs.readFileSync(filePath, "utf8");
      // Strip block & line comments while preserving newlines for accurate line numbers
      const stripped = raw
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
        .replace(/(^|[^:\\])\/\/.*$/gm, "$1");

      const relPath = toPosixPath(path.relative(pluginDir, filePath));

      for (const pattern of importPatterns) {
        pattern.lastIndex = 0;
        let match;
        while ((match = pattern.exec(stripped)) !== null) {
          const spec = match[1].trim();
          const isNodePrefixed = spec.startsWith("node:");
          const bareName = isNodePrefixed ? spec.slice(5) : spec;
          if (isNodePrefixed || FORBIDDEN_NODE_MODULES.has(bareName)) {
            const line = stripped.slice(0, match.index).split("\n").length;
            errors.push(
              `Forbidden Node/native import "${spec}" in ${relPath}:${line} — 严禁引入 Node 原生模块或本地原生依赖，请改用 Web API / WASM 或 HostContext。`
            );
          }
        }
      }
    }
  }
}

function validateSkillFrontmatter(skillAbsPath, relPath, errors) {
  if (!fs.existsSync(skillAbsPath)) {
    errors.push(`Skill file not found: "${relPath}" — 技能文件不存在。`);
    return;
  }
  const content = fs.readFileSync(skillAbsPath, "utf8");
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) {
    errors.push(
      `Skill "${relPath}" missing YAML frontmatter (--- ... ---) — SKILL.md 顶部缺少 YAML Frontmatter。`
    );
    return;
  }
  const fm = fmMatch[1];
  const nameMatch = fm.match(/^name:\s*(.+)$/m);
  const descMatch = fm.match(/^description:\s*(.+)$/m);
  if (!nameMatch || !nameMatch[1].trim()) {
    errors.push(`Skill "${relPath}" frontmatter missing "name" — 缺少 name 字段。`);
  }
  if (!descMatch || !descMatch[1].trim()) {
    errors.push(`Skill "${relPath}" frontmatter missing "description" — 缺少 description 字段。`);
  }
}

function validatePluginDir(pluginDir, { strictEntry = false } = {}) {
  const errors = [];
  const warnings = [];
  const absDir = path.resolve(pluginDir);

  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    errors.push(`Plugin directory does not exist: ${absDir} — 插件目录不存在。`);
    return { errors, warnings, manifest: null, absDir };
  }

  const manifestPath = path.join(absDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    errors.push(`Missing manifest.json at ${manifestPath} — 缺少 manifest.json。`);
    return { errors, warnings, manifest: null, absDir };
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    errors.push(`Invalid JSON in manifest.json: ${err.message} — manifest.json 解析失败。`);
    return { errors, warnings, manifest: null, absDir };
  }

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    errors.push("manifest.json root must be a JSON object — 根节点必须是 JSON 对象。");
    return { errors, warnings, manifest: null, absDir };
  }

  // Required core fields
  if (manifest.schemaVersion !== 1) {
    errors.push(`manifest.schemaVersion must be 1 (got ${JSON.stringify(manifest.schemaVersion)})。`);
  }
  if (typeof manifest.id !== "string" || !PLUGIN_ID_RE.test(manifest.id)) {
    errors.push(
      `manifest.id "${manifest.id}" is invalid; must match ${PLUGIN_ID_RE} — 插件 ID 格式不合法。`
    );
  }
  if (typeof manifest.name !== "string" || manifest.name.trim().length === 0) {
    errors.push("manifest.name must be a non-empty string — 缺少插件名称 name。");
  }
  if (typeof manifest.version !== "string" || !SEMVER_RE.test(manifest.version)) {
    errors.push(`manifest.version "${manifest.version}" must be valid SemVer (e.g. 1.0.0)。`);
  }
  if (typeof manifest.minHostVersion !== "string" || !SEMVER_RE.test(manifest.minHostVersion)) {
    errors.push(
      `manifest.minHostVersion "${manifest.minHostVersion}" must be valid SemVer (e.g. 0.1.0)。`
    );
  }
  if (typeof manifest.description !== "string" || manifest.description.trim().length === 0) {
    errors.push("manifest.description must be a non-empty string — 缺少插件描述 description。");
  }
  if (manifest.category !== undefined && !VALID_CATEGORIES.has(manifest.category)) {
    errors.push(
      `manifest.category "${manifest.category}" must be one of: ${Array.from(VALID_CATEGORIES).join(", ")}。`
    );
  }

  if (manifest.icon !== undefined) {
    validateIconRef(manifest.icon, "manifest.icon", absDir, errors, warnings);
  }

  if (manifest.kind !== undefined && !VALID_KINDS.has(manifest.kind)) {
    errors.push(`manifest.kind "${manifest.kind}" must be "plugin", "skill", or "theme"。`);
  }
  const isSkillOnly = manifest.kind === "skill";
  const isThemeOnly = manifest.kind === "theme";

  // Platforms
  if (!Array.isArray(manifest.platforms) || manifest.platforms.length === 0) {
    errors.push("manifest.platforms must be a non-empty array — 至少声明一个支持平台。");
  } else {
    const seen = new Set();
    for (const p of manifest.platforms) {
      if (!VALID_PLATFORMS.has(p)) {
        errors.push(`Unsupported platform "${p}" in manifest.platforms。`);
      }
      if (seen.has(p)) {
        warnings.push(`Duplicate platform "${p}" in manifest.platforms。`);
      }
      seen.add(p);
    }
  }

  // Entry
  if (isSkillOnly) {
    if (manifest.entry?.module) {
      warnings.push(
        `manifest.kind is "skill"; entry.module "${manifest.entry.module}" will be ignored and not packed.`
      );
    }
    const uiDir = path.join(absDir, "ui");
    if (fs.existsSync(uiDir)) {
      errors.push(
        `Skill-only package (kind: "skill") must not include a ui/ directory — 纯技能包不允许包含 ui/ 目录。`
      );
    }
    for (const subdir of ["skills", "assets"]) {
      const subPath = path.join(absDir, subdir);
      if (!fs.existsSync(subPath) || !fs.statSync(subPath).isDirectory()) continue;
      const stack = [subPath];
      while (stack.length > 0) {
        const current = stack.pop();
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
          const full = path.join(current, entry.name);
          if (entry.isDirectory()) {
            stack.push(full);
          } else if (entry.isFile() && EXECUTABLE_OR_WASM_RE.test(entry.name)) {
            const rel = toPosixPath(path.relative(absDir, full));
            errors.push(
              `Skill-only package must not contain executable script or WASM file "${rel}" — 纯技能包禁止包含 JS/TS/WASM 文件。`
            );
          }
        }
      }
    }
    // Confirm at least one skills/<id>/SKILL.md exists on disk
    const skillsRoot = path.join(absDir, "skills");
    let foundSkillMd = false;
    if (fs.existsSync(skillsRoot) && fs.statSync(skillsRoot).isDirectory()) {
      for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const candidate = path.join(skillsRoot, entry.name, "SKILL.md");
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          foundSkillMd = true;
          break;
        }
      }
    }
    if (!foundSkillMd) {
      errors.push(
        `Skill-only package must contain at least one skills/<id>/SKILL.md file — 至少需要一个 skills/<id>/SKILL.md 文件。`
      );
    }
  } else if (isThemeOnly) {
    if (manifest.entry?.module || manifest.entry?.style) {
      warnings.push(`manifest.kind is "theme"; entry fields will be ignored and not packed.`);
    }
    if (!Array.isArray(manifest.permissions) || manifest.permissions.length > 0) {
      errors.push(
        `Theme package (kind: "theme") must declare empty permissions: [] — 主题包禁止申请运行时权限。`
      );
    }
    const hasUiDir = fs
      .readdirSync(absDir)
      .some((name) => name.toLowerCase() === "ui");
    if (hasUiDir) {
      errors.push(
        `Theme package (kind: "theme") must not include a ui/ directory — 主题包不允许包含 ui/ 目录。`
      );
    }
    const canonicalRoot = fs.realpathSync(absDir);
    for (const subdir of ["theme", "assets", "skills"]) {
      const subPath = path.join(absDir, subdir);
      if (!fs.existsSync(subPath) || !fs.statSync(subPath).isDirectory()) continue;
      const stack = [subPath];
      while (stack.length > 0) {
        const current = stack.pop();
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
          const full = path.join(current, entry.name);
          if (entry.isDirectory()) {
            stack.push(full);
          } else if (entry.isFile()) {
            const rel = toPosixPath(path.relative(absDir, full));
            if (EXECUTABLE_OR_WASM_RE.test(entry.name) || !ALLOWED_THEME_EXT_RE.test(entry.name)) {
              errors.push(
                `Theme package contains disallowed file "${rel}" — 主题包仅允许 .json/.svg/.png/.webp/.jpg/.md 文件。`
              );
            }
          }
        }
      }
    }
    const themes = manifest.contributes?.themes;
    if (!Array.isArray(themes) || themes.length === 0) {
      errors.push(
        `Theme package must declare at least one entry in contributes.themes — 至少声明一套主题。`
      );
    } else {
      const seenThemeIds = new Set();
      for (const item of themes) {
        if (!item?.id || typeof item.id !== "string" || !item.id.trim()) {
          errors.push(`Theme entry missing valid "id"。`);
          continue;
        }
        if (seenThemeIds.has(item.id)) {
          errors.push(`Duplicate theme id "${item.id}" in contributes.themes。`);
        }
        seenThemeIds.add(item.id);
        if (!item.label || typeof item.label !== "string" || !item.label.trim()) {
          errors.push(`Theme "${item.id}" missing non-empty "label"。`);
        }
        if (item.previewSwatches !== undefined) {
          if (
            !Array.isArray(item.previewSwatches) ||
            item.previewSwatches.length < 2 ||
            item.previewSwatches.length > 5 ||
            !item.previewSwatches.every((sw) => isSafeColorLiteral(sw))
          ) {
            errors.push(`Theme "${item.id}" previewSwatches must be 2..5 safe color strings。`);
          }
        }
        const modes = item.modes;
        if (!modes || typeof modes !== "object" || (!modes.light && !modes.dark)) {
          errors.push(`Theme "${item.id}" must provide at least modes.light or modes.dark。`);
          continue;
        }
        for (const modeKey of ["light", "dark"]) {
          const relPath = modes[modeKey];
          if (relPath === undefined) continue;
          if (typeof relPath !== "string" || !/^theme\/[^/]+\.json$/.test(relPath) || !isSafeRelativePath(relPath)) {
            errors.push(`Theme "${item.id}" modes.${modeKey} "${relPath}" must match "theme/<name>.json"。`);
            continue;
          }
          const resolvedPalette = path.resolve(absDir, relPath);
          if (fs.existsSync(resolvedPalette)) {
            const realPalette = fs.realpathSync(resolvedPalette);
            const relFromRoot = path.relative(canonicalRoot, realPalette);
            if (relFromRoot.startsWith("..") || path.isAbsolute(relFromRoot)) {
              errors.push(`Theme "${item.id}" palette "${relPath}" escapes plugin directory via symlink。`);
              continue;
            }
          }
          validateThemePaletteFile(resolvedPalette, relPath, modeKey, errors, warnings);
        }
      }
    }
  } else if (!manifest.entry || typeof manifest.entry !== "object") {
    errors.push("manifest.entry is required — 缺少 entry 配置。");
  } else {
    if (!isSafeRelativePath(manifest.entry.module)) {
      errors.push(
        `manifest.entry.module "${manifest.entry.module}" must be a safe relative path without ".." — 禁止路径穿越或绝对路径。`
      );
    } else {
      const entryAbs = path.resolve(absDir, manifest.entry.module);
      if (!fs.existsSync(entryAbs)) {
        const msg = `manifest.entry.module "${manifest.entry.module}" does not exist yet (run build first) — 入口产物尚未构建。`;
        if (strictEntry) errors.push(msg);
        else warnings.push(msg);
      }
    }

    if (manifest.entry.style !== undefined) {
      if (!isSafeRelativePath(manifest.entry.style)) {
        errors.push(
          `manifest.entry.style "${manifest.entry.style}" must be a safe relative path without ".."。`
        );
      } else {
        const styleAbs = path.resolve(absDir, manifest.entry.style);
        if (!fs.existsSync(styleAbs)) {
          warnings.push(
            `manifest.entry.style "${manifest.entry.style}" not found (may be omitted if plugin has no external CSS)。`
          );
        }
      }
    }
  }

  // Permissions
  if (!Array.isArray(manifest.permissions)) {
    errors.push("manifest.permissions must be an array — 缺少 permissions 权限数组。");
  } else {
    const seenPerm = new Set();
    for (const perm of manifest.permissions) {
      if (!isValidPermission(perm)) {
        errors.push(
          `Invalid or unknown permission "${perm}" in manifest.permissions — 不在权限白名单/模式规范内。`
        );
      }
      if (seenPerm.has(perm)) {
        warnings.push(`Duplicate permission "${perm}" in manifest.permissions。`);
      }
      seenPerm.add(perm);
    }
  }

  // Contributes
  const contributes = manifest.contributes ?? {};
  const declaredViewIds = new Set();

  if (Array.isArray(contributes.views)) {
    for (const view of contributes.views) {
      if (!view?.id || !view?.title || !view?.icon) {
        errors.push("Each contributes.views item must have id, title, and icon。");
        continue;
      }
      if (view.location !== "sidebar") {
        errors.push(`View "${view.id}" location must be "sidebar" (got "${view.location}")。`);
      }
      validateIconRef(view.icon, `View "${view.id}" icon`, absDir, errors, warnings);
      declaredViewIds.add(view.id);
    }
  }

  if (Array.isArray(contributes.fileHandlers)) {
    for (const fh of contributes.fileHandlers) {
      if (!Array.isArray(fh?.extensions) || fh.extensions.length === 0) {
        errors.push("Each contributes.fileHandlers item must have non-empty extensions array。");
      } else {
        for (const ext of fh.extensions) {
          if (typeof ext !== "string" || !/^\.[a-zA-Z0-9]+$/.test(ext)) {
            errors.push(`Invalid fileHandler extension "${ext}" (must start with ".").`);
          }
        }
      }
      if (!fh?.viewId) {
        errors.push("Each contributes.fileHandlers item must specify viewId。");
      } else if (declaredViewIds.size > 0 && !declaredViewIds.has(fh.viewId)) {
        warnings.push(`fileHandler viewId "${fh.viewId}" is not declared in contributes.views。`);
      }
      if (
        !Array.isArray(fh?.modes) ||
        fh.modes.length === 0 ||
        fh.modes.some((m) => m !== "view" && m !== "edit")
      ) {
        errors.push(`fileHandler "${fh?.viewId}" modes must contain "view" and/or "edit"。`);
      }
    }
  }

  if (Array.isArray(contributes.commands)) {
    for (const cmd of contributes.commands) {
      if (!cmd?.id || !cmd?.title) {
        errors.push("Each contributes.commands item must have id and title。");
      }
    }
  }

  if (Array.isArray(contributes.fonts)) {
    for (const font of contributes.fonts) {
      if (!font?.family || !isSafeRelativePath(font?.src)) {
        errors.push(
          `Invalid font entry (${JSON.stringify(font)}): family required and src must be a safe relative path without ".."。`
        );
      } else if (!fs.existsSync(path.resolve(absDir, font.src))) {
        warnings.push(`Font file "${font.src}" not found in plugin directory。`);
      }
    }
  }

  if (Array.isArray(contributes.skills)) {
    for (const skill of contributes.skills) {
      if (!skill?.id || !isSafeRelativePath(skill?.path)) {
        errors.push(
          `Invalid skill entry (${JSON.stringify(skill)}): id required and path must be a safe relative path without ".."。`
        );
        continue;
      }
      if (!skill.path.toLowerCase().endsWith(".md")) {
        errors.push(`Skill path "${skill.path}" must point to a Markdown (.md) file。`);
        continue;
      }
      validateSkillFrontmatter(path.resolve(absDir, skill.path), skill.path, errors);
    }
  }

  // Scan source & built files for forbidden Node/native imports (plugins only)
  if (!isSkillOnly) {
    scanForbiddenImports(absDir, errors);
  }

  return { errors, warnings, manifest, absDir };
}

function printValidationReport(result) {
  const { errors, warnings, manifest, absDir } = result;
  const label = manifest ? `${manifest.id}@${manifest.version}` : path.basename(absDir);

  if (warnings.length > 0) {
    console.log(`\n[WARN] ${warnings.length} warning(s) for ${label}:`);
    for (const w of warnings) console.log(`  - ${w}`);
  }
  if (errors.length > 0) {
    console.error(`\n[FAIL] ${errors.length} error(s) for ${label}:`);
    for (const e of errors) console.error(`  - ${e}`);
    return false;
  }

  console.log(`[PASS] Plugin validation succeeded: ${label} (${warnings.length} warning(s))`);
  return true;
}

function runValidate(positional, flags) {
  const pluginDir = positional[0];
  if (!pluginDir) {
    console.error("[ERROR] Missing <pluginDir>. 缺少插件目录参数。");
    printUsage();
    process.exit(1);
  }
  const result = validatePluginDir(pluginDir, { strictEntry: Boolean(flags["strict-entry"]) });
  const ok = printValidationReport(result);
  process.exit(ok ? 0 : 1);
}

// ============================================================================
// Pure-JS Standard ZIP Writer (CRC32 + zlib.deflateRawSync, Store/Deflate)
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((Math.floor(date.getSeconds() / 2)) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Builds a standards-compliant ZIP buffer (PKWARE APPNOTE, UTF-8 names).
 * @param {Array<{ name: string, data: Buffer, mtime: Date }>} entries
 */
function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = entry.data;
    const checksum = crc32(raw);
    const deflated = zlib.deflateRawSync(raw, { level: 9 });

    const useDeflate = deflated.length < raw.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : raw;
    const { dosTime, dosDate } = toDosTimeDate(entry.mtime);
    const flags = 0x0800; // UTF-8 filename encoding

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, payload);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // central dir start disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

// ============================================================================
// Subcommand: pack
// ============================================================================

function collectPackFiles(absDir, manifest) {
  const fileMap = new Map();
  const skipNames = new Set([".DS_Store", "Thumbs.db"]);

  const addFile = (relPosix, absPath) => {
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) return;
    if (!isSafeRelativePath(relPosix)) return;
    const cleanName = path.posix.normalize(relPosix);
    if (!fileMap.has(cleanName)) {
      fileMap.set(cleanName, absPath);
    }
  };

  const walkSubdir = (subdir) => {
    const start = path.join(absDir, subdir);
    if (!fs.existsSync(start) || !fs.statSync(start).isDirectory()) return;
    const stack = [start];
    while (stack.length > 0) {
      const current = stack.pop();
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (skipNames.has(entry.name)) continue;
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile()) {
          const rel = toPosixPath(path.relative(absDir, full));
          addFile(rel, full);
        }
      }
    }
  };

  // Standard .uop archive layout (skill/theme exclude ui/ and entry files)
  const isDeclarativeOnly = manifest.kind === "skill" || manifest.kind === "theme";
  addFile("manifest.json", path.join(absDir, "manifest.json"));
  if (!isDeclarativeOnly) {
    walkSubdir("ui");
  }
  if (manifest.kind === "theme") {
    walkSubdir("theme");
  }
  walkSubdir("skills");
  walkSubdir("assets");

  // Ensure declared entry module/style are included even if placed in a custom folder
  if (!isDeclarativeOnly) {
    if (manifest.entry?.module) {
      addFile(manifest.entry.module, path.resolve(absDir, manifest.entry.module));
    }
    if (manifest.entry?.style) {
      addFile(manifest.entry.style, path.resolve(absDir, manifest.entry.style));
    }
  }

  return Array.from(fileMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, absPath]) => {
      const stat = fs.statSync(absPath);
      return {
        name,
        data: fs.readFileSync(absPath),
        mtime: stat.mtime,
      };
    });
}

function runPack(positional, flags) {
  const pluginDir = positional[0];
  if (!pluginDir) {
    console.error("[ERROR] Missing <pluginDir>. 缺少插件目录参数。");
    printUsage();
    process.exit(1);
  }

  const allowUnbuilt = Boolean(flags["allow-unbuilt"]);
  const result = validatePluginDir(pluginDir, { strictEntry: !allowUnbuilt });
  const ok = printValidationReport(result);
  if (!ok || !result.manifest) {
    console.error("[ABORT] Packing cancelled due to validation errors. 校验未通过，已中止打包。");
    process.exit(1);
  }

  const { manifest, absDir } = result;
  const entries = collectPackFiles(absDir, manifest);
  if (manifest.kind === "skill" || manifest.kind === "theme") {
    const forbidden = entries.find((e) => EXECUTABLE_OR_WASM_RE.test(e.name));
    if (forbidden) {
      console.error(
        `[ABORT] ${manifest.kind} package contains forbidden executable/WASM file: ${forbidden.name}`
      );
      process.exit(1);
    }
  }
  if (entries.length === 0) {
    console.error("[ERROR] No files found to pack. 未找到可打包文件。");
    process.exit(1);
  }

  const defaultOut = path.join(absDir, `${manifest.id}-${manifest.version}.uop`);
  const outPath = positional[1] ? path.resolve(process.cwd(), positional[1]) : defaultOut;
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const zipBuf = buildZipBuffer(entries);
  fs.writeFileSync(outPath, zipBuf);

  const sha256 = crypto.createHash("sha256").update(zipBuf).digest("hex");

  console.log(`\n[PACKED] ${manifest.id}@${manifest.version}`);
  console.log(`  Output  : ${outPath}`);
  console.log(`  Entries : ${entries.length} file(s)`);
  for (const e of entries) {
    console.log(`            - ${e.name} (${formatBytes(e.data.length)})`);
  }
  console.log(`  Size    : ${formatBytes(zipBuf.length)} (${zipBuf.length} bytes)`);
  console.log(`  SHA-256 : ${sha256}`);
}

// ============================================================================
// Main Entrypoint
// ============================================================================

const [, , command, ...rest] = process.argv;
const { positional, flags } = parseFlags(rest);

switch (command) {
  case "init":
    runInit(positional, flags);
    break;
  case "validate":
    runValidate(positional, flags);
    break;
  case "pack":
    runPack(positional, flags);
    break;
  case "-h":
  case "--help":
  case undefined:
    printUsage();
    process.exit(command ? 0 : 1);
    break;
  default:
    console.error(`[ERROR] Unknown subcommand "${command}". 未知子命令。`);
    printUsage();
    process.exit(1);
}
