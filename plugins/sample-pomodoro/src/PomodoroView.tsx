import { useCallback, useEffect, useMemo, useState } from "react";
import type { PluginViewProps } from "@uoffice/plugin-sdk";

export const SESSIONS_KV_KEY = "pomodoro.sessions.v1";

export type TimerMode = "focus" | "short" | "long";

export interface FocusSessionRecord {
  id: string;
  label: string;
  minutes: number;
  mode: TimerMode;
  completedAt: number;
}

const MODE_PRESETS: Record<TimerMode, { label: string; minutes: number }> = {
  focus: { label: "专注 25m", minutes: 25 },
  short: { label: "短休 5m", minutes: 5 },
  long: { label: "长休 15m", minutes: 15 },
};

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const mm = String(Math.floor(safe / 60)).padStart(2, "0");
  const ss = String(safe % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function formatTimeShort(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function PomodoroView({ ctx, layoutMode }: PluginViewProps) {
  const [mode, setMode] = useState<TimerMode>("focus");
  const [taskLabel, setTaskLabel] = useState("深度专注");
  const [totalSeconds, setTotalSeconds] = useState(MODE_PRESETS.focus.minutes * 60);
  const [remainingSeconds, setRemainingSeconds] = useState(MODE_PRESETS.focus.minutes * 60);
  const [running, setRunning] = useState(false);
  const [sessions, setSessions] = useState<FocusSessionRecord[]>([]);

  useEffect(() => {
    let mounted = true;
    void ctx.storage.kv.get<FocusSessionRecord[]>(SESSIONS_KV_KEY).then((saved) => {
      if (mounted && Array.isArray(saved)) setSessions(saved);
    });
    const subUpdate = ctx.events.on("pomodoro:updated", (payload) => {
      if (Array.isArray(payload)) {
        setSessions(payload as FocusSessionRecord[]);
      }
    });
    const subToggle = ctx.events.on("pomodoro:toggle-request", () => {
      setRunning((prev) => !prev);
    });
    return () => {
      mounted = false;
      subUpdate.dispose();
      subToggle.dispose();
    };
  }, [ctx]);

  const recordCompletedSession = useCallback(
    async (minutesCompleted: number, currentMode: TimerMode) => {
      if (currentMode !== "focus") {
        ctx.ui.toast("休息结束，准备开始下一轮专注！", "info");
        return;
      }
      const record: FocusSessionRecord = {
        id: `pomo-${Date.now()}`,
        label: taskLabel.trim() || "深度专注",
        minutes: Math.max(1, Math.round(minutesCompleted)),
        mode: currentMode,
        completedAt: Date.now(),
      };
      const next = [record, ...sessions].slice(0, 200);
      setSessions(next);
      await ctx.storage.kv.set(SESSIONS_KV_KEY, next);
      ctx.events.emit("context:changed", { pluginId: ctx.pluginId });
      ctx.ui.toast(`完成 1 个番茄：${record.label} (${record.minutes} 分钟)`, "success");
    },
    [ctx, sessions, taskLabel]
  );

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          setRunning(false);
          void recordCompletedSession(totalSeconds / 60, mode);
          return totalSeconds;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, totalSeconds, mode, recordCompletedSession]);

  const switchMode = (nextMode: TimerMode) => {
    setRunning(false);
    setMode(nextMode);
    const secs = MODE_PRESETS[nextMode].minutes * 60;
    setTotalSeconds(secs);
    setRemainingSeconds(secs);
  };

  const handleReset = () => {
    setRunning(false);
    setRemainingSeconds(totalSeconds);
  };

  const handleCompleteNow = async () => {
    setRunning(false);
    const elapsedMins = Math.max(1, Math.round((totalSeconds - remainingSeconds) / 60) || totalSeconds / 60);
    await recordCompletedSession(elapsedMins, mode);
    setRemainingSeconds(totalSeconds);
  };

  const handleDeleteSession = async (id: string) => {
    const next = sessions.filter((s) => s.id !== id);
    setSessions(next);
    await ctx.storage.kv.set(SESSIONS_KV_KEY, next);
    ctx.events.emit("context:changed", { pluginId: ctx.pluginId });
  };

  const todayStats = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const startMs = start.getTime();
    const today = sessions.filter((s) => s.completedAt >= startMs);
    return {
      todayCount: today.length,
      todayMinutes: today.reduce((sum, s) => sum + s.minutes, 0),
      totalMinutes: sessions.reduce((sum, s) => sum + s.minutes, 0),
    };
  }, [sessions]);

  const progress = totalSeconds > 0 ? (totalSeconds - remainingSeconds) / totalSeconds : 0;
  const radius = 84;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  return (
    <div className={`uo-pomo-root ${layoutMode === "mobile" ? "is-mobile" : ""}`}>
      <div className="uo-pomo-shell">
        <header className="uo-pomo-header">
          <div className="uo-pomo-header-copy">
            <h1>番茄专注钟</h1>
            <p>离线极简计时 · 支持 AI 副驾复盘与补录</p>
          </div>
          <div className="uo-pomo-modes">
            {(["focus", "short", "long"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`uo-pomo-mode-btn ${mode === m ? "is-active" : ""}`}
                onClick={() => switchMode(m)}
              >
                {MODE_PRESETS[m].label}
              </button>
            ))}
          </div>
        </header>

        <section className="uo-pomo-stage">
          <div className="uo-pomo-ring-wrap">
            <svg className="uo-pomo-ring" viewBox="0 0 200 200">
              <circle className="uo-pomo-track" cx="100" cy="100" r={radius} />
              <circle
                className="uo-pomo-progress"
                cx="100"
                cy="100"
                r={radius}
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <div className="uo-pomo-clock">
              <span className="uo-pomo-time">{formatClock(remainingSeconds)}</span>
              <span className="uo-pomo-state">
                {running ? "专注进行中" : mode === "focus" ? "准备就绪" : "休息时间"}
              </span>
            </div>
          </div>

          <input
            type="text"
            value={taskLabel}
            onChange={(e) => setTaskLabel(e.target.value)}
            placeholder="本次专注要做什么？"
            className="uo-pomo-task-input"
          />

          <div className="uo-pomo-actions">
            <button
              type="button"
              className="uo-pomo-btn is-primary"
              onClick={() => setRunning((v) => !v)}
            >
              {running ? "暂停" : "开始专注"}
            </button>
            <button type="button" className="uo-pomo-btn" onClick={handleReset}>
              重置
            </button>
            {mode === "focus" && (
              <button
                type="button"
                className="uo-pomo-btn"
                onClick={() => void handleCompleteNow()}
              >
                完成并记录
              </button>
            )}
          </div>
        </section>

        <section className="uo-pomo-stats">
          <div className="uo-pomo-stat">
            <span className="uo-pomo-stat-label">今日番茄</span>
            <strong className="uo-pomo-stat-val">{todayStats.todayCount}</strong>
          </div>
          <div className="uo-pomo-stat">
            <span className="uo-pomo-stat-label">今日专注</span>
            <strong className="uo-pomo-stat-val">{todayStats.todayMinutes} min</strong>
          </div>
          <div className="uo-pomo-stat">
            <span className="uo-pomo-stat-label">累计时长</span>
            <strong className="uo-pomo-stat-val">{todayStats.totalMinutes} min</strong>
          </div>
        </section>

        <section className="uo-pomo-history">
          <div className="uo-pomo-history-head">
            <h2>最近专注记录 ({sessions.length})</h2>
            <button
              type="button"
              className="uo-pomo-ai-btn"
              onClick={() =>
                ctx.ui.openAiSidebar("请结合我的番茄专注钟数据，帮我复盘今日的专注情况并给出改进建议。")
              }
            >
              让 AI 复盘
            </button>
          </div>
          {sessions.length === 0 ? (
            <div className="uo-pomo-empty">完成一次专注后，记录会自动保存在本地。</div>
          ) : (
            <ul className="uo-pomo-list">
              {sessions.slice(0, 15).map((item) => (
                <li key={item.id} className="uo-pomo-item">
                  <div className="uo-pomo-item-main">
                    <span className="uo-pomo-item-title">{item.label}</span>
                    <span className="uo-pomo-item-meta">
                      {item.minutes} 分钟 · {formatTimeShort(item.completedAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="uo-pomo-del"
                    onClick={() => void handleDeleteSession(item.id)}
                  >
                    删除
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
