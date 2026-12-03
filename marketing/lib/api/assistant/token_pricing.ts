// Model IDs are kept as `string` here — marketing only needs the pricing data,
// not the strongly-typed model id union which lives behind a deeper dependency
// chain in front.
type StaticModelIdType = string;
type ImageModelIdType = string;
type ModelIdType = string;

// All pricing are in USD per million tokens (equivalent to micro-USD per token).
type TokenPricingRates = {
  input: number;
  output: number;
  // Optional cached-token pricing.
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
};

type PricingEntry = TokenPricingRates & {
  long_context?: TokenPricingRates & {
    prompt_token_threshold: number;
  };
};

export const UDAY_MARKUP_PERCENT = 30;

// Maximum discount percent that can be applied to credit purchases.
// A discount above this threshold would result in selling below cost.
// Formula: (1 - 1 / (1 + MARKUP/100)) * 100
// With 30% markup: (1 - 1/1.30) * 100 ≈ 23.08%
export const MAX_DISCOUNT_PERCENT = Math.ceil(
  (1 - 1 / (1 + UDAY_MARKUP_PERCENT / 100)) * 100
);

// Pricing for current models (USD per million tokens - equivalent to micro-USD per token)
// This record contains all static model IDs. Custom models use default pricing.
const CURRENT_MODEL_PRICING: Record<StaticModelIdType, PricingEntry> = {
  // https://openai.com/api/pricing
  "gpt-5.6-sol": {
    input: 5.0,
    output: 30.0,
    cache_creation_input_tokens: 6.25,
    cache_read_input_tokens: 0.5,
  },
  // https://openai.com/api/pricing
  "gpt-5.6-terra": {
    input: 2.5,
    output: 15.0,
    cache_creation_input_tokens: 3.125,
    cache_read_input_tokens: 0.25,
  },
  // https://openai.com/api/pricing
  "gpt-5.6-luna": {
    input: 1.0,
    output: 6.0,
    cache_creation_input_tokens: 1.25,
    cache_read_input_tokens: 0.1,
  },
  // https://openai.com/api/pricing
  "gpt-5.5": {
    input: 5.0,
    output: 30.0,
    cache_read_input_tokens: 0.5,
  },
  "gpt-5.4": {
    input: 2.5,
    output: 15.0,
    cache_read_input_tokens: 0.25,
  },
  // https://openai.com/api/pricing/
  "gpt-5.4-mini": {
    input: 0.75,
    output: 4.5,
    cache_read_input_tokens: 0.075,
  },
  // https://openai.com/api/pricing/
  "gpt-5.4-nano": {
    input: 0.2,
    output: 1.25,
    cache_read_input_tokens: 0.02,
  },
  "gpt-5.2": {
    input: 1.75,
    output: 14.0,
    cache_read_input_tokens: 0.175,
  },
  "gpt-5.1": {
    input: 1.25,
    output: 10.0,
    cache_read_input_tokens: 0.125,
  },
  "gpt-5": {
    input: 1.25,
    output: 10.0,
    cache_read_input_tokens: 0.125,
  },
  "gpt-5-mini": {
    input: 0.25,
    output: 2.0,
    cache_read_input_tokens: 0.025,
  },
  "gpt-5-nano": {
    input: 0.05,
    output: 0.4,
    cache_read_input_tokens: 0.005,
  },
  "gpt-4-turbo": {
    input: 10.0,
    output: 30.0,
  },
  "gpt-3.5-turbo": {
    input: 1.5,
    output: 2.0,
  },
  "gpt-4o-mini": {
    input: 0.15,
    output: 0.6,
  },
  "gpt-4o": {
    input: 2.5,
    output: 10.0,
  },
  "gpt-4o-2024-08-06": {
    input: 2.5,
    output: 10.0,
    cache_read_input_tokens: 1.25,
  },
  o1: {
    input: 15.0,
    output: 60.0,
  },
  "o1-mini": {
    input: 3.0,
    output: 12.0,
    cache_read_input_tokens: 1.5,
  },
  o3: {
    input: 15.0,
    output: 60.0,
  },
  "o3-mini": {
    input: 1.1,
    output: 4.4,
  },
  "o4-mini": {
    input: 1.1,
    output: 4.4,
  },
  "gpt-4.1-mini-2025-04-14": {
    input: 0.4,
    output: 1.6,
  },
  "gpt-4.1-2025-04-14": {
    input: 2.0,
    output: 8.0,
  },
  "claude-4-opus-20250514": {
    input: 15.0,
    output: 75.0,
    cache_creation_input_tokens: 18.75,
    cache_read_input_tokens: 1.5,
  },
  "claude-4-sonnet-20250514": {
    input: 3.0,
    output: 15.0,
    cache_creation_input_tokens: 3.75,
    cache_read_input_tokens: 0.3,
  },
  "claude-opus-4-5-20251101": {
    input: 5.0,
    output: 25.0,
    cache_creation_input_tokens: 6.25,
    cache_read_input_tokens: 0.5,
  },
  "claude-opus-4-6": {
    input: 5.0,
    output: 25.0,
    cache_creation_input_tokens: 6.25,
    cache_read_input_tokens: 0.5,
  },
  "claude-opus-4-7": {
    input: 5.0,
    output: 25.0,
    cache_creation_input_tokens: 6.25,
    cache_read_input_tokens: 0.5,
  },
  "claude-opus-4-8": {
    input: 5.0,
    output: 25.0,
    cache_creation_input_tokens: 6.25,
    cache_read_input_tokens: 0.5,
  },
  "claude-opus-5": {
    input: 5.0,
    output: 25.0,
    cache_creation_input_tokens: 6.25,
    cache_read_input_tokens: 0.5,
  },
  // https://platform.claude.com/docs/en/about-claude/models/overview
  "claude-fable-5": {
    input: 10.0,
    output: 50.0,
    cache_creation_input_tokens: 12.5,
    cache_read_input_tokens: 1.0,
  },
  "claude-sonnet-4-6": {
    input: 3.0,
    output: 15.0,
    cache_creation_input_tokens: 3.75,
    cache_read_input_tokens: 0.3,
  },
  // TODO(2026-08-31): intro pricing ends; revert to standard rates
  // (input 3.0, output 15.0, cache_creation 3.75, cache_read 0.3).
  "claude-sonnet-5": {
    input: 2.0,
    output: 10.0,
    cache_creation_input_tokens: 2.5,
    cache_read_input_tokens: 0.2,
  },
  "claude-3-opus-20240229": {
    input: 15.0,
    output: 75.0,
    cache_creation_input_tokens: 18.75,
    cache_read_input_tokens: 1.5,
  },
  "claude-3-5-sonnet-20240620": {
    input: 3.0,
    output: 15.0,
    cache_creation_input_tokens: 3.75,
    cache_read_input_tokens: 0.3,
  },
  "claude-3-5-sonnet-20241022": {
    input: 3.0,
    output: 15.0,
    cache_creation_input_tokens: 3.75,
    cache_read_input_tokens: 0.3,
  },
  "claude-3-7-sonnet-20250219": {
    input: 3.0,
    output: 15.0,
    cache_creation_input_tokens: 3.75,
    cache_read_input_tokens: 0.3,
  },
  "claude-3-haiku-20240307": {
    input: 0.25,
    output: 1.25,
    cache_creation_input_tokens: 0.3,
    cache_read_input_tokens: 0.03,
  },
  "claude-3-5-haiku-20241022": {
    input: 1.0,
    output: 5.0,
    cache_creation_input_tokens: 1.25,
    cache_read_input_tokens: 0.1,
  },
  "claude-haiku-4-5-20251001": {
    input: 1.0,
    output: 5.0,
    cache_creation_input_tokens: 1.25,
    cache_read_input_tokens: 0.1,
  },
  "mistral-large-latest": {
    input: 2.0,
    output: 6.0,
  },
  "mistral-medium": {
    input: 2.5,
    output: 7.5,
  },
  // No cache pricing published by Mistral for medium 3.5 as of 2026-05-19.
  "mistral-medium-3-5": {
    input: 1.5,
    output: 7.5,
  },
  "mistral-small-latest": {
    input: 0.9,
    output: 2.8,
  },
  "codestral-latest": {
    input: 0.9,
    output: 2.8,
  },
  // Conservative: pricing is 2/12 for first 200k tokens
  // then 4/18 beyond that.
  "gemini-3-pro-preview": {
    input: 4,
    output: 18,
  },
  // Gemini 3.1 Pro: same pricing structure as 3 Pro (2/12 for <=200k, 4/18 for >200k)
  // Using conservative pricing for the higher tier
  "gemini-3.1-pro-preview": {
    input: 4,
    output: 18,
  },
  "gemini-3-flash-preview": {
    input: 0.5,
    output: 3.0,
    cache_read_input_tokens: 0.05,
  },
  // Flat pricing as of 2026-05-19 launch (no <=/>200k tiered SKU).
  "gemini-3.5-flash": {
    input: 1.5,
    output: 9.0,
    cache_read_input_tokens: 0.15,
  },
  // https://ai.google.dev/gemini-api/docs/pricing (2026-07-25): output-only
  // cut vs 3.5 Flash (input unchanged at $1.50, output $9.0 -> $7.5).
  "gemini-3.6-flash": {
    input: 1.5,
    output: 7.5,
    cache_read_input_tokens: 0.15,
  },
  "gemini-2.5-flash": {
    input: 0.15,
    output: 0.6,
  },
  "gemini-2.5-flash-lite": {
    input: 0.075,
    output: 0.3,
  },
  "gemini-3.1-flash-lite": {
    input: 0.25,
    output: 1.5,
    cache_read_input_tokens: 0.025,
  },
  "gemini-3.5-flash-lite": {
    input: 0.25,
    output: 1.5,
    cache_read_input_tokens: 0.025,
  },
  // Deprecated: superseded by gemini-3.1-flash-lite. Kept until existing agents are migrated.
  "gemini-3.1-flash-lite-preview": {
    input: 0.25,
    output: 1.5,
    cache_read_input_tokens: 0.025,
  },
  "gemini-2.5-pro": {
    input: 1.25,
    output: 15.0,
  },
  "meta-llama/Llama-3.3-70B-Instruct-Turbo": {
    input: 0.88,
    output: 0.88,
  },
  "Qwen/Qwen2.5-Coder-32B-Instruct": {
    input: 0.5,
    output: 0.5,
  },
  "Qwen/QwQ-32B-Preview": {
    input: 0.5,
    output: 0.5,
  },
  "Qwen/Qwen2-72B-Instruct": {
    input: 0.9,
    output: 0.9,
  },
  "deepseek-ai/DeepSeek-V3": {
    input: 0.27,
    output: 1.1,
  },
  "deepseek-chat": {
    input: 0.14,
    output: 0.28,
  },
  // https://fireworks.ai/models/fireworks/deepseek-v3p2
  // https://fireworks.ai/models/deepseek-ai/deepseek-v4-pro
  // https://fireworks.ai/models/fireworks/kimi-k2-instruct-0905
  // https://fireworks.ai/models/fireworks/kimi-k2p5
  // https://fireworks.ai/models/fireworks/kimi-k2p6
  // https://docs.fireworks.ai/serverless/pricing
  "accounts/fireworks/models/kimi-k3": {
    input: 3.75,
    output: 18.75,
    cache_read_input_tokens: 0.375,
  },
  // https://app.fireworks.ai/models/fireworks/minimax-m2p5
  // https://app.fireworks.ai/models/fireworks/glm-5
  // https://fireworks.ai/models/fireworks/glm-5p2
  // Z.ai PaaS list rates (coding plan bills credits, not tokens) —
  // display only. https://models.dev/providers/zai
  "accounts/fireworks/models/glm-5p3": {
    input: 1.4,
    output: 4.4,
    cache_read_input_tokens: 0.26,
  },
  "accounts/fireworks/models/glm-5p3-flash": {
    input: 0.15,
    output: 0.5,
    cache_read_input_tokens: 0.03,
  },
  "accounts/fireworks/models/minimax-m3": {
    input: 0.3,
    output: 1.2,
    cache_read_input_tokens: 0.06,
  },
  "accounts/fireworks/models/minimax-m3p1-flash": {
    input: 0.3,
    output: 1.2,
    cache_read_input_tokens: 0.06,
  },
  "accounts/fireworks/models/nemotron-3-ultra-nvfp4": {
    input: 0.6,
    output: 2.4,
    cache_read_input_tokens: 0.12,
  },
  "accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b": {
    input: 0.05,
    output: 0.2,
    cache_read_input_tokens: 0.01,
  },
  "accounts/fireworks/models/kimi-k3p1-pro": {
    input: 2.0,
    output: 10.0,
    cache_read_input_tokens: 0.2,
  },
  "accounts/fireworks/models/qwen3p8-max": {
    input: 2.0,
    output: 6.0,
    cache_read_input_tokens: 0.25,
  },
  "accounts/fireworks/models/qwen4-max": {
    input: 2.0,
    output: 6.0,
    cache_read_input_tokens: 0.25,
  },
  "accounts/fireworks/models/qwen3p8-2p4t-a95b": {
    input: 2.0,
    output: 6.0,
    cache_read_input_tokens: 0.25,
  },
  "accounts/fireworks/models/deepseek-v4p1-flash": {
    input: 0.3,
    output: 1.2,
    cache_read_input_tokens: 0.006,
  },
  "accounts/fireworks/models/deepseek-v4p1-flash-1017": {
    input: 0.3,
    output: 1.2,
    cache_read_input_tokens: 0.006,
  },
  "accounts/fireworks/models/ember-1": {
    input: 3.0,
    output: 15.0,
    cache_read_input_tokens: 0.3,
  },
  "accounts/fireworks/models/inkling-2-small": {
    input: 0.3,
    output: 1.2,
    cache_read_input_tokens: 0.06,
  },
  "accounts/fireworks/models/inkling-2-mini": {
    input: 0.15,
    output: 0.6,
    cache_read_input_tokens: 0.03,
  },
  "accounts/fireworks/models/muse-spark-open": {
    input: 1.25,
    output: 4.25,
    cache_read_input_tokens: 0.15,
  },
  "accounts/fireworks/models/hy4-flash": {
    input: 0.15,
    output: 0.5,
    cache_read_input_tokens: 0.03,
  },
  "ergo-1": {
    input: 1.0,
    output: 4.0,
  },
  "deepseek-v3": {
    input: 0.5,
    output: 1.5,
  },
  "kimi-k3-bedrock": {
    input: 3.0,
    output: 15.0,
  },
  "kimi-k31-bedrock": {
    input: 2.0,
    output: 10.0,
  },
  "glm-5p3": {
    input: 1.4,
    output: 4.4,
  },
  "grok-3-latest": {
    input: 2.0,
    output: 10.0,
  },
  "grok-3-mini-latest": {
    input: 0.2,
    output: 1.0,
  },
  // https://docs.x.ai/developers/models/grok-4.5
  "grok-4.5": {
    input: 2.0,
    output: 6.0,
    cache_read_input_tokens: 0.3,
    long_context: {
      prompt_token_threshold: 200_000,
      input: 4.0,
      output: 12.0,
      cache_read_input_tokens: 0.6,
    },
  },
  "grok-4-latest": {
    input: 1.25,
    output: 2.5,
  },
  // Retired May 15, 2026 — redirected to grok-4.3 by xAI at these rates.
  "grok-4-1-fast-reasoning-latest": {
    input: 1.25,
    output: 2.5,
  },
  "grok-4-1-fast-non-reasoning-latest": {
    input: 1.25,
    output: 2.5,
  },
  "grok-4-fast-non-reasoning-latest": {
    input: 1.25,
    output: 2.5,
  },
  "grok-4-fast-reasoning-latest": {
    input: 1.25,
    output: 2.5,
  },
  noop: {
    input: 0,
    output: 0,
  },
};

const IMAGE_MODEL_PRICING: Record<string, PricingEntry> = {
  "gemini-3-pro-image-preview": {
    input: 20.0,
    output: 120.0,
  },
  // https://ai.google.dev/gemini-api/docs/pricing
  "gemini-3.1-flash-image-preview": {
    input: 0.25,
    output: 60.0,
  },
  // https://platform.openai.com/docs/pricing
  "gpt-image-1.5": {
    input: 8.0,
    output: 32.0,
  },
  // https://developers.openai.com/api/docs/pricing
  "gpt-image-2": {
    input: 8.0,
    output: 30.0,
  },
};

// Pricing for legacy/deprecated models that are no longer in BaseModelIdType.
// These are kept to ensure we can still compute token usage for historical runs.
const LEGACY_MODEL_PRICING: Record<string, PricingEntry> = {
  "gpt-4-32k": {
    input: 60.0,
    output: 120.0,
  },
  "gpt-4": {
    input: 30.0,
    output: 60.0,
  },
  "gpt-4-turbo-2024-04-09": {
    input: 10.0,
    output: 30.0,
  },
  "gpt-4-0125-preview": {
    input: 10.0,
    output: 30.0,
  },
  "gpt-4-1106-preview": {
    input: 10.0,
    output: 30.0,
  },
  "gpt-4-vision-preview": {
    input: 10.0,
    output: 30.0,
  },
  "gpt-3.5-turbo-16k-0613": {
    input: 3.0,
    output: 4.0,
  },
  "gpt-3.5-turbo-0301": {
    input: 1.5,
    output: 2.0,
  },
  "gpt-3.5-turbo-0125": {
    input: 0.5,
    output: 1.5,
  },
  "gpt-3.5-turbo-16k": {
    input: 1.5,
    output: 2.0,
  },
  "gpt-3.5-turbo-instruct": {
    input: 1.5,
    output: 2.0,
  },
  "gpt-3.5-turbo-0613": {
    input: 1.5,
    output: 2.0,
  },
  "gpt-4o-mini-2024-07-18": {
    input: 0.15,
    output: 0.6,
  },
  "gpt-4o-2024-11-20": {
    input: 2.5,
    output: 10.0,
  },
  "gpt-4o-2024-05-13": {
    input: 5.0,
    output: 15.0,
  },
  "o1-preview": {
    input: 15.0,
    output: 60.0,
  },
  "o1-preview-2024-09-12": {
    input: 15.0,
    output: 60.0,
  },
  "o1-mini-2024-09-12": {
    input: 3.0,
    output: 12.0,
  },
  "claude-3-sonnet-20240229": {
    input: 3.0,
    output: 15.0,
  },
  "claude-3-5-sonnet-latest": {
    input: 3.0,
    output: 15.0,
  },
  "claude-4-sonnet-latest": {
    input: 3.0,
    output: 15.0,
  },
  "claude-4-opus-latest": {
    input: 15.0,
    output: 75.0,
  },
  "mistral-embed": {
    input: 0.1,
    output: 0.1,
  },
  "babbage-002": {
    input: 0.4,
    output: 0.4,
  },
  "davinci-002": {
    input: 2.0,
    output: 2.0,
  },
  "gpt-3.5-turbo-1106": {
    input: 1.0,
    output: 2.0,
  },
  "open-mistral-7b": {
    input: 0.25,
    output: 0.25,
  },
  "open-mixtral-8x7b": {
    input: 0.7,
    output: 0.7,
  },
  "mistral-small-2402": {
    input: 0.9,
    output: 2.8,
  },
  "codestral-2405": {
    input: 0.9,
    output: 2.8,
  },
  "open-mixtral-8x22b": {
    input: 1.9,
    output: 5.6,
  },
  "mistral-medium-2312": {
    input: 2.5,
    output: 7.5,
  },
  "mistral-large-2402": {
    input: 3.8,
    output: 11.3,
  },
  "mistral-large-2407": {
    input: 3.0,
    output: 9.0,
  },
  "o1-2024-12-17": {
    input: 15.0,
    output: 60.0,
  },
};

// Combined pricing record for all models (current + legacy + image).
// This is the exported record used throughout the codebase.
export const MODEL_PRICING: Record<string, PricingEntry> = {
  ...CURRENT_MODEL_PRICING,
  ...IMAGE_MODEL_PRICING,
  ...LEGACY_MODEL_PRICING,

  // Bedrock expansion 2026-09-07: entries below are priced from the AWS Price
  // List bulk API (AmazonBedrock offer, ap-southeast-2 on-demand standard
  // tier): https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrock/current/ap-southeast-2/index.csv
  "nova-pro": {
    input: 0.84,
    output: 3.36,
  },
  "nova-lite": {
    input: 0.063,
    output: 0.252,
  },
  "nova-micro": {
    input: 0.037,
    output: 0.148,
  },
  "nova-2-lite": {
    input: 0.32,
    output: 2.63,
  },
  "gemma-3-4b": {
    input: 0.0412,
    output: 0.0824,
  },
  "gemma-3-12b": {
    input: 0.0927,
    output: 0.2987,
  },
  "gemma-3-27b": {
    input: 0.2369,
    output: 0.3914,
  },
  "minimax-m2": {
    input: 0.309,
    output: 1.236,
  },
  "minimax-m2p1": {
    input: 0.31,
    output: 1.24,
  },
  "minimax-m2p5": {
    input: 0.31,
    output: 1.24,
  },
  "devstral-2-123b": {
    input: 0.41,
    output: 2.06,
  },
  "magistral-small-2509": {
    input: 0.515,
    output: 1.545,
  },
  "ministral-3-3b": {
    input: 0.103,
    output: 0.103,
  },
  "ministral-3-8b": {
    input: 0.1545,
    output: 0.1545,
  },
  "ministral-3-14b": {
    input: 0.206,
    output: 0.206,
  },
  "mistral-large-2402": {
    input: 5.2,
    output: 15.6,
  },
  "kimi-k2-thinking": {
    input: 0.618,
    output: 2.575,
  },
  "nemotron-nano-12b-v2": {
    input: 0.206,
    output: 0.618,
  },
  "nemotron-nano-3-30b": {
    input: 0.0618,
    output: 0.2472,
  },
  "nemotron-nano-9b-v2": {
    input: 0.0618,
    output: 0.2369,
  },
  "nemotron-super-3-120b": {
    input: 0.15,
    output: 0.67,
  },
  "gpt-oss-120b": {
    input: 0.1545,
    output: 0.618,
  },
  "gpt-oss-20b": {
    input: 0.0721,
    output: 0.309,
  },
  "qwen3-235b-a22b": {
    input: 0.2266,
    output: 0.9064,
  },
  "qwen3-32b": {
    input: 0.1545,
    output: 0.618,
  },
  "qwen3-coder-30b": {
    input: 0.1545,
    output: 0.618,
  },
  "qwen3-coder-480b": {
    input: 0.4635,
    output: 1.854,
  },
  "qwen3-coder-next": {
    input: 0.52,
    output: 1.24,
  },
  "qwen3-next-80b": {
    input: 0.1442,
    output: 1.236,
  },
  "qwen3-vl-235b": {
    input: 0.5459,
    output: 2.7398,
  },
  "glm-4-7": {
    input: 0.62,
    output: 2.27,
  },
  "glm-4-7-flash": {
    input: 0.07,
    output: 0.41,
  },
  "glm-5": {
    input: 1.03,
    output: 3.3,
  },
};

// If model is not found in the MODEL_PRICING, use the default pricing.
const DEFAULT_PRICING_MODEL_ID: StaticModelIdType = "gpt-4o";

const DEFAULT_PRICING = MODEL_PRICING[DEFAULT_PRICING_MODEL_ID];

// This discount factor applies to OpenAi, Anthropic, Google and Mistral
const BATCH_DISCOUNT_FACTOR = 0.5;

/**
 * Calculate the cost in micro USD for token usage.
 * Note: promptTokens currently includes cached read and cache write tokens for some providers.
 * To avoid double counting, price all promptTokens at base input rate, then adjust with deltas.
 */
export function computeTokensCostForUsageInMicroUsd({
  modelId,
  promptTokens,
  completionTokens,
  cachedTokens,
  cacheCreationTokens,
  isBatch = false,
}: {
  modelId: ModelIdType | ImageModelIdType;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number | null;
  cacheCreationTokens?: number | null;
  isBatch?: boolean;
}): number {
  const basePricing = MODEL_PRICING[modelId] ?? DEFAULT_PRICING;
  const pricing =
    basePricing.long_context &&
    promptTokens > basePricing.long_context.prompt_token_threshold
      ? basePricing.long_context
      : basePricing;

  const cachedReadTokens = cachedTokens ?? 0;
  const cacheWriteTokens = cacheCreationTokens ?? 0;

  const cachedReadRate = pricing.cache_read_input_tokens ?? pricing.input;
  const cacheWriteRate = pricing.cache_creation_input_tokens ?? pricing.input;

  const basePromptCost = promptTokens * pricing.input;
  const cachedReadDelta = cachedReadTokens * (cachedReadRate - pricing.input);
  const cacheWriteDelta = cacheWriteTokens * (cacheWriteRate - pricing.input);
  const outputCost = completionTokens * pricing.output;

  const cost = basePromptCost + cachedReadDelta + cacheWriteDelta + outputCost;

  return isBatch ? Math.round(cost * BATCH_DISCOUNT_FACTOR) : cost;
}
