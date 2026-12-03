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

import { USED_MODEL_CONFIGS } from "@app/components/providers/model_configs";
import { STREAM_ENDPOINTS } from "@app/lib/model_constructors/stream";
import { FIREWORKS_MODEL_PREFIX } from "@app/lib/model_constructors/stream/clients/fireworks";
import * as fireworksCatalog from "@app/types/assistant/models/fireworks";
import {
  STATIC_MODEL_IDS,
  SUPPORTED_MODEL_CONFIGS,
} from "@app/types/assistant/models/models";
import { getModelMaker } from "@app/types/assistant/models/providers";
import type { ModelConfigurationType } from "@app/types/assistant/models/types";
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
    const endpointModels = new Set(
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
      .filter(({ bare }) => !endpointModels.has(bare as never));
    expect(missing.map((m) => m.modelId)).toEqual([]);
  });
});
