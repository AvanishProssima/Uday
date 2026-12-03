// @vitest-environment node

// Catalog invariants for the two HOST providers (Bedrock via the LiteLLM
// proxy, Fireworks direct). These lock the operator-facing contract that the
// agent-builder and input-bar pickers both derive from:
//
//   1. HOST GROUPING — every Bedrock-hosted model groups under "From Bedrock"
//      and every Fireworks-hosted model under "From Fireworks". The pickers
//      group by `getModelMaker` (modelMaker ?? providerId), so the invariant
//      is: no bedrock/fireworks-provider config may carry a modelMaker
//      override pointing at the model's lab.
//
//   2. LISTED — every Fireworks catalog config must actually be in
//      SUPPORTED_MODEL_CONFIGS AND in USED_MODEL_CONFIGS. SUPPORTED drives
//      resolution/pricing; USED is the list /api/w/:wId/models serves to the
//      pickers, model-update validation and the providers page (see
//      workspace_capabilities.getAvailableModelsForWorkspace). configs
//      exported but never added to an array are silently unlistable.
//
//   3. SERVABLE — every listed Bedrock/Fireworks model must resolve to a
//      registered stream endpoint by its bare model id (exactly what
//      legacyModelIdToModel computes at generation time). A listed model with
//      no endpoint errors on first use.
//
//   4. REASONING CONTRACT — every effort a config advertises as supported
//      must be accepted by its endpoint's config schema (see the bottom
//      describe block for the pipeline it mirrors).

import { USED_MODEL_CONFIGS } from "@app/components/providers/model_configs";
import { UDAY_STREAM_ENDPOINTS } from "@app/lib/llms/stream";
import { STREAM_ENDPOINTS } from "@app/lib/model_constructors/stream";
import { FIREWORKS_MODEL_PREFIX } from "@app/lib/model_constructors/stream/clients/fireworks";
import type { InputConfig } from "@app/lib/model_constructors/types/input/configuration";
import * as fireworksCatalog from "@app/types/assistant/models/fireworks";
import {
  STATIC_MODEL_IDS,
  SUPPORTED_MODEL_CONFIGS,
} from "@app/types/assistant/models/models";
import { getModelMaker } from "@app/types/assistant/models/providers";
import { ORDERED_REASONING_EFFORTS } from "@app/types/assistant/models/reasoning";
import type {
  ModelConfigurationType,
  ReasoningEffort,
} from "@app/types/assistant/models/types";
import { ModelSelectionSchema } from "@app/types/assistant/models/types";
import { describe, expect, it } from "vitest";

describe("catalog host grouping", () => {
  it("groups every Bedrock-hosted model under the bedrock maker", () => {
    const offenders = SUPPORTED_MODEL_CONFIGS.filter(
      (m) => m.providerId === "bedrock" && getModelMaker(m) !== "bedrock"
    );
    expect(offenders.map((m) => m.modelId)).toEqual([]);
  });

  it("groups every Fireworks-hosted model under the fireworks maker", () => {
    const offenders = SUPPORTED_MODEL_CONFIGS.filter(
      (m) => m.providerId === "fireworks" && getModelMaker(m) !== "fireworks"
    );
    expect(offenders.map((m) => m.modelId)).toEqual([]);
  });
});

describe("catalog listing", () => {
  it("lists every Fireworks catalog config in SUPPORTED_MODEL_CONFIGS", () => {
    const listed = new Set<ModelConfigurationType>(SUPPORTED_MODEL_CONFIGS);
    // Narrow to the config objects first (the module also exports id-string
    // consts), then assert the host.
    const exported = Object.values(fireworksCatalog).filter(
      (v) => typeof v === "object" && v !== null && "providerId" in v
    ) as ModelConfigurationType[];
    const fireworksConfigs = exported.filter(
      (c) => c.providerId === "fireworks"
    );
    const missing = fireworksConfigs.filter((c) => !listed.has(c));
    expect(missing.map((c) => c.modelId)).toEqual([]);
  });

  it("keeps every static Fireworks model id backed by a catalog config", () => {
    const listedIds = new Set(SUPPORTED_MODEL_CONFIGS.map((m) => m.modelId));
    const orphanIds = STATIC_MODEL_IDS.filter(
      (id) =>
        typeof id === "string" &&
        id.startsWith(FIREWORKS_MODEL_PREFIX) &&
        !listedIds.has(id)
    );
    expect(orphanIds).toEqual([]);
  });
});

describe("catalog listing (USED_MODEL_CONFIGS — the picker/API source)", () => {
  // getAvailableModelsForWorkspace serves [...USED_MODEL_CONFIGS, ...CUSTOM_…]
  // to /api/w/:wId/models — the feed both pickers, model-update validation and
  // the providers page render. A host config missing there is invisible to
  // operators even though SUPPORTED lists it.
  const usedIds = new Set<string>(USED_MODEL_CONFIGS.map((m) => m.modelId));

  it("lists every Bedrock catalog config in USED_MODEL_CONFIGS", () => {
    const missing = SUPPORTED_MODEL_CONFIGS.filter(
      (m) => m.providerId === "bedrock" && !usedIds.has(m.modelId)
    );
    expect(missing.map((m) => m.modelId)).toEqual([]);
  });

  it("lists every Fireworks catalog config in USED_MODEL_CONFIGS", () => {
    const missing = SUPPORTED_MODEL_CONFIGS.filter(
      (m) => m.providerId === "fireworks" && !usedIds.has(m.modelId)
    );
    expect(missing.map((m) => m.modelId)).toEqual([]);
  });
});

describe("catalog endpoint coverage", () => {
  it("every listed bedrock/fireworks model resolves to a stream endpoint", () => {
    const hosted = SUPPORTED_MODEL_CONFIGS.filter(
      (m) => m.providerId === "bedrock" || m.providerId === "fireworks"
    );
    const endpointModels = new Set<string>(
      Object.values(STREAM_ENDPOINTS).map((e) => e.model)
    );
    const missing = hosted
      .map((m) => ({
        modelId: m.modelId,
        bare:
          m.providerId === "fireworks" &&
          m.modelId.startsWith(FIREWORKS_MODEL_PREFIX)
            ? m.modelId.slice(FIREWORKS_MODEL_PREFIX.length)
            : m.modelId,
      }))
      .filter(({ bare }) => !endpointModels.has(bare));
    expect(missing.map((m) => m.modelId)).toEqual([]);
  });
});

describe("catalog reasoning contract", () => {
  // Every effort a config ADVERTISES as supported must survive the pipeline
  // the platform runs at generation time (transitionLLM.buildConfig): the
  // effort is mapped to the lab vocabulary, run through the endpoint's
  // `configParsers`, then parsed by the endpoint's `configSchema`. An
  // advertised effort the schema rejects fails the request at run time — four
  // Bedrock additions shipped advertising medium/high behind a none-only
  // schema. `mapReasoningEffort` is module-private there, so its mapping is
  // mirrored here.
  type LabEffort = "none" | "low" | "medium" | "high";

  function toLabEffort(
    effort: ReasoningEffort,
    useNativeLightReasoning: boolean
  ): LabEffort {
    switch (effort) {
      case "none":
        return "none";
      case "light":
        return useNativeLightReasoning ? "low" : "none";
      case "medium":
        return "medium";
      case "high":
        return "high";
    }
  }

  it("every advertised effort validates against the model's stream endpoint schema", () => {
    const hosted = SUPPORTED_MODEL_CONFIGS.filter(
      (m) => m.providerId === "bedrock" || m.providerId === "fireworks"
    );
    const offenders: string[] = [];

    for (const model of hosted) {
      const endpoints = Object.values(UDAY_STREAM_ENDPOINTS).filter(
        (endpoint) => endpoint.modelConfig === model
      );
      if (endpoints.length === 0) {
        offenders.push(`${model.modelId}: no stream endpoint`);
        continue;
      }

      for (const endpoint of endpoints) {
        for (const effort of ORDERED_REASONING_EFFORTS) {
          if (!model.supportedReasoningEfforts[effort]) {
            continue;
          }
          const config: InputConfig = {
            reasoning: {
              effort: toLabEffort(
                effort,
                model.useNativeLightReasoning ?? false
              ),
            },
          };
          // `configParsers` is optional on the configuration interface and
          // absent from classes that don't declare it; read it structurally.
          const parsers =
            (
              endpoint as unknown as {
                configParsers?: Array<(config: InputConfig) => InputConfig>;
              }
            ).configParsers ?? [];
          const parsed = parsers.reduce(
            (acc: InputConfig, parser) => parser(acc),
            config
          );
          const result = endpoint.configSchema.safeParse(parsed);
          if (!result.success) {
            offenders.push(
              `${model.modelId}: "${effort}" rejected by ${endpoint.id}`
            );
          }
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  // The picker's selection schema is what validates a chosen model on save —
  // in the browser (the web app bundles this module) and on the server. A
  // listed model id it rejects cannot be saved onto an agent: the web bundle
  // deployed before 2026-12-04 still carried the pre-lineup enum and blocked
  // every new Fireworks id with "Invalid enum value".
  it("every listed bedrock/fireworks model id passes the selection schema", () => {
    const rejected = SUPPORTED_MODEL_CONFIGS.filter(
      (m) =>
        (m.providerId === "bedrock" || m.providerId === "fireworks") &&
        !ModelSelectionSchema.safeParse({
          providerId: m.providerId,
          modelId: m.modelId,
        }).success
    );
    expect(rejected.map((m) => m.modelId)).toEqual([]);
  });
});
