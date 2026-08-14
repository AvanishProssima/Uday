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

// Drops endpoints flagged `disabled` (e.g. a LiteLLM/Bedrock endpoint whose
// alias has no in-region Bedrock equivalent — see ADR-002). Endpoints that
// don't set the flag (`undefined`) are kept. Apply BEFORE
// `sortEndpointsByPreferredRegion` so a disabled Bedrock alternate can never
// win the host-preference tiebreaker and route a request to a dead proxy
// alias; the model then falls back to its native endpoint. The cast keeps the
// helper generic — `disabled` is an opt-in static on the endpoint class, not a
// property every endpoint type declares.
export function filterDisabledEndpoints<T>(endpoints: T[]): T[] {
  return endpoints.filter((e) => !(e as { disabled?: boolean }).disabled);
}
