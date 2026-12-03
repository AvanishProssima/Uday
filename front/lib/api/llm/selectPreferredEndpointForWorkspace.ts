import config from "@app/lib/api/config";
import {
  getWorkspaceFilter,
  legacyModelIdToModel,
  PROVIDER_ID_TO_HOST,
} from "@app/lib/api/llm";
import { config as multiRegionsConfig } from "@app/lib/api/regions/config";
import type { Authenticator } from "@app/lib/auth";
import { getFeatureFlags } from "@app/lib/auth";
import { getBatchEndpoints } from "@app/lib/llms/batch";
import type { UdayBatchEndpointConstructor } from "@app/lib/llms/batch/uday_batch_endpoint";
import { getStreamEndpoints } from "@app/lib/llms/stream";
import type { UdayStreamEndpointConstructor } from "@app/lib/llms/stream/uday_stream_endpoint";
import type {
  EndpointConfig,
  Where,
  WorkspaceConfig,
} from "@app/lib/llms/types/filter";
import { REGION_MAPPING } from "@app/lib/llms/types/region_mapping";
import { sortEndpointsByPreferredRegion } from "@app/lib/llms/utils/sort_endpoints";
import type { Host } from "@app/lib/model_constructors/types/hosts";
import type { Region } from "@app/lib/model_constructors/types/regions";
import {
  isCreditPricedPlanPrefix,
  isEnterpriseOrUday,
} from "@app/lib/plans/plan_codes";
import type { ModelProviderIdType } from "@app/lib/resources/storage/models/workspace";
import type { ModelIdType } from "@app/types/assistant/models/types";

// Selects the endpoint best matching the current region for the workspace,
// shared by the stream and batch resolvers. The only thing that varies between
// the two surfaces is which registry of endpoints we filter over (`getEndpoints`)
// and the extra `filter` (e.g. `{ model: { eq: model } }`).
//
// The operator-side host preference (`PREFERRED_LLM_HOST`) is applied as a
// stable secondary sort key after region, so a Bedrock (LiteLLM) alternate for a
// model wins over its native endpoint when both are available. Unset → null →
// native-first (current behavior).
export async function selectPreferredEndpointForWorkspace<
  T extends { region: Region; host: Host },
>(
  auth: Authenticator,
  getEndpoints: (
    workspaceConfiguration: WorkspaceConfig,
    inputCondition: Where<EndpointConfig>
  ) => T[],
  filter: Where<EndpointConfig>
): Promise<T | null> {
  const plan = auth.getNonNullablePlan();
  const featureFlags = await getFeatureFlags(auth);

  const endpoints = getEndpoints(
    {
      featureFlags,
      isEnterprise: isEnterpriseOrUday(plan),
      isCreditPriced: isCreditPricedPlanPrefix(plan.code),
    },
    {
      and: [getWorkspaceFilter(auth), filter],
    }
  );

  const preferredRegion = REGION_MAPPING[multiRegionsConfig.getCurrentRegion()];
  const preferredHost = config.getPreferredLlmHost();

  return (
    sortEndpointsByPreferredRegion(
      endpoints,
      preferredRegion,
      preferredHost
    )[0] ?? null
  );
}

export async function selectPreferredStreamEndpointForWorkspace(
  auth: Authenticator,
  filter: Where<EndpointConfig>
) {
  const streamEndpoint =
    await selectPreferredEndpointForWorkspace<UdayStreamEndpointConstructor>(
      auth,
      getStreamEndpoints,
      filter
    );

  return streamEndpoint;
}

export async function selectPreferredBatchEndpointForWorkspace(
  auth: Authenticator,
  filter: Where<EndpointConfig>
) {
  const batchEndpoint =
    await selectPreferredEndpointForWorkspace<UdayBatchEndpointConstructor>(
      auth,
      getBatchEndpoints,
      filter
    );

  return batchEndpoint;
}

// Resolves a model configuration (providerId + legacy model id) to its
// preferred stream endpoint for the workspace, or null if the model id is
// unknown or no endpoint is available.
//
// Provider-aware: when the config's provider id maps to a serving host
// (PROVIDER_ID_TO_HOST), the host is pinned so two catalog configs sharing a
// bare router id (e.g. `glm-5p3` on Z.ai and on Fireworks) each resolve to
// their own endpoint instead of whatever the registry order sorts first.
export async function selectEndpointForModelConfig(
  auth: Authenticator,
  // `modelId` is a plain string: stored agents can carry ids that are no
  // longer in the catalog union, and legacyModelIdToModel is the validator.
  config: { providerId: ModelProviderIdType; modelId: string }
) {
  const model = legacyModelIdToModel(config.modelId);
  if (!model) {
    return null;
  }

  const host = PROVIDER_ID_TO_HOST[config.providerId];

  return selectPreferredStreamEndpointForWorkspace(auth, {
    model: { eq: model },
    ...(host ? { host: { eq: host } } : {}),
  });
}

// Resolves a legacy model id to its preferred stream endpoint for the
// workspace, or null if the model id is unknown or no endpoint is available.
export async function getStreamEndpointFromLegacyModelId(
  auth: Authenticator,
  modelId: ModelIdType
) {
  const model = legacyModelIdToModel(modelId);
  if (!model) {
    return null;
  }

  const endpoint = await selectPreferredStreamEndpointForWorkspace(auth, {
    model: { eq: model },
  });

  return endpoint;
}

// Resolves a legacy model id to its preferred batch endpoint for the
// workspace, or null if the model id is unknown or no endpoint is available.
export async function getBatchEndpointFromLegacyModelId(
  auth: Authenticator,
  modelId: ModelIdType
) {
  const model = legacyModelIdToModel(modelId);
  if (!model) {
    return null;
  }

  const endpoint = await selectPreferredBatchEndpointForWorkspace(auth, {
    model: { eq: model },
  });

  return endpoint;
}
