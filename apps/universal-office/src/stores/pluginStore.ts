import React from "react";
import { create } from "zustand";
import type { Platform, PluginManifest, PluginModule, PluginViewProps } from "@uoffice/plugin-sdk";
import { BUNDLED_PLUGIN_CATALOG, pluginRuntime } from "@/runtime/pluginRuntime";
import { tauriBridge } from "@/services/tauriBridge";

function persistPluginMeta(
  pluginId: string,
  patch: { installed?: boolean; enabled?: boolean; sortOrder?: number }
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem("uoffice:plugin_state_v1");
    const state = raw
      ? (JSON.parse(raw) as Record<
          string,
          { installed?: boolean; enabled: boolean; sortOrder: number }
        >)
      : {};
    const prev = state[pluginId] ?? { installed: true, enabled: true, sortOrder: 100 };
    state[pluginId] = {
      installed: patch.installed ?? prev.installed ?? true,
      enabled: patch.enabled ?? prev.enabled,
      sortOrder: patch.sortOrder ?? prev.sortOrder,
    };
    window.localStorage.setItem("uoffice:plugin_state_v1", JSON.stringify(state));
  } catch {
    // Ignore storage error
  }
}

export interface CatalogPluginItem {
  id: string;
  name: string;
  version: string;
  description: string;
  category: "文档办公" | "财务效率" | "思维工具" | "其他";
  sizeLabel: string;
  platforms: Platform[];
  permissions: string[];
  icon: string;
  builtin: boolean;
  installed: boolean;
  enabled: boolean;
  hasAiSkill: boolean;
  aiToolsCount: number;
  aiSkillsCount: number;
  isCatalogOnly?: boolean;
  devUrl?: string;
  manifest?: PluginManifest;
}

const CATALOG_STUB_MANIFESTS: Record<
  string,
  { manifest: PluginManifest; skillMd?: string }
> = {
  "com.uoffice.kanban": {
    manifest: {
      schemaVersion: 1,
      id: "com.uoffice.kanban",
      name: "轻量任务看板",
      version: "1.2.0",
      minHostVersion: "0.1.0",
      description: "基于本地 SQLite 的多列看板与冲刺燃尽视图，支持与笔记待办双向同步。",
      category: "思维工具",
      sizeLabel: "2.3 MB",
      platforms: ["windows", "macos"],
      entry: { module: "ui/index.js" },
      contributes: {
        views: [{ id: "kanban", title: "轻量任务看板", icon: "kanban", location: "sidebar" }],
        skills: [
          {
            id: "kanban-sprint",
            path: "skills/kanban-sprint/SKILL.md",
            name: "看板任务规划",
            description: "将会议纪要中的行动项拆解并同步至任务看板。",
          },
        ],
      },
      permissions: ["storage:self", "ai:register-tools", "notes:read-todos"],
    },
    skillMd: `---\nname: 看板任务规划\ndescription: 将会议纪要中的行动项拆解并同步至任务看板\n---\n\n# 看板任务规划技能\n\n从当前笔记提取待办事项并按「待处理 / 进行中 / 已完成」分组。`,
  },
  "com.uoffice.mindmap": {
    manifest: {
      schemaVersion: 1,
      id: "com.uoffice.mindmap",
      name: "结构化思维导图",
      version: "0.9.8",
      minHostVersion: "0.1.0",
      description: "纯本地 Canvas 矢量脑图工具，支持一键将 Markdown 大纲转为层级导图。",
      category: "思维工具",
      sizeLabel: "3.1 MB",
      platforms: ["windows", "macos", "android"],
      entry: { module: "ui/index.js" },
      contributes: {
        views: [{ id: "mindmap", title: "思维导图", icon: "git-branch", location: "sidebar" }],
      },
      permissions: ["storage:self", "files:.png,.svg"],
    },
  },
  "com.uoffice.ocr": {
    manifest: {
      schemaVersion: 1,
      id: "com.uoffice.ocr",
      name: "离线发票识别",
      version: "1.1.4",
      minHostVersion: "0.1.0",
      description: "调用本地轻量视觉模型解析 PDF 与图片发票抬头、税号与金额。",
      category: "财务效率",
      sizeLabel: "18.4 MB",
      platforms: ["windows", "macos"],
      entry: { module: "ui/index.js" },
      contributes: {
        views: [{ id: "ocr", title: "离线发票识别", icon: "scan-text", location: "sidebar" }],
        skills: [
          {
            id: "invoice-ocr",
            path: "skills/invoice-ocr/SKILL.md",
            name: "发票结构化提取",
            description: "解析 PDF / 图片发票并输出记账本标准字段。",
          },
        ],
      },
      permissions: ["storage:self", "files:.pdf,.png", "ai:register-tools"],
    },
    skillMd: `---\nname: 发票结构化提取\ndescription: 解析 PDF 与图片发票抬头、税号与金额并推送至记账本\n---\n\n# 发票识别技能\n\n支持增值税电子普通发票与铁路电子客票的本地结构化识别。`,
  },
};

function createCatalogStubModule(manifest: PluginManifest): PluginModule {
  const viewId = manifest.contributes?.views?.[0]?.id ?? "main";

  const StubView: React.FC<PluginViewProps> = ({ ctx }) => {
    const [note, setNote] = React.useState("");
    const [savedItems, setSavedItems] = React.useState<string[]>([]);

    React.useEffect(() => {
      let mounted = true;
      ctx.storage.kv.get<string[]>("items").then((data) => {
        if (mounted && Array.isArray(data)) setSavedItems(data);
      });
      return () => {
        mounted = false;
      };
    }, [ctx]);

    const handleAdd = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!note.trim()) return;
      const next = [note.trim(), ...savedItems];
      setSavedItems(next);
      setNote("");
      await ctx.storage.kv.set("items", next);
      ctx.ui.toast(`已保存至 ${manifest.name}`);
    };

    return React.createElement(
      "div",
      {
        className:
          "flex-1 min-w-0 h-full overflow-y-auto p-6 bg-light-background dark:bg-dark-background",
      },
      React.createElement(
        "div",
        { className: "max-w-3xl mx-auto flex flex-col gap-4" },
        React.createElement(
          "div",
          {
            className:
              "p-5 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between",
          },
          React.createElement(
            "div",
            null,
            React.createElement(
              "h1",
              { className: "font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface" },
              manifest.name
            ),
            React.createElement(
              "p",
              { className: "text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant mt-1" },
              manifest.description
            )
          ),
          React.createElement(
            "span",
            {
              className:
                "font-mono text-[11px] px-2 py-1 rounded-xs bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant",
            },
            `v${manifest.version}`
          )
        ),
        React.createElement(
          "form",
          { onSubmit: handleAdd, className: "flex gap-2" },
          React.createElement("input", {
            type: "text",
            value: note,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setNote(e.target.value),
            placeholder: `在 ${manifest.name} 中新增一条本地记录...`,
            className:
              "flex-1 h-9 px-3 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-body-sm focus:outline-none focus:border-office-blue",
          }),
          React.createElement(
            "button",
            {
              type: "submit",
              className:
                "h-9 px-4 rounded-sm bg-office-blue text-white text-label-sm font-medium hover:opacity-90",
            },
            "添加记录"
          )
        ),
        React.createElement(
          "div",
          {
            className:
              "p-4 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2",
          },
          savedItems.length === 0
            ? React.createElement(
                "p",
                { className: "text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" },
                "插件已通过微内核激活，所有数据均隔离存储于当前插件私有 KV 空间。"
              )
            : savedItems.map((item, idx) =>
                React.createElement(
                  "div",
                  {
                    key: `${idx}-${item}`,
                    className:
                      "px-3 py-2 rounded-xs bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-body-sm",
                  },
                  item
                )
              )
        )
      )
    );
  };

  return {
    manifest,
    activate(ctx) {
      if (manifest.permissions.includes("ai:register-tools")) {
        ctx.ai.registerTool({
          name: "list_items",
          description: `列出「${manifest.name}」插件中的本地记录`,
          parameters: { type: "object", properties: {} },
          riskLevel: "read",
          async execute() {
            const items = (await ctx.storage.kv.get<string[]>("items")) ?? [];
            return { pluginId: manifest.id, count: items.length, items };
          },
        });
      }
    },
    views: {
      [viewId]: StubView,
    },
  };
}

interface PluginStoreState {
  plugins: CatalogPluginItem[];
  railOrder: string[];
  enabledCount: number;
  skillsCount: number;
  toolsCount: number;

  syncFromRuntime: () => void;
  togglePluginEnabled: (pluginId: string) => Promise<boolean>;
  installCatalogPlugin: (pluginId: string) => Promise<void>;
  registerImportedPlugin: (manifest: PluginManifest) => Promise<void>;
  loadDevPluginFromUrl: (baseOrModuleUrl: string) => Promise<PluginManifest>;
  reloadPlugin: (pluginId: string) => Promise<void>;
  uninstallPlugin: (pluginId: string, purgeData?: boolean) => Promise<void>;
  reorderRail: (fromIndex: number, toIndex: number) => Promise<void>;
  getRailPlugins: () => CatalogPluginItem[];
}

const DEFAULT_RAIL_ORDER = [
  "com.uoffice.notes",
  "com.uoffice.ledger",
  "com.uoffice.official-doc",
];

function loadSavedRailOrder(): string[] {
  const browserState = tauriBridge.getBrowserPluginState();
  const entries = Object.entries(browserState)
    .filter(([, meta]) => typeof meta.sortOrder === "number")
    .sort((a, b) => a[1].sortOrder - b[1].sortOrder)
    .map(([id]) => id);
  if (entries.length > 0) {
    const merged = [...entries];
    for (const id of DEFAULT_RAIL_ORDER) {
      if (!merged.includes(id)) merged.push(id);
    }
    return merged;
  }
  return [...DEFAULT_RAIL_ORDER];
}

export const usePluginStore = create<PluginStoreState>((set, get) => ({
  plugins: [],
  railOrder: loadSavedRailOrder(),
  enabledCount: 0,
  skillsCount: 0,
  toolsCount: 0,

  syncFromRuntime() {
    const runtimeEntries = pluginRuntime.getPlugins();
    const allTools = pluginRuntime.getTools();
    const allSkills = pluginRuntime.getSkills();

    const map = new Map<string, CatalogPluginItem>();

    // 1. Add active/registered runtime plugins
    for (const entry of runtimeEntries) {
      const m = entry.manifest;
      const pTools = allTools.filter((t) => t.pluginId === m.id);
      const pSkills = allSkills.filter((s) => s.pluginId === m.id);
      const declaredSkills = m.contributes?.skills?.length ?? 0;

      map.set(m.id, {
        id: m.id,
        name: m.name,
        version: m.version,
        description: m.description,
        category: m.category ?? "文档办公",
        sizeLabel: m.sizeLabel ?? (entry.builtin ? "内置" : "1.8 MB"),
        platforms: m.platforms ?? ["windows", "macos"],
        permissions: m.permissions ?? [],
        icon: m.contributes?.views?.[0]?.icon ?? "puzzle",
        builtin: entry.builtin,
        installed: true,
        enabled: entry.enabled,
        hasAiSkill: pSkills.length > 0 || declaredSkills > 0 || Boolean(entry.bundledSkillMd),
        aiToolsCount: pTools.length,
        aiSkillsCount: Math.max(pSkills.length, declaredSkills),
        devUrl: entry.devUrl,
        manifest: m,
      });
    }

    // 2. Append uninstalled official bundled plugins so users can re-install them anytime
    for (const [id, desc] of Object.entries(BUNDLED_PLUGIN_CATALOG)) {
      if (map.has(id)) continue;
      const m = desc.manifest;
      map.set(id, {
        id: m.id,
        name: m.name,
        version: m.version,
        description: m.description,
        category: m.category ?? "文档办公",
        sizeLabel: m.sizeLabel ?? (desc.builtin ? "内置官方" : "1.8 MB"),
        platforms: m.platforms ?? ["windows", "macos"],
        permissions: m.permissions ?? [],
        icon: m.contributes?.views?.[0]?.icon ?? "puzzle",
        builtin: desc.builtin,
        installed: false,
        enabled: false,
        hasAiSkill: Boolean(m.contributes?.skills?.length || desc.bundledSkillMd),
        aiToolsCount: m.permissions.includes("ai:register-tools") ? 2 : 0,
        aiSkillsCount: m.contributes?.skills?.length ?? (desc.bundledSkillMd ? 1 : 0),
        manifest: m,
      });
    }

    // 3. Append marketplace catalog plugins not yet installed
    for (const [id, stub] of Object.entries(CATALOG_STUB_MANIFESTS)) {
      if (map.has(id)) continue;
      const m = stub.manifest;
      map.set(id, {
        id: m.id,
        name: m.name,
        version: m.version,
        description: m.description,
        category: m.category ?? "其他",
        sizeLabel: m.sizeLabel ?? "2.0 MB",
        platforms: m.platforms,
        permissions: m.permissions,
        icon: m.contributes?.views?.[0]?.icon ?? "puzzle",
        builtin: false,
        installed: false,
        enabled: false,
        hasAiSkill: Boolean(m.contributes?.skills?.length),
        aiToolsCount: m.permissions.includes("ai:register-tools") ? 1 : 0,
        aiSkillsCount: m.contributes?.skills?.length ?? 0,
        isCatalogOnly: true,
        manifest: m,
      });
    }

    const plugins = Array.from(map.values());
    const currentOrder = [...get().railOrder];
    for (const p of plugins) {
      if (p.installed && !currentOrder.includes(p.id)) {
        currentOrder.push(p.id);
      }
    }

    set({
      plugins,
      railOrder: currentOrder,
      enabledCount: plugins.filter((p) => p.installed && p.enabled).length,
      skillsCount: allSkills.length,
      toolsCount: allTools.length,
    });
  },

  async togglePluginEnabled(pluginId) {
    const target = get().plugins.find((p) => p.id === pluginId);
    if (!target) return true;

    if (!target.installed) {
      await get().installCatalogPlugin(pluginId);
      return true;
    }

    const nextEnabled = !target.enabled;
    if (nextEnabled) {
      await pluginRuntime.activatePlugin(pluginId);
    } else {
      await pluginRuntime.deactivatePlugin(pluginId);
    }
    await tauriBridge.pluginSetEnabled(pluginId, nextEnabled);
    persistPluginMeta(pluginId, { installed: true, enabled: nextEnabled });
    get().syncFromRuntime();
    return nextEnabled;
  },

  async installCatalogPlugin(pluginId) {
    const bundled = BUNDLED_PLUGIN_CATALOG[pluginId];
    if (bundled) {
      pluginRuntime.registerPlugin({
        manifest: bundled.manifest,
        module: bundled.module,
        builtin: bundled.builtin,
        enabled: true,
        bundledSkillMd: bundled.bundledSkillMd,
      });
      await pluginRuntime.activatePlugin(pluginId);
      await tauriBridge.pluginSetEnabled(pluginId, true);
      persistPluginMeta(pluginId, { installed: true, enabled: true });
      get().syncFromRuntime();
      return;
    }

    const stub = CATALOG_STUB_MANIFESTS[pluginId];
    if (!stub) return;
    const mod = createCatalogStubModule(stub.manifest);
    pluginRuntime.registerPlugin({
      manifest: stub.manifest,
      module: mod,
      builtin: false,
      enabled: true,
      bundledSkillMd: stub.skillMd,
    });
    await pluginRuntime.activatePlugin(pluginId);
    await tauriBridge.pluginSetEnabled(pluginId, true);
    persistPluginMeta(pluginId, { installed: true, enabled: true });
    get().syncFromRuntime();
  },

  async registerImportedPlugin(manifest) {
    let mod: PluginModule;
    try {
      mod = await pluginRuntime.loadExternalPluginModule(manifest);
    } catch {
      mod = createCatalogStubModule(manifest);
    }
    pluginRuntime.registerPlugin({
      manifest,
      module: mod,
      builtin: false,
      enabled: true,
    });
    await pluginRuntime.activatePlugin(manifest.id);
    await tauriBridge.pluginSetEnabled(manifest.id, true);
    get().syncFromRuntime();
  },

  async loadDevPluginFromUrl(baseOrModuleUrl) {
    const raw = baseOrModuleUrl.trim();
    if (!raw) {
      throw new Error("请输入开发插件 URL，例如 http://localhost:5174/ui/index.js");
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(raw);
    } catch {
      throw new Error(`无效的插件 URL：${raw}`);
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error("仅支持 http:// 或 https:// 协议的本地开发插件地址。");
    }

    const isDirectModule = /\.(?:[cm]?js|tsx?)$/i.test(parsedUrl.pathname);
    let resolvedModuleUrl: string;
    let manifestFromServer: PluginManifest | undefined;

    if (isDirectModule) {
      resolvedModuleUrl = raw;
    } else {
      const normalizedBase = `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/+$/, "")}`;
      try {
        const manifestRes = await fetch(
          `${normalizedBase}/manifest.json?_t=${Date.now()}`,
          { cache: "no-store" }
        );
        if (manifestRes.ok) {
          manifestFromServer = (await manifestRes.json()) as PluginManifest;
        }
      } catch {
        // Fallback to module-exported manifest when manifest.json is unavailable
      }
      const entryModule = (manifestFromServer?.entry?.module ?? "ui/index.js").replace(
        /^\/+/,
        ""
      );
      resolvedModuleUrl = `${normalizedBase}/${entryModule}`;
    }

    let loaded: { manifest: PluginManifest; module: PluginModule };
    try {
      loaded = await pluginRuntime.loadExternalPluginFromUrl(
        resolvedModuleUrl,
        manifestFromServer
      );
    } catch (err) {
      // If a direct module URL did not inline-export manifest, probe sibling ../manifest.json
      if (isDirectModule && !manifestFromServer) {
        try {
          const siblingManifestUrl = new URL("../manifest.json", parsedUrl).href;
          const res = await fetch(`${siblingManifestUrl}?_t=${Date.now()}`, {
            cache: "no-store",
          });
          if (res.ok) {
            const fallbackManifest = (await res.json()) as PluginManifest;
            loaded = await pluginRuntime.loadExternalPluginFromUrl(
              resolvedModuleUrl,
              fallbackManifest
            );
          } else {
            throw err;
          }
        } catch {
          throw err;
        }
      } else {
        throw err;
      }
    }

    if (pluginRuntime.getPlugin(loaded.manifest.id)) {
      await pluginRuntime.deactivatePlugin(loaded.manifest.id);
    }
    pluginRuntime.registerPlugin({
      manifest: loaded.manifest,
      module: loaded.module,
      builtin: false,
      enabled: true,
      devUrl: resolvedModuleUrl,
    });
    await pluginRuntime.activatePlugin(loaded.manifest.id);
    get().syncFromRuntime();
    return loaded.manifest;
  },

  async reloadPlugin(pluginId) {
    await pluginRuntime.reloadPlugin(pluginId);
    get().syncFromRuntime();
  },

  async uninstallPlugin(pluginId, purgeData = false) {
    const target = get().plugins.find((p) => p.id === pluginId);
    if (!target || !target.installed) return;
    await pluginRuntime.unregisterPlugin(pluginId);
    await tauriBridge.pluginUninstall(pluginId, purgeData);
    persistPluginMeta(pluginId, { installed: false, enabled: false });
    set((s) => ({
      railOrder: s.railOrder.filter((id) => id !== pluginId),
    }));
    get().syncFromRuntime();
  },

  async reorderRail(fromIndex, toIndex) {
    const railPlugins = get().getRailPlugins();
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= railPlugins.length ||
      toIndex >= railPlugins.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const ids = railPlugins.map((p) => p.id);
    const [moved] = ids.splice(fromIndex, 1);
    ids.splice(toIndex, 0, moved);
    set({ railOrder: ids });
    await tauriBridge.pluginReorder(ids);
  },

  getRailPlugins() {
    const { plugins, railOrder } = get();
    const enabledInstalled = plugins.filter((p) => p.installed && p.enabled);
    return enabledInstalled.sort((a, b) => {
      const ia = railOrder.indexOf(a.id);
      const ib = railOrder.indexOf(b.id);
      const orderA = ia === -1 ? 999 : ia;
      const orderB = ib === -1 ? 999 : ib;
      return orderA - orderB;
    });
  },
}));
