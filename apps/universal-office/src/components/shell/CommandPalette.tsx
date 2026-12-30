import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Search } from "lucide-react";
import { useT } from "@/i18n";
import { agentRuntime } from "@/runtime/agentRuntime";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { dispatchPluginEventOrForward } from "@/runtime/pluginWindowActions";
import {
  formatShortcutForDisplay,
  getAllShortcutDescriptors,
  resolveEffectiveShortcut,
} from "@/runtime/shortcutRegistry";
import { tauriBridge, type SearchHit } from "@/services/tauriBridge";
import { usePluginStore } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint: string;
  action: () => void | Promise<void>;
}

export function CommandPalette() {
  const { t, locale } = useT();
  const open = useWorkspaceStore((s) => s.commandPaletteOpen);
  const setOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const openPluginView = useWorkspaceStore((s) => s.openPluginView);
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const setCopilotOpen = useWorkspaceStore((s) => s.setCopilotOpen);
  const toggleCopilot = useWorkspaceStore((s) => s.toggleCopilot);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const plugins = usePluginStore((s) => s.plugins);
  const theme = useSettingsStore((s) => s.theme);
  const toggleTheme = useSettingsStore((s) => s.toggleTheme);
  const keybindings = useSettingsStore((s) => s.preferences.keybindings);

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);

  const openSettingsSection = useCallback(
    (
      section:
        | "general"
        | "appearance"
        | "shortcuts"
        | "ai"
        | "sync"
        | "privacy"
        | "storage"
    ) => {
      if (typeof window !== "undefined") {
        const win = window as Window & { __uofficePendingSettingsSection?: string };
        win.__uofficePendingSettingsSection = section;
      }
      openSystemView("settings");
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("uoffice:open-settings-section", { detail: section })
        );
      }
    },
    [openSystemView]
  );

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIndex(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(() => {
      tauriBridge
        .searchQuery(query, undefined, 8)
        .then((hits) => {
          if (active) setSearchHits(hits);
        })
        .catch(() => {
          if (active) setSearchHits([]);
        });
    }, 60);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];
    const groupSearchHits = t("commandPalette.searchHits");
    const groupPlugins = t("commandPalette.plugins");
    const groupCommands = t("commandPalette.commands");
    const groupQuickActions = t("commandPalette.quickActions");

    // 1. Live vault search hits (notes / plugin docs)
    for (const hit of searchHits) {
      list.push({
        id: `doc-${hit.pluginId}-${hit.docId}`,
        group: groupSearchHits,
        label: hit.title,
        hint: hit.tags.length > 0 ? hit.tags.join(" · ") : hit.pluginId,
        action: async () => {
          if (hit.pluginId === "com.uoffice.notes") {
            const forwarded = await dispatchPluginEventOrForward(
              "com.uoffice.notes",
              "notes:open",
              { noteId: hit.docId },
              { focusIfDetached: true }
            );
            if (forwarded) return;
          }
          openPluginView(
            hit.pluginId,
            undefined,
            { docId: hit.docId, noteId: hit.docId },
            { title: hit.title }
          );
          if (hit.pluginId === "com.uoffice.notes") {
            pluginRuntime.emitEvent("notes:open", { noteId: hit.docId });
          }
        },
      });
    }

    // 2. Installed & enabled plugins
    for (const p of plugins) {
      if (!p.installed || !p.enabled) continue;
      list.push({
        id: `plugin-${p.id}`,
        group: groupPlugins,
        label: t("commandPalette.openPlugin", { name: p.name }),
        hint: p.id,
        action: () => {
          openPluginView(p.id, p.manifest?.contributes?.views?.[0]?.id, undefined, {
            title: p.name,
            icon: p.icon,
          });
        },
      });
    }

    // 3. Registered plugin commands + built-in host commands
    const shortcutHintById = new Map<string, string>();
    for (const desc of getAllShortcutDescriptors()) {
      const effective = resolveEffectiveShortcut(desc, keybindings);
      if (effective) {
        shortcutHintById.set(desc.id, formatShortcutForDisplay(effective));
      }
    }

    for (const cmd of pluginRuntime.getCommands()) {
      const resolvedHint =
        shortcutHintById.get(cmd.id) ??
        shortcutHintById.get(cmd.fullId) ??
        (cmd.shortcut ? formatShortcutForDisplay(cmd.shortcut) : "");
      list.push({
        id: `pcmd-${cmd.fullId}`,
        group: groupCommands,
        label: cmd.title,
        hint: resolvedHint || cmd.pluginId,
        action: () => {
          window.dispatchEvent(
            new CustomEvent("uoffice:execute-command", {
              detail: { commandId: cmd.fullId || cmd.id },
            })
          );
        },
      });
    }

    list.push(
      {
        id: "host-toggle-theme",
        group: groupCommands,
        label: t("commandPalette.toggleTheme"),
        hint:
          theme === "light"
            ? t("commandPalette.toggleThemeHintLight")
            : t("commandPalette.toggleThemeHintDark"),
        action: () => toggleTheme(),
      },
      {
        id: "host-toggle-copilot",
        group: groupCommands,
        label: t("commandPalette.toggleCopilot"),
        hint: shortcutHintById.get("host.toggleCopilot") || t("ai.title"),
        action: () => toggleCopilot(),
      },
      {
        id: "host-open-general-settings",
        group: groupCommands,
        label: locale === "en-US" ? "Open General Settings" : "打开通用设置",
        hint: t("settings.nav.general"),
        action: () => openSettingsSection("general"),
      },
      {
        id: "host-open-appearance-settings",
        group: groupCommands,
        label:
          locale === "en-US"
            ? "Open Appearance & Fonts Settings"
            : "打开外观与字体设置",
        hint: t("settings.nav.appearance"),
        action: () => openSettingsSection("appearance"),
      },
      {
        id: "host-open-shortcuts-settings",
        group: groupCommands,
        label:
          locale === "en-US"
            ? "Open Shortcuts & Action Ring"
            : "打开快捷键与圆盘设置",
        hint: t("settings.nav.shortcuts"),
        action: () => openSettingsSection("shortcuts"),
      },
      {
        id: "host-open-market",
        group: groupCommands,
        label: t("commandPalette.openMarketplace"),
        hint: t("commandPalette.openMarketplaceHint"),
        action: () => openSystemView("marketplace"),
      },
      {
        id: "host-open-settings",
        group: groupCommands,
        label: t("commandPalette.openSettings"),
        hint:
          shortcutHintById.get("host.openSettings") ||
          t("commandPalette.openSettingsHint"),
        action: () => openSystemView("settings"),
      }
    );

    // 4. AI Quick Skills (only show plugin-specific shortcuts when those plugins are enabled)
    if (pluginRuntime.getPlugin("com.uoffice.ledger")?.enabled) {
      list.push({
        id: "ai-quick-expense",
        group: groupQuickActions,
        label: t("commandPalette.quickExpense"),
        hint: t("commandPalette.quickExpenseHint"),
        action: () => {
          setCopilotOpen(true);
          void agentRuntime.sendMessage(
            locale === "en-US"
              ? "Extract travel and meal expense items from the current note and record them into Ledger."
              : "提取当前笔记里的差旅和餐饮报销明细并写入记账本"
          );
        },
      });
    }
    if (pluginRuntime.getPlugin("com.uoffice.official-doc")?.enabled) {
      list.push({
        id: "ai-quick-govdoc",
        group: groupQuickActions,
        label: t("commandPalette.quickGovDoc"),
        hint: t("commandPalette.quickGovDocHint"),
        action: () => {
          openPluginView("com.uoffice.official-doc");
          setCopilotOpen(true);
          void agentRuntime.sendMessage(
            locale === "en-US"
              ? "Proofread the current official document according to GB/T 9704 standards and provide revision suggestions."
              : "请按 GB/T 9704 公文格式规范校对当前公文并给出修订建议"
          );
        },
      });
    }

    for (const skill of pluginRuntime.getSkills()) {
      list.push({
        id: `skill-${skill.pluginId}-${skill.skillId}`,
        group: groupQuickActions,
        label: t("commandPalette.invokeSkill", { name: skill.name }),
        hint: skill.pluginName,
        action: () => {
          setCopilotOpen(true);
          addToast(t("commandPalette.invokedSkillToast", { name: skill.name }), "info");
          void agentRuntime.sendMessage(
            locale === "en-US"
              ? `Please use the ${skill.name} skill to assist with the current workspace content.`
              : `请使用 ${skill.name} 协助处理当前工作区内容`
          );
        },
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        item.hint.toLowerCase().includes(q)
    );
  }, [
    searchHits,
    plugins,
    query,
    theme,
    keybindings,
    locale,
    t,
    toggleTheme,
    toggleCopilot,
    openPluginView,
    openSystemView,
    openSettingsSection,
    setCopilotOpen,
    addToast,
  ]);

  const safeIndex = Math.min(selectedIndex, Math.max(0, items.length - 1));

  const executeItem = (item: PaletteItem) => {
    setOpen(false);
    void item.action();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-50 bg-black/30 flex items-start justify-center pt-6 sm:pt-24 px-4"
        >
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-xl overflow-hidden"
          >
            <div className="flex items-center gap-2.5 px-4 h-11 border-b border-light-outline-variant dark:border-dark-outline-variant">
              <Search className="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
              <input
                autoFocus
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelectedIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSelectedIndex((i) => Math.min(items.length - 1, i + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSelectedIndex((i) => Math.max(0, i - 1));
                  } else if (e.key === "Enter" && items[safeIndex]) {
                    e.preventDefault();
                    executeItem(items[safeIndex]);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setOpen(false);
                  }
                }}
                placeholder={t("commandPalette.placeholder")}
                className="flex-1 bg-transparent border-0 p-0 text-body-md focus:outline-none focus:ring-0 text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant"
              />
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t("commandPalette.closeBtn")}
                className="font-mono text-[11px] px-2 py-1 sm:px-1.5 sm:py-0.5 rounded-xs bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue whitespace-nowrap shrink-0 transition-colors"
              >
                <span className="hidden sm:inline">{t("commandPalette.escClose")}</span>
                <span className="sm:hidden font-sans">{t("commandPalette.closeBtn")}</span>
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto p-2 flex flex-col gap-1">
              {items.length === 0 ? (
                <div className="py-8 text-center text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("commandPalette.noResults")}
                </div>
              ) : (
                items.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => executeItem(item)}
                    className={`w-full px-3 py-2 rounded-sm flex items-center justify-between text-left transition-colors ${
                      idx === safeIndex
                        ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                        : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="px-1.5 py-0.5 rounded-xs bg-light-surface-container dark:bg-dark-surface-container text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                        {item.group}
                      </span>
                      <span className="text-body-sm font-medium truncate">{item.label}</span>
                    </div>
                    <span className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0 ml-2 font-mono">
                      {item.hint}
                    </span>
                  </button>
                ))
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
