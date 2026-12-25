import { create } from "zustand";
import type { ActiveContextSummary } from "@uoffice/plugin-sdk";
import { tauriBridge, type AiMessageRecord, type AiSessionRecord } from "@/services/tauriBridge";

export type AiContextMode = "current" | "rag" | "free";

function deriveContextMode(attach: boolean, vault: boolean): AiContextMode {
  if (vault) return "rag";
  return attach ? "current" : "free";
}

export interface ActivatedSkillBadge {
  skillId: string;
  pluginId: string;
  name: string;
  content?: string;
}

export interface ToolExecutionStep {
  id: string;
  toolName: string;
  displayName: string;
  status: "running" | "success" | "error" | "blocked";
  durationMs?: number;
  summary?: string;
}

export interface WriteConfirmationItem {
  label: string;
  detail?: string;
  value?: string;
}

export interface WriteConfirmationCard {
  id: string;
  toolName: string;
  pluginId: string;
  pluginName: string;
  title: string;
  summary: string;
  items: WriteConfirmationItem[];
  args: Record<string, unknown>;
  status: "pending" | "executing" | "confirmed" | "rejected" | "error";
  errorMessage?: string;
  targetPluginId?: string;
  isShowcase?: boolean;
}

export type AttachedContextKind =
  | "plugin"
  | "doc"
  | "folder"
  | "skill"
  | "local_file"
  | "local_folder";

export interface AttachedContextRef {
  id: string;
  kind: AttachedContextKind;
  label: string;
  pluginId: string;
  docId?: string;
  folderId?: string;
  skillId?: string;
  path?: string;
  sizeLabel?: string;
  fileCount?: number;
  snippet?: string;
  content?: string;
  truncated?: boolean;
}

export interface MessageUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  latencyMs?: number;
}

export interface AiChatSettings {
  temperature: number;
  maxTokens: number;
  historyTurns: number;
  enableThinking: boolean;
  systemPresetId: string;
  customSystemPrompt: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  skills?: ActivatedSkillBadge[];
  toolSteps?: ToolExecutionStep[];
  confirmationCard?: WriteConfirmationCard;
  usage?: MessageUsage;
  errorMessage?: string;
  timestamp: number;
  isStreaming?: boolean;
  modelLabel?: string;
}

export interface AiSession {
  id: string;
  title: string;
  providerId?: string | null;
  modelId?: string | null;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

const CHAT_SETTINGS_LS_KEY = "uoffice:ai_chat_settings_v1";
const SELECTED_MODEL_LS_KEY = "uoffice:selected_model_v1";

const DEFAULT_CHAT_SETTINGS: AiChatSettings = {
  temperature: 0.2,
  maxTokens: 4096,
  historyTurns: 12,
  enableThinking: true,
  systemPresetId: "default",
  customSystemPrompt: "",
};

function loadInitialChatSettings(): AiChatSettings {
  if (typeof window === "undefined") return { ...DEFAULT_CHAT_SETTINGS };
  try {
    const raw = window.localStorage.getItem(CHAT_SETTINGS_LS_KEY);
    if (!raw) return { ...DEFAULT_CHAT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AiChatSettings>;
    return {
      temperature:
        typeof parsed.temperature === "number" && Number.isFinite(parsed.temperature)
          ? Math.max(0, Math.min(2, parsed.temperature))
          : DEFAULT_CHAT_SETTINGS.temperature,
      maxTokens:
        typeof parsed.maxTokens === "number" && Number.isFinite(parsed.maxTokens)
          ? Math.max(256, Math.min(32768, Math.round(parsed.maxTokens)))
          : DEFAULT_CHAT_SETTINGS.maxTokens,
      historyTurns:
        typeof parsed.historyTurns === "number" && Number.isFinite(parsed.historyTurns)
          ? Math.max(0, Math.min(50, Math.round(parsed.historyTurns)))
          : DEFAULT_CHAT_SETTINGS.historyTurns,
      enableThinking:
        typeof parsed.enableThinking === "boolean"
          ? parsed.enableThinking
          : DEFAULT_CHAT_SETTINGS.enableThinking,
      systemPresetId:
        typeof parsed.systemPresetId === "string" && parsed.systemPresetId.trim()
          ? parsed.systemPresetId
          : DEFAULT_CHAT_SETTINGS.systemPresetId,
      customSystemPrompt:
        typeof parsed.customSystemPrompt === "string" ? parsed.customSystemPrompt : "",
    };
  } catch {
    return { ...DEFAULT_CHAT_SETTINGS };
  }
}

function loadInitialSelectedModel(): string {
  if (typeof window === "undefined") return "";
  try {
    const saved = window.localStorage.getItem(SELECTED_MODEL_LS_KEY);
    if (saved && saved.includes("::")) return saved;
  } catch {
    // Ignore
  }
  return "";
}

function createEmptySession(): AiSession {
  const now = Date.now();
  return {
    id: `session-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: "新对话",
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

function parsePersistedMessage(rec: AiMessageRecord): ChatMessage | null {
  try {
    const parsed = JSON.parse(rec.payloadJson) as Partial<ChatMessage>;
    const role = parsed.role === "user" || rec.role === "user" ? "user" : "assistant";
    return {
      id: parsed.id || rec.id,
      role,
      content: typeof parsed.content === "string" ? parsed.content : "",
      thinking: typeof parsed.thinking === "string" ? parsed.thinking : undefined,
      skills: Array.isArray(parsed.skills) ? parsed.skills : undefined,
      toolSteps: Array.isArray(parsed.toolSteps) ? parsed.toolSteps : undefined,
      confirmationCard: parsed.confirmationCard,
      usage: parsed.usage,
      errorMessage: typeof parsed.errorMessage === "string" ? parsed.errorMessage : undefined,
      timestamp: typeof parsed.timestamp === "number" ? parsed.timestamp : rec.createdAt,
      isStreaming: false,
      modelLabel: typeof parsed.modelLabel === "string" ? parsed.modelLabel : undefined,
    };
  } catch {
    return {
      id: rec.id,
      role: rec.role === "user" ? "user" : "assistant",
      content: rec.payloadJson,
      timestamp: rec.createdAt,
      isStreaming: false,
    };
  }
}

function toSessionRecord(sess: AiSession): AiSessionRecord {
  return {
    id: sess.id,
    title: sess.title,
    providerId: sess.providerId ?? null,
    modelId: sess.modelId ?? null,
    createdAt: sess.createdAt,
    updatedAt: sess.updatedAt,
  };
}

function toMessageRecord(sessionId: string, msg: ChatMessage): AiMessageRecord {
  const serializable: ChatMessage = {
    ...msg,
    isStreaming: false,
  };
  return {
    id: msg.id,
    sessionId,
    role: msg.role,
    payloadJson: JSON.stringify(serializable),
    createdAt: msg.timestamp,
  };
}

// Non-reactive resolver registry for pending write-action promises
const confirmationResolvers = new Map<
  string,
  { resolve: (approved: boolean) => void }
>();

export function registerConfirmationResolver(
  cardId: string,
  resolve: (approved: boolean) => void
): void {
  confirmationResolvers.set(cardId, { resolve });
}

export function resolveConfirmationPromise(cardId: string, approved: boolean): boolean {
  const entry = confirmationResolvers.get(cardId);
  if (!entry) return false;
  confirmationResolvers.delete(cardId);
  entry.resolve(approved);
  return true;
}

interface AiStoreState {
  sessions: AiSession[];
  activeSessionId: string;
  sessionsHydrated: boolean;
  contextMode: AiContextMode;
  attachActiveContext: boolean;
  forceVaultSearch: boolean;
  selectedModelValue: string; // `${providerId}::${modelId}`
  isStreaming: boolean;
  activeContext: ActiveContextSummary | null;
  attachedContexts: AttachedContextRef[];
  chatSettings: AiChatSettings;
  draftPrompt: string;
  composerFocusRequestId: number;

  getActiveSession: () => AiSession;
  setContextMode: (mode: AiContextMode) => void;
  setAttachActiveContext: (attach: boolean) => void;
  setForceVaultSearch: (enabled: boolean) => void;
  setSelectedModelValue: (value: string) => void;
  syncSelectedModelWithProviders: (
    providers: Array<{
      id: string;
      enabled: boolean;
      hasApiKey: boolean;
      mode?: "cloud" | "local" | "cli";
      protocol?: string;
      baseUrl: string;
      models: string[];
      defaultModel: string;
    }>,
    preferredProviderId?: string
  ) => void;
  setActiveContext: (ctx: ActiveContextSummary | null) => void;
  setIsStreaming: (streaming: boolean) => void;
  setDraftPrompt: (prompt: string) => void;
  prefillDraftPrompt: (prompt: string) => void;
  requestComposerFocus: () => void;
  consumeComposerFocusRequest: () => void;

  hydrateSessions: () => Promise<void>;
  createNewSession: () => string;
  switchSession: (sessionId: string) => void;
  deleteSession: (sessionId: string) => Promise<void>;
  clearSessionMessages: (sessionId: string) => Promise<void>;
  clearAllSessions: () => Promise<void>;
  compactSessionIntoNew: (opts: {
    title: string;
    summaryContent: string;
    modelLabel?: string;
  }) => Promise<string>;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  appendMessage: (sessionId: string, msg: ChatMessage) => void;
  updateMessage: (
    sessionId: string,
    messageId: string,
    updater: (msg: ChatMessage) => ChatMessage
  ) => void;
  deleteMessageAndAfter: (sessionId: string, messageId: string) => void;
  updateConfirmationStatus: (
    cardId: string,
    status: WriteConfirmationCard["status"],
    errorMessage?: string
  ) => void;
  persistSession: (sessionId: string) => Promise<void>;
  persistMessage: (sessionId: string, messageId: string) => Promise<void>;

  addAttachedContext: (ref: AttachedContextRef) => void;
  removeAttachedContext: (id: string) => void;
  clearAttachedContexts: () => void;
  updateChatSettings: (patch: Partial<AiChatSettings>) => void;
}

const initialSession = createEmptySession();
let hydrateInFlight: Promise<void> | null = null;

export const useAiStore = create<AiStoreState>((set, get) => ({
  sessions: [initialSession],
  activeSessionId: initialSession.id,
  sessionsHydrated: false,
  contextMode: "current",
  attachActiveContext: true,
  forceVaultSearch: false,
  selectedModelValue: loadInitialSelectedModel(),
  isStreaming: false,
  activeContext: null,
  attachedContexts: [],
  chatSettings: loadInitialChatSettings(),
  draftPrompt: "",
  composerFocusRequestId: 0,

  getActiveSession() {
    const { sessions, activeSessionId } = get();
    return sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  },

  setContextMode(mode) {
    set({
      contextMode: mode,
      attachActiveContext: mode !== "free",
      forceVaultSearch: mode === "rag",
    });
  },

  setAttachActiveContext(attach) {
    set((s) => ({
      attachActiveContext: attach,
      contextMode: deriveContextMode(attach, s.forceVaultSearch),
    }));
  },

  setForceVaultSearch(enabled) {
    set((s) => ({
      forceVaultSearch: enabled,
      contextMode: deriveContextMode(s.attachActiveContext, enabled),
    }));
  },

  setSelectedModelValue(value) {
    try {
      window.localStorage.setItem(SELECTED_MODEL_LS_KEY, value);
    } catch {
      // Ignore
    }
    set({ selectedModelValue: value });
  },

  syncSelectedModelWithProviders(providers, preferredProviderId) {
    const isReady = (p: {
      id: string;
      enabled: boolean;
      hasApiKey: boolean;
      mode?: "cloud" | "local" | "cli";
      protocol?: string;
      baseUrl: string;
    }) =>
      p.enabled &&
      (p.hasApiKey ||
        p.mode === "local" ||
        p.mode === "cli" ||
        Boolean(p.protocol?.startsWith("cli_")) ||
        p.id === "ollama" ||
        p.baseUrl.includes("localhost") ||
        p.baseUrl.includes("127.0.0.1"));

    const currentVal = get().selectedModelValue;
    const [curPid, curMid] = currentVal.split("::");
    const curProvider = providers.find((p) => p.id === curPid);
    const curModelStillValid = Boolean(
      curProvider &&
        isReady(curProvider) &&
        curMid &&
        (curProvider.models.includes(curMid) || curProvider.defaultModel === curMid)
    );

    // If caller just saved/enabled a ready provider, auto-switch when current selection isn't ready
    // OR when the user explicitly updated the currently selected provider's default model.
    if (preferredProviderId) {
      const preferred = providers.find((p) => p.id === preferredProviderId);
      if (preferred && isReady(preferred)) {
        const targetModel = preferred.defaultModel || preferred.models[0] || "";
        if (targetModel && (!curModelStillValid || curPid === preferred.id)) {
          get().setSelectedModelValue(`${preferred.id}::${targetModel}`);
          return;
        }
      }
    }

    if (curModelStillValid) return;

    const firstReady = providers.find(isReady);
    if (firstReady) {
      const targetModel = firstReady.defaultModel || firstReady.models[0] || "";
      if (targetModel) {
        get().setSelectedModelValue(`${firstReady.id}::${targetModel}`);
        return;
      }
    }

    const firstEnabled = providers.find((p) => p.enabled);
    if (firstEnabled) {
      const targetModel = firstEnabled.defaultModel || firstEnabled.models[0] || "";
      if (targetModel) {
        get().setSelectedModelValue(`${firstEnabled.id}::${targetModel}`);
        return;
      }
    }

    if (currentVal) {
      get().setSelectedModelValue("");
    }
  },

  setActiveContext(ctx) {
    set({ activeContext: ctx });
  },

  setIsStreaming(streaming) {
    set({ isStreaming: streaming });
  },

  setDraftPrompt(prompt) {
    set({ draftPrompt: prompt });
  },

  prefillDraftPrompt(prompt) {
    set((s) => ({
      draftPrompt: prompt,
      composerFocusRequestId: s.composerFocusRequestId + 1,
    }));
  },

  requestComposerFocus() {
    set((s) => ({
      composerFocusRequestId: s.composerFocusRequestId + 1,
    }));
  },

  consumeComposerFocusRequest() {
    if (get().composerFocusRequestId !== 0) {
      set({ composerFocusRequestId: 0 });
    }
  },

  async hydrateSessions() {
    if (get().sessionsHydrated) return;
    if (hydrateInFlight) return hydrateInFlight;

    hydrateInFlight = (async () => {
      try {
        const records = await tauriBridge.aiSessionList();
        if (records.length === 0) {
          set({ sessionsHydrated: true });
          return;
        }
        const loaded: AiSession[] = await Promise.all(
          records.map(async (rec) => {
            const msgRecs = await tauriBridge.aiMessageList(rec.id);
            const messages = msgRecs
              .map(parsePersistedMessage)
              .filter((m): m is ChatMessage => m !== null);
            return {
              id: rec.id,
              title: rec.title || "新对话",
              providerId: rec.providerId ?? null,
              modelId: rec.modelId ?? null,
              createdAt: rec.createdAt,
              updatedAt: rec.updatedAt,
              messages,
            };
          })
        );
        const nonEmptyLoaded = loaded
          .filter((s) => s.messages.length > 0)
          .sort((a, b) => b.updatedAt - a.updatedAt);

        // Preserve any session the user started typing in before hydration resolved
        const current = get().sessions.filter((s) => s.messages.length > 0);
        const mergedMap = new Map<string, AiSession>();
        for (const s of nonEmptyLoaded) mergedMap.set(s.id, s);
        for (const s of current) mergedMap.set(s.id, s);
        const merged = Array.from(mergedMap.values()).sort((a, b) => b.updatedAt - a.updatedAt);

        if (current.length > 0) {
          const activeId = get().activeSessionId;
          const activeEmpty = get().sessions.find(
            (s) => s.id === activeId && s.messages.length === 0
          );
          set({
            sessions: activeEmpty ? [activeEmpty, ...merged] : merged,
            activeSessionId: activeId,
            sessionsHydrated: true,
          });
          return;
        }

        // Start every fresh app launch on a clean new conversation while keeping all history accessible
        const existingEmpty = get().sessions.find(
          (s) => s.id === get().activeSessionId && s.messages.length === 0
        );
        const cleanEmpty = existingEmpty ?? createEmptySession();
        set({
          sessions: [cleanEmpty, ...merged],
          activeSessionId: cleanEmpty.id,
          sessionsHydrated: true,
        });
      } catch (err) {
        console.warn("[aiStore] hydrateSessions failed:", err);
        set({ sessionsHydrated: true });
      } finally {
        hydrateInFlight = null;
      }
    })();

    return hydrateInFlight;
  },

  createNewSession() {
    const state = get();
    const active = state.sessions.find((s) => s.id === state.activeSessionId);
    if (active && active.messages.length === 0) {
      const pruned = state.sessions.filter(
        (s) => s.id === active.id || s.messages.length > 0
      );
      if (pruned.length !== state.sessions.length) {
        set({ sessions: pruned });
      }
      return active.id;
    }

    const [providerId, modelId] = state.selectedModelValue.split("::");
    const session: AiSession = {
      ...createEmptySession(),
      providerId: providerId || null,
      modelId: modelId || null,
    };
    set((s) => ({
      sessions: [session, ...s.sessions.filter((item) => item.messages.length > 0)],
      activeSessionId: session.id,
    }));
    return session.id;
  },

  switchSession(sessionId) {
    set((s) => {
      if (!s.sessions.some((sess) => sess.id === sessionId)) {
        return s;
      }
      const pruned = s.sessions.filter(
        (sess) => sess.id === sessionId || sess.messages.length > 0
      );
      return {
        sessions: pruned,
        activeSessionId: sessionId,
      };
    });
  },

  async deleteSession(sessionId) {
    await tauriBridge.aiSessionDelete(sessionId);
    set((s) => {
      const remaining = s.sessions.filter((sess) => sess.id !== sessionId);
      if (remaining.length === 0) {
        const fresh = createEmptySession();
        return {
          sessions: [fresh],
          activeSessionId: fresh.id,
        };
      }
      const nextActiveId =
        s.activeSessionId === sessionId ? remaining[0].id : s.activeSessionId;
      return {
        sessions: remaining,
        activeSessionId: nextActiveId,
      };
    });
  },

  async clearSessionMessages(sessionId) {
    try {
      await tauriBridge.aiSessionDelete(sessionId);
    } catch {
      // Ignore gracefully if session was never persisted yet
    }
    const [providerId, modelId] = get().selectedModelValue.split("::");
    const fresh: AiSession = {
      ...createEmptySession(),
      title: "新对话",
      providerId: providerId || null,
      modelId: modelId || null,
    };
    set((s) => {
      if (!s.sessions.some((sess) => sess.id === sessionId)) {
        return s;
      }
      const nextSessions = s.sessions.map((sess) =>
        sess.id === sessionId ? fresh : sess
      );
      return {
        sessions: nextSessions,
        activeSessionId: s.activeSessionId === sessionId ? fresh.id : s.activeSessionId,
      };
    });
  },

  async clearAllSessions() {
    const currentSessions = get().sessions;
    await Promise.allSettled(
      currentSessions.map((s) => tauriBridge.aiSessionDelete(s.id))
    );
    const [providerId, modelId] = get().selectedModelValue.split("::");
    const fresh: AiSession = {
      ...createEmptySession(),
      providerId: providerId || null,
      modelId: modelId || null,
    };
    set({
      sessions: [fresh],
      activeSessionId: fresh.id,
    });
  },

  async compactSessionIntoNew(opts) {
    const now = Date.now();
    const [providerId, modelId] = get().selectedModelValue.split("::");
    const summaryMsgId = `msg-a-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const summaryMessage: ChatMessage = {
      id: summaryMsgId,
      role: "assistant",
      content: opts.summaryContent,
      timestamp: now,
      isStreaming: false,
      modelLabel: opts.modelLabel,
    };
    const newSession: AiSession = {
      ...createEmptySession(),
      title: opts.title.trim() || "新对话",
      providerId: providerId || null,
      modelId: modelId || null,
      createdAt: now,
      updatedAt: now,
      messages: [summaryMessage],
    };
    set((s) => ({
      sessions: [newSession, ...s.sessions.filter((sess) => sess.messages.length > 0)],
      activeSessionId: newSession.id,
    }));
    await get().persistMessage(newSession.id, summaryMsgId);
    return newSession.id;
  },

  async renameSession(sessionId, title) {
    const trimmed = title.trim();
    if (!trimmed) return;
    const now = Date.now();
    set((s) => ({
      sessions: s.sessions.map((sess) =>
        sess.id === sessionId ? { ...sess, title: trimmed, updatedAt: now } : sess
      ),
    }));
    await get().persistSession(sessionId);
  },

  appendMessage(sessionId, msg) {
    const [providerId, modelId] = get().selectedModelValue.split("::");
    set((s) => ({
      sessions: s.sessions.map((sess) => {
        if (sess.id !== sessionId) return sess;
        const shouldRename =
          sess.messages.length === 0 && msg.role === "user" && msg.content.trim().length > 0;
        return {
          ...sess,
          title: shouldRename ? msg.content.trim().slice(0, 26) : sess.title,
          providerId: sess.providerId ?? (providerId || null),
          modelId: sess.modelId ?? (modelId || null),
          updatedAt: Date.now(),
          messages: [...sess.messages, msg],
        };
      }),
    }));
  },

  updateMessage(sessionId, messageId, updater) {
    set((s) => ({
      sessions: s.sessions.map((sess) =>
        sess.id === sessionId
          ? {
              ...sess,
              updatedAt: Date.now(),
              messages: sess.messages.map((m) => (m.id === messageId ? updater(m) : m)),
            }
          : sess
      ),
    }));
  },

  deleteMessageAndAfter(sessionId, messageId) {
    set((s) => ({
      sessions: s.sessions.map((sess) => {
        if (sess.id !== sessionId) return sess;
        const idx = sess.messages.findIndex((m) => m.id === messageId);
        if (idx < 0) return sess;
        return {
          ...sess,
          updatedAt: Date.now(),
          messages: sess.messages.slice(0, idx),
        };
      }),
    }));
  },

  updateConfirmationStatus(cardId, status, errorMessage) {
    let matchedSessionId: string | null = null;
    let matchedMessageId: string | null = null;
    set((s) => ({
      sessions: s.sessions.map((sess) => ({
        ...sess,
        messages: sess.messages.map((m) => {
          if (m.confirmationCard && m.confirmationCard.id === cardId) {
            matchedSessionId = sess.id;
            matchedMessageId = m.id;
            return {
              ...m,
              confirmationCard: {
                ...m.confirmationCard,
                status,
                errorMessage,
              },
            };
          }
          return m;
        }),
      })),
    }));
    if (matchedSessionId && matchedMessageId) {
      void get().persistMessage(matchedSessionId, matchedMessageId);
    }
  },

  async persistSession(sessionId) {
    const sess = get().sessions.find((s) => s.id === sessionId);
    if (!sess) return;
    try {
      await tauriBridge.aiSessionSave(toSessionRecord(sess));
    } catch (err) {
      console.warn("[aiStore] persistSession failed:", err);
    }
  },

  async persistMessage(sessionId, messageId) {
    const sess = get().sessions.find((s) => s.id === sessionId);
    const msg = sess?.messages.find((m) => m.id === messageId);
    if (!sess || !msg) return;
    try {
      await tauriBridge.aiSessionSave(toSessionRecord(sess));
      await tauriBridge.aiMessageSave(toMessageRecord(sessionId, msg));
    } catch (err) {
      console.warn("[aiStore] persistMessage failed:", err);
    }
  },

  addAttachedContext(ref) {
    set((s) => {
      if (s.attachedContexts.some((item) => item.id === ref.id)) {
        return {
          attachedContexts: s.attachedContexts.map((item) =>
            item.id === ref.id ? ref : item
          ),
        };
      }
      return { attachedContexts: [...s.attachedContexts, ref] };
    });
  },

  removeAttachedContext(id) {
    set((s) => ({
      attachedContexts: s.attachedContexts.filter((item) => item.id !== id),
    }));
  },

  clearAttachedContexts() {
    set({ attachedContexts: [] });
  },

  updateChatSettings(patch) {
    set((s) => {
      const next: AiChatSettings = {
        ...s.chatSettings,
        ...patch,
      };
      try {
        window.localStorage.setItem(CHAT_SETTINGS_LS_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return { chatSettings: next };
    });
  },
}));

// Auto-hydrate persisted SQLite/localStorage sessions once on client bootstrap
if (typeof window !== "undefined") {
  queueMicrotask(() => {
    void useAiStore.getState().hydrateSessions();
  });
}
