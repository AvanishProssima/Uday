import { PREFERRED_LARGE_MODEL_CONFIGS } from "@app/lib/api/assistant/model_preferences";
import { isProviderWhitelisted } from "@app/lib/api/assistant/provider_whitelist";
import { getUdayManagedProviderIds } from "@app/lib/api/provider_credentials";
import { config as regionConfig } from "@app/lib/api/regions/config";
import { isModelEnabled } from "@app/lib/assistant";
import type { Authenticator } from "@app/lib/auth";
import type { UserMessageModel } from "@app/lib/models/agent/conversation";
import { isByokTransitioningPlan } from "@app/lib/plans/plan_codes";
import { CLAUDE_4_5_HAIKU_DEFAULT_MODEL_CONFIG } from "@app/types/assistant/models/anthropic";
import {
  GLM47FLASH_MODEL_CONFIG,
  NOVALITE_MODEL_CONFIG,
} from "@app/types/assistant/models/bedrock";
import { GEMINI_3_5_FLASH_MODEL_CONFIG } from "@app/types/assistant/models/google_ai_studio";
import { MISTRAL_SMALL_MODEL_CONFIG } from "@app/types/assistant/models/mistral";
import { isModelId } from "@app/types/assistant/models/models";
import { GPT_5_MINI_MODEL_CONFIG } from "@app/types/assistant/models/openai";
import {
  BYOK_MODEL_PROVIDER_IDS,
  isByokProviderId,
  isModelProviderId,
  MODEL_PROVIDER_IDS,
} from "@app/types/assistant/models/providers";
import { isReasoningEffort } from "@app/types/assistant/models/reasoning";
import type {
  ModelConfigurationType,
  ModelProviderIdType,
  ReasoningEffort,
  ResolvedRequestedModel,
} from "@app/types/assistant/models/types";
import { GROK_4_5_MODEL_CONFIG } from "@app/types/assistant/models/xai";
import type { WhitelistableFeature } from "@app/types/shared/feature_flags";

export function getWhitelistedProviders(
  auth: Authenticator
): Set<ModelProviderIdType> {
  const owner = auth.getNonNullableWorkspace();
  const plan = auth.getNonNullablePlan();
  const whiteListedProviders = new Set<ModelProviderIdType>(
    owner.whiteListedProviders ?? MODEL_PROVIDER_IDS
  );

  // noop never sees user data, always whitelisted.
  whiteListedProviders.add("noop");

  if (!plan.isByok) {
    return whiteListedProviders;
  }

  // For BYOK_TRANSITIONING workspaces, we fall back on Uday-managed keys for BYOK providers when
  // the customer hasn't configured their own. Whitelist all BYOK providers so they remain available
  // even if not yet configured.
  if (isByokTransitioningPlan(plan)) {
    const allByokProviderIds = new Set<ModelProviderIdType>(
      BYOK_MODEL_PROVIDER_IDS
    );
    allByokProviderIds.add("noop");

    return allByokProviderIds;
  }

  const providersHealth = auth.providersHealth();

  // Overlay semantics: only healthy stored keys count as configured — an
  // invalid key cannot serve, so it must not surface the provider (the
  // platform floor may still do so when the deployment stages a key).
  const configuredProviders = new Set(
    MODEL_PROVIDER_IDS.filter(
      (providerId) =>
        isByokProviderId(providerId) && providersHealth?.[providerId] === true
    )
  );

  // noop never needs credentials.
  configuredProviders.add("noop");

  // Overlay semantics (Uday BYOK): platform-managed providers stay available
  // alongside customer-configured ones — enabling BYOK takes nothing away.
  // A platform provider counts as managed only when its serving key is
  // actually staged in this deployment's env (e.g. bedrock rides the LiteLLM
  // proxy master key).
  const udayConfiguredProviders = getUdayManagedProviderIds();
  udayConfiguredProviders.add("noop");

  return whiteListedProviders.intersection(
    configuredProviders.union(udayConfiguredProviders)
  );
}

export { isProviderWhitelisted } from "@app/lib/api/assistant/provider_whitelist";

export function isProviderWhitelistedForAuth(
  auth: Authenticator,
  providerId: ModelProviderIdType
): boolean {
  return isProviderWhitelisted(getWhitelistedProviders(auth), providerId);
}

type ModelEnablementContext = Parameters<typeof isModelEnabled>[1];

function getModelEnablementContext(
  auth: Authenticator,
  excludeProviders: ReadonlySet<ModelProviderIdType> = new Set(),
  featureFlags: WhitelistableFeature[] = []
): ModelEnablementContext {
  const owner = auth.getNonNullableWorkspace();

  return {
    featureFlags,
    plan: auth.plan(),
    regionalModelsOnly: owner.regionalModelsOnly,
    region: regionConfig.getCurrentRegion(),
    whitelistedProviders:
      getWhitelistedProviders(auth).difference(excludeProviders),
  };
}

// Returns the first candidate model that is enabled for the workspace. This is
// the canonical way to pick a model from a preference-ordered list: it runs the
// exact same isModelEnabled predicate (provider whitelist plus plan, region and
// feature-flag availability) that is enforced when a message is posted, so the
// chosen model can never be rejected later as "not supported". It falls through
// to the next candidate instead.
//
// The workspace feature flags must be passed in: selection happens in
// synchronous global-agent builders where they are not otherwise in scope, and
// using the real flags here is what keeps this check identical to the one
// enforced at message time rather than a second, divergent check.
export function selectEnabledModel(
  auth: Authenticator,
  candidates: ModelConfigurationType[],
  {
    featureFlags,
    excludeProviders = new Set(),
  }: {
    featureFlags: WhitelistableFeature[];
    excludeProviders?: ReadonlySet<ModelProviderIdType>;
  }
): ModelConfigurationType | null {
  const context = getModelEnablementContext(
    auth,
    excludeProviders,
    featureFlags
  );

  return candidates.find((m) => isModelEnabled(m, context)) ?? null;
}

// Fast/small picks lead with models this deployment actually serves through
// the LiteLLM proxy (Bedrock-hosted). The upstream defaults (Mistral Small via
// the native Mistral API, Gemini via Google AI Studio, OpenAI/Anthropic/xAI
// natives) have no staged provider keys and no proxy model groups here, so
// any list that resolved to one failed at generation time — found live as
// "Unable to generate a schedule. Please try rephrasing." for every input on
// the agent trigger schedule form (schedule generation and the agent/template
// suggestion generators consume these lists directly; web summarization
// prefers hardcoded providers and is NOT healed by this reorder). GLM 4.7
// Flash and Nova Lite were verified live through the proxy, including the
// forced `set_schedule` tool call the cron generator relies on —
// deepseek-chat answers a forced tool_choice in plain text and must not lead
// these lists. The upstream picks stay in place and self-heal if their
// providers are ever staged. Both servable leads are largeModel:true, so a
// non-upgraded plan still falls through to the unservable upstream picks —
// no largeModel:false config is servable in this deployment; "enabled"
// (whitelist+plan+region) ≠ "servable" (credentials/endpoint exist) remains
// a known gap.
const ORDERED_FAST_MODEL_CONFIGS: ModelConfigurationType[] = [
  GLM47FLASH_MODEL_CONFIG,
  NOVALITE_MODEL_CONFIG,
  MISTRAL_SMALL_MODEL_CONFIG,
  GEMINI_3_5_FLASH_MODEL_CONFIG,
];

export function getFastestWhitelistedModel(
  auth: Authenticator
): ModelConfigurationType | null {
  const context = getModelEnablementContext(auth);

  return (
    ORDERED_FAST_MODEL_CONFIGS.find((m) => isModelEnabled(m, context)) ??
    _getSmallWhitelistedModel(context)
  );
}

export function getSmallWhitelistedModel(
  auth: Authenticator,
  excludeProviders: ReadonlySet<ModelProviderIdType> = new Set(),
  { featureFlags = [] }: { featureFlags?: WhitelistableFeature[] } = {}
): ModelConfigurationType | null {
  return _getSmallWhitelistedModel(
    getModelEnablementContext(auth, excludeProviders, featureFlags)
  );
}

export function getLargeWhitelistedModel(
  auth: Authenticator,
  excludeProviders: ReadonlySet<ModelProviderIdType> = new Set(),
  {
    forBatch = false,
    featureFlags = [],
  }: { forBatch?: boolean; featureFlags?: WhitelistableFeature[] } = {}
): ModelConfigurationType | null {
  return _getLargeWhitelistedModel(
    getModelEnablementContext(auth, excludeProviders, featureFlags),
    { forBatch }
  );
}

const ORDERED_SMALL_MODEL_CONFIGS: ModelConfigurationType[] = [
  GLM47FLASH_MODEL_CONFIG,
  NOVALITE_MODEL_CONFIG,
  GPT_5_MINI_MODEL_CONFIG,
  CLAUDE_4_5_HAIKU_DEFAULT_MODEL_CONFIG,
  GEMINI_3_5_FLASH_MODEL_CONFIG,
  MISTRAL_SMALL_MODEL_CONFIG,
  GROK_4_5_MODEL_CONFIG,
];

function _getSmallWhitelistedModel(
  context: ModelEnablementContext
): ModelConfigurationType | null {
  return (
    ORDERED_SMALL_MODEL_CONFIGS.find((m) => isModelEnabled(m, context)) ?? null
  );
}

function _getLargeWhitelistedModel(
  context: ModelEnablementContext,
  { forBatch: hasBatch }: { forBatch?: boolean } = {}
): ModelConfigurationType | null {
  return (
    PREFERRED_LARGE_MODEL_CONFIGS.find(
      (m) =>
        isModelEnabled(m, context) && (!hasBatch || m.supportsBatchProcessing)
    ) ?? null
  );
}

function isResolvedModel(m: {
  providerId: string | null;
  modelId: string | null;
  reasoningEffort: string | null;
}): m is ResolvedRequestedModel {
  return (
    m.providerId !== null &&
    m.modelId !== null &&
    m.reasoningEffort !== null &&
    isModelProviderId(m.providerId) &&
    isModelId(m.modelId) &&
    isReasoningEffort(m.reasoningEffort as ReasoningEffort)
  );
}

export function resolvedModelFromUserMessageRow(
  row: UserMessageModel
): ResolvedRequestedModel | null {
  const { requestedProviderId, requestedModelId, requestedReasoningEffort } =
    row;
  const resolvedModel = {
    providerId: requestedProviderId,
    modelId: requestedModelId,
    reasoningEffort: requestedReasoningEffort,
  };
  if (!isResolvedModel(resolvedModel)) {
    return null;
  }

  return resolvedModel;
}

// Rebuilds a `ResolvedRequestedModel` from the raw agent|user-message columns, or null
// when no override was stored (or the stored values fail validation). Values are
// written by the resolver above, so validation is defensive.
export function resolvedModelFromAgentMessageRow(row: {
  resolvedProviderId: string | null;
  resolvedModelId: string | null;
  resolvedReasoningEffort: string | null;
}): ResolvedRequestedModel | null {
  const { resolvedProviderId, resolvedModelId, resolvedReasoningEffort } = row;
  const resolvedModel = {
    providerId: resolvedProviderId,
    modelId: resolvedModelId,
    reasoningEffort: resolvedReasoningEffort,
  };
  if (!isResolvedModel(resolvedModel)) {
    return null;
  }

  return resolvedModel;
}
