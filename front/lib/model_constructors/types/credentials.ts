export type Credentials = {
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GOOGLE_AI_STUDIO_API_KEY?: string;
  AGENT_PLATFORM_PROJECT_ID?: string;
  MISTRAL_API_KEY?: string;
  FIREWORKS_API_KEY?: string;
  XAI_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  // Z.ai (Zhipu) API key. BYOK: the customer's coding-plan key arrives via the
  // provider-credential machinery; no platform-managed key exists.
  ZAI_API_KEY?: string;
  // Single master key for the self-hosted LiteLLM proxy sidecar (not per
  // workspace). Bedrock's own AWS credentials live on the proxy, not in Uday.
  LITELLM_API_KEY?: string;
};
