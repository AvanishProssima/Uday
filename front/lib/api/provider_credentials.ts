import config from "@app/lib/api/config";

import { type Authenticator, getFeatureFlags } from "@app/lib/auth";
import { isByokTransitioningPlan } from "@app/lib/plans/plan_codes";
import { ProviderCredentialResource } from "@app/lib/resources/provider_credential_resource";
import { MODEL_PROVIDER_IDS } from "@app/types/assistant/models/providers";
import type {
  ByokModelProviderIdType,
  ModelProviderIdType,
} from "@app/types/assistant/models/types";
import {
  type ApiKeyCredentialContentSchema,
  type LLMCredentialsType,
  PROVIDER_TO_CREDENTIAL_KEY,
  type ProviderCredentialKey,
} from "@app/types/provider_credential";
import { assertNever } from "@app/types/shared/utils/assert_never";
import { EnvironmentConfig } from "@app/types/shared/utils/config";
import assert from "assert";
import type { z } from "zod";

// Fraction of requests that use BYOK credentials during the transition period.
const BYOK_TRANSITION_BYOK_KEYS_RATIO = 1; // 100%

// Provider -> the LLM credential keys its platform-managed serving key lives
// under. Used for the overlay semantics: a BYOK workspace keeps every
// platform-managed provider whose key is actually staged in this deployment
// (bedrock rides the self-hosted LiteLLM proxy master key, not AWS creds).
const UDAY_MANAGED_PROVIDER_KEYS: Partial<
  Record<ModelProviderIdType, readonly string[]>
> = {
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  google_ai_studio: ["GOOGLE_AI_STUDIO_API_KEY"],
  // deepseek-chat is served by the litellm-hosted endpoint in this
  // deployment (the proxy master key), not a direct DeepSeek key.
  deepseek: ["DEEPSEEK_API_KEY", "LITELLM_API_KEY"],
  z_ai: ["ZAI_API_KEY"],
  mistral: ["MISTRAL_API_KEY"],
  xai: ["XAI_API_KEY"],
  fireworks: ["FIREWORKS_API_KEY"],
  bedrock: ["LITELLM_API_KEY"],
};

export function getUdayManagedProviderIds(): Set<ModelProviderIdType> {
  const env = (key: string) =>
    EnvironmentConfig.getOptionalEnvVariable(key) ?? "";

  // Iterate MODEL_PROVIDER_IDS (the source of ModelProviderIdType) and index
  // the Partial map — cast-free, unlike Object.entries which widens keys to
  // string.
  const udayManaged: ModelProviderIdType[] = [];
  for (const providerId of MODEL_PROVIDER_IDS) {
    if (
      UDAY_MANAGED_PROVIDER_KEYS[providerId]?.some(
        (k) => env(`UDAY_MANAGED_${k}`) !== ""
      )
    ) {
      udayManaged.push(providerId);
    }
  }

  return new Set(udayManaged);
}

export const MISSING_EMBEDDING_API_KEY_ERROR_MESSAGE =
  "An OpenAI API key is required to perform this action. Please configure it in your workspace settings or contact an admin.";

/**
 * Returns LLM credentials for the workspace.
 *
 * - Non-BYOK workspaces: returns system-managed keys from environment variables.
 * - BYOK workspaces: resolves customer-provided keys from OAuth credentials.
 *   - For BYOK_TRANSITIONING plan, fallback on system-managed keys if customer keys are not provided.
 *   - For all others, do not fallback.
 *
 * `OPENAI_EMBEDDING_API_KEY` is set separately from `OPENAI_API_KEY` so Uday apps
 * don't accidentally use the customer's LLM key for embeddings.
 *
 * By default, BYOK workspaces must have `OPENAI_EMBEDDING_API_KEY` configured
 * (used by search, upsert, data source creation).
 * Pass `skipEmbeddingApiKeyRequirement: true` for call sites that only need LLM
 * keys (agent loop, token counting, image generation, etc.).
 */
export async function getLlmCredentials(
  auth: Authenticator,
  { skipEmbeddingApiKeyRequirement } = {
    skipEmbeddingApiKeyRequirement: false,
  }
): Promise<LLMCredentialsType> {
  const plan = auth.getNonNullablePlan();

  const env = (key: string) =>
    EnvironmentConfig.getOptionalEnvVariable(key) ?? "";

  const UDAY_MANAGED_BYOK_PROVIDERS_API_KEYS: Record<
    ProviderCredentialKey,
    string
  > = {
    ANTHROPIC_API_KEY: env("UDAY_MANAGED_ANTHROPIC_API_KEY"),
    OPENAI_API_KEY: env("UDAY_MANAGED_OPENAI_API_KEY"),
    GOOGLE_AI_STUDIO_API_KEY: env("UDAY_MANAGED_GOOGLE_AI_STUDIO_API_KEY"),
    DEEPSEEK_API_KEY: env("UDAY_MANAGED_DEEPSEEK_API_KEY"),
    // Platform-managed Z.ai key (staged 2026-11-12): serves every workspace
    // under the UDAY Anant (Free) brand; BYOK z_ai rows still take
    // precedence for BYOK-plan workspaces.
    ZAI_API_KEY: env("UDAY_MANAGED_ZAI_API_KEY"),
  };

  const UDAY_MANAGED_OTHER_PROVIDERS_API_KEYS = {
    AZURE_OPENAI_API_KEY: env("UDAY_MANAGED_AZURE_OPENAI_API_KEY"),
    AZURE_OPENAI_ENDPOINT: env("UDAY_MANAGED_AZURE_OPENAI_ENDPOINT"),
    MISTRAL_API_KEY: env("UDAY_MANAGED_MISTRAL_API_KEY"),
    TEXTSYNTH_API_KEY: env("UDAY_MANAGED_TEXTSYNTH_API_KEY"),
    GOOGLE_AI_STUDIO_API_KEY: env("UDAY_MANAGED_GOOGLE_AI_STUDIO_API_KEY"),
    DEEPSEEK_API_KEY: env("UDAY_MANAGED_DEEPSEEK_API_KEY"),
    FIREWORKS_API_KEY: env("UDAY_MANAGED_FIREWORKS_API_KEY"),
    XAI_API_KEY: env("UDAY_MANAGED_XAI_API_KEY"),
    // LiteLLM proxy master key. BYOK stays untouched: LiteLLM uses a single
    // proxy master key (not per-workspace), so it is injected from env.
    LITELLM_API_KEY: env("UDAY_MANAGED_LITELLM_API_KEY"),
  };

  // Safer to always point to the same hosting region while we handle US first,
  // avoid region switching issues when welcoming EU BYOK workspaces later.
  const BASE_VARIABLES = {
    OPENAI_USE_EU_ENDPOINT:
      config.getRegion() === "europe-west1" ? "true" : "false",
    OPENAI_BASE_URL: env("UDAY_MANAGED_OPENAI_BASE_URL"),
    AGENT_PLATFORM_PROJECT_ID: config.getVertexAiProjectId(),
  };

  if (!plan.isByok) {
    return {
      ...BASE_VARIABLES,
      ...UDAY_MANAGED_OTHER_PROVIDERS_API_KEYS,
      ...UDAY_MANAGED_BYOK_PROVIDERS_API_KEYS,
    };
  }

  const featureFlags = await getFeatureFlags(auth);

  if (featureFlags.includes("use_uday_keys")) {
    return {
      ...BASE_VARIABLES,
      ...UDAY_MANAGED_BYOK_PROVIDERS_API_KEYS,
    };
  }

  const providerCredentials =
    await ProviderCredentialResource.listByWorkspace(auth);

  // Use healthy keys only and fallback on system keys for this specific plan only
  if (isByokTransitioningPlan(plan)) {
    const healthyCredentials = mapOauthCredentialsToLlmCredentials(
      providerCredentials
        .filter(({ isHealthy }) => isHealthy)
        .map((cred) => ({
          providerId: cred.providerId,
          content: cred.credentials,
        }))
    );

    const shouldUseByokKeys = Math.random() < BYOK_TRANSITION_BYOK_KEYS_RATIO;

    return shouldUseByokKeys
      ? {
          ...BASE_VARIABLES,
          ...UDAY_MANAGED_BYOK_PROVIDERS_API_KEYS,
          ...healthyCredentials,
        }
      : { ...BASE_VARIABLES, ...UDAY_MANAGED_BYOK_PROVIDERS_API_KEYS };
  }

  // Overlay semantics: only healthy stored keys override the platform floor
  // (an invalid key cannot serve; the transitioning branch above filters the
  // same way).
  const credentials = mapOauthCredentialsToLlmCredentials(
    providerCredentials
      .filter(({ isHealthy }) => isHealthy)
      .map((cred) => ({
        providerId: cred.providerId,
        content: cred.credentials,
      }))
  );

  // Overlay semantics (Uday BYOK): platform-managed keys remain the
  // guaranteed floor; stored customer keys override them per provider.
  const merged = {
    ...BASE_VARIABLES,
    ...UDAY_MANAGED_OTHER_PROVIDERS_API_KEYS,
    ...UDAY_MANAGED_BYOK_PROVIDERS_API_KEYS,
    ...credentials,
  };

  if (!skipEmbeddingApiKeyRequirement) {
    // Overlay semantics (spec #394 decision (a)): the embedding-key
    // assertion fires only when BOTH the stored and the platform-managed
    // OpenAI keys are absent — a staged platform OpenAI key is the
    // guaranteed fallback for embedding-dependent features (the stored-row
    // mapping sets OPENAI_EMBEDDING_API_KEY together with OPENAI_API_KEY,
    // so the disjunct only widens the platform-staged case).
    assert(
      merged.OPENAI_EMBEDDING_API_KEY || merged.OPENAI_API_KEY,
      "[BYOK] This action requires OPENAI_EMBEDDING_API_KEY to be configured."
    );
  }

  return merged;
}

function mapOauthCredentialsToLlmCredentials(
  oauthCredentials: {
    providerId: ByokModelProviderIdType;
    content: z.infer<typeof ApiKeyCredentialContentSchema>;
  }[]
): LLMCredentialsType {
  const result: LLMCredentialsType = {};

  for (const { providerId, content } of oauthCredentials) {
    switch (providerId) {
      case "openai": {
        result.OPENAI_API_KEY = content.api_key;
        result.OPENAI_EMBEDDING_API_KEY = content.api_key;
        // TODO(BYOK): add support openai EU host
        break;
      }
      case "anthropic": {
        result[PROVIDER_TO_CREDENTIAL_KEY[providerId]] = content.api_key;
        break;
      }
      case "google_ai_studio": {
        result[PROVIDER_TO_CREDENTIAL_KEY[providerId]] = content.api_key;
        break;
      }
      case "deepseek": {
        result[PROVIDER_TO_CREDENTIAL_KEY[providerId]] = content.api_key;
        break;
      }
      case "z_ai": {
        result[PROVIDER_TO_CREDENTIAL_KEY[providerId]] = content.api_key;
        break;
      }
      default:
        assertNever(providerId);
    }
  }

  return result;
}
