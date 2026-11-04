import { EnvironmentConfig } from "@app/types/shared/utils/config";

import type {
  CredentialsType,
  ProviderType,
  UdayManagedCredentialsType,
} from "../provider";

// GEN11: env access goes through EnvironmentConfig (the types/-layer variant
// of the rule — types/ must not depend on lib/api/config, see
// types/shared/feature_flags.ts for the precedent). All managed-service keys
// are optional: absent keys surface as "" and their service errors at use.
const UDAY_MANAGED_SERP_API_KEY =
  EnvironmentConfig.getOptionalEnvVariable("UDAY_MANAGED_SERP_API_KEY") ?? "";
const UDAY_MANAGED_BROWSERLESS_API_KEY =
  EnvironmentConfig.getOptionalEnvVariable(
    "UDAY_MANAGED_BROWSERLESS_API_KEY"
  ) ?? "";
const UDAY_MANAGED_FIRECRAWL_API_KEY =
  EnvironmentConfig.getOptionalEnvVariable("UDAY_MANAGED_FIRECRAWL_API_KEY") ??
  "";
const UDAY_MANAGED_ELEVENLABS_API_KEY =
  EnvironmentConfig.getOptionalEnvVariable(
    "UDAY_MANAGED_ELEVENLABS_API_KEY"
  ) ?? "";
const UDAY_MANAGED_SPIDER_API_KEY =
  EnvironmentConfig.getOptionalEnvVariable("UDAY_MANAGED_SPIDER_API_KEY") ?? "";
const UDAY_MANAGED_EXA_API_KEY =
  EnvironmentConfig.getOptionalEnvVariable("UDAY_MANAGED_EXA_API_KEY") ?? "";

export const credentialsFromProviders = (
  providers: ProviderType[]
): CredentialsType => {
  const credentials: CredentialsType = {};
  providers.forEach((provider) => {
    const config = JSON.parse(provider.config) as {
      api_key?: string;
      endpoint?: string;
      service_account?: string;
    };

    switch (provider.providerId) {
      case "openai":
        credentials["OPENAI_API_KEY"] = config.api_key;
        break;
      case "cohere":
        credentials["COHERE_API_KEY"] = config.api_key;
        break;
      case "ai21":
        credentials["AI21_API_KEY"] = config.api_key;
        break;
      case "azure_openai":
        credentials["AZURE_OPENAI_API_KEY"] = config.api_key;
        credentials["AZURE_OPENAI_ENDPOINT"] = config.endpoint;
        break;
      case "anthropic":
        credentials["ANTHROPIC_API_KEY"] = config.api_key;
        break;
      case "mistral":
        credentials["MISTRAL_API_KEY"] = config.api_key;
        break;
      case "textsynth":
        credentials["TEXTSYNTH_API_KEY"] = config.api_key;
        break;
      case "serpapi":
        credentials["SERP_API_KEY"] = config.api_key;
        break;
      case "serper":
        credentials["SERPER_API_KEY"] = config.api_key;
        break;
      case "browserlessapi":
        credentials["BROWSERLESS_API_KEY"] = config.api_key;
        break;
      case "google_ai_studio":
        credentials["GOOGLE_AI_STUDIO_API_KEY"] = config.api_key;
        break;
      case "deepseek":
        credentials["DEEPSEEK_API_KEY"] = config.api_key;
        break;
      case "fireworks":
        credentials["FIREWORKS_API_KEY"] = config.api_key;
        break;
      case "xai":
        credentials["XAI_API_KEY"] = config.api_key;
        break;
      case "firecrawl":
        credentials["FIRECRAWL_API_KEY"] = config.api_key;
        break;
      case "spider":
        credentials["SPIDER_API_KEY"] = config.api_key;
        break;
      case "exa":
        credentials["EXA_API_KEY"] = config.api_key;
        break;
    }
  });
  return credentials;
};

export const udayManagedServiceCredentials = (): UdayManagedCredentialsType => {
  return {
    SERP_API_KEY: UDAY_MANAGED_SERP_API_KEY,
    BROWSERLESS_API_KEY: UDAY_MANAGED_BROWSERLESS_API_KEY,
    FIRECRAWL_API_KEY: UDAY_MANAGED_FIRECRAWL_API_KEY,
    ELEVENLABS_API_KEY: UDAY_MANAGED_ELEVENLABS_API_KEY,
    SPIDER_API_KEY: UDAY_MANAGED_SPIDER_API_KEY,
    EXA_API_KEY: UDAY_MANAGED_EXA_API_KEY,
  };
};
