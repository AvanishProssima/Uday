import type { StaticModelConfigurationType } from "./types";

export const FIREWORKS_KIMI_K3_MODEL_ID =
  "accounts/fireworks/models/kimi-k3" as const;
// Specs and pricing verified 2026-07-27 against
// https://fireworks.ai/models/fireworks/kimi-k3 (1040k context, function
// calling, image input) and https://platform.kimi.ai/docs/guide/kimi-k3-quickstart
// (JSON-schema structured output, thinking always enabled).
// US-only, like every other Fireworks-served model.
// Uday caps usable context at 256k of the model's 1040k, leaving a 192k prompt
// budget once the 64k generation reserve is taken out.
export const FIREWORKS_KIMI_K3_MODEL_CONFIG: StaticModelConfigurationType = {
  providerId: "fireworks",
  modelId: FIREWORKS_KIMI_K3_MODEL_ID,
  displayName: "Kimi K3 (Fireworks)",
  contextSize: 256_000,
  recommendedTopK: 32,
  recommendedExhaustiveTopK: 64,
  largeModel: true,
  description:
    "Moonshot AI's flagship 2.8T Mixture-of-Experts model for complex coding and long-horizon agentic work, with 256k context and vision support (served via Fireworks).",
  shortDescription: "Kimi K3 with 256k context and vision support.",
  isLegacy: false,
  isLatest: false,
  generationTokensCount: 64_000,
  supportsVision: true,
  // K3 thinks on every request, so there is no `none` tier: `light` reaches
  // Fireworks as `low`, then `medium`/`high` straight through.
  supportedReasoningEfforts: {
    none: false,
    light: true,
    medium: true,
    high: true,
  },
  defaultReasoningEffort: "light",
  // Native thinking at `light`, so no chain-of-thought meta prompt.
  useNativeLightReasoning: true,
  supportsResponseFormat: true,
  tokenizer: { type: "tiktoken", base: "o200k_base" },
  regionalAvailability: {
    "us-central1": true,
    "ap-southeast-2": true,
    "europe-west1": false,
  },
};

export const FIREWORKS_GLM5P3_MODEL_ID =
  "accounts/fireworks/models/glm-5p3" as const;
export const FIREWORKS_GLM5P3_MODEL_CONFIG: StaticModelConfigurationType = {
  providerId: "fireworks",
  modelId: "accounts/fireworks/models/glm-5p3",
  displayName: "GLM 5.3 (Fireworks)",
  contextSize: 1048576,
  recommendedTopK: 32,
  recommendedExhaustiveTopK: 64,
  largeModel: true,
  description:
    "GLM's flagship MoE model for coding and long-horizon agentic work (1M context, served via Fireworks).",
  shortDescription: "GLM 5.3 model.",
  isLegacy: false,
  isLatest: true,
  generationTokensCount: 8192,
  supportsVision: false,
  // Thinking is always on for this model, so there is no `none` tier:
  // `light` reaches Fireworks as `low`, then `medium`/`high` straight through.
  supportedReasoningEfforts: {
    none: false,
    light: true,
    medium: true,
    high: true,
  },
  defaultReasoningEffort: "light",
  // Native thinking at `light`, so no chain-of-thought meta prompt.
  useNativeLightReasoning: true,
  supportsResponseFormat: true,
  tokenizer: { type: "tiktoken", base: "o200k_base" },
  regionalAvailability: {
    "us-central1": true,
    "ap-southeast-2": true,
    "europe-west1": false,
  },
};

export const FIREWORKS_GLM5P3FLASH_MODEL_ID =
  "accounts/fireworks/models/glm-5p3-flash" as const;
export const FIREWORKS_GLM5P3FLASH_MODEL_CONFIG: StaticModelConfigurationType =
  {
    providerId: "fireworks",
    modelId: "accounts/fireworks/models/glm-5p3-flash",
    displayName: "GLM 5.3 Flash (Fireworks)",
    contextSize: 1048576,
    recommendedTopK: 32,
    recommendedExhaustiveTopK: 64,
    largeModel: true,
    description:
      "GLM's fast flagship-tier model for everyday coding and agentic tasks (1M context, served via Fireworks).",
    shortDescription: "GLM 5.3 Flash model.",
    isLegacy: false,
    isLatest: false,
    generationTokensCount: 8192,
    supportsVision: false,
    // Thinking is always on for this model, so there is no `none` tier:
    // `light` reaches Fireworks as `low`, then `medium`/`high` straight through.
    supportedReasoningEfforts: {
      none: false,
      light: true,
      medium: true,
      high: true,
    },
    defaultReasoningEffort: "light",
    // Native thinking at `light`, so no chain-of-thought meta prompt.
    useNativeLightReasoning: true,
    supportsResponseFormat: true,
    tokenizer: { type: "tiktoken", base: "o200k_base" },
    regionalAvailability: {
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": false,
    },
  };

export const FIREWORKS_MINIMAXM3_MODEL_ID =
  "accounts/fireworks/models/minimax-m3" as const;
export const FIREWORKS_MINIMAXM3_MODEL_CONFIG: StaticModelConfigurationType = {
  providerId: "fireworks",
  modelId: "accounts/fireworks/models/minimax-m3",
  displayName: "MiniMax M3 (Fireworks)",
  contextSize: 512000,
  recommendedTopK: 32,
  recommendedExhaustiveTopK: 64,
  largeModel: true,
  description:
    "MiniMax's MoE model for coding and agentic tool use (512k context, served via Fireworks).",
  shortDescription: "MiniMax M3 model.",
  isLegacy: false,
  isLatest: false,
  generationTokensCount: 8192,
  supportsVision: false,
  supportedReasoningEfforts: {
    none: true,
    light: true,
    medium: true,
    high: true,
  },
  defaultReasoningEffort: "light",
  supportsResponseFormat: true,
  tokenizer: { type: "tiktoken", base: "o200k_base" },
  regionalAvailability: {
    "us-central1": true,
    "ap-southeast-2": true,
    "europe-west1": false,
  },
};

export const FIREWORKS_MINIMAXM3P1FLASH_MODEL_ID =
  "accounts/fireworks/models/minimax-m3p1-flash" as const;
export const FIREWORKS_MINIMAXM3P1FLASH_MODEL_CONFIG: StaticModelConfigurationType =
  {
    providerId: "fireworks",
    modelId: "accounts/fireworks/models/minimax-m3p1-flash",
    displayName: "MiniMax M3.1 Flash (Fireworks)",
    contextSize: 1048576,
    recommendedTopK: 32,
    recommendedExhaustiveTopK: 64,
    largeModel: true,
    description:
      "MiniMax's fast MoE model for coding and agentic tool use (1M context, served via Fireworks).",
    shortDescription: "MiniMax M3.1 Flash model.",
    isLegacy: false,
    isLatest: true,
    generationTokensCount: 8192,
    supportsVision: false,
    supportedReasoningEfforts: {
      none: true,
      light: true,
      medium: true,
      high: true,
    },
    defaultReasoningEffort: "light",
    supportsResponseFormat: true,
    tokenizer: { type: "tiktoken", base: "o200k_base" },
    regionalAvailability: {
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": false,
    },
  };

export const FIREWORKS_NEMOTRON3ULTRA_MODEL_ID =
  "accounts/fireworks/models/nemotron-3-ultra-nvfp4" as const;
export const FIREWORKS_NEMOTRON3ULTRA_MODEL_CONFIG: StaticModelConfigurationType =
  {
    providerId: "fireworks",
    modelId: "accounts/fireworks/models/nemotron-3-ultra-nvfp4",
    displayName: "Nemotron 3 Ultra (Fireworks)",
    contextSize: 262144,
    recommendedTopK: 32,
    recommendedExhaustiveTopK: 64,
    largeModel: true,
    description:
      "NVIDIA's frontier MoE model for reasoning and agentic work (262k context, served via Fireworks).",
    shortDescription: "Nemotron 3 Ultra model.",
    isLegacy: false,
    isLatest: false,
    generationTokensCount: 8192,
    supportsVision: false,
    supportedReasoningEfforts: {
      none: true,
      light: true,
      medium: true,
      high: true,
    },
    defaultReasoningEffort: "light",
    supportsResponseFormat: true,
    tokenizer: { type: "tiktoken", base: "o200k_base" },
    regionalAvailability: {
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": false,
    },
  };

export const FIREWORKS_NEMOTRONLIGHTNING_MODEL_ID =
  "accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b" as const;
export const FIREWORKS_NEMOTRONLIGHTNING_MODEL_CONFIG: StaticModelConfigurationType =
  {
    providerId: "fireworks",
    modelId: "accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b",
    displayName: "Nemotron 3.5 Lightning 30B (Fireworks)",
    contextSize: 262144,
    recommendedTopK: 32,
    recommendedExhaustiveTopK: 64,
    largeModel: true,
    description:
      "NVIDIA's fast small MoE model for low-latency agentic work (262k context, served via Fireworks).",
    shortDescription: "Nemotron 3.5 Lightning 30B model.",
    isLegacy: false,
    isLatest: true,
    generationTokensCount: 8192,
    supportsVision: false,
    supportedReasoningEfforts: {
      none: true,
      light: true,
      medium: true,
      high: true,
    },
    defaultReasoningEffort: "light",
    supportsResponseFormat: true,
    tokenizer: { type: "tiktoken", base: "o200k_base" },
    regionalAvailability: {
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": false,
    },
  };

export const FIREWORKS_KIMIK3P1PRO_MODEL_ID =
  "accounts/fireworks/models/kimi-k3p1-pro" as const;
export const FIREWORKS_KIMIK3P1PRO_MODEL_CONFIG: StaticModelConfigurationType =
  {
    providerId: "fireworks",
    modelId: "accounts/fireworks/models/kimi-k3p1-pro",
    displayName: "Kimi K3.1 Pro (Fireworks)",
    contextSize: 1048576,
    recommendedTopK: 32,
    recommendedExhaustiveTopK: 64,
    largeModel: true,
    description:
      "Moonshot AI's pro-tier flagship for complex coding and long-horizon agentic work (1M context, served via Fireworks).",
    shortDescription: "Kimi K3.1 Pro model.",
    isLegacy: false,
    isLatest: true,
    generationTokensCount: 8192,
    supportsVision: false,
    supportedReasoningEfforts: {
      none: true,
      light: true,
      medium: true,
      high: true,
    },
    defaultReasoningEffort: "light",
    supportsResponseFormat: true,
    tokenizer: { type: "tiktoken", base: "o200k_base" },
    regionalAvailability: {
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": false,
    },
  };

export const FIREWORKS_QWEN3P8MAX_MODEL_ID =
  "accounts/fireworks/models/qwen3p8-max" as const;
export const FIREWORKS_QWEN3P8MAX_MODEL_CONFIG: StaticModelConfigurationType = {
  providerId: "fireworks",
  modelId: "accounts/fireworks/models/qwen3p8-max",
  displayName: "Qwen 3.8 Max (Fireworks)",
  contextSize: 131072,
  recommendedTopK: 32,
  recommendedExhaustiveTopK: 64,
  largeModel: true,
  description:
    "Qwen's max-tier flagship for complex reasoning and coding (131k context, served via Fireworks).",
  shortDescription: "Qwen 3.8 Max model.",
  isLegacy: false,
  isLatest: false,
  generationTokensCount: 8192,
  supportsVision: false,
  supportedReasoningEfforts: {
    none: true,
    light: true,
    medium: true,
    high: true,
  },
  defaultReasoningEffort: "light",
  supportsResponseFormat: true,
  tokenizer: { type: "tiktoken", base: "o200k_base" },
  regionalAvailability: {
    "us-central1": true,
    "ap-southeast-2": true,
    "europe-west1": false,
  },
};

export const FIREWORKS_QWEN4MAX_MODEL_ID =
  "accounts/fireworks/models/qwen4-max" as const;
export const FIREWORKS_QWEN4MAX_MODEL_CONFIG: StaticModelConfigurationType = {
  providerId: "fireworks",
  modelId: "accounts/fireworks/models/qwen4-max",
  displayName: "Qwen 4 Max (Fireworks)",
  contextSize: 262144,
  recommendedTopK: 32,
  recommendedExhaustiveTopK: 64,
  largeModel: true,
  description:
    "Qwen's next-generation max-tier flagship (262k context, served via Fireworks).",
  shortDescription: "Qwen 4 Max model.",
  isLegacy: false,
  isLatest: true,
  generationTokensCount: 8192,
  supportsVision: false,
  supportedReasoningEfforts: {
    none: true,
    light: true,
    medium: true,
    high: true,
  },
  defaultReasoningEffort: "light",
  supportsResponseFormat: true,
  tokenizer: { type: "tiktoken", base: "o200k_base" },
  regionalAvailability: {
    "us-central1": true,
    "ap-southeast-2": true,
    "europe-west1": false,
  },
};

export const FIREWORKS_QWEN3P8A95B_MODEL_ID =
  "accounts/fireworks/models/qwen3p8-2p4t-a95b" as const;
export const FIREWORKS_QWEN3P8A95B_MODEL_CONFIG: StaticModelConfigurationType =
  {
    providerId: "fireworks",
    modelId: "accounts/fireworks/models/qwen3p8-2p4t-a95b",
    displayName: "Qwen 3.8 2.4T A95B (Fireworks)",
    contextSize: 262144,
    recommendedTopK: 32,
    recommendedExhaustiveTopK: 64,
    largeModel: true,
    description:
      "Qwen's 2.4T-parameter MoE flagship for complex reasoning (262k context, served via Fireworks).",
    shortDescription: "Qwen 3.8 2.4T A95B model.",
    isLegacy: false,
    isLatest: false,
    generationTokensCount: 8192,
    supportsVision: false,
    supportedReasoningEfforts: {
      none: true,
      light: true,
      medium: true,
      high: true,
    },
    defaultReasoningEffort: "light",
    supportsResponseFormat: true,
    tokenizer: { type: "tiktoken", base: "o200k_base" },
    regionalAvailability: {
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": false,
    },
  };

export const FIREWORKS_DEEPSEEKV4P1FLASH_MODEL_ID =
  "accounts/fireworks/models/deepseek-v4p1-flash" as const;
export const FIREWORKS_DEEPSEEKV4P1FLASH_MODEL_CONFIG: StaticModelConfigurationType =
  {
    providerId: "fireworks",
    modelId: "accounts/fireworks/models/deepseek-v4p1-flash",
    displayName: "DeepSeek V4.1 Flash (Fireworks)",
    contextSize: 1048576,
    recommendedTopK: 32,
    recommendedExhaustiveTopK: 64,
    largeModel: true,
    description:
      "DeepSeek's fast V4.1 model with 1M context (served via Fireworks).",
    shortDescription: "DeepSeek V4.1 Flash model.",
    isLegacy: false,
    isLatest: false,
    generationTokensCount: 8192,
    supportsVision: false,
    supportedReasoningEfforts: {
      none: true,
      light: true,
      medium: true,
      high: true,
    },
    defaultReasoningEffort: "light",
    supportsResponseFormat: true,
    tokenizer: { type: "tiktoken", base: "o200k_base" },
    regionalAvailability: {
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": false,
    },
  };

export const FIREWORKS_DEEPSEEKV4P1FLASH1017_MODEL_ID =
  "accounts/fireworks/models/deepseek-v4p1-flash-1017" as const;
export const FIREWORKS_DEEPSEEKV4P1FLASH1017_MODEL_CONFIG: StaticModelConfigurationType =
  {
    providerId: "fireworks",
    modelId: "accounts/fireworks/models/deepseek-v4p1-flash-1017",
    displayName: "DeepSeek V4.1 Flash (1017) (Fireworks)",
    contextSize: 1048576,
    recommendedTopK: 32,
    recommendedExhaustiveTopK: 64,
    largeModel: true,
    description:
      "DeepSeek's fast V4.1 model, 1017 build, with 1M context (served via Fireworks).",
    shortDescription: "DeepSeek V4.1 Flash (1017) model.",
    isLegacy: false,
    isLatest: true,
    generationTokensCount: 8192,
    supportsVision: false,
    supportedReasoningEfforts: {
      none: true,
      light: true,
      medium: true,
      high: true,
    },
    defaultReasoningEffort: "light",
    supportsResponseFormat: true,
    tokenizer: { type: "tiktoken", base: "o200k_base" },
    regionalAvailability: {
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": false,
    },
  };

export const FIREWORKS_EMBER1_MODEL_ID =
  "accounts/fireworks/models/ember-1" as const;
export const FIREWORKS_EMBER1_MODEL_CONFIG: StaticModelConfigurationType = {
  providerId: "fireworks",
  modelId: "accounts/fireworks/models/ember-1",
  displayName: "Ember-1 (Fireworks)",
  contextSize: 1048576,
  recommendedTopK: 32,
  recommendedExhaustiveTopK: 64,
  largeModel: true,
  description:
    "Fireworks' flagship in-house model for agentic work (1M context, served via Fireworks).",
  shortDescription: "Ember-1 model.",
  isLegacy: false,
  isLatest: true,
  generationTokensCount: 8192,
  supportsVision: false,
  supportedReasoningEfforts: {
    none: true,
    light: true,
    medium: true,
    high: true,
  },
  defaultReasoningEffort: "light",
  supportsResponseFormat: true,
  tokenizer: { type: "tiktoken", base: "o200k_base" },
  regionalAvailability: {
    "us-central1": true,
    "ap-southeast-2": true,
    "europe-west1": false,
  },
};

export const FIREWORKS_INKLING2SMALL_MODEL_ID =
  "accounts/fireworks/models/inkling-2-small" as const;
export const FIREWORKS_INKLING2SMALL_MODEL_CONFIG: StaticModelConfigurationType =
  {
    providerId: "fireworks",
    modelId: "accounts/fireworks/models/inkling-2-small",
    displayName: "Inkling 2 Small (Fireworks)",
    contextSize: 1048576,
    recommendedTopK: 32,
    recommendedExhaustiveTopK: 64,
    largeModel: true,
    description:
      "Fireworks' small efficient model for everyday agentic tasks (1M context, served via Fireworks).",
    shortDescription: "Inkling 2 Small model.",
    isLegacy: false,
    isLatest: true,
    generationTokensCount: 8192,
    supportsVision: false,
    supportedReasoningEfforts: {
      none: true,
      light: true,
      medium: true,
      high: true,
    },
    defaultReasoningEffort: "light",
    supportsResponseFormat: true,
    tokenizer: { type: "tiktoken", base: "o200k_base" },
    regionalAvailability: {
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": false,
    },
  };

export const FIREWORKS_INKLING2MINI_MODEL_ID =
  "accounts/fireworks/models/inkling-2-mini" as const;
export const FIREWORKS_INKLING2MINI_MODEL_CONFIG: StaticModelConfigurationType =
  {
    providerId: "fireworks",
    modelId: "accounts/fireworks/models/inkling-2-mini",
    displayName: "Inkling 2 Mini (Fireworks)",
    contextSize: 1048576,
    recommendedTopK: 32,
    recommendedExhaustiveTopK: 64,
    largeModel: true,
    description:
      "Fireworks' mini model for fast, cheap tasks (1M context, served via Fireworks).",
    shortDescription: "Inkling 2 Mini model.",
    isLegacy: false,
    isLatest: false,
    generationTokensCount: 8192,
    supportsVision: false,
    // Thinking is always on for this model, so there is no `none` tier:
    // `light` reaches Fireworks as `low`, then `medium`/`high` straight through.
    supportedReasoningEfforts: {
      none: false,
      light: true,
      medium: true,
      high: true,
    },
    defaultReasoningEffort: "light",
    // Native thinking at `light`, so no chain-of-thought meta prompt.
    useNativeLightReasoning: true,
    supportsResponseFormat: true,
    tokenizer: { type: "tiktoken", base: "o200k_base" },
    regionalAvailability: {
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": false,
    },
  };

export const FIREWORKS_MUSESPARKOPEN_MODEL_ID =
  "accounts/fireworks/models/muse-spark-open" as const;
export const FIREWORKS_MUSESPARKOPEN_MODEL_CONFIG: StaticModelConfigurationType =
  {
    providerId: "fireworks",
    modelId: "accounts/fireworks/models/muse-spark-open",
    displayName: "Muse Spark Open (Fireworks)",
    contextSize: 1048576,
    recommendedTopK: 32,
    recommendedExhaustiveTopK: 64,
    largeModel: true,
    description:
      "Fireworks' open creative model for agentic and coding work (1M context, served via Fireworks).",
    shortDescription: "Muse Spark Open model.",
    isLegacy: false,
    isLatest: true,
    generationTokensCount: 8192,
    supportsVision: false,
    // Thinking is always on for this model, so there is no `none` tier:
    // `light` reaches Fireworks as `low`, then `medium`/`high` straight through.
    supportedReasoningEfforts: {
      none: false,
      light: true,
      medium: true,
      high: true,
    },
    defaultReasoningEffort: "light",
    // Native thinking at `light`, so no chain-of-thought meta prompt.
    useNativeLightReasoning: true,
    supportsResponseFormat: true,
    tokenizer: { type: "tiktoken", base: "o200k_base" },
    regionalAvailability: {
      "us-central1": true,
      "ap-southeast-2": true,
      "europe-west1": false,
    },
  };

export const FIREWORKS_HY4FLASH_MODEL_ID =
  "accounts/fireworks/models/hy4-flash" as const;
export const FIREWORKS_HY4FLASH_MODEL_CONFIG: StaticModelConfigurationType = {
  providerId: "fireworks",
  modelId: "accounts/fireworks/models/hy4-flash",
  displayName: "Hy4 Flash (Fireworks)",
  contextSize: 524288,
  recommendedTopK: 32,
  recommendedExhaustiveTopK: 64,
  largeModel: true,
  description:
    "Fireworks' fast hybrid model for low-latency agentic tasks (524k context, served via Fireworks).",
  shortDescription: "Hy4 Flash model.",
  isLegacy: false,
  isLatest: true,
  generationTokensCount: 8192,
  supportsVision: false,
  supportedReasoningEfforts: {
    none: true,
    light: true,
    medium: true,
    high: true,
  },
  defaultReasoningEffort: "light",
  supportsResponseFormat: true,
  tokenizer: { type: "tiktoken", base: "o200k_base" },
  regionalAvailability: {
    "us-central1": true,
    "ap-southeast-2": true,
    "europe-west1": false,
  },
};
