import type { ByokModelProviderIdType } from "@app/types/assistant/models/types";
import type { ModelId } from "@app/types/shared/model_id";
import { z } from "zod";

export type ProvidersHealth = Partial<Record<ByokModelProviderIdType, boolean>>;

export type LLMCredentialsType = {
  OPENAI_API_KEY?: string;
  OPENAI_EMBEDDING_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  OPENAI_USE_EU_ENDPOINT?: string;
  ANTHROPIC_API_KEY?: string;
  MISTRAL_API_KEY?: string;
  GOOGLE_AI_STUDIO_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  ZAI_API_KEY?: string;
  XAI_API_KEY?: string;
  // Azure OpenAI and TextSynth are not in ModelProviderIdType yet.
  AZURE_OPENAI_API_KEY?: string;
  AZURE_OPENAI_ENDPOINT?: string;
  TEXTSYNTH_API_KEY?: string;
  COHERE_API_KEY?: string;
  AI21_API_KEY?: string;
  FIREWORKS_API_KEY?: string;
  AGENT_PLATFORM_PROJECT_ID?: string;
};

export type ProviderCredentialType = {
  sId: string;
  createdAt: number;
  updatedAt: number;
  providerId: ByokModelProviderIdType;
  credentials: ApiKeyCredentialsType;
  credentialId: string;
  isHealthy: boolean;
  placeholder: string;
  editedByUserId: ModelId | null;
};

export const ApiKeyCredentialContentSchema = z.object({
  api_key: z.string(),
});

// Z.ai coding-plan keys are only served by the coding endpoint — a regular
// PaaS key answers error 1113 there, so the fixed base URL is also what makes
// key-type validation meaningful. The coding endpoint exposes no /models list,
// hence the completion-based validation on the resource.
export const ZAI_CODING_PLAN_BASE_URL = "https://api.z.ai/api/coding/paas/v4";
// Cheapest/fastest tier of the coding plan; used for the one-token validation
// completion only.
export const ZAI_VALIDATION_MODEL = "glm-5.3-flash";

export type ApiKeyCredentialsType = z.infer<
  typeof ApiKeyCredentialContentSchema
>;

export const PROVIDER_TO_CREDENTIAL_KEY = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  google_ai_studio: "GOOGLE_AI_STUDIO_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  z_ai: "ZAI_API_KEY",
} as const satisfies Record<ByokModelProviderIdType, keyof LLMCredentialsType>;

export type ProviderCredentialKey =
  (typeof PROVIDER_TO_CREDENTIAL_KEY)[keyof typeof PROVIDER_TO_CREDENTIAL_KEY];
