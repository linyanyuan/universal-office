import {
  definePlugin,
  type Disposable,
  type HostContext,
  type PluginManifest,
} from "@uoffice/plugin-sdk";
import manifestJson from "../manifest.json";
import { StarterView, STARTER_KV_KEY, type StarterItem } from "./StarterView";

export const STARTER_MANIFEST = manifestJson as PluginManifest;

let activeDisposables: Disposable[] = [];

async function loadItems(ctx: HostContext): Promise<StarterItem[]> {
  const stored = await ctx.storage.kv.get<StarterItem[]>(STARTER_KV_KEY);
  return Array.isArray(stored) ? stored : [];
}

async function saveItems(ctx: HostContext, items: StarterItem[]): Promise<void> {
  await ctx.storage.kv.set(STARTER_KV_KEY, items);
  await ctx.storage.search.upsertDocument({
    docId: `${ctx.pluginId}:items`,
    title: STARTER_MANIFEST.name,
    content: items.map((item) => `${item.title} ${item.note ?? ""}`).join("\n"),
    tags: ["starter"],
    updatedAt: Date.now(),
  });
}

export const starterPlugin = definePlugin({
  manifest: STARTER_MANIFEST,

  async activate(ctx: HostContext) {
    for (const d of activeDisposables) d.dispose();
    activeDisposables = [];

    // 1. Active Context Provider: exposes current plugin state to Pi Agent
    activeDisposables.push(
      ctx.ai.registerContextProvider({
        id: `${ctx.pluginId}.active`,
        async getSummary() {
          const items = await loadItems(ctx);
          const doneCount = items.filter((item) => item.done).length;
          return {
            title: STARTER_MANIFEST.name,
            entityType: "starter-checklist",
            snippet: `当前共有 ${items.length} 条记录，其中已完成 ${doneCount} 条。`,
            metadata: {
              totalCount: items.length,
              doneCount,
              latestTitle: items[0]?.title ?? null,
            },
          };
        },
      })
    );

    // 2. Read Tool: list_items (auto-executed without user confirmation)
    activeDisposables.push(
      ctx.ai.registerTool<{ onlyOpen?: boolean }>({
        name: "list_items",
        description: "读取 Starter Plugin 中当前保存的本地清单条目。",
        parameters: {
          type: "object",
          properties: {
            onlyOpen: {
              type: "boolean",
              description: "为 true 时仅返回未完成条目，默认 false",
            },
          },
        },
        riskLevel: "read",
        async execute(args) {
          const items = await loadItems(ctx);
          const filtered = args.onlyOpen ? items.filter((i) => !i.done) : items;
          return {
            count: filtered.length,
            items: filtered,
          };
        },
      })
    );

    // 3. Write Tool: add_item (triggers host confirmation card via describeAction)
    activeDisposables.push(
      ctx.ai.registerTool<{ title: string; note?: string }>({
        name: "add_item",
        description: "向 Starter Plugin 写入一条新的本地清单记录。",
        parameters: {
          type: "object",
          required: ["title"],
          properties: {
            title: { type: "string", description: "条目标题" },
            note: { type: "string", description: "可选备注" },
          },
        },
        riskLevel: "write",
        describeAction(args) {
          const title = String(args.title || "未命名条目");
          const note = args.note ? String(args.note) : "无备注";
          return {
            title: `新增 ${STARTER_MANIFEST.name} 条目`,
            summary: `即将向 ${ctx.pluginId} 写入 1 条本地清单记录`,
            items: [
              {
                label: title,
                detail: note,
                value: "新增",
              },
            ],
          };
        },
        async execute(args) {
          const title = String(args.title ?? "").trim();
          if (!title) {
            return { success: false, error: "title 不能为空" };
          }
          const items = await loadItems(ctx);
          const newItem: StarterItem = {
            id: `item_${Date.now()}`,
            title,
            note: args.note ? String(args.note).trim() : undefined,
            done: false,
            createdAt: Date.now(),
          };
          const next = [newItem, ...items];
          await saveItems(ctx, next);
          ctx.events.emit("starter:updated", { items: next });
          ctx.ui.toast(`已写入「${title}」`, "success");
          return {
            success: true,
            item: newItem,
            totalCount: next.length,
          };
        },
      })
    );

    // 4. Command Palette action
    activeDisposables.push(
      ctx.ui.registerCommand("starter.quick-add", () => {
        ctx.ui.openView(ctx.pluginId, "starter.workspace");
        ctx.events.emit("starter:focus-input", {});
      })
    );
  },

  deactivate() {
    for (const d of activeDisposables) d.dispose();
    activeDisposables = [];
  },

  views: {
    "starter.workspace": StarterView,
  },
});

export default starterPlugin;
