const MAX_BUFFER_ENTRIES = 80;
const MAX_ENTRY_LENGTH = 600;

interface BufferedDiagnosticEntry {
  timestamp: string;
  scope: string;
  message: string;
}

const buffer: BufferedDiagnosticEntry[] = [];
let installed = false;

function formatLocalTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function normalizeMessage(raw: string): string {
  const collapsed = raw.replace(/\r\n?/g, "\n").trim();
  const compactLines = collapsed
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(" | ");
  if (compactLines.length <= MAX_ENTRY_LENGTH) {
    return compactLines;
  }
  return `${compactLines.slice(0, MAX_ENTRY_LENGTH - 3)}...`;
}

function extractReasonText(reason: unknown): string {
  if (reason instanceof Error) {
    const stackLines = reason.stack
      ? reason.stack
          .split(/\r?\n/)
          .slice(0, 2)
          .map((l) => l.trim())
          .filter(Boolean)
          .join(" | ")
      : "";
    return stackLines || `${reason.name}: ${reason.message}`;
  }
  if (typeof reason === "string") {
    return reason;
  }
  if (reason && typeof reason === "object") {
    const obj = reason as Record<string, unknown>;
    if (typeof obj.message === "string" && obj.message.trim()) {
      return obj.message;
    }
    if (typeof obj.error === "string" && obj.error.trim()) {
      return obj.error;
    }
    try {
      return JSON.stringify(reason);
    } catch {
      return Object.prototype.toString.call(reason);
    }
  }
  return String(reason);
}

/**
 * Records a UI diagnostic or runtime error event into the bounded in-memory ring buffer.
 */
export function recordUiDiagnosticEvent(scope: string, message: string): void {
  const cleanScope = (scope || "ui").trim().slice(0, 48) || "ui";
  const cleanMessage = normalizeMessage(message || "Unknown UI event");
  if (!cleanMessage) return;

  buffer.push({
    timestamp: formatLocalTimestamp(new Date()),
    scope: cleanScope,
    message: cleanMessage,
  });

  if (buffer.length > MAX_BUFFER_ENTRIES) {
    buffer.splice(0, buffer.length - MAX_BUFFER_ENTRIES);
  }
}

/**
 * Installs global window error & unhandledrejection listeners (idempotent).
 */
export function installGlobalErrorBuffer(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  window.addEventListener("error", (event: ErrorEvent) => {
    const loc = event.filename
      ? ` (${event.filename}:${event.lineno ?? 0}:${event.colno ?? 0})`
      : "";
    const detail =
      event.error instanceof Error
        ? extractReasonText(event.error)
        : event.message || "Unhandled script error";
    recordUiDiagnosticEvent("window.error", `${detail}${loc}`);
  });

  window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    const detail = extractReasonText(event.reason);
    recordUiDiagnosticEvent("unhandledrejection", detail);
  });
}

function isAlreadyRedacted(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed === "<HOME>" ||
    trimmed === "<REDACTED>" ||
    trimmed === "<user>" ||
    trimmed.startsWith("[REDACTED") ||
    trimmed === "***"
  );
}

/**
 * Sanitizes diagnostic log text by masking tokens, API keys, credentials in URLs,
 * key=value secrets, and local OS user directory names.
 * Uses `<REDACTED>` and `<HOME>` markers aligned 1:1 with Rust `diagnostics.rs`.
 */
export function sanitizeDiagnosticText(raw: string): {
  text: string;
  redactionCount: number;
} {
  if (!raw) {
    return { text: "", redactionCount: 0 };
  }

  let text = raw;
  let redactionCount = 0;

  const replaceCounted = (
    pattern: RegExp,
    replacer: string | ((match: string, ...args: string[]) => string)
  ) => {
    text = text.replace(pattern, (...args) => {
      const match = args[0] as string;
      const replacement =
        typeof replacer === "function"
          ? replacer(match, ...(args.slice(1) as string[]))
          : replacer;
      if (replacement !== match) {
        redactionCount += 1;
      }
      return replacement;
    });
  };

  // 1. URL embedded credentials: scheme://user:pass@host
  replaceCounted(
    /\b(https?|ftp|webdavs?|s3):\/\/([^/\s:@]+):([^/\s@]+)@/gi,
    (match, scheme, user, pass) => {
      if (isAlreadyRedacted(user) && isAlreadyRedacted(pass)) return match;
      return `${scheme}://<REDACTED>@`;
    }
  );

  // 2. Authorization Bearer / Basic tokens
  replaceCounted(
    /\b((?:Bearer|Basic)\s+)([A-Za-z0-9._~+/=-]{8,})/gi,
    (match, prefix, token) => {
      if (isAlreadyRedacted(token)) return match;
      return `${prefix}<REDACTED>`;
    }
  );

  // 3. OpenAI / Anthropic / Stripe style sk-... keys
  replaceCounted(
    /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}\b/g,
    "<REDACTED>"
  );

  // 4. GitHub classic & fine-grained PATs
  replaceCounted(/\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{20,}\b/g, "<REDACTED>");
  replaceCounted(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "<REDACTED>");

  // 5. Google API keys (AIza...)
  replaceCounted(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "<REDACTED>");

  // 6. Key=value or JSON-style secret fields (password, token, api_key, secret, etc.)
  replaceCounted(
    /(\b(?:password|passwd|passphrase|access_?token|refresh_?token|api_?key|secret(?:_?key)?|auth_?token|token|authorization|x-api-key)\b["']?\s*[:=]\s*["']?)([^\s"',;}\])]{4,})(["']?)/gi,
    (match, prefix, secretVal, suffix) => {
      const lower = secretVal.toLowerCase();
      if (isAlreadyRedacted(secretVal) || lower === "bearer" || lower === "basic") {
        return match;
      }
      return `${prefix}<REDACTED>${suffix}`;
    }
  );

  // 7. Windows user paths (backslash and forward-slash) -> <HOME>\ or <HOME>/
  replaceCounted(
    /\b[A-Za-z]:\\Users\\([^\\\s"'`<>|]+)(\\?)/gi,
    (match, user, trailingSep) => {
      if (isAlreadyRedacted(user)) return match;
      return `<HOME>${trailingSep}`;
    }
  );
  replaceCounted(
    /\b[A-Za-z]:\/Users\/([^/\s"'`<>|]+)(\/?)/gi,
    (match, user, trailingSep) => {
      if (isAlreadyRedacted(user)) return match;
      return `<HOME>${trailingSep}`;
    }
  );

  // 8. macOS / Linux user home paths -> <HOME>/
  replaceCounted(
    /(^|[\s"'=(:,])\/(?:Users|home)\/([^/\s"'`<>|]+)(\/?)/g,
    (match, lead, user, trailingSep) => {
      if (isAlreadyRedacted(user)) return match;
      return `${lead}<HOME>${trailingSep}`;
    }
  );

  return { text, redactionCount };
}

/**
 * Returns all buffered frontend UI error lines after sanitization along with
 * the total redaction count.
 */
export function getSanitizedFrontendErrorLines(): {
  lines: string[];
  redactionCount: number;
} {
  let totalRedactions = 0;
  const lines = buffer.map((entry) => {
    const rawLine = `[${entry.timestamp}] [${entry.scope}] ${entry.message}`;
    const sanitized = sanitizeDiagnosticText(rawLine);
    totalRedactions += sanitized.redactionCount;
    return sanitized.text;
  });
  return { lines, redactionCount: totalRedactions };
}
