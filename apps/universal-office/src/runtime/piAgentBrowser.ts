import type {
  AgentContext,
  AgentEvent,
  AgentMessage,
  AgentOptions,
  AgentState,
  AgentTool,
  AgentToolResult,
  StreamFn,
} from "@mariozechner/pi-agent-core";
import type {
  AssistantMessage,
  AssistantMessageEvent,
  AssistantMessageEventStream,
  Message,
  Model,
  TextContent,
  ToolCall,
  ToolResultMessage,
} from "@mariozechner/pi-ai";

/**
 * Browser/WebView-safe implementation of pi-ai's AssistantMessageEventStream.
 * Structurally & contractually identical to `@mariozechner/pi-ai`'s EventStream,
 * without pulling Node-only provider SDKs (undici, proxy-agent, @mistralai/otel)
 * into the Vite browser bundle.
 */
export class BrowserEventStream<T, R = T> implements AsyncIterable<T> {
  private queue: T[] = [];
  private waiting: Array<(res: IteratorResult<T>) => void> = [];
  private done = false;
  private finalResultPromise: Promise<R>;
  private resolveFinalResult!: (result: R) => void;

  constructor(
    private isComplete: (event: T) => boolean,
    private extractResult: (event: T) => R
  ) {
    this.finalResultPromise = new Promise<R>((resolve) => {
      this.resolveFinalResult = resolve;
    });
  }

  push(event: T): void {
    if (this.done) return;
    if (this.isComplete(event)) {
      this.done = true;
      this.resolveFinalResult(this.extractResult(event));
    }
    const waiter = this.waiting.shift();
    if (waiter) {
      waiter({ value: event, done: false });
    } else {
      this.queue.push(event);
    }
    if (this.done) {
      while (this.waiting.length > 0) {
        this.waiting.shift()?.({ value: undefined as unknown as T, done: true });
      }
    }
  }

  end(result?: R): void {
    if (this.done) return;
    this.done = true;
    if (result !== undefined) {
      this.resolveFinalResult(result);
    }
    while (this.waiting.length > 0) {
      this.waiting.shift()?.({ value: undefined as unknown as T, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: (): Promise<IteratorResult<T>> => {
        if (this.queue.length > 0) {
          return Promise.resolve({ value: this.queue.shift()!, done: false });
        }
        if (this.done) {
          return Promise.resolve({ value: undefined as unknown as T, done: true });
        }
        return new Promise((resolve) => {
          this.waiting.push(resolve);
        });
      },
    };
  }

  result(): Promise<R> {
    return this.finalResultPromise;
  }
}

export function createBrowserAssistantStream(): AssistantMessageEventStream {
  return new BrowserEventStream<AssistantMessageEvent, AssistantMessage>(
    (event) => event.type === "done" || event.type === "error",
    (event) => {
      if (event.type === "done") return event.message;
      if (event.type === "error") return event.error;
      throw new Error(`Unexpected terminal event: ${event.type}`);
    }
  ) as unknown as AssistantMessageEventStream;
}

const DEFAULT_MODEL: Model<any> = {
  id: "unknown",
  name: "unknown",
  api: "openai-completions",
  provider: "unknown",
  baseUrl: "",
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128_000,
  maxTokens: 4096,
};

function defaultConvertToLlm(messages: AgentMessage[]): Message[] {
  return messages.filter(
    (m): m is Message =>
      m.role === "user" || m.role === "assistant" || m.role === "toolResult"
  );
}

/**
 * Browser/WebView-safe Agent loop strictly implementing `@mariozechner/pi-agent-core`'s
 * AgentOptions, AgentState, AgentEvent, beforeToolCall/afterToolCall, and StreamFn contracts.
 */
export class BrowserPiAgent {
  private listeners = new Set<(event: AgentEvent, signal: AbortSignal) => Promise<void> | void>();
  private abortController: AbortController | null = null;
  private streamFn: StreamFn;
  private convertToLlm: (messages: AgentMessage[]) => Message[] | Promise<Message[]>;
  private beforeToolCall: AgentOptions["beforeToolCall"];
  private afterToolCall: AgentOptions["afterToolCall"];
  private maxTurns = 8;

  private _state: {
    systemPrompt: string;
    model: Model<any>;
    thinkingLevel: AgentState["thinkingLevel"];
    tools: AgentTool<any>[];
    messages: AgentMessage[];
    isStreaming: boolean;
    streamingMessage?: AgentMessage;
    pendingToolCalls: Set<string>;
    errorMessage?: string;
  };

  constructor(options: AgentOptions = {}) {
    if (!options.streamFn) {
      throw new Error("BrowserPiAgent requires a custom streamFn transport.");
    }
    this.streamFn = options.streamFn;
    this.convertToLlm = options.convertToLlm ?? defaultConvertToLlm;
    this.beforeToolCall = options.beforeToolCall;
    this.afterToolCall = options.afterToolCall;

    const init = options.initialState;
    this._state = {
      systemPrompt: init?.systemPrompt ?? "",
      model: init?.model ?? DEFAULT_MODEL,
      thinkingLevel: init?.thinkingLevel ?? "off",
      tools: init?.tools ? [...init.tools] : [],
      messages: init?.messages ? [...init.messages] : [],
      isStreaming: false,
      streamingMessage: undefined,
      pendingToolCalls: new Set(),
      errorMessage: undefined,
    };
  }

  get state(): AgentState {
    return this._state as unknown as AgentState;
  }

  subscribe(
    listener: (event: AgentEvent, signal: AbortSignal) => Promise<void> | void
  ): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  abort(): void {
    this.abortController?.abort();
  }

  private async emit(event: AgentEvent, signal: AbortSignal): Promise<void> {
    for (const listener of this.listeners) {
      await listener(event, signal);
    }
  }

  async prompt(input: string): Promise<void> {
    const controller = new AbortController();
    this.abortController = controller;
    const signal = controller.signal;

    const userMsg: Message = {
      role: "user",
      content: input,
      timestamp: Date.now(),
    };

    this._state.isStreaming = true;
    this._state.errorMessage = undefined;
    this._state.messages = [...this._state.messages, userMsg];

    await this.emit({ type: "agent_start" }, signal);
    await this.emit({ type: "message_start", message: userMsg }, signal);
    await this.emit({ type: "message_end", message: userMsg }, signal);

    try {
      for (let turn = 0; turn < this.maxTurns; turn += 1) {
        if (signal.aborted) break;
        await this.emit({ type: "turn_start" }, signal);

        const llmMessages = await this.convertToLlm(this._state.messages);
        const context = {
          systemPrompt: this._state.systemPrompt,
          messages: llmMessages,
          tools: this._state.tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        };

        const stream = await this.streamFn(this._state.model, context, {
          signal,
        });

        let finalAssistant: AssistantMessage | null = null;
        let started = false;

        for await (const ev of stream) {
          if (ev.type === "start") {
            started = true;
            this._state.streamingMessage = ev.partial;
            await this.emit({ type: "message_start", message: ev.partial }, signal);
          } else if (ev.type === "done") {
            finalAssistant = ev.message;
          } else if (ev.type === "error") {
            finalAssistant = ev.error;
            this._state.errorMessage = ev.error.errorMessage;
            await this.emit(
              { type: "message_update", message: ev.error, assistantMessageEvent: ev },
              signal
            );
          } else {
            this._state.streamingMessage = ev.partial;
            if (!started) {
              started = true;
              await this.emit({ type: "message_start", message: ev.partial }, signal);
            }
            await this.emit(
              { type: "message_update", message: ev.partial, assistantMessageEvent: ev },
              signal
            );
          }
        }

        if (!finalAssistant) {
          finalAssistant = await stream.result();
        }

        this._state.streamingMessage = undefined;
        this._state.messages = [...this._state.messages, finalAssistant];
        await this.emit({ type: "message_end", message: finalAssistant }, signal);

        const toolCalls = finalAssistant.content.filter(
          (part): part is ToolCall => part.type === "toolCall"
        );

        const toolResults: ToolResultMessage[] = [];

        if (
          toolCalls.length === 0 ||
          finalAssistant.stopReason === "error" ||
          finalAssistant.stopReason === "aborted"
        ) {
          await this.emit(
            { type: "turn_end", message: finalAssistant, toolResults },
            signal
          );
          break;
        }

        // Execute tool calls sequentially with beforeToolCall / afterToolCall hooks
        for (const tc of toolCalls) {
          if (signal.aborted) break;
          const tool = this._state.tools.find((t) => t.name === tc.name);
          const agentContext: AgentContext = {
            systemPrompt: this._state.systemPrompt,
            messages: [...this._state.messages],
            tools: [...this._state.tools],
          };

          let isError = false;
          let result: AgentToolResult<any> = {
            content: [{ type: "text", text: "" }],
            details: undefined,
          };

          if (this.beforeToolCall) {
            const gate = await this.beforeToolCall(
              {
                assistantMessage: finalAssistant,
                toolCall: tc,
                args: tc.arguments,
                context: agentContext,
              },
              signal
            );
            if (gate?.block) {
              isError = true;
              result = {
                content: [
                  {
                    type: "text",
                    text: gate.reason || "Tool execution blocked by host safety gate.",
                  },
                ],
                details: { blocked: true },
              };
            }
          }

          if (!isError) {
            this._state.pendingToolCalls.add(tc.id);
            await this.emit(
              {
                type: "tool_execution_start",
                toolCallId: tc.id,
                toolName: tc.name,
                args: tc.arguments,
              },
              signal
            );

            if (!tool) {
              isError = true;
              result = {
                content: [{ type: "text", text: `Tool not found: ${tc.name}` }],
                details: { notFound: true },
              };
            } else {
              try {
                result = await tool.execute(tc.id, tc.arguments, signal);
              } catch (err) {
                isError = true;
                const errText = err instanceof Error ? err.message : String(err);
                result = {
                  content: [{ type: "text", text: errText }],
                  details: { error: errText },
                };
              }
            }

            this._state.pendingToolCalls.delete(tc.id);

            if (this.afterToolCall) {
              const override = await this.afterToolCall(
                {
                  assistantMessage: finalAssistant,
                  toolCall: tc,
                  args: tc.arguments,
                  result,
                  isError,
                  context: agentContext,
                },
                signal
              );
              if (override) {
                if (override.content) result.content = override.content;
                if (override.details !== undefined) result.details = override.details;
                if (override.isError !== undefined) isError = override.isError;
              }
            }

            await this.emit(
              {
                type: "tool_execution_end",
                toolCallId: tc.id,
                toolName: tc.name,
                result,
                isError,
              },
              signal
            );
          }

          const trMsg: ToolResultMessage = {
            role: "toolResult",
            toolCallId: tc.id,
            toolName: tc.name,
            content: result.content as TextContent[],
            details: result.details,
            isError,
            timestamp: Date.now(),
          };
          toolResults.push(trMsg);
          this._state.messages = [...this._state.messages, trMsg];
          await this.emit({ type: "message_start", message: trMsg }, signal);
          await this.emit({ type: "message_end", message: trMsg }, signal);
        }

        await this.emit(
          { type: "turn_end", message: finalAssistant, toolResults },
          signal
        );
      }
    } finally {
      this._state.isStreaming = false;
      this._state.streamingMessage = undefined;
      this.abortController = null;
      await this.emit({ type: "agent_end", messages: [...this._state.messages] }, signal);
    }
  }
}
