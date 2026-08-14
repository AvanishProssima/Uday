import type { Host } from "@app/lib/model_constructors/types/hosts";
import type { Region } from "@app/lib/model_constructors/types/regions";
import sortBy from "lodash/sortBy";

// Orders endpoints so that those matching the preferred region come first,
// preserving the relative order of the remaining endpoints (lodash `sortBy` is
// stable). Callers typically pick the first element as the best match.
//
// `preferredHost` is an optional secondary, stable sort key: when two endpoints
// tie on region (e.g. both GLOBAL, as is the case for the native + LiteLLM
// alternates of the same model), the one matching `preferredHost` wins. This is
// the "Bedrock-default, native fallback" mechanism — no explicit fallback code:
// when both native + LiteLLM endpoints exist for a model and
// `preferredHost=litellm`, LiteLLM wins; when LiteLLM isn't registered/available
// for a model, native is already first. Unset → null → host-agnostic (current
// behavior).
export function sortEndpointsByPreferredRegion<
  T extends { region: Region; host: Host },
>(
  endpoints: T[],
  preferredRegion: Region,
  preferredHost: Host | null = null
): T[] {
  return sortBy(
    endpoints,
    (endpoint) => endpoint.region !== preferredRegion,
    (endpoint) => (preferredHost && endpoint.host !== preferredHost ? 1 : 0)
  );
}
