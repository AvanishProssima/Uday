export const GPT_5_6_SOL = "gpt-5.6-sol" as const;
export const GPT_5_6_TERRA = "gpt-5.6-terra" as const;
export const GPT_5_6_LUNA = "gpt-5.6-luna" as const;
export const GPT_5_5 = "gpt-5.5" as const;
export const GPT_5_4 = "gpt-5.4" as const;
export const GPT_5_4_MINI = "gpt-5.4-mini" as const;
export const GPT_5_4_NANO = "gpt-5.4-nano" as const;
export const GPT_5_2 = "gpt-5.2" as const;
export const GPT_5 = "gpt-5" as const;
export const GPT_5_1 = "gpt-5.1" as const;
export const GPT_5_MINI = "gpt-5-mini" as const;
export const GPT_5_NANO = "gpt-5-nano" as const;

export const CLAUDE_SONNET_4_6 = "claude-sonnet-4-6" as const;
export const CLAUDE_SONNET_5 = "claude-sonnet-5" as const;
export const CLAUDE_FABLE_5 = "claude-fable-5" as const;
export const CLAUDE_OPUS_4_6 = "claude-opus-4-6" as const;
export const CLAUDE_OPUS_4_7 = "claude-opus-4-7" as const;
export const CLAUDE_OPUS_4_8 = "claude-opus-4-8" as const;
export const CLAUDE_OPUS_5 = "claude-opus-5" as const;
export const CLAUDE_HAIKU_4_5 = "claude-haiku-4-5-20251001" as const;

export const GEMINI_3_1_PRO = "gemini-3.1-pro-preview" as const;
export const GEMINI_3_5_FLASH = "gemini-3.5-flash" as const;
export const GEMINI_3_6_FLASH = "gemini-3.6-flash" as const;
export const GEMINI_3_1_FLASH_LITE = "gemini-3.1-flash-lite" as const;
export const GEMINI_3_5_FLASH_LITE = "gemini-3.5-flash-lite" as const;

export const MISTRAL_LARGE = "mistral-large-latest" as const;
export const MISTRAL_MEDIUM_3_5 = "mistral-medium-3-5" as const;
export const MISTRAL_SMALL = "mistral-small-latest" as const;
export const MISTRAL_CODESTRAL = "codestral-latest" as const;

export const DEEPSEEK_V3P2 = "deepseek-v3p2" as const;
export const DEEPSEEK_CHAT = "deepseek-chat" as const;
export const KIMI_K2P5 = "kimi-k2p5" as const;
export const KIMI_K3 = "kimi-k3" as const;
export const GLM_5 = "glm-5" as const;
export const GLM_5P2 = "glm-5p2" as const;
export const GLM_5P3 = "glm-5p3" as const;

export const GROK_4_5 = "grok-4.5" as const;

// 2026-12-03 Fireworks lineup refresh + Bedrock additions.
export const GLM_5P3_FLASH = "glm-5p3-flash" as const;
export const MINIMAXM3 = "minimax-m3" as const;
export const MINIMAXM3P1FLASH = "minimax-m3p1-flash" as const;
export const NEMOTRON3ULTRANVFP4 = "nemotron-3-ultra-nvfp4" as const;
export const NEMOTRONLIGHTNING3530BA3B =
  "nemotron-lightning-3p5-30b-a3b" as const;
export const KIMI_K3P1_PRO = "kimi-k3p1-pro" as const;
export const QWEN3P8MAX = "qwen3p8-max" as const;
export const QWEN4MAX = "qwen4-max" as const;
export const QWEN3P82P4TA95B = "qwen3p8-2p4t-a95b" as const;
export const DEEPSEEK_V4P1_FLASH = "deepseek-v4p1-flash" as const;
export const DEEPSEEK_V4P1_FLASH_1017 = "deepseek-v4p1-flash-1017" as const;
export const EMBER1 = "ember-1" as const;
export const INKLING2SMALL = "inkling-2-small" as const;
export const INKLING2MINI = "inkling-2-mini" as const;
export const MUSESPARKOPEN = "muse-spark-open" as const;
export const HY4FLASH = "hy4-flash" as const;
export const ERGO1 = "ergo-1" as const;
export const DEEPSEEK_V3 = "deepseek-v3" as const;
export const KIMIK3BEDROCK = "kimi-k3-bedrock" as const;
export const KIMIK31BEDROCK = "kimi-k31-bedrock" as const;

// Dummy model used for local/dev testing (static replies, simulated credit
// consumption). Served by the in-process noop endpoint, not an external API.
export const NOOP_MODEL = "noop" as const;

// One const per static model id (the model_constructors vocabulary).
export const NOVAPRO = "nova-pro" as const;
export const NOVALITE = "nova-lite" as const;
export const NOVAMICRO = "nova-micro" as const;
export const NOVA2LITE = "nova-2-lite" as const;
export const GEMMA34B = "gemma-3-4b" as const;
export const GEMMA312B = "gemma-3-12b" as const;
export const GEMMA327B = "gemma-3-27b" as const;
export const MINIMAXM2 = "minimax-m2" as const;
export const MINIMAXM2P1 = "minimax-m2p1" as const;
export const MINIMAXM2P5 = "minimax-m2p5" as const;
export const DEVSTRAL2123B = "devstral-2-123b" as const;
export const MAGISTRALSMALL2509 = "magistral-small-2509" as const;
export const MINISTRAL33B = "ministral-3-3b" as const;
export const MINISTRAL38B = "ministral-3-8b" as const;
export const MINISTRAL314B = "ministral-3-14b" as const;
export const MISTRALLARGE2402 = "mistral-large-2402" as const;
export const KIMIK2THINKING = "kimi-k2-thinking" as const;
export const KIMIK2P5 = "kimi-k2p5" as const;
export const NEMOTRONNANO12BV2 = "nemotron-nano-12b-v2" as const;
export const NEMOTRONNANO330B = "nemotron-nano-3-30b" as const;
export const NEMOTRONNANO9BV2 = "nemotron-nano-9b-v2" as const;
export const NEMOTRONSUPER3120B = "nemotron-super-3-120b" as const;
export const GPTOSS120B = "gpt-oss-120b" as const;
export const GPTOSS20B = "gpt-oss-20b" as const;
export const QWEN3235BA22B = "qwen3-235b-a22b" as const;
export const QWEN332B = "qwen3-32b" as const;
export const QWEN3CODER30B = "qwen3-coder-30b" as const;
export const QWEN3CODER480B = "qwen3-coder-480b" as const;
export const QWEN3CODERNEXT = "qwen3-coder-next" as const;
export const QWEN3NEXT80B = "qwen3-next-80b" as const;
export const QWEN3VL235B = "qwen3-vl-235b" as const;
export const GLM47 = "glm-4-7" as const;
export const GLM47FLASH = "glm-4-7-flash" as const;
export const GLM5 = "glm-5" as const;

export const MODELS = [
  GPT_5_6_SOL,
  GPT_5_6_TERRA,
  GPT_5_6_LUNA,
  GPT_5_5,
  GPT_5_4,
  GPT_5_4_MINI,
  GPT_5_4_NANO,
  GPT_5_2,
  GPT_5,
  GPT_5_1,
  GPT_5_MINI,
  GPT_5_NANO,
  CLAUDE_SONNET_4_6,
  CLAUDE_SONNET_5,
  CLAUDE_FABLE_5,
  CLAUDE_OPUS_4_6,
  CLAUDE_OPUS_4_7,
  CLAUDE_OPUS_4_8,
  CLAUDE_OPUS_5,
  CLAUDE_HAIKU_4_5,
  GEMINI_3_1_PRO,
  GEMINI_3_5_FLASH,
  GEMINI_3_6_FLASH,
  GEMINI_3_1_FLASH_LITE,
  GEMINI_3_5_FLASH_LITE,
  MISTRAL_LARGE,
  MISTRAL_MEDIUM_3_5,
  MISTRAL_SMALL,
  MISTRAL_CODESTRAL,
  DEEPSEEK_V3P2,
  DEEPSEEK_CHAT,
  KIMI_K2P5,
  KIMI_K3,
  GLM_5,
  GLM_5P2,
  GLM_5P3,
  GROK_4_5,
  NOVAPRO,
  NOVALITE,
  NOVAMICRO,
  NOVA2LITE,
  GEMMA34B,
  GEMMA312B,
  GEMMA327B,
  MINIMAXM2,
  MINIMAXM2P1,
  MINIMAXM2P5,
  DEVSTRAL2123B,
  MAGISTRALSMALL2509,
  MINISTRAL33B,
  MINISTRAL38B,
  MINISTRAL314B,
  MISTRALLARGE2402,
  KIMIK2THINKING,
  KIMIK2P5,
  NEMOTRONNANO12BV2,
  NEMOTRONNANO330B,
  NEMOTRONNANO9BV2,
  NEMOTRONSUPER3120B,
  GPTOSS120B,
  GPTOSS20B,
  QWEN3235BA22B,
  QWEN332B,
  QWEN3CODER30B,
  QWEN3CODER480B,
  QWEN3CODERNEXT,
  QWEN3NEXT80B,
  QWEN3VL235B,
  GLM47,
  GLM47FLASH,
  GLM5,
  GLM_5P3_FLASH,
  MINIMAXM3,
  MINIMAXM3P1FLASH,
  NEMOTRON3ULTRANVFP4,
  NEMOTRONLIGHTNING3530BA3B,
  KIMI_K3P1_PRO,
  QWEN3P8MAX,
  QWEN4MAX,
  QWEN3P82P4TA95B,
  DEEPSEEK_V4P1_FLASH,
  DEEPSEEK_V4P1_FLASH_1017,
  EMBER1,
  INKLING2SMALL,
  INKLING2MINI,
  MUSESPARKOPEN,
  HY4FLASH,
  ERGO1,
  DEEPSEEK_V3,
  KIMIK3BEDROCK,
  KIMIK31BEDROCK,
  NOOP_MODEL,
] as const;

export type Model = (typeof MODELS)[number];

export function isModel(value: string): value is Model {
  return (MODELS as readonly string[]).includes(value);
}

export const ORDERED_LARGE_MODELS = [
  CLAUDE_FABLE_5,
  CLAUDE_OPUS_5,
  CLAUDE_OPUS_4_8,
  CLAUDE_OPUS_4_7,
  CLAUDE_OPUS_4_6,
  CLAUDE_SONNET_5,
  CLAUDE_SONNET_4_6,
  GPT_5_6_SOL,
  GPT_5_5,
  GPT_5_4,
  GPT_5_2,
  GPT_5,
  GPT_5_1,
  GEMINI_3_1_PRO,
  GROK_4_5,
];
