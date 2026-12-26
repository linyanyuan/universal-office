import { pluginRuntime } from "@/runtime/pluginRuntime";

export type ShortcutCategory = "global" | "tabs" | "notes" | "plugin";

export interface ShortcutDescriptor {
  id: string;
  pluginId?: string;
  category: ShortcutCategory;
  titleZh: string;
  titleEn: string;
  descZh?: string;
  descEn?: string;
  defaultShortcut: string;
  icon?: string;
}

export const MIN_RADIAL_SLOTS = 2;
export const MAX_RADIAL_SLOTS = 16;
export const DEFAULT_ACTION_RING_SHORTCUT = "Alt+Q";

const DEFAULT_FALLBACK_RADIAL_IDS = [
  "host.commandPalette",
  "host.toggleCopilot",
  "host.openSettings",
  "notes.new",
  "host.switchPlugin.1",
  "host.switchPlugin.2",
  "host.switchPlugin.3",
  "host.toggleActionRing",
] as const;

const MODIFIER_TOKENS = new Set([
  "mod",
  "ctrl",
  "control",
  "alt",
  "option",
  "shift",
  "meta",
  "cmd",
  "command",
  "super",
  "win",
  "os",
]);

const VALID_CATEGORIES = new Set<ShortcutCategory>(["global", "tabs", "notes", "plugin"]);

interface CommandMeta {
  titleZh: string;
  titleEn: string;
  descZh?: string;
  descEn?: string;
  category: ShortcutCategory;
  icon?: string;
}

const KNOWN_PLUGIN_COMMAND_META: Record<string, CommandMeta> = {
  "notes.new": {
    titleZh: "新建笔记",
    titleEn: "New Note",
    descZh: "在当前笔记本目录快速创建一篇新笔记",
    descEn: "Create a new Markdown note in the current folder",
    category: "notes",
    icon: "file-plus",
  },
  "notes.save": {
    titleZh: "立即保存笔记",
    titleEn: "Save Note",
    descZh: "立刻将当前编辑内容写入本地存储",
    descEn: "Flush and save the active note immediately",
    category: "notes",
    icon: "save",
  },
  "notes.find": {
    titleZh: "文档内查找",
    titleEn: "Find in Note",
    descZh: "在当前打开的笔记正文内查找文本",
    descEn: "Search text within the active note",
    category: "notes",
    icon: "search",
  },
  "notes.replace": {
    titleZh: "文档内查找并替换",
    titleEn: "Find & Replace",
    descZh: "在当前打开的笔记内查找并替换文本",
    descEn: "Find and replace text within the active note",
    category: "notes",
    icon: "replace",
  },
  "notes.search": {
    titleZh: "搜索笔记库",
    titleEn: "Search Notes Library",
    descZh: "跨文件夹检索所有笔记标题、标签与正文",
    descEn: "Search across all notes by title, tags, or content",
    category: "notes",
    icon: "folder-search",
  },
  "notes.toggleSidebar": {
    titleZh: "切换左侧笔记目录",
    titleEn: "Toggle Notes Sidebar",
    descZh: "显示或收起笔记本左侧文件夹与列表栏",
    descEn: "Show or hide the left notes navigation sidebar",
    category: "notes",
    icon: "panel-left",
  },
  "notes.toggleOutline": {
    titleZh: "切换大纲面板",
    titleEn: "Toggle Outline Panel",
    descZh: "显示或隐藏当前笔记的标题层级大纲",
    descEn: "Show or hide the heading outline for the active note",
    category: "notes",
    icon: "list-tree",
  },
  "notes.toggleHistory": {
    titleZh: "打开历史版本",
    titleEn: "Open Version History",
    descZh: "查看并对比当前笔记的历史快照版本",
    descEn: "Inspect and compare snapshots for the active note",
    category: "notes",
    icon: "history",
  },
  "notes.toggleSourceMode": {
    titleZh: "切换源码 / 预览模式",
    titleEn: "Toggle Source / Preview",
    descZh: "在所见即所得与纯 Markdown 源码间切换",
    descEn: "Switch between rich preview and raw Markdown source",
    category: "notes",
    icon: "code-2",
  },
  "notes.toggleFocus": {
    titleZh: "切换专注模式",
    titleEn: "Toggle Focus Mode",
    descZh: "隐藏周围导航与工具栏，进入沉浸写作",
    descEn: "Hide surrounding chrome for distraction-free writing",
    category: "notes",
    icon: "maximize-2",
  },
  "notes.splitRight": {
    titleZh: "在右侧分屏打开",
    titleEn: "Split Right",
    descZh: "将当前笔记在右侧新建分屏视图并排编辑",
    descEn: "Open the current note side-by-side in a right pane",
    category: "tabs",
    icon: "columns-2",
  },
  "notes.closeTab": {
    titleZh: "关闭当前笔记标签",
    titleEn: "Close Current Tab",
    descZh: "关闭当前分屏中选中的笔记标签页",
    descEn: "Close the active note tab in the current pane",
    category: "tabs",
    icon: "x",
  },
  "notes.reopenTab": {
    titleZh: "重新打开关闭的标签",
    titleEn: "Reopen Closed Tab",
    descZh: "恢复最近一次关闭的笔记标签页",
    descEn: "Restore the most recently closed note tab",
    category: "tabs",
    icon: "rotate-ccw",
  },
  "notes.focusOtherPane": {
    titleZh: "切换左右分屏焦点",
    titleEn: "Focus Other Pane",
    descZh: "在左右两个分屏编辑器之间切换键盘焦点",
    descEn: "Move focus between the left and right editor panes",
    category: "tabs",
    icon: "arrow-left-right",
  },
  "notes.openTrash": {
    titleZh: "打开笔记回收站",
    titleEn: "Open Notes Trash",
    descZh: "展开左侧笔记目录并查看已移入回收站的笔记",
    descEn: "Open the Trash view in the Notes sidebar to restore or delete notes",
    category: "notes",
    icon: "trash-2",
  },
  "notes.emptyTrash": {
    titleZh: "清空笔记回收站",
    titleEn: "Empty Notes Trash",
    descZh: "永久删除回收站中的全部笔记（需二次确认）",
    descEn: "Permanently delete all notes in Trash after confirmation",
    category: "notes",
    icon: "trash-2",
  },
  "ledger.add": {
    titleZh: "记一笔收支流水",
    titleEn: "Add Transaction",
    descZh: "在记账本中快速新增一条收支记录",
    descEn: "Quickly record a new income or expense entry",
    category: "plugin",
    icon: "plus-circle",
  },
  "official-doc.export": {
    titleZh: "导出标准公文 .docx",
    titleEn: "Export Official .docx",
    descZh: "按 GB/T 9704-2012 标准格式导出 Word 公文",
    descEn: "Export the current official document as standard .docx",
    category: "plugin",
    icon: "file-down",
  },
  "official-doc.new": {
    titleZh: "新建公文稿件",
    titleEn: "New Official Draft",
    descZh: "在公文写作助手中新建一篇空白稿件",
    descEn: "Create a new official document draft",
    category: "plugin",
    icon: "file-plus",
  },
  "official-doc.proofread": {
    titleZh: "执行当前公文校对",
    titleEn: "Proofread Official Doc",
    descZh: "打开公文双引擎校对面板检查当前稿件",
    descEn: "Open the dual-engine proofread panel for the active draft",
    category: "plugin",
    icon: "check-check",
  },
  "pomodoro.toggle": {
    titleZh: "开始 / 暂停番茄专注钟",
    titleEn: "Toggle Pomodoro Timer",
    descZh: "启动或暂停当前的番茄专注倒计时",
    descEn: "Start or pause the active focus countdown",
    category: "plugin",
    icon: "timer",
  },
};

export const HOST_SHORTCUT_DESCRIPTORS: ShortcutDescriptor[] = [
  {
    id: "host.commandPalette",
    category: "global",
    titleZh: "命令面板",
    titleEn: "Command Palette",
    descZh: "快速搜索笔记、插件、AI 技能与操作命令",
    descEn: "Search notes, plugins, AI skills, and commands",
    defaultShortcut: "Mod+K",
    icon: "search",
  },
  {
    id: "host.toggleCopilot",
    category: "global",
    titleZh: "切换 AI 副驾",
    titleEn: "Toggle AI Copilot",
    descZh: "展开或收起右侧 AI 协同副驾边栏",
    descEn: "Open or collapse the right-hand AI Copilot sidebar",
    defaultShortcut: "Mod+Shift+A",
    icon: "sparkles",
  },
  {
    id: "host.openSettings",
    category: "global",
    titleZh: "打开设置",
    titleEn: "Open Settings",
    descZh: "打开系统设置页面",
    descEn: "Open application preferences and settings",
    defaultShortcut: "Mod+,",
    icon: "settings",
  },
  {
    id: "host.toggleActionRing",
    category: "global",
    titleZh: "呼出快捷圆盘",
    titleEn: "Toggle Action Ring",
    descZh: "打开自适应上下文快捷圆盘执行常用操作",
    descEn: "Open the context-aware radial action ring",
    defaultShortcut: DEFAULT_ACTION_RING_SHORTCUT,
    icon: "compass",
  },
  {
    id: "host.nextPluginTab",
    category: "tabs",
    titleZh: "切换插件标签页",
    titleEn: "Switch Plugin Tab",
    descZh: "按顺序切换到下一个已打开的插件标签页（单标签时切换至下一已启用插件）",
    descEn: "Cycle to the next open plugin tab (or next enabled plugin when only one tab is open)",
    defaultShortcut: "Ctrl+Tab",
    icon: "arrow-left-right",
  },
  {
    id: "host.prevPluginTab",
    category: "tabs",
    titleZh: "切换上一插件标签页",
    titleEn: "Previous Plugin Tab",
    descZh: "反向切换到上一个已打开的插件标签页",
    descEn: "Cycle backward to the previous open plugin tab",
    defaultShortcut: "Ctrl+Shift+Tab",
    icon: "arrow-left-right",
  },
  {
    id: "host.closePluginTab",
    category: "tabs",
    titleZh: "关闭当前应用标签页",
    titleEn: "Close Current App Tab",
    descZh: "全局关闭顶栏当前激活的应用或系统标签页（仅剩最后一个标签时保留）",
    descEn: "Close the active app or system tab in the title bar (keeps the last remaining tab)",
    defaultShortcut: "Mod+W",
    icon: "x",
  },
  ...Array.from({ length: 9 }, (_, i): ShortcutDescriptor => {
    const slot = i + 1;
    return {
      id: `host.switchPlugin.${slot}`,
      category: "global",
      titleZh: `切换到第 ${slot} 个插件`,
      titleEn: `Switch to Plugin ${slot}`,
      descZh: `快速切换至左侧栏第 ${slot} 个已启用插件`,
      descEn: `Jump to enabled plugin #${slot} in the activity rail`,
      defaultShortcut: `Alt+${slot}`,
      icon: "layers",
    };
  }),
];

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const uaDataPlatform = (
    navigator as Navigator & { userAgentData?: { platform?: string } }
  ).userAgentData?.platform;
  const source = `${uaDataPlatform ?? ""} ${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`;
  return /mac|iphone|ipad|ipod/i.test(source);
}

function canonicalizeKeyToken(rawKey: string, code?: string): string | null {
  const key = rawKey;
  if (!key && !code) return null;

  const lower = key.toLowerCase();
  if (
    lower === "control" ||
    lower === "ctrl" ||
    lower === "shift" ||
    lower === "alt" ||
    lower === "option" ||
    lower === "meta" ||
    lower === "os" ||
    lower === "altgraph" ||
    lower === "capslock" ||
    lower === "numlock" ||
    lower === "scrolllock"
  ) {
    return null;
  }

  const isImePlaceholder =
    lower === "dead" || lower === "unidentified" || lower === "process";

  if (!isImePlaceholder) {
    if (key === " " || lower === "space" || lower === "spacebar" || code === "Space") {
      return "Space";
    }
    if (key === "\\" || lower === "backslash" || code === "Backslash") {
      return "\\";
    }
    if (key === "," || lower === "comma" || code === "Comma") {
      return ",";
    }

    if (lower === "arrowright" || lower === "right") return "ArrowRight";
    if (lower === "arrowleft" || lower === "left") return "ArrowLeft";
    if (lower === "arrowup" || lower === "up") return "ArrowUp";
    if (lower === "arrowdown" || lower === "down") return "ArrowDown";
    if (lower === "escape" || lower === "esc") return "Escape";
    if (lower === "enter" || lower === "return") return "Enter";
    if (lower === "tab") return "Tab";
    if (lower === "backspace") return "Backspace";
    if (lower === "delete" || lower === "del") return "Delete";
    if (lower === "home") return "Home";
    if (lower === "end") return "End";
    if (lower === "pageup") return "PageUp";
    if (lower === "pagedown") return "PageDown";

    if (/^f([1-9]|1[0-2])$/i.test(key)) {
      return key.toUpperCase();
    }
    if (/^[a-z]$/i.test(key)) {
      return key.toUpperCase();
    }
    if (/^[0-9]$/.test(key)) {
      return key;
    }
  }

  // Fallback to physical KeyboardEvent.code when Alt/Option or Chinese IME ("Process") transforms e.key
  if (code) {
    if (code === "Space") return "Space";
    if (code === "Backslash") return "\\";
    if (code === "Comma") return ",";
    if (code === "Enter" || code === "NumpadEnter") return "Enter";
    if (code === "Escape") return "Escape";
    if (code === "Tab") return "Tab";
    if (code === "Backspace") return "Backspace";
    if (code === "Delete") return "Delete";
    if (code === "Home") return "Home";
    if (code === "End") return "End";
    if (code === "PageUp") return "PageUp";
    if (code === "PageDown") return "PageDown";
    if (code === "ArrowRight") return "ArrowRight";
    if (code === "ArrowLeft") return "ArrowLeft";
    if (code === "ArrowUp") return "ArrowUp";
    if (code === "ArrowDown") return "ArrowDown";
    const fnMatch = code.match(/^F([1-9]|1[0-2])$/);
    if (fnMatch) return `F${fnMatch[1]}`;
    const digitMatch = code.match(/^Digit([0-9])$/);
    if (digitMatch) return digitMatch[1];
    const keyMatch = code.match(/^Key([A-Z])$/);
    if (keyMatch) return keyMatch[1];
    if (code === "Period") return ".";
    if (code === "Slash") return "/";
    if (code === "Semicolon") return ";";
    if (code === "Quote") return "'";
    if (code === "BracketLeft") return "[";
    if (code === "BracketRight") return "]";
    if (code === "Minus") return "-";
    if (code === "Equal") return "=";
    if (code === "Backquote") return "`";
  }

  if (!isImePlaceholder && key.length === 1 && key.charCodeAt(0) >= 33 && key.charCodeAt(0) <= 126) {
    return key.toUpperCase();
  }
  return null;
}

interface ParsedCombo {
  hasMod: boolean;
  hasCtrl: boolean;
  hasMeta: boolean;
  hasAlt: boolean;
  hasShift: boolean;
  key: string;
}

function parseShortcutCombo(combo: string): ParsedCombo | null {
  const trimmed = combo.trim();
  if (!trimmed) return null;

  // Handle trailing "+" cleanly: reject "Mod+" / "Mod+Shift+" while allowing "Mod++"
  const rawParts = trimmed.split("+");
  if (rawParts.length > 1 && rawParts[rawParts.length - 1].trim() === "") {
    if (rawParts.length !== 3 || rawParts[1].trim() !== "") {
      return null;
    }
  }
  const parts: string[] = [];
  for (let i = 0; i < rawParts.length; i += 1) {
    const part = rawParts[i].trim();
    if (
      part === "" &&
      i > 0 &&
      i < rawParts.length - 1 &&
      rawParts[i - 1].trim() !== "" &&
      rawParts[i + 1].trim() === ""
    ) {
      // Edge case like "Mod++"
      parts.push("+");
    } else if (part) {
      parts.push(part);
    }
  }
  if (parts.length === 0) return null;

  let hasMod = false;
  let hasCtrl = false;
  let hasMeta = false;
  let hasAlt = false;
  let hasShift = false;
  let keyToken: string | null = null;

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const lower = part.toLowerCase();
    const isLast = i === parts.length - 1;
    if (!isLast || MODIFIER_TOKENS.has(lower)) {
      if (lower === "mod") {
        hasMod = true;
        continue;
      }
      if (lower === "ctrl" || lower === "control") {
        hasCtrl = true;
        continue;
      }
      if (lower === "meta" || lower === "cmd" || lower === "command" || lower === "super" || lower === "win" || lower === "os") {
        hasMeta = true;
        continue;
      }
      if (lower === "alt" || lower === "option") {
        hasAlt = true;
        continue;
      }
      if (lower === "shift") {
        hasShift = true;
        continue;
      }
    }
    keyToken = canonicalizeKeyToken(part);
  }

  if (!keyToken) return null;
  return { hasMod, hasCtrl, hasMeta, hasAlt, hasShift, key: keyToken };
}

function canonicalizeComboString(combo: string, mac = isMacPlatform()): string {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return "";
  const effectiveCtrl = parsed.hasCtrl || (!mac && parsed.hasMod);
  const effectiveMeta = parsed.hasMeta || (mac && parsed.hasMod);
  const mods: string[] = [];
  if (mac) {
    if (effectiveMeta) mods.push("Mod");
    if (effectiveCtrl) mods.push("Ctrl");
  } else {
    if (effectiveCtrl) mods.push("Mod");
    if (effectiveMeta) mods.push("Meta");
  }
  if (parsed.hasAlt) mods.push("Alt");
  if (parsed.hasShift) mods.push("Shift");
  return [...mods, parsed.key].join("+");
}

export function isValidGlobalShortcutCombo(combo: string): boolean {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return false;
  if (parsed.hasMod || parsed.hasCtrl || parsed.hasAlt || parsed.hasMeta) {
    return true;
  }
  return /^F([1-9]|1[0-2])$/i.test(parsed.key);
}

export function getReservedShortcutReason(
  combo: string,
  mac = isMacPlatform()
): { zh: string; en: string } | null {
  const canonical = canonicalizeComboString(combo, mac);
  if (!canonical) return null;

  if (!mac) {
    if (canonical === "Alt+Space") {
      return {
        zh: "Alt+Space 是 Windows 系统窗口菜单保留键，请改用 Alt+Q、Alt+` 或 Ctrl+Shift+Space。",
        en: "Alt+Space is reserved by the Windows system menu. Use Alt+Q, Alt+`, or Ctrl+Shift+Space instead.",
      };
    }
    if (canonical === "Alt+F4") {
      return {
        zh: "Alt+F4 是 Windows 关闭窗口保留键，无法作为应用内快捷键。",
        en: "Alt+F4 is reserved by Windows to close the window.",
      };
    }
    if (canonical === "Mod+Space" || canonical === "Ctrl+Space") {
      return {
        zh: "Ctrl+Space 通常被中文输入法占用，建议改用 Alt+Q、Alt+` 或 Ctrl+Shift+Space。",
        en: "Ctrl+Space is commonly reserved for IME switching. Use Alt+Q, Alt+`, or Ctrl+Shift+Space instead.",
      };
    }
    if (canonical.startsWith("Meta+") || canonical.includes("+Meta+")) {
      return {
        zh: "Win 键组合通常由 Windows 系统接管，请改用 Ctrl 或 Alt 组合键。",
        en: "Win-key combinations are reserved by Windows. Use Ctrl or Alt combinations instead.",
      };
    }
  } else {
    if (canonical === "Mod+Space") {
      return {
        zh: "⌘ Space 已被 macOS 聚焦搜索（Spotlight）占用，请改用 ⌥ Q 或 ⌘ ⇧ Space。",
        en: "⌘ Space is reserved by macOS Spotlight. Use ⌥ Q or ⌘ ⇧ Space instead.",
      };
    }
    if (canonical === "Mod+Q") {
      return {
        zh: "⌘ Q 是 macOS 退出应用系统键，无法覆盖。",
        en: "⌘ Q is reserved by macOS to quit applications.",
      };
    }
  }
  return null;
}

export function formatActiveModifiersForRecording(
  e: KeyboardEvent,
  mac = isMacPlatform()
): string {
  const tokens: string[] = [];
  if (mac) {
    if (e.metaKey) tokens.push("⌘");
    if (e.ctrlKey) tokens.push("⌃");
    if (e.altKey) tokens.push("⌥");
    if (e.shiftKey) tokens.push("⇧");
    return tokens.length > 0 ? `${tokens.join(" ")} + …` : "";
  }
  if (e.ctrlKey) tokens.push("Ctrl");
  if (e.altKey) tokens.push("Alt");
  if (e.shiftKey) tokens.push("Shift");
  if (e.metaKey) tokens.push("Win");
  return tokens.length > 0 ? `${tokens.join("+")}+…` : "";
}

export function resolveEffectiveActionRingTrigger(
  keybindings: Record<string, string>,
  legacyTrigger?: string,
  mac = isMacPlatform()
): string {
  const hasBinding = Object.prototype.hasOwnProperty.call(
    keybindings,
    "host.toggleActionRing"
  );
  const raw = hasBinding
    ? keybindings["host.toggleActionRing"]
    : legacyTrigger && legacyTrigger.trim()
      ? legacyTrigger.trim()
      : DEFAULT_ACTION_RING_SHORTCUT;
  if (!raw) return "";
  if (!mac && canonicalizeComboString(raw, false) === "Alt+Space") {
    return DEFAULT_ACTION_RING_SHORTCUT;
  }
  return raw;
}

export function isBareModifierCombo(combo: string): boolean {
  const trimmed = combo.trim();
  if (!trimmed) return false;
  const parts = trimmed
    .split("+")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) return false;
  return parts.every((p) => MODIFIER_TOKENS.has(p));
}

export function normalizeKeyboardEventToCombo(e: KeyboardEvent): string | null {
  const keyToken = canonicalizeKeyToken(e.key, e.code);
  if (!keyToken) return null;

  const mac = isMacPlatform();
  const mods: string[] = [];
  if (mac) {
    if (e.metaKey) mods.push("Mod");
    if (e.ctrlKey) mods.push("Ctrl");
  } else {
    if (e.ctrlKey) mods.push("Mod");
    if (e.metaKey) mods.push("Meta");
  }
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");

  return [...mods, keyToken].join("+");
}

export function formatShortcutForDisplay(combo: string, isMac = isMacPlatform()): string {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return "";

  const effectiveCtrl = parsed.hasCtrl || (!isMac && parsed.hasMod);
  const effectiveMeta = parsed.hasMeta || (isMac && parsed.hasMod);
  const tokens: string[] = [];
  if (isMac) {
    if (effectiveMeta) tokens.push("⌘");
    if (effectiveCtrl) tokens.push("⌃");
    if (parsed.hasAlt) tokens.push("⌥");
    if (parsed.hasShift) tokens.push("⇧");
  } else {
    if (effectiveCtrl) tokens.push("Ctrl");
    if (parsed.hasAlt) tokens.push("Alt");
    if (parsed.hasShift) tokens.push("Shift");
    if (effectiveMeta) tokens.push("Win");
  }

  let keyLabel = parsed.key;
  switch (parsed.key) {
    case "ArrowRight":
      keyLabel = "→";
      break;
    case "ArrowLeft":
      keyLabel = "←";
      break;
    case "ArrowUp":
      keyLabel = "↑";
      break;
    case "ArrowDown":
      keyLabel = "↓";
      break;
    case "Escape":
      keyLabel = "Esc";
      break;
    case "Backspace":
      keyLabel = "⌫";
      break;
    case "Delete":
      keyLabel = "Del";
      break;
    case "Enter":
      keyLabel = "↵";
      break;
    default:
      break;
  }

  tokens.push(keyLabel);
  return isMac ? tokens.join(" ") : tokens.join("+");
}

export function matchesShortcut(e: KeyboardEvent, combo: string): boolean {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return false;

  const mac = isMacPlatform();
  const expectCtrl = parsed.hasCtrl || (!mac && parsed.hasMod);
  const expectMeta = parsed.hasMeta || (mac && parsed.hasMod);
  const expectAlt = parsed.hasAlt;
  const expectShift = parsed.hasShift;

  if (e.ctrlKey !== expectCtrl) return false;
  if (e.metaKey !== expectMeta) return false;
  if (e.altKey !== expectAlt) return false;
  if (e.shiftKey !== expectShift) return false;

  const eventKey = canonicalizeKeyToken(e.key, e.code);
  if (!eventKey) return false;
  return eventKey === parsed.key;
}

function inferCategory(rawCategory: string | undefined, commandId: string): ShortcutCategory {
  if (rawCategory && VALID_CATEGORIES.has(rawCategory as ShortcutCategory)) {
    return rawCategory as ShortcutCategory;
  }
  if (commandId.startsWith("host.")) return "global";
  if (
    commandId.includes("Tab") ||
    commandId.includes("tab") ||
    commandId.includes("split") ||
    commandId.includes("Pane") ||
    commandId.includes("pane")
  ) {
    return "tabs";
  }
  if (commandId.startsWith("notes.")) return "notes";
  return "plugin";
}

export function getAllShortcutDescriptors(): ShortcutDescriptor[] {
  const result: ShortcutDescriptor[] = HOST_SHORTCUT_DESCRIPTORS.map((d) => ({ ...d }));
  const seenIds = new Set<string>(result.map((d) => d.id));

  const enabledEntries = pluginRuntime.getPlugins().filter((entry) => entry.enabled);
  const enabledPluginIds = new Set<string>(enabledEntries.map((entry) => entry.manifest.id));

  for (const entry of enabledEntries) {
    const pluginId = entry.manifest.id;
    const manifestCommands = entry.manifest.contributes?.commands ?? [];
    for (const cmd of manifestCommands) {
      if (!cmd.id || seenIds.has(cmd.id)) continue;
      seenIds.add(cmd.id);
      const meta = KNOWN_PLUGIN_COMMAND_META[cmd.id];
      result.push({
        id: cmd.id,
        pluginId,
        category: meta?.category ?? inferCategory(cmd.category, cmd.id),
        titleZh: meta?.titleZh ?? cmd.title ?? cmd.id,
        titleEn: meta?.titleEn ?? cmd.title ?? cmd.id,
        descZh: meta?.descZh,
        descEn: meta?.descEn,
        defaultShortcut: cmd.shortcut?.trim() ?? "",
        icon: cmd.icon ?? meta?.icon,
      });
    }
  }

  for (const cmd of pluginRuntime.getCommands()) {
    if (!enabledPluginIds.has(cmd.pluginId)) continue;
    if (seenIds.has(cmd.id) || seenIds.has(cmd.fullId)) continue;
    seenIds.add(cmd.id);
    seenIds.add(cmd.fullId);
    const meta = KNOWN_PLUGIN_COMMAND_META[cmd.id];
    result.push({
      id: cmd.id,
      pluginId: cmd.pluginId,
      category: meta?.category ?? inferCategory(undefined, cmd.id),
      titleZh: meta?.titleZh ?? cmd.title ?? cmd.id,
      titleEn: meta?.titleEn ?? cmd.title ?? cmd.id,
      descZh: meta?.descZh,
      descEn: meta?.descEn,
      defaultShortcut: cmd.shortcut?.trim() ?? "",
      icon: meta?.icon,
    });
  }

  return result;
}

export function resolveEffectiveShortcut(
  desc: ShortcutDescriptor,
  overrides: Record<string, string>
): string {
  if (Object.prototype.hasOwnProperty.call(overrides, desc.id)) {
    return overrides[desc.id];
  }
  return desc.defaultShortcut;
}

export function findShortcutConflict(
  combo: string,
  excludeId: string,
  descriptors: ShortcutDescriptor[],
  overrides: Record<string, string>
): ShortcutDescriptor | null {
  const normalizedTarget = canonicalizeComboString(combo);
  if (!normalizedTarget || isBareModifierCombo(combo)) return null;

  for (const desc of descriptors) {
    if (desc.id === excludeId) continue;
    const effective = resolveEffectiveShortcut(desc, overrides);
    if (!effective) continue;
    if (canonicalizeComboString(effective) === normalizedTarget) {
      return desc;
    }
  }
  return null;
}

export function getDefaultRadialSlotsForPlugin(pluginId: string | null): string[] {
  const descriptors = getAllShortcutDescriptors();
  const validIds = new Set<string>(descriptors.map((d) => d.id));

  const picked: string[] = [];
  const pushUnique = (id: string) => {
    if (picked.length >= MAX_RADIAL_SLOTS) return;
    if (!validIds.has(id) || picked.includes(id)) return;
    picked.push(id);
  };

  if (pluginId && pluginId !== "global") {
    const entry = pluginRuntime.getPlugin(pluginId);
    const declaredRadial = entry?.manifest.contributes?.radialCommands ?? [];
    for (const id of declaredRadial) {
      pushUnique(id);
    }

    if (picked.length < 6) {
      for (const desc of descriptors) {
        if (desc.pluginId === pluginId) {
          pushUnique(desc.id);
        }
        if (picked.length >= 6) break;
      }
    }
  }

  if (picked.length < 6) {
    for (const id of DEFAULT_FALLBACK_RADIAL_IDS) {
      if (id === "host.toggleActionRing") continue;
      pushUnique(id);
      if (picked.length >= 6) break;
    }
  }

  if (picked.length < 6) {
    for (const desc of descriptors) {
      if (desc.id === "host.toggleActionRing") continue;
      pushUnique(desc.id);
      if (picked.length >= 6) break;
    }
  }

  return picked;
}

export function resolveRadialSlotsForPlugin(
  pluginId: string | null,
  slotsByPlugin: Record<string, string[]>
): string[] {
  const key = pluginId && pluginId !== "global" ? pluginId : "global";
  const saved = slotsByPlugin[key];
  if (Array.isArray(saved) && saved.length >= MIN_RADIAL_SLOTS) {
    const descriptors = getAllShortcutDescriptors();
    const validIds = new Set<string>(descriptors.map((d) => d.id));
    const seen = new Set<string>();
    const filtered: string[] = [];
    for (const rawId of saved) {
      if (typeof rawId !== "string") continue;
      const id = rawId.trim();
      if (!id || seen.has(id) || !validIds.has(id)) continue;
      seen.add(id);
      filtered.push(id);
      if (filtered.length >= MAX_RADIAL_SLOTS) break;
    }
    if (filtered.length >= MIN_RADIAL_SLOTS) {
      return filtered;
    }
  }
  return getDefaultRadialSlotsForPlugin(pluginId);
}
