# Change report — PR #527 review loop (pr-review skill)

**Date:** 2026-12-03 · **Branch:** `ws-4/model-picker-servability` · **Base for the fixes:** `9f65f99f47` (the PR head at review start) · **PR:** #527 · **Scope:** the 11 review-fix commits `553418a316..4a449daaef` (the PR's own five commits are out of this report's scope; they are reviewed, not authored, here).

## What this is

A full pr-review run over the model-catalog PR: two-axis review (Spec + Standards, parallel sub-agents) + the three PR-surface checks (claims-vs-diff, test coverage, CI) → a 17-row ledger posted on the PR (numbered comments with resume anchors) → every fix-class row landed as a plain commit and replied on its thread. 11 gaps fixed across 11 commits; a second self-review round produced 4 more rows, fixed in one commit; 2 rows are question gaps awaiting the operator.

## The ledger (final state)

| # | Axis | Row | State |
|---|------|-----|-------|
| 1 | Spec | 21 new models missing from `USED_MODEL_CONFIGS` (the list `/api/w/:wId/models` serves the pickers) + tripwire asserted the wrong list | **fixed** `553418a316` |
| 2 | Spec | `glm-5p3` bare-id collision: Fireworks endpoint shadowed by Z.ai; `uday-glm-medium`/`uday-pistache-medium` hard-fail configSchema.parse; `light` silently downgraded | **fixed** `14fcd18f67` — operator picked Fireworks; provider-aware host pinning |
| 3 | Spec | incomplete removals: sidekick-eval fixtures still on sonnet-4-5; orphan deepseek_v3p2 mixin; dead `DEEPSEEK_V3P2`/`GLM_5P2` consts | **fixed** `301e58de0d` |
| 4 | Standards | marketing mirror not synced (skill §F + file-header rule) | **fixed** `15c0d2a275` + `4a449daaef` (#14 restore) |
| 5 | CI | format-check red (sdks union trailer comment) | **fixed** `9dc3424223` |
| 6 | CI | Danger red — needs `sdk-ack` label (diff verified additions-only) | **resolved** — label applied per operator (REST API) |
| 7 | Standards | [GEN4] `as never` cast in the new tripwire test | **fixed** `907656b1be` |
| 8 | Standards | 18 `isLatest: true` (rule: exactly one per family; user-visible badge) | **fixed** `e3ec385d07` |
| 9 | Standards | ~20 endpoint files/classes broke the documented `{lab}_{model}_{region}_{api}` naming shape | **fixed** `9eae2007a0` |
| 10 | Standards | 16 byte-identical `configSchema` blocks (Duplicated Code) | **fixed** `6b64c3ac72` |
| 11 | Standards | DeepSeek V3 file carried Kimi K3's AWS probe comment | **fixed** `56dd8e907b` |
| 12 | Standards | stale comments: displaced NOOP_MODEL comment; populate script named since-removed models; orphan doc URLs | **fixed** `56dd8e907b` |
| 13 | Spec/claims | PR body + committed change report carried stale commit-1 claims (census "48→45" = actually 48→48; kimi-k2-instruct "9-model catalog" superseded) | **fixed** `b2ca1738c3` (report) + PR body patched per operator |
| 14 | Spec | *self-review round* — my #4 fix had deleted the LIVE bedrock kimi-k2p5 from marketing | **fixed** `4a449daaef` |
| 15 | Standards | *self-review round* — orphan doc-URL comments in the marketing pricing mirror | **fixed** `4a449daaef` |
| 16 | Standards | *self-review round* — rename residue in the 17 endpoint test files (run-command comments; 12 double-suffixed import specifiers caught pre-push) | **fixed** `4a449daaef` |
| 17 | Spec | *self-review round* — change-report mermaid diagram still showed commit-1 counts | **fixed** `4a449daaef` |

## The fixes, through the three lenses

### #1 — USED_MODEL_CONFIGS + tripwire (`553418a316`)
- **Code:** `front/components/providers/model_configs.ts` imports and appends the 17 new Fireworks configs (grouped after `FIREWORKS_KIMI_K3`) and 4 new Bedrock configs (before the `AUTO` sentinel). `catalog_coverage.test.ts` gains a `USED_MODEL_CONFIGS` describe with per-host listing invariants and a corrected header comment (SUPPORTED drives resolution/pricing; USED is the picker feed).
- **Logic:** the pickers, model-update validation and the providers page consume `getAvailableModelsForWorkspace([...USED_MODEL_CONFIGS, ...CUSTOM_MODEL_CONFIGS])` — not SUPPORTED. Without this the PR's headline ("every model listed") fails at the only surface the operator sees. The new invariants make the class un-reproducible.
- **Technical:** red-first proven (2 failed listing exactly the 21 missing ids before the data change); biome organize-imports applied; commit carries the documented hook-skip note (10-error symlinked-node_modules tsgo baseline, verified identical with changes stashed).

### #3 — end-to-end removals finished (`301e58de0d`)
- **Code:** two sidekick-eval fixture lines → claude-sonnet-4-6; deleted the zero-importer `providers/deepseek/models/deepseek_v3p2.ts`; dropped `DEEPSEEK_V3P2`/`GLM_5P2` consts + MODELS entries; test fixtures/comments re-pointed to live ids.
- **Logic:** runtime-neutral — `legacyModelIdToModel` returns null for unknown ids (same value as known-id-with-no-endpoint); the SDK union deliberately retains retired ids for stored agents (documented in `sdk_drift.test.ts`).
- **Technical:** 3 affected test files 35/35 green. First cut of this commit missed the two sidekick files the message claimed — caught immediately and amended before push.

### #4 — marketing mirror synced (`15c0d2a275`, corrected `4a449daaef`)
- **Code:** `marketing/types/assistant/models/models.ts` + `marketing/lib/api/assistant/token_pricing.ts` — 8 stale snapshot entries and 12 stale pricing entries removed; 21 new entries + pricing added, copied verbatim from front (including TODO-estimate markers); the still-live bedrock glm-5 / minimax-m2p5 / kimi-k3 kept.
- **Logic:** skill §F and the files' own headers require the mirror to track front's catalog; the pricing page otherwise sells removed models and hides the launch.
- **Technical:** marketing workspace `tsgo` 0 errors; set-equality checks (21/21 present, 0 stale); verbatim block-equality spot checks. **The self-review round caught the hard bug:** the removal list had conflated the retired fireworks kimi-k2p5 with the served bedrock one — restored verbatim (#14).

### #5/#7 — CI format + [GEN4] (`9dc3424223`, `907656b1be`)
- Biome-canonical format for the sdks union trailer (the exact CI diff); the tripwire's `as never` replaced by an honest `Set<string>` (CODING_RULES [GEN4]) — the frozen migration's commented `as ModelIdType` deliberately untouched.

### #8 — isLatest discipline (`e3ec385d07`)
- 8 of 18 flags flipped; 10 remain = 10 families (glm-5p3, minimax-m3p1-flash, nemotron-lightning-3p5, kimi-k3p1-pro, qwen4-max, deepseek-v4p1-flash-1017, inkling-2-small, ember-1, muse-spark-open, hy4-flash). Decisions recorded in the commit message (flash variant and same-gen pairs follow bedrock precedent). No flipped description said "latest".

### #9 — endpoint naming shape (`9eae2007a0`)
- **Code:** 51 files moved across both trees to `{lab}_{model}_global_fireworks.ts` (lab read from each endpoint's own `static lab`); classes gained the siblings' `GlobalFireworksStream` suffix (llms wrappers `Uday…GlobalFireworksStream`); 37 files' imports/registrations updated.
- **Technical:** endpoint ids unaffected — `client.ts buildId()` derives `${lab}/${model}/${region}/${host}` from static fields, so no persisted id or census entry moved. tsgo exactly at the documented 10-error baseline (the completeness check); registry/census/parse suites 36/36. The self-review round then caught two residue classes (test run-command comments; 12 double-suffixed specifiers from my own unanchored replace — never pushed) — fixed in `4a449daaef` (#16).

### #10 — schema hoist (`6b64c3ac72`)
- One `fireworksReasoningConfigSchema` in `providers/fireworks/inputConfig.ts` replaces 16 byte-identical mixin blocks (−238/+45); `kimi_k3.ts` documented as the deliberate exception (no `"none"`). Parse-identical (same enum, `.optional()`, `.default({effort:"low"})`); offline schema-parse suites 6/6.

### #11/#12/#13 — comments + claim hygiene (`56dd8e907b`, `b2ca1738c3`)
- DeepSeek V3's probe comment now names the real AWS id (`deepseek.v3-v1:0` under the `deepseek-v3` litellm alias); NOOP dummy comment back above `NOOP_MODEL`; populate script comment rewritten to the final Fireworks lineup; orphan URLs dropped (front; marketing twin in #15); change-report supersession markers at the three commit-1-only claims + the mermaid note (#17).

## Architecture effects

- **The picker contract is now enforced where it broke:** catalog listing invariants cover BOTH arrays (SUPPORTED for resolution, USED for the operator surface), so a future catalog addition that forgets the UI list fails CI instead of shipping invisible.
- **The Fireworks reasoning-effort wire contract has one home** (`inputConfig.ts`) instead of 16 copies; kimi-k3's divergence is documented at the hoist site.
- **The endpoint layer is copy-template-consistent again** — the next model addition copies a correctly-named pair of files; `buildId()` decoupling (static fields, not names) is what made the cleanup safe.
- **Marketing mirrors are back in sync**, restoring the documented front ↔ marketing parity that the pricing page renders.

## Pros and cons (honest)

**Pros:** the operator-facing promise is actually delivered and tripwired; two latent hard failures caught before merge (the USED hole; my own kimi-k2p5 over-removal); naming/duplication debt paid down where the next session would have copied it further; CI format gate green.
**Cons:** the rename (#9) is churn on a PR that was already large (51 files moved) — justified by the documented convention but it widens the diff and any open rebases pay for it; the isLatest per-family picks involve judgement (recorded, but a different product eye could split flash variants into their own families); the review could not edit the PR body or apply labels, so gap 13's body leg and gap 6 remain open by design; gap 2 (glm-5p3 host collision) is a real serving decision that no mechanical fix can settle.

## Verification evidence (accumulated, on the fix series)

- `tsgo` (front): exactly the documented 10-error symlinked-node_modules baseline — re-verified identical with the whole fix series stashed; CI's real `npm ci` tsgo: **pass** (all 7 jobs).
- `tsgo` (marketing workspace): 0 errors.
- Full DB-free lane `vitest run lib/model_constructors lib/llms`: **308 passed | 127 skipped** (skips = live-API matrices without creds, the documented class).
- Focused suites: catalog_coverage 7/7 (red-first for #1), sort_endpoints + api/llm/index + fireworks client + kimi_k3 mixin + ModelSelectionSubmenu all green; renamed endpoint matrices resolve and skip-without-creds.
- biome clean over every touched tree; `bash -n` on the populate script; `terraform` untouched by the fix series.
- CI on the pushed head: tsgo ×7 pass, format-check pass, danger-front pass, react-doctor pass, audit pass; the top-level **Danger** check stays red solely pending the `sdk-ack` label (gap 6).

## Open items — all resolved (2026-12-04, operator decisions)

1. **Gap 2 — glm-5p3 host:** operator picked **Fireworks**. Provider-aware endpoint selection shipped in `14fcd18f67`: `selectEndpointForModelConfig` pins the host from `PROVIDER_ID_TO_HOST` (exported) in both model-config call sites (`getAgentLoopData`, `runMultiActionsAgent`). Red-first 6/6; lane 72/72; tsgo at the 10-error baseline. Residual: fireworks `light` maps to wire `none` until `useNativeLightReasoning` is set on the config (standard non-native-light convention).
2. **Gap 6 — `sdk-ack` label applied** via the REST labels API (the `gh pr edit` path no-ops on this repo).
3. **Gap 13 — PR body patched** (REST PATCH): refreshed-catalog claim 2, final deploy set, final census 48, post-review verification numbers.
4. Deploy runbook unchanged: merge → stage Fireworks key → populate → apply → roll.
