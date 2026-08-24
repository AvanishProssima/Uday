import { sortEndpointsByPreferredRegion } from "@app/lib/llms/utils/sort_endpoints";
import { STREAM_ENDPOINTS } from "@app/lib/model_constructors/stream";
import type { Host } from "@app/lib/model_constructors/types/hosts";
import {
  ANTHROPIC_HOST,
  LITELLM_HOST,
} from "@app/lib/model_constructors/types/hosts";
import { EUROPE, GLOBAL, US } from "@app/lib/model_constructors/types/regions";
import { describe, expect, it } from "vitest";

type TestEndpoint = {
  id: string;
  region: typeof EUROPE | typeof US | typeof GLOBAL;
  host: typeof ANTHROPIC_HOST | typeof LITELLM_HOST;
};

describe("sortEndpointsByPreferredRegion", () => {
  it("puts the endpoint matching the preferred region first", () => {
    const endpoints: TestEndpoint[] = [
      { id: "us", region: US, host: ANTHROPIC_HOST },
      { id: "global", region: GLOBAL, host: ANTHROPIC_HOST },
      { id: "eu", region: EUROPE, host: ANTHROPIC_HOST },
    ];

    const sorted = sortEndpointsByPreferredRegion(endpoints, EUROPE);

    expect(sorted[0]).toEqual({
      id: "eu",
      region: EUROPE,
      host: ANTHROPIC_HOST,
    });
  });

  it("moves all preferred-region endpoints ahead of the others", () => {
    const endpoints: TestEndpoint[] = [
      { id: "us", region: US, host: ANTHROPIC_HOST },
      { id: "eu-1", region: EUROPE, host: ANTHROPIC_HOST },
      { id: "global", region: GLOBAL, host: ANTHROPIC_HOST },
      { id: "eu-2", region: EUROPE, host: ANTHROPIC_HOST },
    ];

    const sorted = sortEndpointsByPreferredRegion(endpoints, EUROPE);

    expect(sorted.map((e) => e.region)).toEqual([EUROPE, EUROPE, US, GLOBAL]);
  });

  it("preserves the relative order of matching endpoints (stable sort)", () => {
    const endpoints: TestEndpoint[] = [
      { id: "eu-1", region: EUROPE, host: ANTHROPIC_HOST },
      { id: "eu-2", region: EUROPE, host: ANTHROPIC_HOST },
      { id: "us", region: US, host: ANTHROPIC_HOST },
    ];

    const sorted = sortEndpointsByPreferredRegion(endpoints, EUROPE);

    expect(sorted.map((e) => e.id)).toEqual(["eu-1", "eu-2", "us"]);
  });

  it("preserves the relative order of non-matching endpoints (stable sort)", () => {
    const endpoints: TestEndpoint[] = [
      { id: "us", region: US, host: ANTHROPIC_HOST },
      { id: "global", region: GLOBAL, host: ANTHROPIC_HOST },
      { id: "eu", region: EUROPE, host: ANTHROPIC_HOST },
    ];

    const sorted = sortEndpointsByPreferredRegion(endpoints, EUROPE);

    expect(sorted.map((e) => e.id)).toEqual(["eu", "us", "global"]);
  });

  it("keeps the original order when no endpoint matches", () => {
    const endpoints: TestEndpoint[] = [
      { id: "us", region: US, host: ANTHROPIC_HOST },
      { id: "global", region: GLOBAL, host: ANTHROPIC_HOST },
    ];

    const sorted = sortEndpointsByPreferredRegion(endpoints, EUROPE);

    expect(sorted.map((e) => e.id)).toEqual(["us", "global"]);
  });

  it("keeps the original order when every endpoint matches", () => {
    const endpoints: TestEndpoint[] = [
      { id: "eu-1", region: EUROPE, host: ANTHROPIC_HOST },
      { id: "eu-2", region: EUROPE, host: ANTHROPIC_HOST },
    ];

    const sorted = sortEndpointsByPreferredRegion(endpoints, EUROPE);

    expect(sorted.map((e) => e.id)).toEqual(["eu-1", "eu-2"]);
  });

  it("returns an empty array for no endpoints", () => {
    expect(sortEndpointsByPreferredRegion([], GLOBAL)).toEqual([]);
  });

  it("does not mutate the input array", () => {
    const endpoints: TestEndpoint[] = [
      { id: "us", region: US, host: ANTHROPIC_HOST },
      { id: "eu", region: EUROPE, host: ANTHROPIC_HOST },
    ];

    sortEndpointsByPreferredRegion(endpoints, EUROPE);

    expect(endpoints.map((e) => e.id)).toEqual(["us", "eu"]);
  });

  describe("preferredHost (secondary tiebreaker)", () => {
    // Two endpoints for the same model, both GLOBAL: native anthropic + the
    // Bedrock alternate (LiteLLM). With preferredHost=litellm, LiteLLM wins.
    it("prefers the preferred-host endpoint when regions tie", () => {
      const endpoints: TestEndpoint[] = [
        { id: "native", region: GLOBAL, host: ANTHROPIC_HOST },
        { id: "litellm", region: GLOBAL, host: LITELLM_HOST },
      ];

      const sorted = sortEndpointsByPreferredRegion(
        endpoints,
        GLOBAL,
        LITELLM_HOST
      );

      expect(sorted.map((e) => e.id)).toEqual(["litellm", "native"]);
    });

    it("leaves native first when preferredHost is null (default behavior)", () => {
      const endpoints: TestEndpoint[] = [
        { id: "native", region: GLOBAL, host: ANTHROPIC_HOST },
        { id: "litellm", region: GLOBAL, host: LITELLM_HOST },
      ];

      const sorted = sortEndpointsByPreferredRegion(endpoints, GLOBAL);

      expect(sorted.map((e) => e.id)).toEqual(["native", "litellm"]);
    });

    it("still ranks region ahead of host", () => {
      // A US native vs a GLOBAL litellm with preferredRegion=US, preferredHost
      // =litellm: the US (region match) endpoint must still come first.
      const endpoints: TestEndpoint[] = [
        { id: "us-native", region: US, host: ANTHROPIC_HOST },
        { id: "global-litellm", region: GLOBAL, host: LITELLM_HOST },
      ];

      const sorted = sortEndpointsByPreferredRegion(
        endpoints,
        US,
        LITELLM_HOST
      );

      expect(sorted.map((e) => e.id)).toEqual(["us-native", "global-litellm"]);
    });

    it("has no effect when no endpoint matches the preferred host", () => {
      const endpoints: TestEndpoint[] = [
        { id: "native-1", region: GLOBAL, host: ANTHROPIC_HOST },
        { id: "native-2", region: GLOBAL, host: ANTHROPIC_HOST },
      ];

      const sorted = sortEndpointsByPreferredRegion(
        endpoints,
        GLOBAL,
        LITELLM_HOST
      );

      expect(sorted.map((e) => e.id)).toEqual(["native-1", "native-2"]);
    });

    // The 2026-08-22 Mistral Large incident shape: the native endpoint is
    // EUROPE, its LiteLLM twin is GLOBAL, and the preferred region is GLOBAL.
    // Host preference is only a TIEBREAKER — it cannot rescue the native
    // endpoint, so the sort puts the (undeployable) proxy endpoint first.
    // This is why undeployed LiteLLM endpoints must not be registered at
    // all; see the D5 registry tripwire below.
    it("still puts the sole region-matching endpoint first even when it is the preferred-host one (the Mistral shape)", () => {
      const endpoints: TestEndpoint[] = [
        { id: "native", region: EUROPE, host: ANTHROPIC_HOST },
        { id: "litellm", region: GLOBAL, host: LITELLM_HOST },
      ];

      const sorted = sortEndpointsByPreferredRegion(
        endpoints,
        GLOBAL,
        LITELLM_HOST
      );

      expect(sorted.map((e) => e.id)).toEqual(["litellm", "native"]);
    });
  });

  describe("LiteLLM registration (D5-gated)", () => {
    // No LiteLLM-host endpoint may be registered until the proxy is actually
    // deployed (D5): the sort above puts a region-matching LiteLLM endpoint
    // FIRST under PREFERRED_LLM_HOST=litellm, and the proxy base URL has no
    // runtime fallback — a registered-but-undeployed endpoint is a dead
    // route that wins the sort (live incident L4, 2026-08-22). Re-adding
    // endpoints goes together with the D5 service deployment; update this
    // test as part of that change, deliberately.
    it("registers no LiteLLM-host endpoints before D5 deploys the proxy", () => {
      // Compare inside a helper with a widened parameter: at the compare
      // site the endpoint value type has narrowed past "litellm" (zero
      // LiteLLM endpoints registered — the type system itself proving the
      // absence; a direct compare is flagged TS2367). The helper keeps this
      // a LIVE runtime tripwire for the D5 re-add, which must flip this
      // test deliberately.
      const isLitellmHost = (host: Host): boolean => host === LITELLM_HOST;

      const litellmEndpointIds = Object.entries(STREAM_ENDPOINTS)
        .filter(([, endpoint]) => isLitellmHost(endpoint.host))
        .map(([id]) => id);

      expect(litellmEndpointIds).toEqual([]);
    });
  });
});
