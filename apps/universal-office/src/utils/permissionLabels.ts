import { getCurrentLocale, type ResolvedLocale } from "@/i18n";

export type PermissionRisk = "low" | "medium" | "high";

export type PermissionCategory =
  | "storage"
  | "files"
  | "ai"
  | "network"
  | "cross-plugin"
  | "window"
  | "other";

export interface HumanPermissionInfo {
  raw: string;
  title: string;
  detail: string;
  risk: PermissionRisk;
  riskLabel: string;
  category: PermissionCategory;
}

const KNOWN_PLUGIN_NAMES_ZH: Record<string, string> = {
  "com.uoffice.notes": "内置笔记本",
  "com.uoffice.ledger": "记账本",
  "com.uoffice.official-doc": "公文写作",
};

const KNOWN_PLUGIN_NAMES_EN: Record<string, string> = {
  "com.uoffice.notes": "Built-in Notes",
  "com.uoffice.ledger": "Ledger",
  "com.uoffice.official-doc": "Official Document",
};

const KNOWN_SCOPE_ACTIONS_ZH: Record<string, string> = {
  read: "读取",
  write: "写入",
  "read-write": "读写",
  readwrite: "读写",
};

const KNOWN_SCOPE_ACTIONS_EN: Record<string, string> = {
  read: "Read",
  write: "Write",
  "read-write": "Read & write",
  readwrite: "Read & write",
};

export function describePermission(
  perm: string,
  locale: ResolvedLocale = getCurrentLocale()
): HumanPermissionInfo {
  const raw = perm.trim();
  const isEn = locale === "en-US";

  if (raw === "storage:self") {
    return {
      raw,
      title: isEn ? "Store Plugin Data" : "保存本插件数据",
      detail: isEn
        ? "Stores only this plugin's own data in an isolated sandbox without accessing other plugins"
        : "仅在独立沙箱中存储该插件自己的数据，无法读写其他插件内容",
      risk: "low",
      riskLabel: isEn ? "Safe" : "安全",
      category: "storage",
    };
  }

  if (raw === "files:self") {
    return {
      raw,
      title: isEn ? "Manage Plugin Attachments" : "管理本插件附件",
      detail: isEn
        ? "Reads and writes local attachments or export caches belonging to this plugin"
        : "读写该插件专属的本地附件或导出缓存",
      risk: "low",
      riskLabel: isEn ? "Safe" : "安全",
      category: "files",
    };
  }

  if (raw === "files:open-handled-types") {
    return {
      raw,
      title: isEn ? "Open or Export Selected Files" : "打开或导出你选择的文件",
      detail: isEn
        ? "Only accesses files you explicitly pick or export; never scans your disk"
        : "仅在你手动选择或导出时读写对应格式文件，不会扫描电脑硬盘",
      risk: "medium",
      riskLabel: isEn ? "File Access" : "文件访问",
      category: "files",
    };
  }

  if (raw.startsWith("files:")) {
    const rawExts = raw.slice("files:".length).trim();
    const formattedExts =
      rawExts
        .split(",")
        .map((ext) => ext.trim())
        .filter(Boolean)
        .join(" / ") || rawExts;
    return {
      raw,
      title: isEn
        ? `Handle ${formattedExts} Files`
        : `处理 ${formattedExts} 格式文件`,
      detail: isEn
        ? "Supports importing, editing, or exporting these document formats"
        : "支持导入、编辑或导出这些常见办公文档格式",
      risk: "medium",
      riskLabel: isEn ? "File Access" : "文件访问",
      category: "files",
    };
  }

  if (raw === "ai:register-tools") {
    return {
      raw,
      title: isEn ? "Allow AI Assistant Tool Actions" : "允许 AI 助手协助操作",
      detail: isEn
        ? "AI Assistant can invoke this plugin's tools; any write or modification requires your confirmation"
        : "AI 助手可调用该插件能力；涉及修改或写入数据时必须经你手动确认",
      risk: "medium",
      riskLabel: isEn ? "AI Assistant" : "AI 协同",
      category: "ai",
    };
  }

  if (raw === "ai:register-skills") {
    return {
      raw,
      title: isEn
        ? "Provide AI Domain Guidelines"
        : "提供 AI 专业写作与办公规范",
      detail: isEn
        ? "Supplies domain-specific SKILL.md guidelines to improve AI response accuracy"
        : "向内置 AI 注入该领域的规范指南，提升回答准确度",
      risk: "low",
      riskLabel: isEn ? "Safe" : "安全",
      category: "ai",
    };
  }

  if (raw === "ai:read-active-context") {
    return {
      raw,
      title: isEn ? "Share Active View with AI" : "让 AI 了解当前打开的页面",
      detail: isEn
        ? "Allows AI to read the active view for context when you ask questions (excluding locked private notes)"
        : "你在提问时，AI 可读取当前正在查看的内容作为参考（已锁定的私密笔记除外）",
      risk: "medium",
      riskLabel: isEn ? "AI Copilot" : "AI 协同",
      category: "ai",
    };
  }

  if (raw === "ai:invoke") {
    return {
      raw,
      title: isEn ? "Launch AI Assistant from Plugin" : "插件内一键呼起 AI 助手",
      detail: isEn
        ? "Allows sending quick tasks from inside the plugin to the AI Assistant sidebar"
        : "可在插件界面内快捷发送任务给右侧 AI 助手",
      risk: "low",
      riskLabel: isEn ? "AI Assistant" : "AI 协同",
      category: "ai",
    };
  }

  if (raw === "ui:overlay-window") {
    return {
      raw,
      title: isEn ? "Create Transparent Always-on-Top Desktop Overlays" : "创建透明置顶桌面浮窗",
      detail: isEn
        ? "Allows opening frameless transparent floating windows above other apps on desktop (Windows/macOS). Can be closed anytime from the system tray."
        : "允许在桌面创建无边框、透明、置顶的悬浮小窗（仅桌面端生效）。你可随时通过系统托盘一键关闭全部浮窗。",
      risk: "high",
      riskLabel: isEn ? "Desktop Window" : "高风险 · 浮窗",
      category: "window",
    };
  }

  if (raw === "notifications:schedule") {
    return {
      raw,
      title: isEn ? "Schedule Local Reminder Notifications" : "发送本地定时提醒通知",
      detail: isEn
        ? "Allows scheduling offline system notifications on your device (e.g. task due reminders). All schedules stay strictly local on your device."
        : "允许按计划向本机系统发送离线定时提醒通知（如待办到期提醒），所有提醒均在本地调度，不上传任何云端服务器。",
      risk: "medium",
      riskLabel: isEn ? "Reminders" : "系统提醒",
      category: "other",
    };
  }

  if (raw.startsWith("net:http:") || raw.startsWith("net:https:")) {
    const domain = raw.replace(/^net:https?:/, "").trim() || raw;
    if (domain === "*") {
      return {
        raw,
        title: isEn
          ? "Network Access: Custom / Any Domain (*)"
          : "访问自定义网络地址（支持自托管域名）",
        detail: isEn
          ? "Allows connecting to plugin-configured or user-supplied HTTPS/HTTP domains (e.g. self-hosted relays). Host blocks automatic redirects to protect credentials."
          : "允许连接插件内置或用户自行配置的网络域名（例如自托管中转服务）；宿主仍禁止自动重定向以保护凭据。",
        risk: "high",
        riskLabel: isEn ? "High Risk · Any Network" : "高风险 · 自定义联网",
        category: "network",
      };
    }
    if (domain.startsWith("*.")) {
      return {
        raw,
        title: isEn ? `Network Access: ${domain}` : `访问子域名范围 ${domain}`,
        detail: isEn
          ? "Only allowed to connect to this domain and its subdomains; other hosts are blocked"
          : "仅允许连接该域名及其子域名，无法访问其他任意网站",
        risk: "high",
        riskLabel: isEn ? "Network" : "联网权限",
        category: "network",
      };
    }
    return {
      raw,
      title: isEn ? `Network Access: ${domain}` : `访问网络地址 ${domain}`,
      detail: isEn
        ? "Only allowed to connect to this allowlisted domain; arbitrary hosts are blocked"
        : "仅允许连接该白名单域名，无法访问其他任意网站",
      risk: "high",
      riskLabel: isEn ? "Network" : "联网权限",
      category: "network",
    };
  }

  if (raw.startsWith("cross-plugin:")) {
    const rest = raw.slice("cross-plugin:".length);
    const [targetId = "", scope = ""] = rest.split(":");
    const lowerScope = scope.toLowerCase();
    const targetName = isEn
      ? KNOWN_PLUGIN_NAMES_EN[targetId] ?? (targetId || "another plugin")
      : KNOWN_PLUGIN_NAMES_ZH[targetId] ?? (targetId || "其他插件");
    const actionLabel = isEn
      ? KNOWN_SCOPE_ACTIONS_EN[lowerScope]
      : KNOWN_SCOPE_ACTIONS_ZH[lowerScope];

    const title = isEn
      ? actionLabel
        ? `${actionLabel} "${targetName}" data`
        : `Integrate with "${targetName}"`
      : actionLabel
      ? `${actionLabel}「${targetName}」数据`
      : `与「${targetName}」联动`;

    const detail = isEn
      ? lowerScope === "read"
        ? `Allowed to read data from "${targetName}" under sandbox authorization`
        : lowerScope === "write"
        ? `Allowed to write or update data in "${targetName}", guarded by host security policies`
        : `Allowed to collaborate with "${targetName}" within declared sandbox scopes`
      : lowerScope === "read"
      ? `允许在沙箱授权下读取「${targetName}」中的数据以提供联动功能`
      : lowerScope === "write"
      ? `允许向「${targetName}」写入或更新数据，关键操作受宿主安全策略管控`
      : `允许按声明的能力范围与「${targetName}」协作交互，受宿主沙箱保护`;

    return {
      raw,
      title,
      detail,
      risk: "high",
      riskLabel: isEn ? "Cross-Plugin" : "跨插件",
      category: "cross-plugin",
    };
  }

  if (raw === "notes:read-todos") {
    return {
      raw,
      title: isEn ? "Read Note To-Do Lists" : "读取笔记中的待办清单",
      detail: isEn
        ? "Syncs checklist tasks from your notes into this plugin"
        : "将笔记里的待办任务同步到该插件中",
      risk: "medium",
      riskLabel: isEn ? "Cross-Plugin" : "跨插件",
      category: "cross-plugin",
    };
  }

  return {
    raw,
    title: isEn ? "Extended Capability Permission" : "扩展能力权限",
    detail: isEn
      ? "Custom permission declared by this plugin"
      : "插件声明的自定义权限项",
    risk: "medium",
    riskLabel: isEn ? "Extended" : "扩展权限",
    category: "other",
  };
}

export function getPermissionBadgeClasses(info: HumanPermissionInfo): string {
  if (
    info.risk === "low" &&
    (info.category === "storage" ||
      info.category === "files" ||
      info.raw === "ai:register-skills")
  ) {
    return "bg-light-success/12 dark:bg-dark-success/15 text-light-success dark:text-dark-success border-light-success/25 dark:border-dark-success/25";
  }
  if (info.category === "network" || info.category === "cross-plugin" || info.category === "window") {
    return "bg-light-warning/12 dark:bg-dark-warning/15 text-light-warning dark:text-dark-warning border-light-warning/30 dark:border-dark-warning/30";
  }
  if (info.category === "files" || info.category === "ai") {
    return "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary border-office-blue/25 dark:border-dark-primary/25";
  }
  return "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border-light-outline-variant dark:border-dark-outline-variant";
}
