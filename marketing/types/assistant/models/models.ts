// Baked snapshot of the model configs the /home/api-pricing page needs.
//
// The full SUPPORTED_MODEL_CONFIGS in front is assembled from many provider
// sub-files behind a deep dependency chain (io-ts, zod, GCS-generated custom
// models, ...). Marketing only needs (modelId, displayName, providerId) to render
// the pricing table, so we keep a flat snapshot here instead of importing front.
//
// Keep in sync with front/types/assistant/models (SUPPORTED_MODEL_CONFIGS) and
// front/lib/api/assistant/token_pricing.ts when models are added or removed.
import type { ModelConfig } from "@marketing/types/assistant/models/types";

export type StaticModelIdType = string;
export type ImageModelIdType = string;

export const SUPPORTED_MODEL_CONFIGS: ReadonlyArray<ModelConfig> = [
  {
    modelId: "gpt-5.1",
    displayName: "GPT 5.1",
    providerId: "openai",
  },
  {
    modelId: "gpt-5.2",
    displayName: "GPT 5.2",
    providerId: "openai",
  },
  {
    modelId: "gpt-5.4-mini",
    displayName: "GPT-5.4 Mini",
    providerId: "openai",
  },
  {
    modelId: "gpt-5.4",
    displayName: "GPT 5.4",
    providerId: "openai",
  },
  {
    modelId: "gpt-5.5",
    displayName: "GPT 5.5",
    providerId: "openai",
  },
  {
    modelId: "gpt-5.6-sol",
    displayName: "GPT 5.6 Sol",
    providerId: "openai",
  },
  {
    modelId: "gpt-5.6-terra",
    displayName: "GPT 5.6 Terra",
    providerId: "openai",
  },
  {
    modelId: "gpt-5.6-luna",
    displayName: "GPT 5.6 Luna",
    providerId: "openai",
  },
  {
    modelId: "gpt-5.4-nano",
    displayName: "GPT-5.4 Nano",
    providerId: "openai",
  },
  {
    modelId: "gpt-5",
    displayName: "GPT 5",
    providerId: "openai",
  },
  {
    modelId: "gpt-5-mini",
    displayName: "GPT-5 Mini",
    providerId: "openai",
  },
  {
    modelId: "gpt-5-nano",
    displayName: "GPT-5 Nano",
    providerId: "openai",
  },
  {
    modelId: "claude-opus-4-6",
    displayName: "Claude Opus 4.6",
    providerId: "anthropic",
  },
  {
    modelId: "claude-opus-4-7",
    displayName: "Claude Opus 4.7",
    providerId: "anthropic",
  },
  {
    modelId: "claude-opus-4-8",
    displayName: "Claude Opus 4.8",
    providerId: "anthropic",
  },
  {
    modelId: "claude-opus-5",
    displayName: "Claude Opus 5",
    providerId: "anthropic",
  },
  {
    modelId: "claude-fable-5",
    displayName: "Claude Fable 5",
    providerId: "anthropic",
  },
  {
    modelId: "claude-sonnet-4-6",
    displayName: "Claude Sonnet 4.6",
    providerId: "anthropic",
  },
  {
    modelId: "claude-sonnet-5",
    displayName: "Claude Sonnet 5",
    providerId: "anthropic",
  },
  {
    modelId: "claude-haiku-4-5-20251001",
    displayName: "Claude 4.5 Haiku",
    providerId: "anthropic",
  },
  {
    modelId: "mistral-large-latest",
    displayName: "Mistral Large",
    providerId: "mistral",
  },
  {
    modelId: "mistral-medium-3-5",
    displayName: "Mistral Medium 3.5",
    providerId: "mistral",
  },
  {
    modelId: "mistral-small-latest",
    displayName: "Mistral Small",
    providerId: "mistral",
  },
  {
    modelId: "codestral-latest",
    displayName: "Mistral Codestral",
    providerId: "mistral",
  },
  {
    modelId: "gemini-3.1-flash-lite",
    displayName: "Gemini 3.1 Flash Lite",
    providerId: "google_ai_studio",
  },
  {
    modelId: "gemini-3.1-pro-preview",
    displayName: "Gemini 3.1 Pro (Preview)",
    providerId: "google_ai_studio",
  },
  {
    modelId: "gemini-3.5-flash-lite",
    displayName: "Gemini 3.5 Flash Lite",
    providerId: "google_ai_studio",
  },
  {
    modelId: "gemini-3.5-flash",
    displayName: "Gemini 3.5 Flash",
    providerId: "google_ai_studio",
  },
  {
    modelId: "gemini-3.6-flash",
    displayName: "Gemini 3.6 Flash",
    providerId: "google_ai_studio",
  },
  {
    modelId: "deepseek-chat",
    displayName: "DeepSeek (V3)",
    providerId: "deepseek",
  },
  {
    modelId: "accounts/fireworks/models/glm-5p3",
    displayName: "GLM 5.3 (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/glm-5p3-flash",
    displayName: "GLM 5.3 Flash (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/minimax-m3",
    displayName: "MiniMax M3 (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/minimax-m3p1-flash",
    displayName: "MiniMax M3.1 Flash (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/nemotron-3-ultra-nvfp4",
    displayName: "Nemotron 3 Ultra (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b",
    displayName: "Nemotron 3.5 Lightning 30B (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/kimi-k3p1-pro",
    displayName: "Kimi K3.1 Pro (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/qwen3p8-max",
    displayName: "Qwen 3.8 Max (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/qwen4-max",
    displayName: "Qwen 4 Max (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/qwen3p8-2p4t-a95b",
    displayName: "Qwen 3.8 2.4T A95B (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/deepseek-v4p1-flash",
    displayName: "DeepSeek V4.1 Flash (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/deepseek-v4p1-flash-1017",
    displayName: "DeepSeek V4.1 Flash (1017) (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/ember-1",
    displayName: "Ember-1 (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/inkling-2-small",
    displayName: "Inkling 2 Small (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/inkling-2-mini",
    displayName: "Inkling 2 Mini (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/muse-spark-open",
    displayName: "Muse Spark Open (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/hy4-flash",
    displayName: "Hy4 Flash (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "accounts/fireworks/models/kimi-k3",
    displayName: "Kimi K3 (Fireworks)",
    providerId: "fireworks",
  },
  {
    modelId: "glm-5p3",
    displayName: "UDAY Anant (Free)",
    providerId: "z_ai",
  },
  {
    modelId: "grok-4.5",
    displayName: "Grok 4.5",
    providerId: "xai",
  },
  {
    modelId: "noop",
    displayName: "Noop",
    providerId: "noop",
  },
  {
    modelId: "nova-pro",
    displayName: "Nova Pro",
    providerId: "bedrock",
  },
  {
    modelId: "nova-lite",
    displayName: "Nova Lite",
    providerId: "bedrock",
  },
  {
    modelId: "nova-micro",
    displayName: "Nova Micro",
    providerId: "bedrock",
  },
  {
    modelId: "nova-2-lite",
    displayName: "Nova 2 Lite",
    providerId: "bedrock",
  },
  {
    modelId: "gemma-3-4b",
    displayName: "Gemma 3 4B",
    providerId: "bedrock",
  },
  {
    modelId: "gemma-3-12b",
    displayName: "Gemma 3 12B",
    providerId: "bedrock",
  },
  {
    modelId: "gemma-3-27b",
    displayName: "Gemma 3 27B",
    providerId: "bedrock",
  },
  {
    modelId: "minimax-m2",
    displayName: "MiniMax M2",
    providerId: "bedrock",
  },
  {
    modelId: "minimax-m2p1",
    displayName: "MiniMax M2.1",
    providerId: "bedrock",
  },
  {
    modelId: "minimax-m2p5",
    displayName: "MiniMax M2.5",
    providerId: "bedrock",
  },
  {
    modelId: "devstral-2-123b",
    displayName: "Devstral 2 123B",
    providerId: "bedrock",
  },
  {
    modelId: "magistral-small-2509",
    displayName: "Magistral Small",
    providerId: "bedrock",
  },
  {
    modelId: "ministral-3-3b",
    displayName: "Ministral 3 3B",
    providerId: "bedrock",
  },
  {
    modelId: "ministral-3-8b",
    displayName: "Ministral 3 8B",
    providerId: "bedrock",
  },
  {
    modelId: "ministral-3-14b",
    displayName: "Ministral 3 14B",
    providerId: "bedrock",
  },
  {
    modelId: "mistral-large-2402",
    displayName: "Mistral Large 2 (2402)",
    providerId: "bedrock",
  },
  {
    modelId: "kimi-k2p5",
    displayName: "Kimi K2.5",
    providerId: "bedrock",
  },
  {
    modelId: "kimi-k2-thinking",
    displayName: "Kimi K2 Thinking",
    providerId: "bedrock",
  },
  {
    modelId: "nemotron-nano-12b-v2",
    displayName: "Nemotron Nano 12B v2",
    providerId: "bedrock",
  },
  {
    modelId: "nemotron-nano-3-30b",
    displayName: "Nemotron Nano 3 30B",
    providerId: "bedrock",
  },
  {
    modelId: "nemotron-nano-9b-v2",
    displayName: "Nemotron Nano 9B v2",
    providerId: "bedrock",
  },
  {
    modelId: "nemotron-super-3-120b",
    displayName: "Nemotron Super 3 120B",
    providerId: "bedrock",
  },
  {
    modelId: "gpt-oss-120b",
    displayName: "GPT-OSS 120B",
    providerId: "bedrock",
  },
  {
    modelId: "gpt-oss-20b",
    displayName: "GPT-OSS 20B",
    providerId: "bedrock",
  },
  {
    modelId: "qwen3-235b-a22b",
    displayName: "Qwen3 235B A22B",
    providerId: "bedrock",
  },
  {
    modelId: "qwen3-32b",
    displayName: "Qwen3 32B",
    providerId: "bedrock",
  },
  {
    modelId: "qwen3-coder-30b",
    displayName: "Qwen3 Coder 30B",
    providerId: "bedrock",
  },
  {
    modelId: "qwen3-coder-480b",
    displayName: "Qwen3 Coder 480B",
    providerId: "bedrock",
  },
  {
    modelId: "qwen3-coder-next",
    displayName: "Qwen3 Coder Next",
    providerId: "bedrock",
  },
  {
    modelId: "qwen3-next-80b",
    displayName: "Qwen3 Next 80B",
    providerId: "bedrock",
  },
  {
    modelId: "qwen3-vl-235b",
    displayName: "Qwen3 VL 235B",
    providerId: "bedrock",
  },
  {
    modelId: "glm-4-7",
    displayName: "GLM 4.7",
    providerId: "bedrock",
  },
  {
    modelId: "glm-4-7-flash",
    displayName: "GLM 4.7 Flash",
    providerId: "bedrock",
  },
  {
    modelId: "glm-5",
    displayName: "GLM 5",
    providerId: "bedrock",
  },
  {
    modelId: "ergo-1",
    displayName: "Ergo 1",
    providerId: "bedrock",
  },
  {
    modelId: "deepseek-v3",
    displayName: "DeepSeek V3",
    providerId: "bedrock",
  },
  {
    modelId: "kimi-k3-bedrock",
    displayName: "Kimi K3 (Bedrock)",
    providerId: "bedrock",
  },
  {
    modelId: "kimi-k31-bedrock",
    displayName: "Kimi K3.1 (Bedrock)",
    providerId: "bedrock",
  },
];
