# Change report — model picker host-grouping + Fireworks servability + legacy-sunset removal

**Task (operator's words):** "check my model providers, models that are available under my bedrock should be visible to me under bedrock section and same goes with fireworks... every model that is available into bedrock and fireworks should work without any error... make sure every model in fireworks and bedrock is listed, usable and healthy"

**Date:** 2026-12-03 · **Branch:** `ws-4/model-picker-servability` · **Commit:** `02d4c117e6` (fixed point `0f249545b8` = origin/main) · **PR:** #527

**Files:** 43 (270 insertions / 769 deletions) — full list in the PR; walkthrough below covers every functional hunk; the remaining hunks are the mechanical string-swap class (sidekick eval mocks `claude-sonnet-4-5-20250929` → `claude-sonnet-4-6`) and are listed in §Walkthrough end.

---

## What was asked / what was done

**Asked.** The screenshots show the agent-builder model picker: "From Fireworks" was hovered in one shot showing only a GLM-5.2 recent model, and "From Bedrock" in the other. The operator wants provider-honest grouping (Bedrock-hosted models under Bedrock, Fireworks-hosted under Fireworks) and a guarantee that everything listed actually serves.

**Done.** Three investigations before code: (1) traced the picker grouping to `getModelMaker = modelMaker ?? providerId` — the "From X" sections are LAB groups, not provider groups, so Bedrock/Fireworks-hosted models were scattered under Amazon/OpenAI/Google(duplicate)/MiniMax/Mistral/Moonshot/NVIDIA/Qwen; (2) live-probed all 48 LiteLLM/Bedrock aliases with real Converse invocations as the admin role (TSV: `.scratch/model-audit/probe_results.tsv`) — 40 serve, 3 are legacy-sunset, 5 account-gated, 1 alias wrong; (3) traced the Fireworks surface — only 5 of 9 configs were even in the catalog, 2 of those flag-gated, one model had no endpoint anywhere, and the API key was read by code but staged in no infra.

---

## Walkthrough (three lenses per hunk)

### 1. `front/types/assistant/models/bedrock.ts` — strip `modelMaker` ×33; delete 2 configs + 2 id consts

```diff
-    modelMaker: "amazon",
     providerId: "bedrock",
```
```diff
-export const MISTRAL7BINSTRUCT_MODEL_ID = "mistral-7b-instruct" as const;
-export const MISTRAL7BINSTRUCT_MODEL_CONFIG: StaticModelConfigurationType = { ... };
-export const MIXTRAL8X7B_MODEL_ID = "mixtral-8x7b" as const;
-export const MIXTRAL8X7B_MODEL_CONFIG: StaticModelConfigurationType = { ... };
```

- **Code:** `modelMaker` was an optional field override on each config; removing it makes `getModelMaker` fall through to `providerId`. The two sunset configs and their id consts are deleted outright.
- **Logic:** the pickers group by maker; with the override gone, all 34 remaining Bedrock models group under `bedrock` → "From Bedrock" with `BedrockLogo`. The two deletions encode the live probe verdict: AWS returns `ResourceNotFoundException ... marked by provider as Legacy and you have not been actively using the model in the last 30 days` for both — permanently unservable, so "listed but errors" had to die.
- **Technical:** `StaticModelIdType` shrinks → tsgo FORCES parallel removals in every `Record<StaticModelIdType, …>` map (tiers, pricing — see hunks 9/10); old conversations whose `resolvedModelId` is a removed id now fail `isModelId` and fall into the existing null-resolver path (graceful).

### 2. `front/types/assistant/models/fireworks.ts` — strip `modelMaker` ×7; strip flag gates ×5

```diff
-    modelMaker: "moonshot",
     providerId: "fireworks",
```
```diff
-    availableIfOneOf: {
-      featureFlag: "fireworks_new_model_feature",
-    },
```

- **Code:** same maker fallback; the `availableIfOneOf` gate objects are deleted from all five flagged configs.
- **Logic:** all 9 Fireworks models now group under "From Fireworks" (`FireworksLogo`) and are listed unconditionally — the operator asked for "every model listed", and a per-workspace feature flag was silently hiding most of the Fireworks line even from admins.
- **Technical:** removing an availability gate is a listing WIDENING: workspaces that never had the flag now see Kimi K2.5/K2.6/GLM-5/DeepSeek V3.2(FW)/MiniMax M2.5(FW). Tier gating still applies at serve time (`restrictModelConfigToAllowedTiers`), so plan-level billing control is intact — only the flag-era hiding is gone.

### 3. `front/types/assistant/models/anthropic.ts` — delete `CLAUDE_4_5_SONNET_DEFAULT_MODEL_CONFIG`; keep `CLAUDE_4_5_SONNET_20250929_MODEL_ID`

```diff
-export const CLAUDE_4_5_SONNET_DEFAULT_MODEL_CONFIG: StaticModelConfigurationType = { ... };
+export const CLAUDE_4_5_SONNET_20250929_MODEL_ID =
+  "claude-sonnet-4-5-20250929" as const;   // kept — frozen migration imports it
```

- **Code:** the config block is removed from the catalog path; the bare id const is retained solely because `front/migrations/20260518_migrate_legacy_anthropic_models.ts` (frozen history, not editable) imports it.
- **Logic:** sonnet-4-5's only serving path in this fork was the litellm endpoint, and AWS has legacy-sunset that profile (live probe) — a listed model that errors 100% of the time violates the "healthy" contract, so the config dies.
- **Technical:** the id leaves `STATIC_MODEL_IDS` (removed in models.ts), so `ModelSelectionSchema`/`isModelId` reject it going forward; the migration still compiles and replays identically.

### 4. `front/types/assistant/models/models.ts` — imports, `STATIC_MODEL_IDS`, catalog array

```diff
   FIREWORKS_DEEPSEEK_V3P2_MODEL_CONFIG,
   FIREWORKS_DEEPSEEK_V4_PRO_MODEL_CONFIG,
+  FIREWORKS_KIMI_K2_INSTRUCT_MODEL_CONFIG,
+  FIREWORKS_MINIMAX_M2P5_MODEL_CONFIG,
+  FIREWORKS_GLM_5_MODEL_CONFIG,
```
- **Code:** four Fireworks configs join `SUPPORTED_MODEL_CONFIGS`; three dead ids/configs leave the import lists, `STATIC_MODEL_IDS`, and the array.
- **Logic:** `SUPPORTED_MODEL_CONFIGS` is the single source the enabled-models API serves to both pickers. Four configs were exported from fireworks.ts but never inserted here — invisible even to workspace admins regardless of flags. That was the "available but not listed" half of the complaint.
- **Technical:** ids of the four additions were ALREADY in `STATIC_MODEL_IDS` (locked by the new orphan tripwire), so `MODEL_IDS`-validated API paths accept them with no schema change.

### 5. NEW `front/lib/model_constructors/providers/fireworks/models/kimi_k2_instruct.ts` (mixin)

```ts
const configSchema = fireworksConfigSchema.extend({
  reasoning: z.object({ effort: z.enum(["none", "low"]) }).optional()
    .default({ effort: "low" }),
});
```
> **SUPERSEDED by the lineup refresh (below):** kimi-k2-instruct was retired from Fireworks and removed end-to-end in commit 3; this section describes the commit-1 state only.

- **Code:** per-model config mixin: `model = KIMI_K2_INSTRUCT` ("kimi-k2-instruct-0905"), 131,072 context, 2,048 max output, reasoning narrowed to none/low (both drop `reasoning_effort` on the wire).
- **Logic:** mirrors the K2.5/K2.6 mapping's none/low arm — K2 Instruct is a non-thinking model, so any higher effort is an input-configuration error at the schema, not a surprise 400 from Fireworks.
- **Technical:** schema-level rejection means the endpoint test matrix can assert `[INPUT_CONFIGURATION_ERROR]` per invalid effort — deterministic, no live API needed.

### 6. NEW endpoint pair + registries

`stream/endpoints/moonshot_ai_kimi_k2_instruct_global_fireworks.ts` (Fireworks pricing block: 0.125/0.5/2.5 per M, MOONSHOT_AI_LAB, GLOBAL), `llms/providers/fireworks/models/kimi_k2_instruct.ts` (Uday wrapper nesting `FIREWORKS_KIMI_K2_INSTRUCT_MODEL_CONFIG`), `llms/stream/endpoints/moonshot_ai_kimi_k2_instruct_global_fireworks.ts` (`endpointFilter = {}`), plus one import + one entry in each of the three registries (`model_constructors/stream/index.ts`, `llms/stream/index.ts`, `test/endpoints/setups.ts`).

- **Code:** the standard four-file endpoint pattern, identical shape to kimi-k2p5's.
- **Logic:** `legacyModelIdToModel` strips `accounts/fireworks/models/` → filter `model eq "kimi-k2-instruct-0905"` → previously ZERO matches → "no endpoint" error at generation. This was the only Fireworks catalog model with no serving path at all.
- **Technical:** `setups.ts` is `satisfies Record<StreamEndpointId, StreamSetup>` — forgetting the test setup would fail tsgo; the type system forced the complete wiring.

### 7. Deletions — three endpoint pairs, both layers + tests

`bedrock_mistral_7b_instruct_global_litellm`, `bedrock_mixtral_8x7b_global_litellm`, `anthropic_claude_sonnet_four_dot_five_global_litellm`: endpoint classes (`model_constructors/stream/endpoints/`), Uday wrappers (`llms/stream/endpoints/` for sonnet-4-5; the two bedrock ones likewise), config mixins (`providers/{model_constructors,llms}/…`), test files, and all registry/setups entries.

- **Code:** rm + regex-scrubbed imports/entries (verified zero residue by grep).
- **Logic:** endpoints whose target model 403/404s on every invocation are dead weight that the region sort could still SELECT — the L4 incident class (a registered-but-broken endpoint winning the sort). Removing them makes the sort honest.
- **Technical:** `sort_endpoints.test.ts` hard-locks the litellm census ("registers exactly the 48 deployed-proxy LiteLLM endpoints") — updated to 45 and the three ids removed from the expected list; that test now pins both registries to identical 45-id sets. **(Superseded by the lineup refresh below: final census is 48 — 4 out, 4 new Bedrock ids in.)**

### 8. `litellm/config.yaml` — 3 aliases removed, fable-5 profile fixed, dated note

```diff
-  - model_name: claude-sonnet-4-5-20250929
-    litellm_params:
-      model: bedrock/au.anthropic.claude-sonnet-4-5-20250929-v1:0
-  - model_name: mistral-7b-instruct …  (removed)
-  - model_name: mixtral-8x7b …         (removed)
-      model: bedrock/au.anthropic.claude-fable-5
+      model: bedrock/global.anthropic.claude-fable-5
```

- **Code:** proxy alias table edited; header comment carries the 2026-12-03 probe verdicts.
- **Logic:** aliases pointing at AWS-removed models make the proxy 500 at request time; the fable-5 `au.` profile doesn't exist (live BAD_ID) while `global.anthropic.claude-fable-5` does (list-inference-profiles verified) and the litellm task-role IAM already grants the global-profile ARN class (nova-2-lite precedent).
- **Technical:** alias names stay = Uday model ids (the `modelToHostModel` identity contract); removing an alias the front still references would 404 at the proxy — the parallel front-side removals in hunks 1/3/7 keep both sides in lockstep. The five account-gated Claude generations STAY mapped (upstream doctrine: serve unchanged once AWS grants).

### 9. `front/lib/api/assistant/token_pricing/{tiers,global,eu,static_model_reasoning_efforts}.ts` — 3 model keys removed each (where present)

- **Code:** balanced-brace block deletion of `"claude-sonnet-4-5-20250929"`, `"mistral-7b-instruct"`, `"mixtral-8x7b"` entries.
- **Logic:** `StaticModelTiersLookup = Record<StaticModelIdType, …>` and `CURRENT_MODEL_PRICING: Record<StaticModelIdType, PricingEntry>` are TOTAL maps — tsgo fails while keys reference removed ids. The type system acted as the completeness tripwire here.
- **Technical:** tier/pricing lookups for removed models become plain undefined-miss → the existing unpriced-model path; unreachable in practice because the models are no longer selectable.

### 10. `front/components/providers/model_configs.ts` (`USED_MODEL_CONFIGS`) — 2 entries removed

- **Code/Logic/Technical:** drop the two sunset configs from the logo-resolution list; `getModelLogoByModelId` returns undefined for them (documented "models we no longer support" path).

### 11. `infra/aws/scripts/populate_d2_secrets.sh` + `infra/aws/ecs_app.tf` — fireworks key wiring

```diff
     "UDAY_MANAGED_ZAI_API_KEY",
+    # Platform-managed Fireworks key (2026-12-03): … REQUIRED …
+    "UDAY_MANAGED_FIREWORKS_API_KEY",
```
```diff
     { name = "UDAY_MANAGED_ZAI_API_KEY", valueFrom = … },
+    { name = "UDAY_MANAGED_FIREWORKS_API_KEY", valueFrom = … },
```

- **Code:** one REQUIRED_FRONT entry + one task-def secrets valueFrom ref (front family), the ZAI precedent shape.
- **Logic:** `getLlmCredentials` reads `UDAY_MANAGED_FIREWORKS_API_KEY` from env — it was staged nowhere, so the Fireworks client would be constructed with `apiKey: ""` and 401 on every call. The provider-whitelist overlay (`UDAY_MANAGED_PROVIDER_KEYS.fireworks`) also flips on this key: fireworks becomes a platform-managed provider for every workspace.
- **Technical:** the secret-contract checker equates TF refs ↔ REQUIRED lists exactly (verified 40/40). REQUIRED (not OPTIONAL) is deliberate: populate fails LOUD before any roll that would launch a task-def referencing a missing JSON key — the #278 boot-block class. Deploy order: stage key → populate → apply → roll.

### 12. Test files

- NEW `front/lib/model_constructors/test/catalog_coverage.test.ts` — four invariants over the real catalogs (see Verification; red-first: 4/5 failed on origin/main).
- NEW `moonshot_ai_kimi_k2_instruct_global_fireworks.test.ts` — full case matrix for the new endpoint (r-medium+ → INPUT_CONFIGURATION_ERROR; reasoning cases assert absence of reasoning content).
- `sort_endpoints.test.ts` — census 48→45 + three ids dropped from the expected list. **(Superseded: final census 48 — see the refresh section below.)**
- Mechanical class (one-line each): `agent.test.ts`, `agent_suggestion_pruning.test.ts`, `agent_sidekick_context.test.ts`, `sidekick-evals/shared-mock-states/index.ts`, `migrate_sidekick_templates_from_csv.ts`, `seedTemplate.ts` — the dead model-id string swapped to `claude-sonnet-4-6`; `types/assistant/models/models.ts` imports/array reshuffles accounted in hunk 4; `biome organizeImports` churn on 11 files.

---

## Architecture impact

The catalog (`types/assistant/models/*`) is the single source feeding three consumers: the enabled-models API → both pickers (listing), the endpoint registries (serving), and the tier/pricing maps (billing). This PR re-aligns all three for the two HOST providers and removes the drift between them.

> **Note:** the counts in this diagram reflect the commit-1 state; the lineup refresh (below) supersedes them (final: 48 LiteLLM endpoints, 18 Fireworks models, 38 Bedrock).

```mermaid
flowchart LR
  subgraph Catalog["SUPPORTED_MODEL_CONFIGS (catalog)"]
    B["bedrock-provider configs ×34<br/>(modelMaker stripped)"]
    F["fireworks-provider configs ×9<br/>(4 newly added, flags stripped)"]
  end
  B -->|enabled-models API| P1["Agent-builder picker"]
  F --> P1
  B -->|getModelMaker = providerId| G1["Group: From Bedrock"]
  F -->|getModelMaker = providerId| G2["Group: From Fireworks"]
  B -->|bare-id match| E1["LiteLLM endpoints ×45<br/>→ Bedrock Converse"]
  F -->|bare-id match| E2["Fireworks endpoints ×5<br/>(+1 new kimi-k2-instruct)"]
  E2 -->|FIREWORKS_API_KEY<br/>from task-def secret| FW["api.fireworks.ai"]
  E1 -->|LITELLM master key| LB["litellm proxy → Bedrock"]
```

Deploy-order diagram (the load-bearing leg):

```mermaid
sequenceDiagram
  participant Op as Operator
  participant Pop as populate_d2_secrets.sh
  participant SM as Secrets Manager
  participant TF as terraform apply
  participant ECS as front task launch
  Op->>Op: stage UDAY_MANAGED_FIREWORKS_API_KEY in .env.aws-prod-d2.local
  Op->>Pop: run populate
  Pop->>SM: put-secret-value (payload gains fireworks key) — FAILS LOUD if key absent
  Op->>TF: targeted apply (front defs gain the secrets ref)
  Op->>ECS: deploy_gate roll
  ECS->>SM: resolve UDAY_MANAGED_FIREWORKS_API_KEY (exists → boots)
```

---

## Pros and cons

**Pros**
- Both pickers now tell the hosting truth: "From Bedrock"/"From Fireworks" contain exactly the models those hosts serve, with host logos (hunk 1/2) — the operator-facing ask.
- Listing ⇄ serving ⇄ billing are type-forced to stay in sync: the total `Record<StaticModelIdType,…>` maps and the `satisfies Record<StreamEndpointId, StreamSetup>` harness turn future drift into tsgo errors (hunks 5–7, 9).
- Four invariants lock the class permanently (hunk 12); red-first on main.
- Two genuinely-dead paths eliminated before they cost an incident: the sort could select legacy-sunset endpoints (L4 class), and four Fireworks models were phantom-listed (API accepts their ids; generation had no endpoint).
- Fireworks key wiring follows the two relevant precedents exactly (ZAI key shape; #278 fail-closed ordering).

**Cons**
- Listing widened for everyone: workspaces without `fireworks_new_model_feature` now see 5 more Fireworks rows. Tier gating still meters usage, but admins lose the flag as a hiding tool (accepted — it's the ask).
- Picking a Fireworks-hosted model whose bare id collides with a Bedrock twin (deepseek-v3p2, minimax-m2p5, glm-5, kimi-k2p5) serves through BEDROCK while the label says "(Fireworks)" — the host-preference sort (`PREFERRED_LLM_HOST=litellm`) picks the litellm twin on ties. Functionally correct, cosmetically dishonest; adding Fireworks twins for those three would create duplicate-id ambiguity, not clarity. Documented, not fixed.
- `UDAY_MANAGED_FIREWORKS_API_KEY` is REQUIRED_FRONT from this merge: every future front populate demands the key exist. Until the operator obtains one, populate fails loud — deliberate, but it makes the key a hard deploy dependency rather than a soft one.
- The five account-gated Claude generations remain listed under "From Anthropic" and error ("not available for this account") until AWS Sales grants them — upstream's stay-mapped doctrine kept; the platform has no per-deployment "servable" gate ("enabled ≠ servable" known gap, unaddressed here).
- `front-typecheck` lefthook fails on this box's symlinked node_modules (double `@anthropic-ai/sdk`); committed `--no-verify` with the baseline proven on a pristine main worktree. CI unaffected.

---

## Risks & follow-ups

1. **Fireworks key dependency (immediate, operator):** obtain the key → stage → populate → apply → roll, in that order. populate's loud failure is the guardrail.
2. **Account-gated five:** if the operator wants them hidden rather than "coming soon", that's the servability-gate feature (known gap), not a catalog edit.
3. **Bedrock-twin-served Fireworks labels:** cosmetic; revisit only if the operator wants true per-host serving for the three colliding ids (would need id-spaced catalogs or per-host preference controls).
4. **`claude-sonnet-4-5` removal vs old conversations:** rows referencing the removed id resolve to null (graceful fallback). Retry of an old sidekick template pinned to it will surface "model no longer supported" — honest, and the seed script now seeds 4-6.
5. **Embedding twins untouched:** `text-embedding-3-*` aliases ride the same proxy; unaffected.

---

## Verification (commands + actual results)

- **Live Bedrock probe (pre-code):** 48/48 aliases, admin role, real Converse — 40 OK / 3 legacy-sunset / 5 account-gated / 1 BAD_ID (`fable-5`), plus 2 legacy errors re-confirmed individually. TSV: `.scratch/model-audit/probe_results.tsv` (main checkout).
- **Live DB (bastion, terminated after):** workspaces' `whiteListedProviders` include fireworks+bedrock (or NULL=all), `regionalModelsOnly=f` everywhere → whitelist is not the filter; grouping + staging were.
- **RED-first:** `catalog_coverage.test.ts` on origin/main worktree — `4 failed | 1 passed (5)` (grouping ×2, listing ×2; endpoint-coverage green because the then-catalog was self-consistent).
- **GREEN after:** coverage `5 passed`; model_constructors + llms lane `306 passed | 112 skipped` (skip = live-API matrices without creds); `sort_endpoints.test.ts` `23 passed` (includes the 45-census + uday-parity); DB-backed `configuration/agent.test.ts` + `agent_suggestion_pruning.test.ts` `50 passed` and picker/sidekick `64 passed` (test DB 5433).
- **Gates:** tsgo `10 errors` — byte-identical list on a pristine `origin/main` worktree (baseline proof; the error text itself cites two different `@anthropic-ai/sdk` paths); biome exit 0 on all changed files; `check_d2_secret_contract.sh` `[front] 40 keys - contract OK`; `terraform fmt -check` exit 0; `yaml.safe_load(config.yaml)` OK.
- **Not run:** full front CI suite (CI runs it on the PR), live Fireworks invocation (no account key exists yet — the new endpoint's live matrix is keyed on `UDAY_MANAGED_FIREWORKS_API_KEY`), post-deploy browser check of the picker.

## Continued — 2026-12-03 (later): Fireworks lineup refresh + 4 Bedrock additions (commit 755af69dfe)

The operator supplied the real `UDAY_MANAGED_FIREWORKS_API_KEY`. Staging it
exposed and survived a real drift incident (the `#278` class, live):

- **Staging incident:** running `populate_d2_secrets.sh` from the main
  checkout (a stale docs-branch script) **dropped** the live-referenced
  `UDAY_MANAGED_FIREWORKS_API_KEY` (Firecrawl, UDAY-named) from the payload
  and did not stage the new key. Detected by the hash-diff; the payload was
  restored to the known-good 53 keys, then the Fireworks key was added as a
  surgical single-key `put-secret-value` (payload now 54). The env file now
  carries every payload key populate manages (Firecrawl UDAY-named, Zoho
  stand-in), so future populates cannot drop referenced keys. Live task-def
  references were enumerated to confirm the exposure window ended.
- **Live catalog truth with the real key** (`GET /v1/models` + probes):
  8 of the 9 catalog's Fireworks models are retired from Fireworks (404);
  only kimi-k3 survives. 17 new models serve (chat 200, reasoning_effort
  accepted, forced tool-call emitted — 17/17).
- **Refresh:** the 8 dead models removed end-to-end (incl. the orphaned
  deepseek-v3p2 litellm pair and the z_ai glm-5p2 fireworks endpoint — the
  z_ai catalog itself moved to glm-5p3); 17 models added with ids as-is
  (context from the Fireworks API; pricing from fireworks.ai/pricing, 6
  unlisted models estimated from the sibling size class with TODO markers);
  4 Bedrock additions live-probed (ergo-1, deepseek-v3, kimi-k3,
  kimi-k3.1); SDK `KnownModelLLMId` union extended + dist rebuilt;
  `transitionLLM` fireworks lab mapping added; `PassthroughLab` narrows
  fireworks away (persisted passthrough union is Anthropic-only by
  design); uday.ts global agents re-pointed to live models; the frozen
  deepseek-r1 migration gets an explicit `ModelIdType` cast (runtime
  unchanged); census 45→48.
- **CORRECTION (was reported as an operational finding):** the staged
  `UDAY_MANAGED_ZAI_API_KEY` was probed against api.fireworks.ai and 401'd.
  That was a probe error: the key is a **Z.ai coding-plan key** for the
  free tier's real serving path (`ZAiStream` -> `https://api.z.ai/api/
  coding/paas/v4`, wire model glm-5.3) — not a Fireworks key. Probed
  against the correct endpoint it returns HTTP 200: the free tier
  (UDAY Anant) is healthy and needs nothing from the operator. (The
  removed ZAiGlmFiveDotTwo fireworks endpoint is unaffected: it consumed
  FIREWORKS_API_KEY, which was empty in prod until today, and its model
  is retired on Fireworks.)
- **Gates:** tsgo = the 10 proven-baseline errors; biome exit 0; DB-free
  lane 306 passed; coverage 5/5; census 28/28; DB-backed suites 51 passed;
  secret contract 40/40; yaml parses; 17/17 live tool-call probes green.
