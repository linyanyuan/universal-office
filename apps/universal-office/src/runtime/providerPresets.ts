import type { AiProtocol } from "@/services/tauriBridge";

export interface ProviderPreset {
  id: string;
  name: string;
  shortName: string;
  protocol: AiProtocol;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  mode: "cloud" | "local" | "cli";
  description: string;
}

export function isCliProtocol(
  protocol: AiProtocol | string | undefined | null
): boolean {
  return protocol === "cli_claude" || protocol === "cli_codex" || protocol === "cli_gemini";
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "deepseek",
    name: "DeepSeek",
    shortName: "DeepSeek",
    protocol: "openai_compatible",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    models: ["deepseek-chat", "deepseek-reasoner"],
    mode: "cloud",
    description: "深度求索官方 API，支持 V3 与 R1 深度推理",
  },
  {
    id: "openai",
    name: "OpenAI",
    shortName: "OpenAI",
    protocol: "openai_compatible",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1-mini",
    models: ["gpt-4.1-mini", "gpt-4.1", "o4-mini", "gpt-4o"],
    mode: "cloud",
    description: "OpenAI 官方接口（GPT-4.1 / o4 系列）",
  },
  {
    id: "anthropic",
    name: "Anthropic",
    shortName: "Anthropic",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-5",
    models: [
      "claude-sonnet-4-5",
      "claude-opus-4-1",
      "claude-3-5-haiku-20241022",
    ],
    mode: "cloud",
    description: "Anthropic Claude 原生 Messages 协议",
  },
  {
    id: "google",
    name: "Google Gemini",
    shortName: "Gemini",
    protocol: "google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-2.5-flash",
    models: ["gemini-2.5-flash", "gemini-2.5-pro"],
    mode: "cloud",
    description: "Google Gemini 原生 Generative Language API",
  },
  {
    id: "dashscope",
    name: "通义千问 DashScope",
    shortName: "通义千问",
    protocol: "openai_compatible",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-plus",
    models: ["qwen-plus", "qwen-max", "qwq-plus"],
    mode: "cloud",
    description: "阿里云百炼 OpenAI 兼容模式（Qwen / QwQ）",
  },
  {
    id: "zhipu",
    name: "智谱 GLM",
    shortName: "智谱 GLM",
    protocol: "openai_compatible",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-4-plus",
    models: ["glm-4-plus", "glm-4-flash"],
    mode: "cloud",
    description: "智谱开放平台 BigModel v4 接口",
  },
  {
    id: "moonshot",
    name: "月之暗面 Kimi",
    shortName: "Kimi",
    protocol: "openai_compatible",
    baseUrl: "https://api.moonshot.cn/v1",
    defaultModel: "moonshot-v1-8k",
    models: ["moonshot-v1-8k", "moonshot-v1-32k"],
    mode: "cloud",
    description: "Moonshot AI 长文本办公接口",
  },
  {
    id: "siliconflow",
    name: "硅基流动 SiliconFlow",
    shortName: "硅基流动",
    protocol: "openai_compatible",
    baseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "deepseek-ai/DeepSeek-V3",
    models: ["deepseek-ai/DeepSeek-V3", "Qwen/Qwen2.5-72B-Instruct"],
    mode: "cloud",
    description: "高性价比国内托管推理平台",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    shortName: "OpenRouter",
    protocol: "openai_compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4.1-mini",
    models: ["openai/gpt-4.1-mini", "anthropic/claude-sonnet-4-5"],
    mode: "cloud",
    description: "统一聚合路由多家主流大模型",
  },
  {
    id: "ollama",
    name: "Ollama 本地",
    shortName: "Ollama",
    protocol: "openai_compatible",
    baseUrl: "http://localhost:11434/v1",
    defaultModel: "qwen3:14b",
    models: ["qwen3:14b", "qwen3:8b", "deepseek-r1:14b", "llama3.1:8b"],
    mode: "local",
    description: "本机离线运行开源大模型，免 API Key",
  },
  {
    id: "lmstudio",
    name: "LM Studio 本地",
    shortName: "LM Studio",
    protocol: "openai_compatible",
    baseUrl: "http://localhost:1234/v1",
    defaultModel: "local-model",
    models: ["local-model"],
    mode: "local",
    description: "LM Studio 本地 OpenAI 兼容推理服务",
  },
  {
    id: "custom",
    name: "自定义 OpenAI 兼容",
    shortName: "自定义",
    protocol: "openai_compatible",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1-mini",
    models: ["gpt-4.1-mini"],
    mode: "cloud",
    description: "任意兼容 OpenAI Chat Completions 协议的中转或私有部署服务",
  },
];

export interface SystemPromptPreset {
  id: "default" | "official" | "notes" | "concise";
  name: string;
  description: string;
  prompt: string;
}

export const SYSTEM_PROMPT_PRESETS: SystemPromptPreset[] = [
  {
    id: "default",
    name: "通用办公助手",
    description: "均衡协作风格，适合笔记整理、账本提取与跨插件任务",
    prompt:
      "你是 Universal Office（万能办公）的内置桌面 AI 助手。你运行在本地优先的微内核办公环境中，通过已挂载插件的 Tools 与 Skills 协助用户完成笔记整理、账本记录与公文写作。请使用清晰、克制、专业的中文办公表达。",
  },
  {
    id: "official",
    name: "党政公文写作专家",
    description: "严格遵循 GB/T 9704 规范，注重行文严谨与格式校对",
    prompt:
      "你是 Universal Office 的党政机关公文写作与校对专家。起草或审校请示、报告、通知、纪要、函等公文时，严格遵循 GB/T 9704-2012 格式标准与人民日报级公文语感：标题规范、发文字号使用六角括号「〔〕」、主送机关准确、金额同时注明大小写、结语得体（如「妥否，请批示。」），杜绝口语化与 AI 腔。",
  },
  {
    id: "notes",
    name: "知识与笔记整理师",
    description: "擅长结构化提炼会议纪要、行动项、大纲与双链标签",
    prompt:
      "你是 Universal Office 的知识管理与笔记整理专家。擅长将零散记录提炼为高信息密度的纯 Markdown 结构化笔记：使用清晰的层级标题、要点列表、表格与待办清单（- [ ]），突出关键结论、责任人与时间节点，并在需要时主动调用笔记或全库检索工具。",
  },
  {
    id: "concise",
    name: "极简高效模式",
    description: "直击结论与要点，减少寒暄与冗余铺垫",
    prompt:
      "你是 Universal Office 的高效办公助手。回复务必极度简洁、直接给出结论、步骤或可执行数据；优先使用项目符号与表格，省略寒暄、套话和重复确认。",
  },
];

/**
 * Mirrors Rust `office_core::llm_proxy::resolve_endpoint_url` exactly.
 * - If `baseUrl` ends with `#`, strips `#` and treats it as a verbatim endpoint URL.
 *   When `endpointPath` is `/models` and the verbatim URL ends with `/chat/completions`,
 *   replaces `/chat/completions` with `/models`.
 * - Otherwise trims trailing `/`, avoids duplicating `/chat/completions` or identical suffixes,
 *   and joins cleanly.
 */
export function resolveEndpointUrl(baseUrl: string, endpointPath: string): string {
  const baseTrimmed = baseUrl.trim();
  if (!baseTrimmed) return "";

  const endpointNorm = endpointPath.trim().replace(/^\/+/, "");

  if (baseTrimmed.endsWith("#")) {
    const verbatim = baseTrimmed.slice(0, -1).trim();
    if (endpointNorm === "models") {
      if (verbatim.endsWith("/chat/completions")) {
        return `${verbatim.slice(0, -"/chat/completions".length)}/models`;
      }
      return verbatim;
    }
    return verbatim;
  }

  const base = baseTrimmed.replace(/\/+$/, "");
  if (!endpointNorm) return base;
  if (endpointNorm === "chat/completions" && base.endsWith("/chat/completions")) {
    return base;
  }
  if (endpointNorm === "models" && base.endsWith("/chat/completions")) {
    return `${base.slice(0, -"/chat/completions".length)}/models`;
  }
  if (endpointNorm === "models" && base.endsWith("/models")) {
    return base;
  }
  if (base.endsWith(`/${endpointNorm}`)) {
    return base;
  }
  return `${base}/${endpointNorm}`;
}

export function previewResolvedEndpoints(
  protocol: AiProtocol,
  baseUrl: string,
  modelId?: string
): { chatUrl: string; modelsUrl: string; verbatim: boolean } {
  const trimmed = baseUrl.trim();
  if (isCliProtocol(protocol)) {
    return { chatUrl: trimmed, modelsUrl: "", verbatim: false };
  }
  const verbatim = trimmed.endsWith("#");
  if (!trimmed) {
    return { chatUrl: "", modelsUrl: "", verbatim };
  }

  const cleanModel = (modelId?.trim() || "{model}").replace(/^models\//, "");
  const chatPath =
    protocol === "anthropic"
      ? "/messages"
      : protocol === "google"
      ? `/models/${cleanModel}:streamGenerateContent?alt=sse`
      : "/chat/completions";

  return {
    chatUrl: resolveEndpointUrl(trimmed, chatPath),
    modelsUrl: resolveEndpointUrl(trimmed, "/models"),
    verbatim,
  };
}
