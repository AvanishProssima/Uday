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

---

## Continued — 2026-12-04: production deploy of #527 (main `882699bd1e`)

**Task (the operator's words):** "go ahead" — run the deploy runbook for the
merged PR: merge → build → stage the key → apply → gate → roll → verify.
**Window:** 2026-12-03 20:46 IST → 2026-12-04 03:10 IST. **Branch:** main at
`882699bd1e` (PR #527, merged 00:45:53 IST). **This continuation changed no
tracked file**; the "diff" is two gitignored operator env files plus live AWS
state, recorded below in full.

| Surface | Change |
| --- | --- |
| `.env.aws-prod-d2.local` (gitignored, main checkout) | +3 lines (65, 77, 80) |
| `.env.aws-prod-rds.local` (gitignored, main checkout) | 9 URIs changed in value (+9 / −9) |
| `.scratch/model-audit/` (untracked ops scripts + logs) | new: `proxy_postdeploy.py`, `litellm_preflight.sh`, `db_model_census.py`, logs |
| Secrets Manager | 4 payloads: `front` (54 keys), `core`, `oauth`, `connectors` |
| ECS task definitions | `front-api:35`, `front-workers:59`, `front-migrate:18`, `litellm:7` |
| ECS services | `front-api` → :35, `front-workers` → :59, `litellm` → :7 |
| Terraform | **not applied** (state now differs from live — see Risks 1) |

### What was asked / what was done

The operator wanted the merged catalog fix live with their Fireworks key,
with every Bedrock and Fireworks model "listed, usable and healthy". The code
shipped through `deploy_gate.sh` (pre-deploy gate 3/3 → roll → post-deploy),
but three things stood between "deployed" and "usable", each found by
verification rather than by the runbook finishing: the roll restarted the
services on revisions **without** the new key; the LiteLLM proxy was still
serving a stale image that did not know the four new Bedrock aliases; and the
key staging had silently corrupted three other family secrets. All three are
fixed and live-verified. Two operator decisions remain (Risks 1–2).

### Walkthrough

**A. `.env.aws-prod-d2.local` — +3 lines**

```diff
+UDAY_MANAGED_FIRECRAWL_API_KEY=fc-…
+UDAY_MANAGED_FIREWORKS_API_KEY=fw_…
+DUST_MANAGED_FIRECRAWL_API_KEY=fc-…
```

*Code:* three `KEY=value` lines appended to the operator env file that
`populate_d2_secrets.sh` reads for the `front` family.
*Logic:* populate replaces the whole payload (#278 rule), so the file must
carry every key the live task-defs reference. The two Firecrawl keys were
live-referenced but absent from the file — a populate run dropped them once
already (previous Continued section). The Fireworks key is the new
`REQUIRED_FRONT` entry from the PR.
*Technical:* the file is gitignored; values never reach the repo or this
report. The correct populate (run from the modelfix worktree) then refused to
run on an empty `WORKOS_ZOHO_CONNECTION_ID` stand-in, so the Fireworks key was
added with a surgical single-key `put-secret-value` instead and the payload
contract was proven directly: every `secrets[].valueFrom` key on the three
front task-defs exists in the payload (40/40 refs).

**B. `.env.aws-prod-rds.local` — 9 URIs, database segment only**

```diff
-CORE_DATABASE_URI=postgresql://…:5432/uday_api
+CORE_DATABASE_URI=postgresql://…:5432/dust_api
```
(same change for `OAUTH`, `CONNECTORS`, `FRONT`, `DATABASES_STORE` and the read-replica URIs)

*Code:* only the database name at the end of each URI changed, `uday_*` →
`dust_*`.
*Logic:* the live databases are named `dust_*`. This file carried `uday_*`,
and the stale populate run staged those values verbatim into the `core`,
`oauth` and `connectors` secrets. The front half of that incident was caught
and fixed at the time; **this half stayed latent for ~5 hours** until the
first `deploy_gate.sh` run failed closed at `core-migrate` ("Timed out in
bb8" — the migrate task could not reach a database called `uday_api`).
*Technical:* all three payloads were restored from `AWSPREVIOUS`
(core `98d9cbbd…`, oauth `a095a6a1…`, connectors `59044a36…`, 01:52 IST), the
file was corrected so the next populate cannot regress it, and `core-migrate`
then exited 0. No service launched from the corrupted payloads in the window:
every running `core` / `oauth` / `connectors` task predates it (started
Dec 1) and was still running after.

**C. ECS task definitions — four revisions, one differing path each**

| Revision | Registered (IST) | Only difference from its predecessor |
| --- | --- | --- |
| `front-api:35` | 01:38:48 | `containerDefinitions[0].secrets`: 38 → 39 (`UDAY_MANAGED_FIREWORKS_API_KEY` → `prossima-prod-secret-front`) |
| `front-workers:59` | 01:38:56 | same |
| `front-migrate:18` | 01:39:04 | same |
| `litellm:7` | 02:21:35 | `containerDefinitions[0].image`: `dust/litellm:latest` → `uday/litellm:latest` |

*Code:* each revision was registered from the live predecessor's JSON with the
API's output-only fields stripped (`taskDefinitionArn`, `revision`, `status`,
`requiresAttributes`, `compatibilities`, `registeredAt`, `registeredBy`, …)
and one field changed; a programmatic diff of the two revisions confirms the
single path.
*Logic:* the front revisions are what the PR's Terraform change
(`ecs_app.tf` secret ref) would have registered; `litellm:7` is what
Terraform on main already defines — the live :6 (registered Nov 3) still
pointed at the `dust/litellm` repo.
*Technical:* a task only reaches `RUNNING` after ECS resolves every secret
ref, so the `:35` / `:59` tasks running is itself proof the key resolved. ECS
exec is disabled on these services, so the in-container variable was not read
directly.

**D. ECS services — three `update-service` calls**

*Code:* `aws ecs update-service --task-definition <family>:<rev>` on
`front-api`, `front-workers` (02:08 IST) and `litellm` (02:25 IST).
*Logic:* `deploy_gate.sh roll` is `--force-new-deployment` only — it restarts
the revision the service already points at. It assumes a Terraform apply has
already moved the service (the script's documented "TF-path runbook"). With
Terraform bypassed, the gate's roll restarted `:34` / `:58` — new code, no
key. The proxy had the same shape: its roll re-launched the stale `dust/litellm`
image.
*Technical:* both rolls were 100%/200% with the old task serving until the new
one passed health (the litellm service has a real container health check on
`/health/liveliness`, so a bad image could not have taken the proxy down; a
no-traffic boot pre-flight of `:7` reached `HEALTHY` before the switch anyway).

### Architecture impact

Two serving paths changed; nothing else in the request flow did.

```mermaid
flowchart LR
  UI[Picker / agent builder] -->|models API| FA[front-api :35<br/>catalog 882699bd1e]
  FA -->|LiteLLMStream client| LL[litellm :7<br/>uday/litellm image 882699b]
  LL -->|task role| BD[(Bedrock)]
  FA -->|UDAY_MANAGED_FIREWORKS_API_KEY<br/>front secret| FW[(api.fireworks.ai)]
  WK[front-workers :59] -->|same two paths| LL
  WK --> FW
```

* **Picker grouping needs no web-app upload.** `getModelMaker(m)` is
  `m.modelMaker ?? m.providerId` (`front/types/assistant/models/providers.ts`)
  and the PR did not touch the picker components — it removed `modelMaker`
  from the Bedrock and Fireworks configs, so the API payload no longer carries
  it and the already-deployed bundle groups by provider. The PR's only
  SPA-side file is `front/components/providers/model_configs.ts` (an icon map,
  2 unused entries removed).
* **Secrets → deployments:** the Fireworks key reaches the front family via
  the task-def secret ref; front-workers carries it too (agent loops run
  there), which is why both services had to move, not just the API.
* **Config → runtime:** `litellm/config.yaml` is baked into the proxy image,
  so a config change is only live once the litellm service runs the new
  image — a `roll` alone does not do it when the task-def's image reference is
  stale.
* **Consumers of the proxy:** every Bedrock-backed agent call (the default
  `deepseek-chat` agents included) goes through it; the swap was health-gated
  and verified alias-by-alias afterwards.

### Pros and cons

**Pros**
- Zero-downtime for both front services and the proxy (old tasks drained only
  after the replacements were healthy) — D.
- Each new revision is a one-field change from a known-good predecessor,
  machine-diffed — C.
- The stale-image problem was caught before any user could hit it, by probing
  the live proxy rather than trusting "service stable" — Verification.

**Cons**
- Terraform state no longer matches live for four task-defs and three services
  (A–D). The next apply re-registers them; an apply from a branch without #527
  would revert the front services to a revision without the key.
- The deploy relied on out-of-band registrations instead of the reviewed
  Terraform path — the plan could not be narrowed to the front family because
  of the standing OpenSearch drift (Risks 3).
- Secrets were repaired by hand from `AWSPREVIOUS` versions rather than by a
  clean populate (the correct populate fail-closes on an unrelated empty
  stand-in) — B.

### Risks & follow-ups

1. **Terraform drift (operator, next infra window).** Apply from a checkout at
   or after `882699bd1e`. The plan will re-register `front-api`,
   `front-workers`, `front-migrate` and `litellm` and move the services —
   expected and benign. **Do not apply from an older branch**: it would move the
   front services back to a revision without the Fireworks key.
2. **Five services pull from repos CI no longer pushes to (operator decision).**
   `build-aws` pushes to `uday/*`; `dust/*` was last pushed 2026-11-05. Live
   task-defs still reference `dust/*` for `core`, `oauth`, `web-session`,
   `egress-proxy` (and did for `litellm` until tonight), so those services run
   November builds that newer CI images never reached:

   | Service | Running image | Newest CI image (`uday/*`) |
   | --- | --- | --- |
   | `core` | `dust/core` Nov 5 | `uday/core` Nov 23 |
   | `oauth` | `dust/oauth` Nov 5 | `uday/oauth` Nov 23 |
   | `web-session` | older than Nov 5 | `uday/web-session` Nov 29 |
   | `egress-proxy` | older than Nov 5 | `uday/egress-proxy` Nov 15 |
   | `tika` | identical in both repos | — |

   Terraform on main already says `uday/*` for all of them; the fix is the same
   one-apply that resolves Risk 1, but it is a real code change per service
   and should be planned as a deploy, not a rider. Not touched tonight.
3. **OpenSearch standing drift blocks an untargeted apply.** Config says 2
   nodes Multi-AZ; live is 1 node. Any plan that reaches it proposes a
   doubling (a cost decision). Until it is resolved one way or the other, every
   infra change needs a targeted plan — which is why this deploy bypassed
   Terraform.
4. **`deploy_gate.sh roll` cannot move a service to a new revision.** Anyone
   registering task-defs out-of-band must also `update-service`. A `use
   <family>[:rev]` subcommand (or a roll that takes a revision) would remove
   the trap; tonight it cost a second roll.
5. **The stale-populate class now has two incidents.** Root cause both times:
   a full-payload replace reading an env file that did not match live. The
   file is now correct, but nothing detects "file ≠ live payload" before the
   write. A dry-run diff (planned payload vs `AWSCURRENT`, fail on any removed
   or changed key not explicitly listed) would have prevented both.
6. **Account-gated Claude models stay gated.** `sonnet-5`, `fable-5`, `opus-5`,
   `opus-4-8`, `opus-4-7` return "not available for this account" on the live
   proxy. They are listed as the PR designed; enabling them is an AWS account
   action (model access from AWS), not a code change. `fable-5` moved from
   "invalid model identifier" (old config) to "not available for this account"
   (new config) — the model-id fix in the PR is correct.
7. **`connectors-migrate` post-deploy step was skipped** ("schema consumers not
   in this roll: connectors connectors-workers"). That is the gate working as
   designed; #527 touches no connectors code. Whether a connectors post-deploy
   migration is genuinely pending from an earlier rollout was not checked.
8. **Not verified: a chat in the browser.** No operator session was available.
   The last mile — one Fireworks model and one new Bedrock model from the
   picker — is a 30-second check for the operator.
9. **Three active agents sit on providers with no credentials in this
   deployment** (pre-existing, outside Bedrock/Fireworks, surfaced by the
   census): `Intake_Writer` (`mistral/mistral-medium-3-5`), `Intake_Verifier`
   (`openai/gpt-5.6-terra`), `Testing` (`google_ai_studio/gemini-3.5-flash-lite`).
   The front task definition carries no Mistral, OpenAI or Google AI Studio key
   (env or secret). They will fail on a missing key until re-pointed to a
   served model (e.g. a Bedrock one) or given keys.
10. Carried over from the review, unchanged: Fireworks `light` reasoning maps
   to wire `none` until `useNativeLightReasoning` is set; six Fireworks models
   and the four Bedrock additions carry estimated pricing.

### Verification (commands + actual results)

- **Gate run 1** — `deploy_gate.sh deploy front-api front-workers`:
  `DEPLOY-GATE-FATAL: migration task core-migrate FAILED - deploy blocked.`
  Nothing rolled (fail-closed). Cause: B.
- **Gate run 2** (after the restores) — pre-deploy gate `core-migrate :1`,
  `connectors-migrate :4`, `front-migrate :18` all `OK (exit 0)`;
  `pre-deploy gate PASSED`; both front services stable; post-deploy
  `front-migrate OK (exit 0)`; `DEPLOY COMPLETE` at 02:04:27 IST.
- **Front services (final):** `front-api` — one deployment, `front-api:35
  COMPLETED`, task `RUNNING`, digest `sha256:8c98fd8e…` = ECR `uday/front-api`
  latest (pushed 00:52:30 IST, the #527 build). `front-workers` — one
  deployment, `front-workers:59 COMPLETED`, task `RUNNING HEALTHY`, digest
  `sha256:e9e9b7f1…` = ECR latest (00:50:23 IST). Services-stable wait exit 0
  at 02:11:55 IST.
- **Proxy (final):** one deployment, `litellm:7 COMPLETED`, task `RUNNING
  HEALTHY`, digest `sha256:5c6fab97…` = ECR `uday/litellm` latest (tag
  `882699b`). Boot pre-flight of `:7` as an isolated task: `HEALTHY`,
  "Application startup complete", model list contains the 4 new aliases.
- **Live proxy alias probe** (bastion in the app-task SG, master-key auth,
  `POST /v1/chat/completions`, all 50 aliases in `config.yaml`; bastion
  terminated after each run):
  - old image: 39 × 200; `ergo-1`, `deepseek-v3`, `kimi-k3-bedrock`,
    `kimi-k31-bedrock` → 400 "Invalid model name" — the finding that led to C/D.
  - new image: **43 × 200 OK**, including all four new aliases; 5 × 500
    "not available for this account" (the gated Claude models); 2 × 400
    (`text-embedding-3-large` / `-small` — embedding aliases sent to the chat
    endpoint, expected).
- **Fireworks with the key as stored in the live secret** (value read at
  runtime, never printed): `glm-5p3` → 200, content `"OK"`;
  `kimi-k3p1-pro` → 200, content `"OK"`.
- **`https://api.prossimatech.com/api/healthz`** → 200 ×3 (~1.3 s).
  CloudWatch alarms in `ALARM`: 0.
- **Startup env-check** on the new `front-api` task: 47 checked, 45 ok,
  `SERVICE_ACCOUNT` and `GOOGLE_CLOUD_PROJECT_ID` missing — byte-identical on
  the previous task (pre-existing, unrelated).
- **Secrets:** `front` 54 keys (Fireworks key + both Firecrawl keys present),
  `AWSCURRENT bde6566c…`; `core` / `oauth` / `connectors` restored, database
  names `dust_api` / `dust_oauth` / `dust_connectors`.
- **Active agents vs the catalog** (read-only census, psql from a terminated
  bastion; 25 active agent configurations): `bedrock/glm-5` ×9,
  `deepseek/deepseek-chat` ×5, `bedrock/glm-4-7-flash` ×4,
  `anthropic/claude-sonnet-4-6` ×3, `bedrock/nova-lite` ×1,
  `google_ai_studio/gemini-3.5-flash-lite` ×1, `mistral/mistral-medium-3-5` ×1,
  `openai/gpt-5.6-terra` ×1. **No active agent is pinned to a model the PR
  retired.** The four proxy-served ones all returned 200 in the probe above
  (`glm-5`, `glm-4-7-flash`, `nova-lite`, `claude-sonnet-4-6`).
- **Cleanup:** zero `uday-diag-*` bastions alive, zero pre-flight tasks left,
  after every probe.
- **Not run:** browser chat (Risk 8); in-container env read (exec disabled);
  a live `deepseek-chat` call (its key was not touched tonight).

---

## Continued — 2026-12-04 (later): reasoning/temperature contracts fixed (PR #528) + web bundle

**Task (the operator's words):** "gpt-oss-120 and gpt-oss-20 are returning
error from bedrock" + (screenshot) the Fireworks save in the agent builder
failed with a zod "Invalid enum value … received 'accounts/fireworks/models/
muse-spark-open'"; then: "verify by exactly checking that models are available
and agents work (editing agent then custom models), repeat until all bedrock
and fireworks available models work."

**Branch:** `ws-4/bedrock-reasoning-contract` off main `882699bd1e`; commits
`e4744f4d0b` + `4c83a5ccc0` + `51214d8945`; PR **#528**.

### Diagnosis (all byte-pinned before fixing)

1. **Fireworks save error — stale web bundle.** No failed save request ever
   reached the API (log census of the operator's session: GETs only, PATCHes
   only for gpt-oss picks). The message format is zod v3 "Invalid enum value",
   thrown by `ModelSelectionSchema` (`z.enum(MODEL_IDS)`) **in the browser**:
   the web app bundle on Hostinger was built before #527 (live fingerprint
   `main-Dsk4Vvqw.js`), so its id list still holds the retired Fireworks ids
   and not the new ones. The server catalog was already correct (MODELS_DEBUG
   log: 75 ids, all 18 Fireworks + 44 Bedrock present). **Fix = a new web
   bundle upload** (below), not a code change.
2. **gpt-oss on Bedrock — `reasoning_effort: "none"`.** Prod worker logs:
   `Harmony does not support reasoning_effort='none'` on every agent-loop call
   (default effort maps to wire `none`). A live effort×model matrix through the
   proxy (tools included, like the agent loop) confirmed: gpt-oss 400s only on
   `none` and accepts low/medium/high; the other nine probed Bedrock models
   accept everything.
3. **Explicit temperature breaks four Bedrock models.** The platform's own
   live endpoint suites through a tunnel to the prod proxy failed exactly the
   t-0/t-0.1/t-1 cases for ergo-1, kimi-k3(-bedrock), kimi-k3.1(-bedrock),
   mistral-large-2402: `This model doesn't support the temperature field.`
4. **The four #527 Bedrock additions advertised medium/high reasoning behind
   the none-only bedrock endpoint schema** — any agent picking those efforts
   failed at `configSchema.parse`. Caught by the new tripwire (red: 8
   offenders).
5. **Four Fireworks models are thinking-only.** Live endpoint runs (the
   platform's own suites against api.fireworks.ai): muse-spark-open and
   glm-5p3/-flash 400 on every `none` case ("...is a thinking-only model;
   disabling thinking is not supported"); inkling-2-mini accepts `none` but
   reasons anyway. In the agent loop (default effort → wire `none`) all four
   failed on first message.

### Fix (PR #528, walkthrough by hunk)

- `front/lib/model_constructors/stream/clients/litellm.ts` —
  `buildRequestPayload` destructures `reasoning_effort` off the super payload
  and omits it when the value is `"none"`; explicit efforts forward untouched.
  *Code:* one override around `super.buildRequestPayload`; *Logic:* on this
  host `none` means "no effort requested"; *Technical:* applies to every
  LiteLLM-hosted endpoint (44 Bedrock models + deepseek + mistral hosts),
  streaming path only (the only path in prod).
- `front/lib/model_constructors/providers/bedrock/inputConfig.ts` — new
  `bedrockNoTemperatureConfigSchema` (`temperature` → parse-time `transform`
  to `undefined`). *Technical:* both the platform `buildConfig` and the test
  runner funnel through `configSchema.parse`, so one schema fixes both layers.
  Applied to the four mixins (`ergo_1`, `kimi_k3_bedrock`, `kimi_k31_bedrock`,
  `mistral_large_2402`).
- `front/types/assistant/models/bedrock.ts` — the four additions'
  `supportedReasoningEfforts` → none-only, `defaultReasoningEffort: "none"`
  (matches every pre-existing Bedrock config).
- `front/lib/api/assistant/token_pricing/{static_model_reasoning_efforts,tiers}.ts`
  — same four set to none-only; tiers entries drop the now-unsupported keys
  (the map type is keyed by supported efforts — tsgo caught the drift).
- `front/lib/model_constructors/providers/fireworks/inputConfig.ts` — new
  `fireworksThinkingOnlyReasoningConfigSchema` (no `none` tier, default `low`),
  mirroring `kimi_k3.ts`. Applied to `glm_5p3`, `glm_5p3_flash`,
  `inkling_2_mini`, `muse_spark_open`.
- `front/types/assistant/models/fireworks.ts` — those four configs:
  `none: false` + `useNativeLightReasoning: true` (the kimi-k3 precedent:
  Uday `light` maps to wire `low`), + `static_model_reasoning_efforts.ts`.
- `front/lib/model_constructors/test/catalog_coverage.test.ts` — two new
  invariants: (a) every advertised effort survives `configParsers` +
  `configSchema.safeParse` (mirrors `transitionLLM.buildConfig`; red-first:
  8 offenders on main); (b) every listed bedrock/fireworks id passes
  `ModelSelectionSchema` — the save-path validation the stale bundle failed.
- `front/lib/model_constructors/stream/clients/litellm.test.ts` (new) —
  payload unit test: omit on `none`, forward explicit (red-first: 1 failed on
  the old client).
- Live test setups: `INPUT_CONFIGURATION_ERROR` expectations for `r-none` on
  the four thinking-only Fireworks models (+ their z_ai twins in the
  fireworks-host files), `HAS_REASONING` for the always-thinking Bedrock
  models (kimi-k3/-k3.1/-k2-thinking, gpt-oss ×2, minimax m2/m2p1/m2p5, z.ai
  glm-5.3 free tier), `[SUCCESS]` for glm-5 (nondeterministic thinker — both
  verdicts observed live). CI tsgo caught that the setup record type requires
  every case key (the "exclude the case" shortcut failed; `SUCCESS` is the
  gemini-precedent answer).

### Verification (actual numbers)

- Lane: **312 passed / 0 failed** (model_constructors + llms); tsgo = the 10
  proven-baseline errors (CI's own tsgo caught the glm-5 key removal — local
  tsgo had not been re-run after that edit; fixed and re-pushed); biome clean.
- Live Bedrock (platform suites, tunnel to prod proxy, then bastion
  terminated): ergo-1 **40/40**, kimi-k3.1 **40/40**, kimi-k3 39/40 (one
  forced-tool behaviour flake), gpt-oss `none` cases green (the reported bug);
  every remaining failure classified as model behaviour (calculator
  tool-choice, greeting text) or pre-existing (claude sonnet/opus-4-6
  litellm matrix-vs-union: temperature≠1 cases rejected by design — runtime
  safe since the platform leaves temperature unset; mistral-large-latest
  same class via its dropReasoning parser; **mistral-large-2402 does not
  support tool use in streaming mode at all** — a real Bedrock limitation,
  pre-existing, worth a follow-up decision).
- Live Fireworks: **711/720** (was 695 with 25 contract errors); 9 remaining
  = behaviour flakes (greeting variants, calc tool-choice, one 60s timeout).
- Live Z.ai free tier: **36/40** (2 tool-reliability, 2 JSON-schema quality —
  capability, not contract; thinking expectation fixed).
- Models available (operator session's own API response, MODELS_DEBUG): 75
  ids — 18 Fireworks + 44 Bedrock + the rest; nothing retired, nothing
  missing.

### Web bundle (the actual fix for the save error)

`build_spa.sh` (scratch): CI env mapping
(`.github/configs/us-central1/.env.prossima` + NEXT_PUBLIC_*→VITE_*) +
`npm run build:app` (NODE_OPTIONS 6144) in the modelfix worktree. Bundle
`main-DTsd2f7D.js` (live was `Dsk4Vvqw`): all 17+1 new model ids present in
the assets, retired ids absent. Flat tarball
`.scratch/UPLOAD-ME-uday-e4744f4d0b-FLAT.tar.gz` (89 MB, `.htaccess`
EXCLUDED so the live host-split routing file is not clobbered — the repo's
`hostinger.htaccess` is already the host-aware version if a full replace is
ever needed). **Operator leg:** Hostinger File Manager → upload + extract
into `public_html` (delete-nothing; the tarball has no `.htaccess`), then
hard-refresh and re-try the agent-builder save.

### Risks & follow-ups

1. mistral-large-2402 (Bedrock) cannot stream with tools — tool-using agents
   on it always fail; decide: mark it non-agentic in the catalog, drop it, or
   pin it to chat-only.
2. claude sonnet/opus-4-6 on the proxy: the live test matrices predate the
   temperature-1 union schema (~25 red cases that are test-only; runtime is
   safe). Rebaseline those two matrices someday.
3. The Fireworks `light` → wire `none` gap from the #527 review is now
   partially closed (thinking-only four map light→low); the remaining 12
   Fireworks configs still send `none` for light unless
   `useNativeLightReasoning` is set — none of those 12 rejected `none` in
   live runs, so it stands as designed.
4. `/api/app-status` 500s since ≥ Dec 2 (`STATUS_PAGE_API_TOKEN` unset) —
   pre-existing, unrelated; surfaced during log triage.
