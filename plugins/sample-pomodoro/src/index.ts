import {
  definePlugin,
  type Disposable,
  type HostContext,
  type PluginManifest,
} from "@uoffice/plugin-sdk";
import rawManifest from "../manifest.json";
import { PomodoroView, SESSIONS_KV_KEY, type FocusSessionRecord } from "./PomodoroView";
import "./style.css";

const manifest = rawManifest as unknown as PluginManifest;
let disposables: Disposable[] = [];

function startOfTodayMs(): number {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now.getTime();
}

export default definePlugin({
  manifest,
  activate(ctx: HostContext) {
    disposables = [];

    disposables.push(
      ctx.ui.registerCommand("pomodoro.toggle", () => {
        ctx.events.emit("pomodoro:toggle-request");
      })
    );

    disposables.push(
      ctx.ai.registerTool({
        name: "get_focus_stats",
        description: "查询番茄专注钟的今日与累计专注统计及最近记录",
        parameters: { type: "object", properties: {} },
        riskLevel: "read",
        async execute(_args, signal) {
          if (signal.aborted) return { cancelled: true };
          const list = (await ctx.storage.kv.get<FocusSessionRecord[]>(SESSIONS_KV_KEY)) ?? [];
          const todayStart = startOfTodayMs();
          const todayList = list.filter((s) => s.completedAt >= todayStart);
          return {
            todayCount: todayList.length,
            todayMinutes: todayList.reduce((acc, s) => acc + s.minutes, 0),
            totalCount: list.length,
            totalMinutes: list.reduce((acc, s) => acc + s.minutes, 0),
            recentSessions: list.slice(0, 10),
          };
        },
      })
    );

    disposables.push(
      ctx.ai.registerTool<{ label: string; minutes: number }>({
        name: "log_focus_session",
        description: "向番茄专注钟补录一条已完成的专注记录",
        parameters: {
          type: "object",
          required: ["label", "minutes"],
          properties: {
            label: { type: "string", description: "专注任务名称，如：撰写周报" },
            minutes: { type: "number", description: "专注时长（分钟，1-180）" },
          },
        },
        riskLevel: "write",
        describeAction(args) {
          const mins = Math.max(1, Math.min(180, Math.round(Number(args.minutes) || 25)));
          const label = String(args.label || "专注任务").trim();
          return {
            title: "补录番茄专注记录",
            summary: `记录 1 次「${label}」（${mins} 分钟）`,
            items: [
              { label: "任务名称", value: label },
              { label: "专注时长", value: `${mins} 分钟` },
            ],
          };
        },
        async execute(args, signal) {
          if (signal.aborted) return { success: false };
          const mins = Math.max(1, Math.min(180, Math.round(Number(args.minutes) || 25)));
          const label = String(args.label || "专注任务").trim();
          const prev = (await ctx.storage.kv.get<FocusSessionRecord[]>(SESSIONS_KV_KEY)) ?? [];
          const record: FocusSessionRecord = {
            id: `pomo-${Date.now()}`,
            label,
            minutes: mins,
            mode: "focus",
            completedAt: Date.now(),
          };
          const next = [record, ...prev].slice(0, 200);
          await ctx.storage.kv.set(SESSIONS_KV_KEY, next);
          ctx.events.emit("pomodoro:updated", next);
          ctx.events.emit("context:changed", { pluginId: ctx.pluginId });
          ctx.ui.toast(`已记录专注：${label} (${mins} 分钟)`, "success");
          return { success: true, record };
        },
      })
    );

    disposables.push(
      ctx.ai.registerContextProvider({
        id: "pomodoro-context",
        async getSummary() {
          const list = (await ctx.storage.kv.get<FocusSessionRecord[]>(SESSIONS_KV_KEY)) ?? [];
          const todayStart = startOfTodayMs();
          const todayList = list.filter((s) => s.completedAt >= todayStart);
          const todayMins = todayList.reduce((acc, s) => acc + s.minutes, 0);
          return {
            title: "番茄专注钟",
            entityType: "pomodoro",
            snippet: `今日已完成 ${todayList.length} 个番茄（共 ${todayMins} 分钟），累计 ${list.length} 次专注。`,
            metadata: {
              recordCount: list.length,
              todayCount: todayList.length,
              todayMinutes: todayMins,
            },
          };
        },
      })
    );
  },
  deactivate() {
    disposables.forEach((d) => {
      try {
        d.dispose();
      } catch {
        // Ignore cleanup errors
      }
    });
    disposables = [];
  },
  views: {
    "pomodoro.workspace": PomodoroView,
  },
});
