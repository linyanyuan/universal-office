import { useEffect, useRef, useState } from "react";
import type { PluginViewProps, ThemeMode } from "@uoffice/plugin-sdk";

export const STARTER_KV_KEY = "starter:items";

export interface StarterItem {
  id: string;
  title: string;
  note?: string;
  done: boolean;
  createdAt: number;
}

export function StarterView({ ctx, layoutMode }: PluginViewProps) {
  const [items, setItems] = useState<StarterItem[]>([]);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [theme, setTheme] = useState<ThemeMode>(() => ctx.ui.getTheme());
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let mounted = true;
    void ctx.storage.kv.get<StarterItem[]>(STARTER_KV_KEY).then((stored) => {
      if (mounted && Array.isArray(stored)) {
        setItems(stored);
      }
    });

    const themeDisp = ctx.ui.onThemeChange((nextTheme) => setTheme(nextTheme));
    const updateDisp = ctx.events.on("starter:updated", (payload) => {
      const next = (payload as { items?: StarterItem[] } | null)?.items;
      if (Array.isArray(next)) {
        setItems(next);
      }
    });
    const focusDisp = ctx.events.on("starter:focus-input", () => {
      inputRef.current?.focus();
    });

    return () => {
      mounted = false;
      themeDisp.dispose();
      updateDisp.dispose();
      focusDisp.dispose();
    };
  }, [ctx]);

  async function persist(next: StarterItem[]) {
    setItems(next);
    await ctx.storage.kv.set(STARTER_KV_KEY, next);
    await ctx.storage.search.upsertDocument({
      docId: `${ctx.pluginId}:items`,
      title: "Starter Plugin",
      content: next.map((item) => `${item.title} ${item.note ?? ""}`).join("\n"),
      tags: ["starter"],
      updatedAt: Date.now(),
    });
    ctx.events.emit("context:changed", { pluginId: ctx.pluginId });
  }

  async function handleAdd() {
    const trimmed = title.trim();
    if (!trimmed) {
      ctx.ui.toast("请输入条目标题", "warning");
      return;
    }
    const nextItem: StarterItem = {
      id: `item_${Date.now()}`,
      title: trimmed,
      note: note.trim() || undefined,
      done: false,
      createdAt: Date.now(),
    };
    await persist([nextItem, ...items]);
    setTitle("");
    setNote("");
    ctx.ui.toast(`已添加「${trimmed}」`, "success");
  }

  async function handleToggle(id: string) {
    const next = items.map((item) =>
      item.id === id ? { ...item, done: !item.done } : item
    );
    await persist(next);
  }

  async function handleDelete(item: StarterItem) {
    const confirmed = await ctx.ui.confirm({
      title: "删除条目",
      description: `确认永久删除「${item.title}」？`,
      destructive: true,
    });
    if (!confirmed) return;
    await persist(items.filter((i) => i.id !== item.id));
    ctx.ui.toast("已删除条目", "info");
  }

  const isMobile = layoutMode === "mobile";

  return (
    <div
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        minWidth: 0,
        minHeight: 0,
        boxSizing: "border-box",
        overflowX: "hidden",
        overflowY: "auto",
        background: "var(--uo-bg-app)",
        color: "var(--uo-text-primary)",
        padding: isMobile
          ? "16px 16px max(24px, env(safe-area-inset-bottom, 0px))"
          : "24px 32px",
        fontFamily: "var(--uo-font-ui, var(--uo-font-sans))",
      }}
    >
      <div style={{ maxWidth: 760, width: "100%", minWidth: 0, margin: "0 auto", display: "grid", gap: 16 }}>
        <header
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            paddingBottom: 12,
            borderBottom: "1px solid var(--uo-border)",
          }}
        >
          <div style={{ minWidth: 0, flex: "1 1 200px" }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>Starter Plugin</h1>
            <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--uo-text-secondary)", wordBreak: "break-word" }}>
              插件 ID: <code>{ctx.pluginId}</code> · 主题: {theme} · 平台: {ctx.platform}
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              ctx.ui.openAiSidebar("请总结 Starter Plugin 中的所有条目，并帮我补充一条周报待办。")
            }
            style={{
              border: "1px solid var(--uo-border)",
              background: "var(--uo-bg-surface)",
              color: "var(--uo-accent)",
              minHeight: isMobile ? 40 : 32,
              padding: "6px 14px",
              borderRadius: 8,
              fontSize: 13,
              whiteSpace: "nowrap",
              cursor: "pointer",
            }}
          >
            唤起 AI 协同
          </button>
        </header>

        <section
          style={{
            background: "var(--uo-bg-surface)",
            border: "1px solid var(--uo-border)",
            borderRadius: 10,
            padding: 16,
            display: "grid",
            gap: 10,
          }}
        >
          <input
            ref={inputRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleAdd();
            }}
            placeholder="输入新条目标题，按 Enter 保存..."
            style={{
              width: "100%",
              minWidth: 0,
              boxSizing: "border-box",
              minHeight: isMobile ? 42 : 36,
              padding: "8px 12px",
              borderRadius: 8,
              border: "1px solid var(--uo-border)",
              background: "var(--uo-bg-subtle)",
              color: "var(--uo-text-primary)",
              fontSize: 14,
            }}
          />
          <div style={{ display: "flex", gap: 8, minWidth: 0 }}>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="可选备注..."
              style={{
                flex: 1,
                minWidth: 0,
                minHeight: isMobile ? 42 : 36,
                padding: "8px 12px",
                borderRadius: 8,
                border: "1px solid var(--uo-border)",
                background: "var(--uo-bg-subtle)",
                color: "var(--uo-text-primary)",
                fontSize: isMobile ? 14 : 13,
              }}
            />
            <button
              type="button"
              onClick={() => void handleAdd()}
              style={{
                border: "none",
                background: "var(--uo-accent)",
                color: "#FFFFFF",
                minHeight: isMobile ? 42 : 36,
                padding: "8px 16px",
                borderRadius: 8,
                fontSize: isMobile ? 14 : 13,
                fontWeight: 500,
                whiteSpace: "nowrap",
                flexShrink: 0,
                cursor: "pointer",
              }}
            >
              添加
            </button>
          </div>
        </section>

        <section style={{ display: "grid", gap: 8 }}>
          {items.length === 0 ? (
            <div
              style={{
                padding: 32,
                textAlign: "center",
                borderRadius: 10,
                border: "1px dashed var(--uo-border)",
                color: "var(--uo-text-muted)",
                fontSize: 13,
              }}
            >
              暂无本地记录。试试在上方新增，或让右侧 AI 助手调用 <code>add_item</code> 写入。
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "12px 14px",
                  borderRadius: 10,
                  background: "var(--uo-bg-surface)",
                  border: "1px solid var(--uo-border)",
                  userSelect: "text",
                }}
              >
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    cursor: "pointer",
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={() => void handleToggle(item.id)}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 14,
                        fontWeight: 500,
                        wordBreak: "break-word",
                        textDecoration: item.done ? "line-through" : "none",
                        color: item.done ? "var(--uo-text-muted)" : "var(--uo-text-primary)",
                      }}
                    >
                      {item.title}
                    </div>
                    {item.note && (
                      <div style={{ fontSize: 12, color: "var(--uo-text-secondary)", wordBreak: "break-word" }}>
                        {item.note}
                      </div>
                    )}
                  </div>
                </label>
                <button
                  type="button"
                  onClick={() => void handleDelete(item)}
                  style={{
                    border: "1px solid var(--uo-border)",
                    background: "transparent",
                    color: "var(--uo-error)",
                    minHeight: isMobile ? 36 : 28,
                    padding: "4px 10px",
                    borderRadius: 6,
                    fontSize: 12,
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                    cursor: "pointer",
                  }}
                >
                  删除
                </button>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
