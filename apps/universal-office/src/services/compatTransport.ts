import type { AiStreamEvent } from "@/services/tauriBridge";

const COMPAT_CLIENT_HEADER = "compat-shell";
const AUTH_EXCHANGE_ENDPOINT = "/api/auth/exchange";
const INVOKE_ENDPOINT_PREFIX = "/api/invoke/";
const AI_STREAM_ENDPOINT = "/api/ai/stream";
const EVENTS_ENDPOINT = "/api/events";
const HEALTH_ENDPOINT = "/api/health";
const COMPAT_SHUTDOWN_EVENT = "uoffice:compat-shutdown";

// ============================================================================
// Runtime Detection
// ============================================================================

export function isNativeTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isCompatShellRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(
      (window as unknown as Record<string, unknown>).__UOFFICE_COMPAT_SHELL__
    )
  );
}

// ============================================================================
// Boot Token -> HttpOnly Cookie Handshake
// ============================================================================

let compatAuthPromise: Promise<void> | null = null;

/**
 * Exchange one-time `boot_token` URL query param for an HttpOnly session cookie
 * and scrub it from the address bar via history.replaceState.
 * Concurrent startup invokes await the same cached promise.
 */
export function ensureCompatAuth(): Promise<void> {
  if (!isCompatShellRuntime()) {
    return Promise.resolve();
  }
  if (compatAuthPromise) {
    return compatAuthPromise;
  }

  const promise = (async () => {
    const url = new URL(window.location.href);
    const bootToken = url.searchParams.get("boot_token")?.trim();
    if (!bootToken) {
      return;
    }

    const res = await fetch(AUTH_EXCHANGE_ENDPOINT, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-UOffice-Client": COMPAT_CLIENT_HEADER,
      },
      body: JSON.stringify({ token: bootToken }),
    });

    if (!res.ok) {
      throw await parseCompatError(res, "auth_exchange");
    }

    url.searchParams.delete("boot_token");
    const nextSearch = url.searchParams.toString();
    const cleanUrl =
      url.pathname + (nextSearch ? `?${nextSearch}` : "") + url.hash;
    try {
      window.history.replaceState(window.history.state, "", cleanUrl);
    } catch {
      // Non-fatal if history API is restricted
    }
  })().catch((err) => {
    // Allow subsequent retries if boot exchange failed transiently
    if (compatAuthPromise === promise) {
      compatAuthPromise = null;
    }
    throw err;
  });

  compatAuthPromise = promise;
  return promise;
}

// ============================================================================
// Error Parsing
// ============================================================================

async function parseCompatError(res: Response, label: string): Promise<unknown> {
  const rawText = await res.text().catch(() => "");
  const trimmed = rawText.trim();
  if (trimmed) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed !== null && typeof parsed === "object") {
        // Preserve structured AppError ({ code, message, detail, ... }) for extractErrorMessage
        return parsed;
      }
      if (typeof parsed === "string" && parsed.trim()) {
        return new Error(parsed.trim());
      }
    } catch {
      return new Error(trimmed);
    }
  }
  return new Error(
    `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""} (${label})`
  );
}

// ============================================================================
// HTTP JSON Command Invoke
// ============================================================================

export async function compatInvoke<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  await ensureCompatAuth();

  const res = await fetch(
    `${INVOKE_ENDPOINT_PREFIX}${encodeURIComponent(cmd)}`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-UOffice-Client": COMPAT_CLIENT_HEADER,
      },
      body: JSON.stringify(args ?? {}),
    }
  );

  if (!res.ok) {
    throw await parseCompatError(res, cmd);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  if (!text.trim()) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

// ============================================================================
// SSE Streaming AI Request
// ============================================================================

function dispatchSseBlock(
  rawBlock: string,
  onChunk: (event: AiStreamEvent) => void
): void {
  if (!rawBlock.trim()) return;
  const lines = rawBlock.split("\n");
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("data:")) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  }

  if (dataLines.length === 0) return;
  const payload = dataLines.join("\n").trim();
  if (!payload || payload === "[DONE]") return;

  try {
    const parsed = JSON.parse(payload) as AiStreamEvent;
    onChunk(parsed);
  } catch (err) {
    console.warn("[compatTransport] Failed to parse AI stream SSE chunk:", err);
  }
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") return true;
  if (err instanceof Error && err.name === "AbortError") return true;
  return false;
}

export async function compatStreamAi(
  args: {
    requestId: string;
    providerId: string;
    endpointPath: string;
    body: Record<string, unknown>;
  },
  onChunk: (event: AiStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) {
    return;
  }
  await ensureCompatAuth();
  if (signal?.aborted) {
    return;
  }

  let res: Response;
  try {
    res = await fetch(AI_STREAM_ENDPOINT, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "X-UOffice-Client": COMPAT_CLIENT_HEADER,
      },
      body: JSON.stringify({
        requestId: args.requestId,
        providerId: args.providerId,
        endpointPath: args.endpointPath,
        body: args.body,
      }),
      signal,
    });
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      return;
    }
    throw err;
  }

  if (!res.ok) {
    throw await parseCompatError(res, "ai_stream_request");
  }

  if (!res.body) {
    throw new Error("AI stream response has no readable body");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  try {
    while (true) {
      if (signal?.aborted) {
        void reader.cancel().catch(() => {});
        return;
      }
      const { value, done } = await reader.read();
      if (signal?.aborted) {
        void reader.cancel().catch(() => {});
        return;
      }
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        buffer = buffer.replace(/\r\n/g, "\n");
        let sepIdx = buffer.indexOf("\n\n");
        while (sepIdx !== -1) {
          const rawBlock = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          dispatchSseBlock(rawBlock, onChunk);
          sepIdx = buffer.indexOf("\n\n");
        }
      }
      if (done) {
        break;
      }
    }

    buffer += decoder.decode();
    buffer = buffer.replace(/\r\n/g, "\n");
    if (buffer.trim()) {
      for (const tailBlock of buffer.split("\n\n")) {
        dispatchSseBlock(tailBlock, onChunk);
      }
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      return;
    }
    throw err;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore already released reader
    }
  }
}

// ============================================================================
// Shared EventSource (/api/events) with Auto-Reconnect
// ============================================================================

type CompatEventCallback = (payload: unknown) => void;

const eventListeners = new Map<string, Set<CompatEventCallback>>();
const attachedDomHandlers = new Map<string, EventListener>();

let sharedEventSource: EventSource | null = null;
let openingEventSource = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectDelayMs = 1000;
let eventStreamShutDown = false;
let consecutiveReconnectFailures = 0;
let probingHealth = false;
let shutdownDomHandler: EventListener | null = null;
const MAX_RECONNECT_DELAY_MS = 10_000;
const MAX_CONSECUTIVE_RECONNECT_FAILURES = 5;

export function shutdownCompatEventStream(): void {
  eventStreamShutDown = true;
  teardownEventSource();
}

function countTotalListeners(): number {
  let count = 0;
  for (const set of eventListeners.values()) {
    count += set.size;
  }
  return count;
}

function dispatchToListeners(eventName: string, payload: unknown): void {
  const set = eventListeners.get(eventName);
  if (!set || set.size === 0) return;
  for (const cb of Array.from(set)) {
    try {
      cb(payload);
    } catch (err) {
      console.error(
        `[compatTransport] Event listener for "${eventName}" threw:`,
        err
      );
    }
  }
}

function parseSseData(raw: string): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function attachNamedEventHandler(es: EventSource, eventName: string): void {
  if (attachedDomHandlers.has(eventName)) return;
  const domHandler: EventListener = (ev) => {
    const msgEvent = ev as MessageEvent<string>;
    const parsed = parseSseData(msgEvent.data);
    dispatchToListeners(eventName, parsed);
  };
  attachedDomHandlers.set(eventName, domHandler);
  es.addEventListener(eventName, domHandler);
}

function detachNamedEventHandler(es: EventSource, eventName: string): void {
  const domHandler = attachedDomHandlers.get(eventName);
  if (!domHandler) return;
  es.removeEventListener(eventName, domHandler);
  attachedDomHandlers.delete(eventName);
}

function teardownEventSource(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (sharedEventSource) {
    if (shutdownDomHandler) {
      sharedEventSource.removeEventListener(
        COMPAT_SHUTDOWN_EVENT,
        shutdownDomHandler
      );
      shutdownDomHandler = null;
    }
    for (const [eventName, domHandler] of attachedDomHandlers.entries()) {
      sharedEventSource.removeEventListener(eventName, domHandler);
    }
    attachedDomHandlers.clear();
    sharedEventSource.close();
    sharedEventSource = null;
  }
  openingEventSource = false;
}

function probeHealthAndMaybeStop(): void {
  if (probingHealth || eventStreamShutDown) return;
  probingHealth = true;
  void fetch(HEALTH_ENDPOINT, {
    method: "GET",
    credentials: "same-origin",
    headers: {
      "X-UOffice-Client": COMPAT_CLIENT_HEADER,
    },
  })
    .then((res) => {
      probingHealth = false;
      if (eventStreamShutDown) return;
      if (!res.ok || res.status === 401 || res.status === 403) {
        console.warn(
          `[compatTransport] Health probe returned HTTP ${res.status}; stopping EventSource reconnect loop.`
        );
        shutdownCompatEventStream();
        return;
      }
      consecutiveReconnectFailures = 0;
      reconnectDelayMs = 1000;
      if (countTotalListeners() > 0) {
        openSharedEventSource();
      }
    })
    .catch(() => {
      probingHealth = false;
      if (eventStreamShutDown) return;
      console.warn(
        "[compatTransport] Compat backend unreachable after repeated failures; stopping EventSource reconnect loop."
      );
      shutdownCompatEventStream();
    });
}

function scheduleReconnect(): void {
  if (
    eventStreamShutDown ||
    probingHealth ||
    reconnectTimer !== null ||
    countTotalListeners() === 0
  ) {
    return;
  }
  if (consecutiveReconnectFailures >= MAX_CONSECUTIVE_RECONNECT_FAILURES) {
    probeHealthAndMaybeStop();
    return;
  }
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, MAX_RECONNECT_DELAY_MS);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!eventStreamShutDown && countTotalListeners() > 0) {
      openSharedEventSource();
    }
  }, delay);
}

function openSharedEventSource(): void {
  if (
    eventStreamShutDown ||
    sharedEventSource ||
    openingEventSource ||
    countTotalListeners() === 0 ||
    typeof EventSource === "undefined"
  ) {
    return;
  }

  openingEventSource = true;
  void ensureCompatAuth()
    .then(() => {
      openingEventSource = false;
      if (eventStreamShutDown || sharedEventSource || countTotalListeners() === 0) {
        return;
      }

      const es = new EventSource(EVENTS_ENDPOINT, { withCredentials: true });
      sharedEventSource = es;

      es.onopen = () => {
        reconnectDelayMs = 1000;
        consecutiveReconnectFailures = 0;
      };

      const onCompatShutdown: EventListener = (ev) => {
        const msgEvent = ev as MessageEvent<string>;
        const parsed = parseSseData(msgEvent.data);
        dispatchToListeners(COMPAT_SHUTDOWN_EVENT, parsed);
        shutdownCompatEventStream();
      };
      shutdownDomHandler = onCompatShutdown;
      es.addEventListener(COMPAT_SHUTDOWN_EVENT, onCompatShutdown);

      // Support unified default `message` envelope: { event, payload }
      es.onmessage = (ev) => {
        const parsed = parseSseData(ev.data);
        if (
          parsed &&
          typeof parsed === "object" &&
          typeof (parsed as { event?: unknown }).event === "string"
        ) {
          const envelope = parsed as { event: string; payload?: unknown };
          dispatchToListeners(envelope.event, envelope.payload);
          if (envelope.event === COMPAT_SHUTDOWN_EVENT) {
            shutdownCompatEventStream();
          }
        }
      };

      es.onerror = () => {
        if (sharedEventSource !== es || eventStreamShutDown) return;
        teardownEventSource();
        consecutiveReconnectFailures += 1;
        scheduleReconnect();
      };

      // Support named SSE events: `event: <eventName>\ndata: <payload>`
      for (const eventName of eventListeners.keys()) {
        if (eventName !== COMPAT_SHUTDOWN_EVENT) {
          attachNamedEventHandler(es, eventName);
        }
      }
    })
    .catch((err) => {
      openingEventSource = false;
      console.warn(
        "[compatTransport] Failed to initialize EventSource auth:",
        err
      );
      consecutiveReconnectFailures += 1;
      scheduleReconnect();
    });
}

export function compatListen<T>(
  eventName: string,
  handler: (payload: T) => void
): () => void {
  let set = eventListeners.get(eventName);
  if (!set) {
    set = new Set();
    eventListeners.set(eventName, set);
  }
  const wrapped: CompatEventCallback = (payload) => {
    handler(payload as T);
  };
  set.add(wrapped);

  if (!eventStreamShutDown) {
    if (sharedEventSource) {
      if (eventName !== COMPAT_SHUTDOWN_EVENT) {
        attachNamedEventHandler(sharedEventSource, eventName);
      }
    } else {
      openSharedEventSource();
    }
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const currentSet = eventListeners.get(eventName);
    if (currentSet) {
      currentSet.delete(wrapped);
      if (currentSet.size === 0) {
        eventListeners.delete(eventName);
        if (sharedEventSource) {
          detachNamedEventHandler(sharedEventSource, eventName);
        }
      }
    }
    if (countTotalListeners() === 0) {
      teardownEventSource();
    }
  };
}

// ============================================================================
// Unified Host Event Listener (Native Tauri + Compat Shell)
// ============================================================================

export async function listenHostEvent<T>(
  eventName: string,
  handler: (payload: T) => void
): Promise<() => void> {
  if (isNativeTauriRuntime()) {
    const { listen } = await import("@tauri-apps/api/event");
    return listen<T>(eventName, (ev) => handler(ev.payload));
  }
  if (isCompatShellRuntime()) {
    await ensureCompatAuth();
    return compatListen<T>(eventName, handler);
  }
  return () => {};
}
