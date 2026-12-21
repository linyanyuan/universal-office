const T = globalThis.__UOFFICE_SHARED__;
if (!T)
  throw new Error("[Universal Office Plugin] Host bridge globalThis.__UOFFICE_SHARED__ is unavailable.");
const V = T.pluginSdk, x = V.definePlugin ?? ((e) => e), K = "../../packages/plugin-sdk/manifest.schema.json", q = 1, z = "com.uoffice.pomodoro", B = "番茄专注钟", J = "1.0.0", Y = "0.1.0", G = "简洁无打扰的本地番茄专注计时器，支持自定义专注标签、今日与累计统计，并向 Pi Agent 注册专注复盘工具与技能。", Q = "效率工具", W = { name: "Universal Office", url: "https://github.com/linyanyuan/universal-office-registry" }, X = ["windows", "macos", "android"], Z = { module: "ui/index.js", style: "ui/style.css" }, ee = { views: [{ id: "pomodoro.workspace", title: "番茄专注钟", icon: "assets/icon.svg", location: "sidebar", mobileTab: !0 }], commands: [{ id: "pomodoro.toggle", title: "开始 / 暂停番茄专注钟" }], skills: [{ id: "pomodoro-coach", path: "skills/pomodoro-coach/SKILL.md", name: "番茄专注复盘助手", description: "查询用户今日与历史番茄专注统计，或在用户口述完成一段专注后补录专注记录。" }] }, te = ["storage:self", "ai:register-tools", "ai:register-skills", "ai:read-active-context"], oe = {
  $schema: K,
  schemaVersion: q,
  id: z,
  name: B,
  version: J,
  minHostVersion: Y,
  description: G,
  category: Q,
  author: W,
  platforms: X,
  entry: Z,
  contributes: ee,
  permissions: te
}, R = globalThis.__UOFFICE_SHARED__;
if (!R)
  throw new Error("[Universal Office Plugin] Host bridge globalThis.__UOFFICE_SHARED__ is unavailable.");
const y = R.jsxRuntime;
y.Fragment;
const o = y.jsx, i = y.jsxs;
y.jsxDEV ?? y.jsx;
const F = globalThis.__UOFFICE_SHARED__;
if (!F)
  throw new Error("[Universal Office Plugin] Host bridge globalThis.__UOFFICE_SHARED__ is unavailable.");
const se = F.react, {
  Children: ue,
  Component: me,
  Fragment: de,
  Profiler: pe,
  PureComponent: he,
  StrictMode: ge,
  Suspense: fe,
  cloneElement: be,
  createContext: ve,
  createElement: ye,
  createRef: Se,
  forwardRef: _e,
  isValidElement: Ne,
  lazy: we,
  memo: ke,
  startTransition: Ce,
  useCallback: ne,
  useContext: Me,
  useDebugValue: Ee,
  useDeferredValue: $e,
  useEffect: D,
  useId: Ie,
  useImperativeHandle: De,
  useInsertionEffect: Ae,
  useLayoutEffect: Te,
  useMemo: ae,
  useReducer: Re,
  useRef: Fe,
  useState: v,
  useSyncExternalStore: He,
  useTransition: Oe,
  version: Pe
} = se, f = "pomodoro.sessions.v1", w = {
  focus: { label: "专注 25m", minutes: 25 },
  short: { label: "短休 5m", minutes: 5 },
  long: { label: "长休 15m", minutes: 15 }
};
function ie(e) {
  const n = Math.max(0, e), r = String(Math.floor(n / 60)).padStart(2, "0"), a = String(n % 60).padStart(2, "0");
  return `${r}:${a}`;
}
function re(e) {
  const n = new Date(e), r = String(n.getMonth() + 1).padStart(2, "0"), a = String(n.getDate()).padStart(2, "0"), u = String(n.getHours()).padStart(2, "0"), m = String(n.getMinutes()).padStart(2, "0");
  return `${r}-${a} ${u}:${m}`;
}
function le({ ctx: e, layoutMode: n }) {
  const [r, a] = v("focus"), [u, m] = v("深度专注"), [s, h] = v(w.focus.minutes * 60), [k, S] = v(w.focus.minutes * 60), [_, b] = v(!1), [p, N] = v([]);
  D(() => {
    let t = !0;
    e.storage.kv.get(f).then((l) => {
      t && Array.isArray(l) && N(l);
    });
    const c = e.events.on("pomodoro:updated", (l) => {
      Array.isArray(l) && N(l);
    }), d = e.events.on("pomodoro:toggle-request", () => {
      b((l) => !l);
    });
    return () => {
      t = !1, c.dispose(), d.dispose();
    };
  }, [e]);
  const C = ne(
    async (t, c) => {
      if (c !== "focus") {
        e.ui.toast("休息结束，准备开始下一轮专注！", "info");
        return;
      }
      const d = {
        id: `pomo-${Date.now()}`,
        label: u.trim() || "深度专注",
        minutes: Math.max(1, Math.round(t)),
        mode: c,
        completedAt: Date.now()
      }, l = [d, ...p].slice(0, 200);
      N(l), await e.storage.kv.set(f, l), e.events.emit("context:changed", { pluginId: e.pluginId }), e.ui.toast(`完成 1 个番茄：${d.label} (${d.minutes} 分钟)`, "success");
    },
    [e, p, u]
  );
  D(() => {
    if (!_) return;
    const t = window.setInterval(() => {
      S((c) => c <= 1 ? (window.clearInterval(t), b(!1), C(s / 60, r), s) : c - 1);
    }, 1e3);
    return () => window.clearInterval(t);
  }, [_, s, r, C]);
  const H = (t) => {
    b(!1), a(t);
    const c = w[t].minutes * 60;
    h(c), S(c);
  }, O = () => {
    b(!1), S(s);
  }, P = async () => {
    b(!1);
    const t = Math.max(1, Math.round((s - k) / 60) || s / 60);
    await C(t, r), S(s);
  }, j = async (t) => {
    const c = p.filter((d) => d.id !== t);
    N(c), await e.storage.kv.set(f, c), e.events.emit("context:changed", { pluginId: e.pluginId });
  }, M = ae(() => {
    const t = /* @__PURE__ */ new Date();
    t.setHours(0, 0, 0, 0);
    const c = t.getTime(), d = p.filter((l) => l.completedAt >= c);
    return {
      todayCount: d.length,
      todayMinutes: d.reduce((l, $) => l + $.minutes, 0),
      totalMinutes: p.reduce((l, $) => l + $.minutes, 0)
    };
  }, [p]), U = s > 0 ? (s - k) / s : 0, E = 84, I = 2 * Math.PI * E, L = I * (1 - U);
  return /* @__PURE__ */ o("div", { className: `uo-pomo-root ${n === "mobile" ? "is-mobile" : ""}`, children: /* @__PURE__ */ i("div", { className: "uo-pomo-shell", children: [
    /* @__PURE__ */ i("header", { className: "uo-pomo-header", children: [
      /* @__PURE__ */ i("div", { children: [
        /* @__PURE__ */ o("h1", { children: "番茄专注钟" }),
        /* @__PURE__ */ o("p", { children: "离线极简计时 · 支持 AI 副驾复盘与补录" })
      ] }),
      /* @__PURE__ */ o("div", { className: "uo-pomo-modes", children: ["focus", "short", "long"].map((t) => /* @__PURE__ */ o(
        "button",
        {
          type: "button",
          className: `uo-pomo-mode-btn ${r === t ? "is-active" : ""}`,
          onClick: () => H(t),
          children: w[t].label
        },
        t
      )) })
    ] }),
    /* @__PURE__ */ i("section", { className: "uo-pomo-stage", children: [
      /* @__PURE__ */ i("div", { className: "uo-pomo-ring-wrap", children: [
        /* @__PURE__ */ i("svg", { className: "uo-pomo-ring", viewBox: "0 0 200 200", children: [
          /* @__PURE__ */ o("circle", { className: "uo-pomo-track", cx: "100", cy: "100", r: E }),
          /* @__PURE__ */ o(
            "circle",
            {
              className: "uo-pomo-progress",
              cx: "100",
              cy: "100",
              r: E,
              strokeDasharray: I,
              strokeDashoffset: L
            }
          )
        ] }),
        /* @__PURE__ */ i("div", { className: "uo-pomo-clock", children: [
          /* @__PURE__ */ o("span", { className: "uo-pomo-time", children: ie(k) }),
          /* @__PURE__ */ o("span", { className: "uo-pomo-state", children: _ ? "专注进行中" : r === "focus" ? "准备就绪" : "休息时间" })
        ] })
      ] }),
      /* @__PURE__ */ o(
        "input",
        {
          type: "text",
          value: u,
          onChange: (t) => m(t.target.value),
          placeholder: "本次专注要做什么？",
          className: "uo-pomo-task-input"
        }
      ),
      /* @__PURE__ */ i("div", { className: "uo-pomo-actions", children: [
        /* @__PURE__ */ o(
          "button",
          {
            type: "button",
            className: "uo-pomo-btn is-primary",
            onClick: () => b((t) => !t),
            children: _ ? "暂停" : "开始专注"
          }
        ),
        /* @__PURE__ */ o("button", { type: "button", className: "uo-pomo-btn", onClick: O, children: "重置" }),
        r === "focus" && /* @__PURE__ */ o(
          "button",
          {
            type: "button",
            className: "uo-pomo-btn",
            onClick: () => void P(),
            children: "完成并记录"
          }
        )
      ] })
    ] }),
    /* @__PURE__ */ i("section", { className: "uo-pomo-stats", children: [
      /* @__PURE__ */ i("div", { className: "uo-pomo-stat", children: [
        /* @__PURE__ */ o("span", { className: "uo-pomo-stat-label", children: "今日番茄" }),
        /* @__PURE__ */ o("strong", { className: "uo-pomo-stat-val", children: M.todayCount })
      ] }),
      /* @__PURE__ */ i("div", { className: "uo-pomo-stat", children: [
        /* @__PURE__ */ o("span", { className: "uo-pomo-stat-label", children: "今日专注" }),
        /* @__PURE__ */ i("strong", { className: "uo-pomo-stat-val", children: [
          M.todayMinutes,
          " min"
        ] })
      ] }),
      /* @__PURE__ */ i("div", { className: "uo-pomo-stat", children: [
        /* @__PURE__ */ o("span", { className: "uo-pomo-stat-label", children: "累计时长" }),
        /* @__PURE__ */ i("strong", { className: "uo-pomo-stat-val", children: [
          M.totalMinutes,
          " min"
        ] })
      ] })
    ] }),
    /* @__PURE__ */ i("section", { className: "uo-pomo-history", children: [
      /* @__PURE__ */ i("div", { className: "uo-pomo-history-head", children: [
        /* @__PURE__ */ i("h2", { children: [
          "最近专注记录 (",
          p.length,
          ")"
        ] }),
        /* @__PURE__ */ o(
          "button",
          {
            type: "button",
            className: "uo-pomo-ai-btn",
            onClick: () => e.ui.openAiSidebar("请结合我的番茄专注钟数据，帮我复盘今日的专注情况并给出改进建议。"),
            children: "让 AI 复盘"
          }
        )
      ] }),
      p.length === 0 ? /* @__PURE__ */ o("div", { className: "uo-pomo-empty", children: "完成一次专注后，记录会自动保存在本地。" }) : /* @__PURE__ */ o("ul", { className: "uo-pomo-list", children: p.slice(0, 15).map((t) => /* @__PURE__ */ i("li", { className: "uo-pomo-item", children: [
        /* @__PURE__ */ i("div", { className: "uo-pomo-item-main", children: [
          /* @__PURE__ */ o("span", { className: "uo-pomo-item-title", children: t.label }),
          /* @__PURE__ */ i("span", { className: "uo-pomo-item-meta", children: [
            t.minutes,
            " 分钟 · ",
            re(t.completedAt)
          ] })
        ] }),
        /* @__PURE__ */ o(
          "button",
          {
            type: "button",
            className: "uo-pomo-del",
            onClick: () => void j(t.id),
            children: "删除"
          }
        )
      ] }, t.id)) })
    ] })
  ] }) });
}
const ce = oe;
let g = [];
function A() {
  const e = /* @__PURE__ */ new Date();
  return e.setHours(0, 0, 0, 0), e.getTime();
}
const je = x({
  manifest: ce,
  activate(e) {
    g = [], g.push(
      e.ui.registerCommand("pomodoro.toggle", () => {
        e.events.emit("pomodoro:toggle-request");
      })
    ), g.push(
      e.ai.registerTool({
        name: "get_focus_stats",
        description: "查询番茄专注钟的今日与累计专注统计及最近记录",
        parameters: { type: "object", properties: {} },
        riskLevel: "read",
        async execute(n, r) {
          if (r.aborted) return { cancelled: !0 };
          const a = await e.storage.kv.get(f) ?? [], u = A(), m = a.filter((s) => s.completedAt >= u);
          return {
            todayCount: m.length,
            todayMinutes: m.reduce((s, h) => s + h.minutes, 0),
            totalCount: a.length,
            totalMinutes: a.reduce((s, h) => s + h.minutes, 0),
            recentSessions: a.slice(0, 10)
          };
        }
      })
    ), g.push(
      e.ai.registerTool({
        name: "log_focus_session",
        description: "向番茄专注钟补录一条已完成的专注记录",
        parameters: {
          type: "object",
          required: ["label", "minutes"],
          properties: {
            label: { type: "string", description: "专注任务名称，如：撰写周报" },
            minutes: { type: "number", description: "专注时长（分钟，1-180）" }
          }
        },
        riskLevel: "write",
        describeAction(n) {
          const r = Math.max(1, Math.min(180, Math.round(Number(n.minutes) || 25))), a = String(n.label || "专注任务").trim();
          return {
            title: "补录番茄专注记录",
            summary: `记录 1 次「${a}」（${r} 分钟）`,
            items: [
              { label: "任务名称", value: a },
              { label: "专注时长", value: `${r} 分钟` }
            ]
          };
        },
        async execute(n, r) {
          if (r.aborted) return { success: !1 };
          const a = Math.max(1, Math.min(180, Math.round(Number(n.minutes) || 25))), u = String(n.label || "专注任务").trim(), m = await e.storage.kv.get(f) ?? [], s = {
            id: `pomo-${Date.now()}`,
            label: u,
            minutes: a,
            mode: "focus",
            completedAt: Date.now()
          }, h = [s, ...m].slice(0, 200);
          return await e.storage.kv.set(f, h), e.events.emit("pomodoro:updated", h), e.events.emit("context:changed", { pluginId: e.pluginId }), e.ui.toast(`已记录专注：${u} (${a} 分钟)`, "success"), { success: !0, record: s };
        }
      })
    ), g.push(
      e.ai.registerContextProvider({
        id: "pomodoro-context",
        async getSummary() {
          const n = await e.storage.kv.get(f) ?? [], r = A(), a = n.filter((m) => m.completedAt >= r), u = a.reduce((m, s) => m + s.minutes, 0);
          return {
            title: "番茄专注钟",
            entityType: "pomodoro",
            snippet: `今日已完成 ${a.length} 个番茄（共 ${u} 分钟），累计 ${n.length} 次专注。`,
            metadata: {
              recordCount: n.length,
              todayCount: a.length,
              todayMinutes: u
            }
          };
        }
      })
    );
  },
  deactivate() {
    g.forEach((e) => {
      try {
        e.dispose();
      } catch {
      }
    }), g = [];
  },
  views: {
    "pomodoro.workspace": le
  }
});
export {
  je as default
};
