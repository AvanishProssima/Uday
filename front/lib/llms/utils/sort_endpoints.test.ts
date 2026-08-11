import {
  filterDisabledEndpoints,
  sortEndpointsByPreferredRegion,
} from "@app/lib/llms/utils/sort_endpoints";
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
  disabled?: boolean;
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
  });
});

describe("filterDisabledEndpoints", () => {
  it("drops endpoints flagged disabled", () => {
    const endpoints: TestEndpoint[] = [
      { id: "native", region: GLOBAL, host: ANTHROPIC_HOST },
      { id: "litellm", region: GLOBAL, host: LITELLM_HOST, disabled: true },
    ];

    const filtered = filterDisabledEndpoints(endpoints);

    expect(filtered.map((e) => e.id)).toEqual(["native"]);
  });

  it("keeps endpoints with disabled: false", () => {
    const endpoints: TestEndpoint[] = [
      { id: "a", region: GLOBAL, host: ANTHROPIC_HOST, disabled: false },
      { id: "b", region: GLOBAL, host: LITELLM_HOST, disabled: false },
    ];

    expect(filterDisabledEndpoints(endpoints).map((e) => e.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("keeps endpoints that don't set the flag (undefined — the default)", () => {
    const endpoints: TestEndpoint[] = [
      { id: "a", region: GLOBAL, host: ANTHROPIC_HOST },
      { id: "b", region: GLOBAL, host: LITELLM_HOST },
    ];

    expect(filterDisabledEndpoints(endpoints).map((e) => e.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("returns all when none are disabled", () => {
    const endpoints: TestEndpoint[] = [
      { id: "a", region: US, host: ANTHROPIC_HOST },
      { id: "b", region: GLOBAL, host: LITELLM_HOST, disabled: false },
    ];

    expect(filterDisabledEndpoints(endpoints)).toHaveLength(2);
  });

  it("returns [] for []", () => {
    expect(filterDisabledEndpoints([])).toEqual([]);
  });

  it("does not mutate the input array", () => {
    const endpoints: TestEndpoint[] = [
      { id: "a", region: GLOBAL, host: ANTHROPIC_HOST },
      { id: "b", region: GLOBAL, host: LITELLM_HOST, disabled: true },
    ];
    const snapshot = [...endpoints];

    filterDisabledEndpoints(endpoints);

    expect(endpoints).toEqual(snapshot);
  });

  it("ensures a disabled Bedrock alternate never wins host preference", () => {
    // The real-world case this helper exists for: a native endpoint + a
    // DISABLED litellm alternate for the same model. Even with
    // preferredHost=litellm, the disabled one is filtered out BEFORE sort, so
    // native wins and no request is routed to a dead proxy alias.
    const endpoints: TestEndpoint[] = [
      { id: "native", region: GLOBAL, host: ANTHROPIC_HOST },
      {
        id: "litellm-disabled",
        region: GLOBAL,
        host: LITELLM_HOST,
        disabled: true,
      },
    ];

    const pick = sortEndpointsByPreferredRegion(
      filterDisabledEndpoints(endpoints),
      GLOBAL,
      LITELLM_HOST
    )[0];

    expect(pick?.id).toEqual("native");
  });
});
