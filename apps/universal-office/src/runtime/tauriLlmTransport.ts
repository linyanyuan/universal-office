import type {
  AssistantMessage,
  AssistantMessageEventStream,
  Context,
  ImageContent,
  Message,
  Model,
  SimpleStreamOptions,
  TextContent,
  ThinkingContent,
  ToolCall,
} from "@mariozechner/pi-ai";
import type { StreamFn } from "@mariozechner/pi-agent-core";
import { createBrowserAssistantStream } from "@/runtime/piAgentBrowser";
import { isCliProtocol, resolveEndpointUrl } from "@/runtime/providerPresets";
import {
  getWebFallbackApiKey,
  isTauriRuntime,
  tauriBridge,
  type AiProviderView,
  type AiStreamEvent,
} from "@/services/tauriBridge";

function extractErrorMessage(err: unknown): string {
  if (!err) return "未知错误";
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.detail === "string" && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

function createEmptyUsage() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

interface ParsedImagePart {
  mimeType: string;
  base64?: string;
  dataUrl?: string;
  externalUrl?: string;
}

function parseImagePart(part: { data?: string; mimeType?: string }): ParsedImagePart {
  const raw = (part.data ?? "").trim();
  const fallbackMime = (part.mimeType ?? "").trim() || "image/png";

  if (!raw) {
    return { mimeType: fallbackMime };
  }

  const dataUrlMatch = raw.match(/^data:([^;,\s]+);base64,([\s\S]+)$/i);
  if (dataUrlMatch) {
    const mimeType = dataUrlMatch[1].trim() || fallbackMime;
    const base64 = dataUrlMatch[2].replace(/\s+/g, "");
    return {
      mimeType,
      base64,
      dataUrl: `data:${mimeType};base64,${base64}`,
    };
  }

  if (/^https?:\/\//i.test(raw)) {
    return {
      mimeType: fallbackMime,
      externalUrl: raw,
    };
  }

  const base64 = raw.replace(/\s+/g, "");
  return {
    mimeType: fallbackMime,
    base64,
    dataUrl: `data:${fallbackMime};base64,${base64}`,
  };
}

function serializeMessagesForOpenAI(context: Context): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  if (context.systemPrompt) {
    out.push({ role: "system", content: context.systemPrompt });
  }
  for (const msg of context.messages as Message[]) {
    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        out.push({ role: "user", content: msg.content });
      } else {
        const hasImage = msg.content.some((part) => part.type === "image");
        if (!hasImage) {
          const text = msg.content
            .map((part) => (part.type === "text" ? part.text : ""))
            .join("\n");
          out.push({ role: "user", content: text });
        } else {
          const blocks: Array<Record<string, unknown>> = [];
          for (const part of msg.content) {
            if (part.type === "text") {
              if (part.text) {
                blocks.push({ type: "text", text: part.text });
              }
            } else if (part.type === "image") {
              const parsed = parseImagePart(part as ImageContent);
              const url = parsed.dataUrl ?? parsed.externalUrl;
              if (url) {
                blocks.push({
                  type: "image_url",
                  image_url: { url },
                });
              }
            }
          }
          out.push({
            role: "user",
            content: blocks.length > 0 ? blocks : "",
          });
        }
      }
    } else if (msg.role === "assistant") {
      const textParts = msg.content
        .filter((p): p is TextContent => p.type === "text")
        .map((p) => p.text)
        .join("");
      const toolCalls = msg.content
        .filter((p): p is ToolCall => p.type === "toolCall")
        .map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments ?? {}),
          },
        }));
      const entry: Record<string, unknown> = {
        role: "assistant",
        content: textParts || (toolCalls.length > 0 ? null : ""),
      };
      if (toolCalls.length > 0) {
        entry.tool_calls = toolCalls;
      }
      out.push(entry);
    } else if (msg.role === "toolResult") {
      const text = msg.content
        .map((p) => (p.type === "text" ? p.text : "[image]"))
        .join("\n");
      out.push({
        role: "tool",
        tool_call_id: msg.toolCallId,
        name: msg.toolName,
        content: text,
      });
    }
  }
  return out;
}

function serializeToolsForOpenAI(context: Context): Array<Record<string, unknown>> | undefined {
  if (!context.tools || context.tools.length === 0) return undefined;
  return context.tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

function serializeMessagesForAnthropic(context: Context): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const msg of context.messages as Message[]) {
    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        out.push({ role: "user", content: msg.content });
      } else {
        const hasImage = msg.content.some((part) => part.type === "image");
        if (!hasImage) {
          const text = msg.content
            .map((p) => (p.type === "text" ? p.text : ""))
            .join("\n");
          out.push({ role: "user", content: text });
        } else {
          const blocks: Array<Record<string, unknown>> = [];
          for (const part of msg.content) {
            if (part.type === "text") {
              if (part.text) {
                blocks.push({ type: "text", text: part.text });
              }
            } else if (part.type === "image") {
              const parsed = parseImagePart(part as ImageContent);
              if (parsed.base64) {
                blocks.push({
                  type: "image",
                  source: {
                    type: "base64",
                    media_type: parsed.mimeType,
                    data: parsed.base64,
                  },
                });
              } else if (parsed.externalUrl) {
                blocks.push({
                  type: "image",
                  source: {
                    type: "url",
                    url: parsed.externalUrl,
                  },
                });
              }
            }
          }
          out.push({
            role: "user",
            content: blocks.length > 0 ? blocks : [{ type: "text", text: "" }],
          });
        }
      }
    } else if (msg.role === "assistant") {
      const blocks: Array<Record<string, unknown>> = [];
      for (const part of msg.content) {
        if (part.type === "text" && part.text) {
          blocks.push({ type: "text", text: part.text });
        } else if (part.type === "toolCall") {
          blocks.push({
            type: "tool_use",
            id: part.id,
            name: part.name,
            input: part.arguments ?? {},
          });
        }
      }
      out.push({
        role: "assistant",
        content: blocks.length > 0 ? blocks : [{ type: "text", text: "" }],
      });
    } else if (msg.role === "toolResult") {
      const text = msg.content
        .map((p) => (p.type === "text" ? p.text : "[image]"))
        .join("\n");
      out.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: msg.toolCallId,
            content: text,
            is_error: msg.isError,
          },
        ],
      });
    }
  }
  return out;
}

const GEMINI_UNSUPPORTED_SCHEMA_KEYS = new Set([
  "additionalProperties",
  "$schema",
  "$id",
  "$defs",
  "definitions",
  "$ref",
  "default",
  "examples",
  "title",
  "const",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "propertyNames",
  "patternProperties",
]);

function sanitizeSchemaForGemini(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return { type: "object", properties: {} };
  }

  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node.map(walk);
    }
    if (!node || typeof node !== "object") {
      return node;
    }

    const src = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};

    for (const [key, val] of Object.entries(src)) {
      if (GEMINI_UNSUPPORTED_SCHEMA_KEYS.has(key)) continue;

      if (key === "type" && Array.isArray(val)) {
        const nonNull = val.filter((t) => t !== "null");
        out.type = typeof nonNull[0] === "string" ? nonNull[0] : "string";
        if (val.includes("null")) {
          out.nullable = true;
        }
        continue;
      }

      if (key === "properties" && val && typeof val === "object" && !Array.isArray(val)) {
        const cleanedProps: Record<string, unknown> = {};
        for (const [pKey, pVal] of Object.entries(val as Record<string, unknown>)) {
          cleanedProps[pKey] = walk(pVal);
        }
        out.properties = cleanedProps;
        continue;
      }

      if (key === "items") {
        out.items = walk(val);
        continue;
      }

      if ((key === "anyOf" || key === "oneOf") && Array.isArray(val) && val.length > 0) {
        const nonNullVariant = val.find(
          (v) => v && typeof v === "object" && (v as Record<string, unknown>).type !== "null"
        );
        if (nonNullVariant && typeof nonNullVariant === "object") {
          Object.assign(out, walk(nonNullVariant) as Record<string, unknown>);
          if (val.some((v) => v && typeof v === "object" && (v as Record<string, unknown>).type === "null")) {
            out.nullable = true;
          }
        }
        continue;
      }

      out[key] = walk(val);
    }

    if (out.type === "object" && !out.properties) {
      out.properties = {};
    }

    return out;
  };

  const result = walk(schema) as Record<string, unknown>;
  if (!result.type) {
    result.type = "object";
  }
  if (result.type === "object" && !result.properties) {
    result.properties = {};
  }
  return result;
}

function wrapGeminiFunctionResponse(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Fall through to wrapper
    }
  }
  return { result: rawText };
}

function serializeMessagesForGoogle(context: Context): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];

  for (const msg of context.messages as Message[]) {
    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        out.push({
          role: "user",
          parts: [{ text: msg.content }],
        });
      } else {
        const parts: Array<Record<string, unknown>> = [];
        for (const part of msg.content) {
          if (part.type === "text") {
            if (part.text) {
              parts.push({ text: part.text });
            }
          } else if (part.type === "image") {
            const parsed = parseImagePart(part as ImageContent);
            if (parsed.base64) {
              parts.push({
                inlineData: {
                  mimeType: parsed.mimeType,
                  data: parsed.base64,
                },
              });
            } else if (parsed.externalUrl) {
              parts.push({
                text: `[外部图片链接：${parsed.externalUrl}（当前接口仅支持内联图片数据）]`,
              });
            }
          }
        }
        out.push({
          role: "user",
          parts: parts.length > 0 ? parts : [{ text: "" }],
        });
      }
    } else if (msg.role === "assistant") {
      const parts: Array<Record<string, unknown>> = [];
      for (const part of msg.content) {
        if (part.type === "text" && part.text) {
          parts.push({ text: part.text });
        } else if (part.type === "toolCall") {
          parts.push({
            functionCall: {
              name: part.name,
              args: part.arguments ?? {},
            },
          });
        }
      }
      if (parts.length > 0) {
        out.push({ role: "model", parts });
      }
    } else if (msg.role === "toolResult") {
      const text = msg.content
        .map((p) => (p.type === "text" ? p.text : "[image]"))
        .join("\n");
      const responsePart = {
        functionResponse: {
          name: msg.toolName,
          response: msg.isError
            ? { error: text }
            : wrapGeminiFunctionResponse(text),
        },
      };
      // Gemini expects consecutive function responses in a single user turn
      const prev = out[out.length - 1];
      if (
        prev &&
        prev.role === "user" &&
        Array.isArray(prev.parts) &&
        prev.parts.every((p: any) => p && "functionResponse" in p)
      ) {
        (prev.parts as Array<Record<string, unknown>>).push(responsePart);
      } else {
        out.push({
          role: "user",
          parts: [responsePart],
        });
      }
    }
  }

  return out;
}

function serializeToolsForGoogle(context: Context): Array<Record<string, unknown>> | undefined {
  if (!context.tools || context.tools.length === 0) return undefined;
  return [
    {
      functionDeclarations: context.tools.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: sanitizeSchemaForGemini(t.parameters),
      })),
    },
  ];
}

function safeJsonParse(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch {
    return { raw };
  }
}

function contextHasImage(context: Context): boolean {
  for (const msg of context.messages as Message[]) {
    if (msg.role === "user" && Array.isArray(msg.content)) {
      if (msg.content.some((part) => part.type === "image")) {
        return true;
      }
    }
  }
  return false;
}

function serializeContextForCli(context: Context): {
  systemPrompt: string;
  prompt: string;
} {
  const systemPrompt = (context.systemPrompt ?? "").trim();
  const messages = context.messages as Message[];

  const extractText = (msg: Message): string => {
    if (msg.role === "user") {
      if (typeof msg.content === "string") return msg.content.trim();
      return msg.content
        .filter((part): part is TextContent => part.type === "text")
        .map((part) => part.text)
        .join("\n")
        .trim();
    }
    if (msg.role === "assistant") {
      return msg.content
        .filter((part): part is TextContent => part.type === "text")
        .map((part) => part.text)
        .join("")
        .trim();
    }
    if (msg.role === "toolResult") {
      return msg.content
        .map((part) => (part.type === "text" ? part.text : ""))
        .filter(Boolean)
        .join("\n")
        .trim();
    }
    return "";
  };

  if (messages.length === 1 && messages[0].role === "user") {
    return { systemPrompt, prompt: extractText(messages[0]) };
  }

  const turns: string[] = [];
  for (const msg of messages) {
    const text = extractText(msg);
    if (!text) continue;
    if (msg.role === "user") {
      turns.push(`User:\n${text}`);
    } else if (msg.role === "assistant") {
      turns.push(`Assistant:\n${text}`);
    } else if (msg.role === "toolResult") {
      turns.push(`[Tool Result: ${msg.toolName}]\n${text}`);
    }
  }

  return {
    systemPrompt,
    prompt: turns.join("\n\n"),
  };
}

interface PendingToolCallAcc {
  id: string;
  name: string;
  argsJson: string;
  contentIndex: number;
}

function createSseLineProcessor(onDataLine: (data: string) => void): (chunk: string) => void {
  let buffer = "";
  return (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("data:")) {
        const data = line.slice(5).trim();
        if (data) onDataLine(data);
      } else if (line.startsWith("{")) {
        // Some backends forward parsed JSON payload directly without "data:" prefix
        onDataLine(line);
      }
    }
  };
}

/**
 * Streaming parser that splits inline `<think>...</think>` blocks (used by DeepSeek R1,
 * QwQ, and local Ollama reasoning models) cleanly across arbitrary chunk boundaries.
 */
function createThinkTagSplitter(
  onText: (delta: string) => void,
  onThinking: (delta: string) => void
): { push: (chunk: string) => void; flush: () => void } {
  const OPEN_TAG = "<think>";
  const CLOSE_TAG = "</think>";
  let inThink = false;
  let pending = "";
  let emittedVisibleText = false;

  const findPartialTagTail = (text: string, tag: string): number => {
    const maxLen = Math.min(text.length, tag.length - 1);
    for (let len = maxLen; len >= 1; len -= 1) {
      if (text.endsWith(tag.slice(0, len))) {
        return len;
      }
    }
    return 0;
  };

  const emitText = (chunk: string) => {
    if (!chunk) return;
    let out = chunk;
    if (!emittedVisibleText) {
      out = out.replace(/^\r?\n+/, "");
      if (!out) return;
      emittedVisibleText = true;
    }
    onText(out);
  };

  return {
    push(chunk: string) {
      if (!chunk) return;
      pending += chunk;

      while (pending.length > 0) {
        if (!inThink) {
          const openIdx = pending.indexOf(OPEN_TAG);
          if (openIdx >= 0) {
            if (openIdx > 0) emitText(pending.slice(0, openIdx));
            pending = pending.slice(openIdx + OPEN_TAG.length);
            inThink = true;
            continue;
          }
          const tailLen = findPartialTagTail(pending, OPEN_TAG);
          const safeLen = pending.length - tailLen;
          if (safeLen > 0) {
            emitText(pending.slice(0, safeLen));
            pending = pending.slice(safeLen);
          }
          break;
        } else {
          const closeIdx = pending.indexOf(CLOSE_TAG);
          if (closeIdx >= 0) {
            if (closeIdx > 0) onThinking(pending.slice(0, closeIdx));
            pending = pending.slice(closeIdx + CLOSE_TAG.length);
            inThink = false;
            continue;
          }
          const tailLen = findPartialTagTail(pending, CLOSE_TAG);
          const safeLen = pending.length - tailLen;
          if (safeLen > 0) {
            onThinking(pending.slice(0, safeLen));
            pending = pending.slice(safeLen);
          }
          break;
        }
      }
    },
    flush() {
      if (!pending) return;
      const tail = pending;
      pending = "";
      if (inThink) {
        onThinking(tail);
      } else {
        emitText(tail);
      }
    },
  };
}

export function createTauriLlmStreamFn(
  resolveProvider: (providerId: string) => AiProviderView | undefined
): StreamFn {
  return (
    model: Model<any>,
    context: Context,
    options?: SimpleStreamOptions
  ): AssistantMessageEventStream => {
    const stream = createBrowserAssistantStream();
    const requestId = `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

    const partial: AssistantMessage = {
      role: "assistant",
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: createEmptyUsage(),
      stopReason: "stop",
      timestamp: Date.now(),
    };

    const run = async () => {
      const provider = resolveProvider(String(model.provider));
      if (!provider) {
        const errMsg: AssistantMessage = {
          ...partial,
          stopReason: "error",
          errorMessage: `未找到模型商配置：${String(model.provider)}`,
        };
        stream.push({ type: "error", reason: "error", error: errMsg });
        stream.end(errMsg);
        return;
      }

      const signal = options?.signal;
      let aborted = false;
      const onAbort = () => {
        aborted = true;
        if (isTauriRuntime()) {
          void tauriBridge.aiAbortRequest(requestId);
        }
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
        } else {
          signal.addEventListener("abort", onAbort, { once: true });
        }
      }

      stream.push({ type: "start", partial });

      let textBlockIndex: number | null = null;
      let thinkingBlockIndex: number | null = null;
      const toolCallsBySlot = new Map<number, PendingToolCallAcc>();

      const pushTextDelta = (delta: string) => {
        if (!delta) return;
        if (textBlockIndex === null) {
          textBlockIndex = partial.content.length;
          partial.content.push({ type: "text", text: "" });
          stream.push({ type: "text_start", contentIndex: textBlockIndex, partial });
        }
        const block = partial.content[textBlockIndex] as TextContent;
        block.text += delta;
        stream.push({
          type: "text_delta",
          contentIndex: textBlockIndex,
          delta,
          partial,
        });
      };

      const pushThinkingDelta = (delta: string) => {
        if (!delta) return;
        if (thinkingBlockIndex === null) {
          thinkingBlockIndex = partial.content.length;
          partial.content.push({ type: "thinking", thinking: "" });
          stream.push({ type: "thinking_start", contentIndex: thinkingBlockIndex, partial });
        }
        const block = partial.content[thinkingBlockIndex] as ThinkingContent;
        block.thinking += delta;
        stream.push({
          type: "thinking_delta",
          contentIndex: thinkingBlockIndex,
          delta,
          partial,
        });
      };

      const thinkSplitter = createThinkTagSplitter(pushTextDelta, pushThinkingDelta);

      const handleOpenAiSseData = (data: string) => {
        if (data === "[DONE]") return;
        let parsed: Record<string, any>;
        try {
          parsed = JSON.parse(data);
        } catch {
          return;
        }

        // Usage often arrives in the final chunk with an empty `choices: []` array
        if (parsed.usage) {
          partial.usage.input = parsed.usage.prompt_tokens ?? partial.usage.input;
          partial.usage.output = parsed.usage.completion_tokens ?? partial.usage.output;
          partial.usage.totalTokens =
            parsed.usage.total_tokens ?? partial.usage.input + partial.usage.output;
        }

        const choice = parsed.choices?.[0];
        const delta = choice?.delta;
        if (delta) {
          if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
            pushThinkingDelta(delta.reasoning_content);
          } else if (typeof delta.reasoning === "string" && delta.reasoning) {
            pushThinkingDelta(delta.reasoning);
          }

          if (typeof delta.content === "string" && delta.content) {
            thinkSplitter.push(delta.content);
          }

          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const slot = typeof tc.index === "number" ? tc.index : 0;
              let acc = toolCallsBySlot.get(slot);
              let isNewSlot = false;
              if (!acc) {
                isNewSlot = true;
                const contentIndex = partial.content.length;
                const id = tc.id || `call_${Date.now()}_${slot}`;
                const name = tc.function?.name ? String(tc.function.name) : "";
                partial.content.push({
                  type: "toolCall",
                  id,
                  name,
                  arguments: {},
                });
                acc = { id, name, argsJson: "", contentIndex };
                toolCallsBySlot.set(slot, acc);
                stream.push({ type: "toolcall_start", contentIndex, partial });
              }
              if (!isNewSlot && tc.id) {
                acc.id = tc.id;
                (partial.content[acc.contentIndex] as ToolCall).id = tc.id;
              }
              if (!isNewSlot && tc.function?.name) {
                const incomingName = String(tc.function.name);
                if (acc.name.length === 0) {
                  acc.name = incomingName;
                } else if (incomingName !== acc.name) {
                  // Avoid duplicating if relay re-sends full name; append genuine incremental chunks
                  acc.name += incomingName;
                }
                (partial.content[acc.contentIndex] as ToolCall).name = acc.name;
              }
              if (tc.function?.arguments) {
                acc.argsJson += tc.function.arguments;
                stream.push({
                  type: "toolcall_delta",
                  contentIndex: acc.contentIndex,
                  delta: tc.function.arguments,
                  partial,
                });
              }
            }
          }
          return;
        }

        // Non-streaming JSON fallback (some third-party proxies return `choices[0].message` even with stream=true)
        const message = choice?.message;
        if (message) {
          if (typeof message.reasoning_content === "string" && message.reasoning_content) {
            pushThinkingDelta(message.reasoning_content);
          } else if (typeof message.reasoning === "string" && message.reasoning) {
            pushThinkingDelta(message.reasoning);
          }
          if (typeof message.content === "string" && message.content) {
            thinkSplitter.push(message.content);
          }
          if (Array.isArray(message.tool_calls)) {
            for (let i = 0; i < message.tool_calls.length; i += 1) {
              const tc = message.tool_calls[i];
              const contentIndex = partial.content.length;
              const id = tc.id || `call_${Date.now()}_${i}`;
              const name = tc.function?.name || "";
              const argsStr =
                typeof tc.function?.arguments === "string"
                  ? tc.function.arguments
                  : JSON.stringify(tc.function?.arguments ?? {});
              partial.content.push({
                type: "toolCall",
                id,
                name,
                arguments: {},
              });
              toolCallsBySlot.set(i, { id, name, argsJson: argsStr, contentIndex });
              stream.push({ type: "toolcall_start", contentIndex, partial });
            }
          }
        }
      };

      const handleAnthropicSseData = (data: string) => {
        let parsed: Record<string, any>;
        try {
          parsed = JSON.parse(data);
        } catch {
          return;
        }

        if (parsed.type === "message_start" && parsed.message?.usage) {
          const u = parsed.message.usage;
          if (typeof u.input_tokens === "number") {
            partial.usage.input = u.input_tokens;
          }
          if (typeof u.cache_read_input_tokens === "number") {
            partial.usage.cacheRead = u.cache_read_input_tokens;
          }
          if (typeof u.cache_creation_input_tokens === "number") {
            partial.usage.cacheWrite = u.cache_creation_input_tokens;
          }
          if (typeof u.output_tokens === "number") {
            partial.usage.output = u.output_tokens;
          }
          partial.usage.totalTokens = partial.usage.input + partial.usage.output;
        } else if (parsed.type === "message_delta" && parsed.usage) {
          const u = parsed.usage;
          if (typeof u.input_tokens === "number") {
            partial.usage.input = u.input_tokens;
          }
          if (typeof u.output_tokens === "number") {
            partial.usage.output = u.output_tokens;
          }
          partial.usage.totalTokens = partial.usage.input + partial.usage.output;
        } else if (parsed.type === "content_block_start") {
          const block = parsed.content_block;
          if (block?.type === "tool_use") {
            const slot = typeof parsed.index === "number" ? parsed.index : toolCallsBySlot.size;
            const contentIndex = partial.content.length;
            const id = block.id || `call_${Date.now()}_${slot}`;
            partial.content.push({
              type: "toolCall",
              id,
              name: block.name || "",
              arguments: {},
            });
            toolCallsBySlot.set(slot, {
              id,
              name: block.name || "",
              argsJson: "",
              contentIndex,
            });
            stream.push({ type: "toolcall_start", contentIndex, partial });
          }
        } else if (parsed.type === "content_block_delta") {
          const d = parsed.delta;
          if (d?.type === "text_delta" && typeof d.text === "string") {
            pushTextDelta(d.text);
          } else if (d?.type === "thinking_delta" && typeof d.thinking === "string") {
            pushThinkingDelta(d.thinking);
          } else if (d?.type === "input_json_delta" && typeof d.partial_json === "string") {
            const slot = typeof parsed.index === "number" ? parsed.index : 0;
            const acc = toolCallsBySlot.get(slot);
            if (acc) {
              acc.argsJson += d.partial_json;
              stream.push({
                type: "toolcall_delta",
                contentIndex: acc.contentIndex,
                delta: d.partial_json,
                partial,
              });
            }
          }
        }
      };

      const handleGoogleSseData = (data: string) => {
        let parsed: Record<string, any>;
        try {
          parsed = JSON.parse(data);
        } catch {
          return;
        }

        if (parsed.usageMetadata) {
          const um = parsed.usageMetadata;
          if (typeof um.promptTokenCount === "number") {
            partial.usage.input = um.promptTokenCount;
          }
          if (typeof um.candidatesTokenCount === "number") {
            partial.usage.output = um.candidatesTokenCount;
          }
          if (typeof um.totalTokenCount === "number") {
            partial.usage.totalTokens = um.totalTokenCount;
          } else {
            partial.usage.totalTokens = partial.usage.input + partial.usage.output;
          }
        }

        const parts = parsed.candidates?.[0]?.content?.parts;
        if (!Array.isArray(parts)) return;
        for (const p of parts) {
          if (p.thought === true && typeof p.text === "string" && p.text) {
            pushThinkingDelta(p.text);
          } else if (typeof p.text === "string" && p.text) {
            pushTextDelta(p.text);
          } else if (p.functionCall) {
            const slot = toolCallsBySlot.size;
            const contentIndex = partial.content.length;
            const id = `call_gemini_${Date.now()}_${slot}`;
            const tc: ToolCall = {
              type: "toolCall",
              id,
              name: p.functionCall.name || "",
              arguments: p.functionCall.args ?? {},
            };
            partial.content.push(tc);
            toolCallsBySlot.set(slot, {
              id,
              name: tc.name,
              argsJson: JSON.stringify(tc.arguments),
              contentIndex,
            });
            stream.push({ type: "toolcall_start", contentIndex, partial });
          }
        }
      };

      const isCli = isCliProtocol(provider.protocol);
      const isAnthropic = provider.protocol === "anthropic";
      const isGoogle = provider.protocol === "google";
      const cleanGoogleModel = model.id.replace(/^models\//, "");

      if (isCli) {
        if (!isTauriRuntime()) {
          const errMsg: AssistantMessage = {
            ...partial,
            stopReason: "error",
            errorMessage:
              "本机 CLI 订阅模式仅支持桌面端应用，请使用 API 密钥模式或在桌面端运行",
          };
          stream.push({ type: "error", reason: "error", error: errMsg });
          stream.end(errMsg);
          return;
        }
        if (contextHasImage(context)) {
          const errMsg: AssistantMessage = {
            ...partial,
            stopReason: "error",
            errorMessage:
              "当前本机 CLI 无头纯文本桥接暂不支持直接传图，请切换多模态 API 模型（如 GPT-4.1 / Claude / Gemini API）或改用文字描述。",
          };
          stream.push({ type: "error", reason: "error", error: errMsg });
          stream.end(errMsg);
          return;
        }
      }

      const endpointPath = isCli
        ? ""
        : isAnthropic
        ? "/messages"
        : isGoogle
        ? `/models/${encodeURIComponent(cleanGoogleModel)}:streamGenerateContent?alt=sse`
        : "/chat/completions";

      const requestedMaxTokens = options?.maxTokens ?? model.maxTokens ?? 4096;
      const requestedTemp =
        typeof options?.temperature === "number" ? options.temperature : 0.3;
      const thinkingRequested = Boolean(options?.reasoning && model.reasoning);

      let body: Record<string, unknown>;
      if (isCli) {
        const { systemPrompt, prompt } = serializeContextForCli(context);
        body = {
          model: model.id,
          systemPrompt,
          prompt,
        };
      } else if (isAnthropic) {
        const anthropicTools =
          context.tools && context.tools.length > 0
            ? context.tools.map((t) => ({
                name: t.name,
                description: t.description,
                input_schema: t.parameters,
              }))
            : undefined;
        const budgetTokens = thinkingRequested
          ? Math.max(1024, Math.min(8192, Math.floor(requestedMaxTokens * 0.5)))
          : 0;
        const effectiveMaxTokens = thinkingRequested
          ? Math.max(requestedMaxTokens, budgetTokens + 1024)
          : requestedMaxTokens;

        body = {
          model: model.id,
          max_tokens: effectiveMaxTokens,
          system: context.systemPrompt || undefined,
          messages: serializeMessagesForAnthropic(context),
          ...(anthropicTools ? { tools: anthropicTools } : {}),
          ...(thinkingRequested
            ? { thinking: { type: "enabled", budget_tokens: budgetTokens } }
            : { temperature: requestedTemp }),
          stream: true,
        };
      } else if (isGoogle) {
        const googleTools = serializeToolsForGoogle(context);
        const generationConfig: Record<string, unknown> = {
          temperature: requestedTemp,
          maxOutputTokens: requestedMaxTokens,
        };
        if (thinkingRequested && /2\.5|thinking/i.test(cleanGoogleModel)) {
          generationConfig.thinkingConfig = { includeThoughts: true };
        }
        body = {
          ...(context.systemPrompt
            ? { systemInstruction: { parts: [{ text: context.systemPrompt }] } }
            : {}),
          contents: serializeMessagesForGoogle(context),
          ...(googleTools ? { tools: googleTools } : {}),
          generationConfig,
        };
      } else {
        const openaiTools = serializeToolsForOpenAI(context);
        const supportsStreamOptions = [
          "openai",
          "deepseek",
          "openrouter",
          "dashscope",
          "siliconflow",
        ].includes(provider.id);
        body = {
          model: model.id,
          messages: serializeMessagesForOpenAI(context),
          ...(openaiTools ? { tools: openaiTools } : {}),
          stream: true,
          ...(supportsStreamOptions ? { stream_options: { include_usage: true } } : {}),
          temperature: requestedTemp,
          ...(requestedMaxTokens > 0 ? { max_tokens: requestedMaxTokens } : {}),
        };
      }

      const onDataLine = isAnthropic
        ? handleAnthropicSseData
        : isGoogle
        ? handleGoogleSseData
        : handleOpenAiSseData;

      const processChunk = createSseLineProcessor(onDataLine);

      try {
        if (isTauriRuntime()) {
          let streamError: string | null = null;
          await tauriBridge.aiStreamRequest(
            {
              requestId,
              providerId: provider.id,
              endpointPath,
              body,
            },
            (ev: AiStreamEvent) => {
              if (aborted) return;
              const kind = (ev.type ?? ev.event ?? "").toLowerCase();
              if (kind === "error") {
                const errCode =
                  typeof (ev as { code?: unknown }).code === "string"
                    ? (ev as { code: string }).code
                    : "";
                const rawMsg = (ev.message ?? ev.error ?? "").trim();
                if (errCode === "CLI_AUTH_REQUIRED") {
                  streamError =
                    rawMsg ||
                    "本机 CLI 尚未登录或登录态已过期，请前往「系统设置 → AI 模型配置」点击「在终端中登录」完成授权后重试。";
                } else {
                  streamError = rawMsg || "流式请求出错";
                }
                return;
              }
              const payload = ev.data ?? ev.chunk ?? ev.delta;
              if (typeof payload === "string" && payload.length > 0) {
                processChunk(payload);
              }
            },
            signal
          );
          if (streamError) {
            throw new Error(streamError);
          }
        } else {
          // Browser preview direct fetch path (works for Ollama & CORS-enabled endpoints)
          const apiKey = options?.apiKey ?? getWebFallbackApiKey(provider.id) ?? "";
          const resolvedUrl = resolveEndpointUrl(provider.baseUrl, endpointPath);
          const url =
            isGoogle && apiKey
              ? `${resolvedUrl}${resolvedUrl.includes("?") ? "&" : "?"}key=${encodeURIComponent(
                  apiKey
                )}`
              : resolvedUrl;
          const headers: Record<string, string> = {
            "Content-Type": "application/json",
          };
          if (provider.headers) {
            for (const [k, v] of Object.entries(provider.headers)) {
              if (k.trim() && v !== undefined && v !== null) {
                headers[k.trim()] = String(v);
              }
            }
          }
          if (isAnthropic && apiKey) {
            headers["x-api-key"] = apiKey;
            headers["anthropic-version"] = headers["anthropic-version"] ?? "2023-06-01";
            headers["anthropic-dangerous-direct-browser-access"] = "true";
          } else if (!isGoogle && apiKey) {
            headers["Authorization"] = `Bearer ${apiKey}`;
          }

          const resp = await fetch(url, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
            signal,
          });
          if (!resp.ok) {
            const errText = await resp.text().catch(() => "");
            throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 240)}`);
          }
          if (!resp.body) {
            throw new Error("响应体不支持流式读取");
          }
          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              processChunk(decoder.decode(value, { stream: true }));
            }
          }
        }

        // Flush any buffered partial `<think>` tag text on OpenAI-compatible streams
        if (!isAnthropic && !isGoogle) {
          thinkSplitter.flush();
        }

        if (aborted) {
          const abortedMsg: AssistantMessage = {
            ...partial,
            stopReason: "aborted",
            errorMessage: "用户已中止生成",
          };
          stream.push({ type: "error", reason: "aborted", error: abortedMsg });
          stream.end(abortedMsg);
          return;
        }

        // Finalize open blocks
        if (thinkingBlockIndex !== null) {
          const tb = partial.content[thinkingBlockIndex] as ThinkingContent;
          stream.push({
            type: "thinking_end",
            contentIndex: thinkingBlockIndex,
            content: tb.thinking,
            partial,
          });
        }
        if (textBlockIndex !== null) {
          const tb = partial.content[textBlockIndex] as TextContent;
          stream.push({
            type: "text_end",
            contentIndex: textBlockIndex,
            content: tb.text,
            partial,
          });
        }
        for (const acc of toolCallsBySlot.values()) {
          const tc = partial.content[acc.contentIndex] as ToolCall;
          tc.arguments = safeJsonParse(acc.argsJson);
          stream.push({
            type: "toolcall_end",
            contentIndex: acc.contentIndex,
            toolCall: tc,
            partial,
          });
        }

        const reason = toolCallsBySlot.size > 0 ? "toolUse" : "stop";
        partial.stopReason = reason;
        stream.push({ type: "done", reason, message: partial });
        stream.end(partial);
      } catch (err) {
        const isAbort =
          aborted ||
          (err instanceof DOMException && err.name === "AbortError") ||
          signal?.aborted;
        const errMsg: AssistantMessage = {
          ...partial,
          stopReason: isAbort ? "aborted" : "error",
          errorMessage: isAbort ? "用户已中止生成" : extractErrorMessage(err),
        };
        stream.push({
          type: "error",
          reason: isAbort ? "aborted" : "error",
          error: errMsg,
        });
        stream.end(errMsg);
      } finally {
        if (signal) {
          signal.removeEventListener("abort", onAbort);
        }
      }
    };

    void run();
    return stream;
  };
}
