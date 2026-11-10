import { readFileSync } from "node:fs";
import path from "node:path";

import { UDAY_STREAM_ENDPOINTS } from "@app/lib/llms/stream";
import { REGION_MAPPING } from "@app/lib/llms/types/region_mapping";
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

  describe("ap-southeast-2 (D6): model routing identical to us-central1", () => {
    // D6 added the AWS single-region deployment value to the region union and
    // mapped it to GLOBAL — exactly what us-central1 maps to. The invariant
    // (the L4 incident class): flipping REGION from us-central1 to
    // ap-southeast-2 must not move endpoint selection by one position.
    // Record<RegionType, Region> makes a MISSING entry a type error, but a
    // WRONG value would typecheck fine — the mapping-equality case below is
    // the runtime half of that proof, and the ordering cases run the real
    // shapes under both mappings asserting identical output.
    it("maps ap-southeast-2 to GLOBAL, the same value as us-central1", () => {
      expect(REGION_MAPPING["ap-southeast-2"]).toBe(GLOBAL);
      expect(REGION_MAPPING["ap-southeast-2"]).toBe(
        REGION_MAPPING["us-central1"]
      );
    });

    const orderUnderBothMappings = (
      endpoints: TestEndpoint[],
      preferredHost: Host | null
    ): string[] => {
      const underAws = sortEndpointsByPreferredRegion(
        endpoints,
        REGION_MAPPING["ap-southeast-2"],
        preferredHost
      ).map((e) => e.id);
      const underGcpMain = sortEndpointsByPreferredRegion(
        endpoints,
        REGION_MAPPING["us-central1"],
        preferredHost
      ).map((e) => e.id);
      expect(underAws).toEqual(underGcpMain);
      return underAws;
    };

    it("keeps both-registered models on litellm via the host preference", () => {
      const order = orderUnderBothMappings(
        [
          { id: "native", region: GLOBAL, host: ANTHROPIC_HOST },
          { id: "litellm", region: GLOBAL, host: LITELLM_HOST },
        ],
        LITELLM_HOST
      );
      expect(order).toEqual(["litellm", "native"]);
    });

    it("keeps litellm-only models (the deepseek-v3p2 shape) on their single endpoint", () => {
      const order = orderUnderBothMappings(
        [{ id: "litellm-only", region: GLOBAL, host: LITELLM_HOST }],
        LITELLM_HOST
      );
      expect(order).toEqual(["litellm-only"]);
    });

    it("keeps native-only models on their single endpoint", () => {
      const order = orderUnderBothMappings(
        [{ id: "native-only", region: GLOBAL, host: ANTHROPIC_HOST }],
        LITELLM_HOST
      );
      expect(order).toEqual(["native-only"]);
    });

    it("preserves the Mistral shape (sole region match still beats host preference)", () => {
      const order = orderUnderBothMappings(
        [
          { id: "native", region: EUROPE, host: ANTHROPIC_HOST },
          { id: "litellm", region: GLOBAL, host: LITELLM_HOST },
        ],
        LITELLM_HOST
      );
      expect(order).toEqual(["litellm", "native"]);
    });

    describe("against the real registry", () => {
      it("selects the litellm twin for a both-registered model under both mappings", () => {
        const endpoints = Object.entries(STREAM_ENDPOINTS)
          .filter(([id]) => id.split("/")[1] === "claude-sonnet-4-6")
          .map(([, endpoint]) => endpoint);
        const hosts = new Set(endpoints.map((e) => e.host));
        expect(hosts.has(LITELLM_HOST)).toBe(true);
        expect(hosts.has(ANTHROPIC_HOST)).toBe(true);

        const winnerUnderAws = sortEndpointsByPreferredRegion(
          endpoints,
          REGION_MAPPING["ap-southeast-2"],
          LITELLM_HOST
        )[0];
        const winnerUnderGcpMain = sortEndpointsByPreferredRegion(
          endpoints,
          REGION_MAPPING["us-central1"],
          LITELLM_HOST
        )[0];
        expect(winnerUnderAws.id).toBe(winnerUnderGcpMain.id);
        expect(winnerUnderAws.host).toBe(LITELLM_HOST);
      });

      it("keeps litellm-only deepseek-v3p2 on its single endpoint under both mappings", () => {
        const endpoints = Object.entries(STREAM_ENDPOINTS)
          .filter(([id]) => id.split("/")[1] === "deepseek-v3p2")
          .map(([, endpoint]) => endpoint);
        // The documented D5 asymmetry: deepseek-v3p2 has NO native fallback.
        expect(endpoints).toHaveLength(1);
        expect(endpoints[0].host).toBe(LITELLM_HOST);

        const winnerUnderAws = sortEndpointsByPreferredRegion(
          endpoints,
          REGION_MAPPING["ap-southeast-2"],
          LITELLM_HOST
        )[0];
        const winnerUnderGcpMain = sortEndpointsByPreferredRegion(
          endpoints,
          REGION_MAPPING["us-central1"],
          LITELLM_HOST
        )[0];
        expect(winnerUnderAws.id).toBe(winnerUnderGcpMain.id);
      });
    });
  });

  describe("LiteLLM registration (D5-gated)", () => {
    // D5 (issue #17) DELIBERATELY flipped this lock when the proxy was
    // deployed: the registry tripwire added by the 2026-08-22 de-registration
    // (zero /litellm ids until D5) became an exact-set lock. The live
    // incident (L4) stays the reason this is enumerated: a registered-but-
    // unreachable LiteLLM endpoint wins the region sort (see the Mistral
    // shape above), so this list must only ever change TOGETHER with the
    // litellm/config.yaml alias set and the deployed proxy — never drift.
    // (The yaml also carries core's embedding-only aliases, enumerated at
    // CORE_LITELLM_EMBEDDING_ALIASES below — they are part of the same
    // never-drift contract.)
    // Compare inside a helper with a widened parameter: the compare site's
    // endpoint value type no longer proves absence (the de-registration era
    // trick); the helper keeps the host filter honest if the Host union
    // narrows again.
    const isLitellmHost = (host: Host): boolean => host === LITELLM_HOST;

    const EXPECTED_LITELLM_ENDPOINT_IDS = [
      "anthropic/claude-fable-5/global/litellm",
      "anthropic/claude-haiku-4-5-20251001/global/litellm",
      "anthropic/claude-opus-4-6/global/litellm",
      "anthropic/claude-opus-4-7/global/litellm",
      "anthropic/claude-opus-4-8/global/litellm",
      "anthropic/claude-opus-5/global/litellm",
      "anthropic/claude-sonnet-4-5-20250929/global/litellm",
      "anthropic/claude-sonnet-4-6/global/litellm",
      "anthropic/claude-sonnet-5/global/litellm",
      "bedrock/devstral-2-123b/global/litellm",
      "bedrock/gemma-3-12b/global/litellm",
      "bedrock/gemma-3-27b/global/litellm",
      "bedrock/gemma-3-4b/global/litellm",
      "bedrock/glm-4-7-flash/global/litellm",
      "bedrock/glm-4-7/global/litellm",
      "bedrock/glm-5/global/litellm",
      "bedrock/gpt-oss-120b/global/litellm",
      "bedrock/gpt-oss-20b/global/litellm",
      "bedrock/kimi-k2-thinking/global/litellm",
      "bedrock/kimi-k2p5/global/litellm",
      "bedrock/magistral-small-2509/global/litellm",
      "bedrock/minimax-m2/global/litellm",
      "bedrock/minimax-m2p1/global/litellm",
      "bedrock/minimax-m2p5/global/litellm",
      "bedrock/ministral-3-14b/global/litellm",
      "bedrock/ministral-3-3b/global/litellm",
      "bedrock/ministral-3-8b/global/litellm",
      "bedrock/mistral-7b-instruct/global/litellm",
      "bedrock/mistral-large-2402/global/litellm",
      "bedrock/mixtral-8x7b/global/litellm",
      "bedrock/nemotron-nano-12b-v2/global/litellm",
      "bedrock/nemotron-nano-3-30b/global/litellm",
      "bedrock/nemotron-nano-9b-v2/global/litellm",
      "bedrock/nemotron-super-3-120b/global/litellm",
      "bedrock/nova-2-lite/global/litellm",
      "bedrock/nova-lite/global/litellm",
      "bedrock/nova-micro/global/litellm",
      "bedrock/nova-pro/global/litellm",
      "bedrock/qwen3-235b-a22b/global/litellm",
      "bedrock/qwen3-32b/global/litellm",
      "bedrock/qwen3-coder-30b/global/litellm",
      "bedrock/qwen3-coder-480b/global/litellm",
      "bedrock/qwen3-coder-next/global/litellm",
      "bedrock/qwen3-next-80b/global/litellm",
      "bedrock/qwen3-vl-235b/global/litellm",
      "deepseek/deepseek-chat/global/litellm",
      "deepseek/deepseek-v3p2/global/litellm",
      "mistral/mistral-large-latest/global/litellm",
    ].sort();

    it("registers exactly the 48 deployed-proxy LiteLLM endpoints", () => {
      const litellmEndpointIds = Object.entries(STREAM_ENDPOINTS)
        .filter(([, endpoint]) => isLitellmHost(endpoint.host))
        .map(([id]) => id)
        .sort();

      expect(litellmEndpointIds).toEqual(EXPECTED_LITELLM_ENDPOINT_IDS);
    });

    it("registers the same 48 ids on the uday side (UDAY_STREAM_ENDPOINTS)", () => {
      // The uday registry's keys are type-constrained to STREAM_ENDPOINTS'
      // ids (Record<StreamEndpointId, ...> satisfies), but a wrong class
      // under a key — or a future weakening of that constraint — would not
      // move any type. Lock the effective set by the entries' own host.
      const udayLitellmIds = Object.entries(UDAY_STREAM_ENDPOINTS)
        .filter(([, endpoint]) => isLitellmHost(endpoint.host))
        .map(([id]) => id)
        .sort();

      expect(udayLitellmIds).toEqual(EXPECTED_LITELLM_ENDPOINT_IDS);
    });

    // The yaml alias set has a SECOND consumer besides front stream models:
    // core's data-source embeddings path (PR #305) serves two aliases
    // through the same proxy (LiteLLM → Bedrock Titan) that are NOT
    // front-registered endpoints. Enumerate them explicitly so the exact-set
    // lock below keeps its strength — a yaml alias outside
    // stream-registered ∪ this list fails (as it should: nothing fronts it),
    // and a new embedding alias added to the yaml without a matching entry
    // here fails the same way.
    const CORE_LITELLM_EMBEDDING_ALIASES = [
      "text-embedding-3-large",
      "text-embedding-3-small",
    ];

    it("locks the litellm/config.yaml alias set to the registered model ids + core embedding aliases", () => {
      // config.yaml's own header contract: "model_name (the alias) MUST
      // match the Uday model id exactly" — the proxy rejects unknown model
      // names, and a missing alias means the endpoint 404s at request time
      // while every offline gate stays green. No type system touches YAML,
      // so this is the only enforcement of the coupling the comment above
      // claims. Anchored on the list-item form so header/comment mentions
      // of model_name cannot match.
      const configYaml = readFileSync(
        // Resolved from cwd (the front/ package dir under both npm scripts
        // and CI), NOT import.meta.url: the default vite config's SSR
        // transform shims import.meta.url to a non-file URL, which Node's
        // fs rejects ("The URL must be of scheme file"). A wrong cwd fails
        // loudly with ENOENT instead of silently skipping the lock.
        path.resolve(process.cwd(), "../litellm/config.yaml"),
        "utf-8"
      );
      const aliases = [
        ...configYaml.matchAll(/^\s*- model_name:\s*(\S+)\s*$/gm),
      ].map((match) => match[1]);

      expect(new Set(aliases).size).toBe(aliases.length);

      const registeredModelIds = [
        ...new Set([
          ...EXPECTED_LITELLM_ENDPOINT_IDS.map((id) => id.split("/")[1]),
          ...CORE_LITELLM_EMBEDDING_ALIASES,
        ]),
      ].sort();

      expect([...aliases].sort()).toEqual(registeredModelIds);
    });
  });
});
