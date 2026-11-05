# ADR-002: AWS production region is locked to ap-southeast-2 (Sydney)

- **Status:** Accepted
- **Date:** 2026-08-11
- **Authority:** B2 premise-gate verdict (issue
  [#3](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/3), PASS
  2026-08-11) + `Production Grade/AWS-Production-Migration-Plan.md` §2
  Architecture Target ("ap-southeast-2 (Sydney) — single region"). This ADR
  records that the B2 gate — created precisely because Bedrock availability
  could reopen the region decision — has now run and the region holds.
- **Supersedes:** the "B2 FAIL can reopen the region" premise-gate framing in
  `Production Grade/runbooks/B2-bedrock-availability-gate.md` (now resolved; the
  runbook's FAIL-path text is retained as the historical decision tree).
- **Revisit trigger:** a must-have model family becomes required on Bedrock AND
  is absent from ap-southeast-2 even via cross-region inference (see Revisit
  triggers).

## Context

The migration plan locks `ap-southeast-2` as the single production region. The
B2 premise gate ([issue #3]) existed because that lock was conditional: if a
required Bedrock-served model family (Claude / Mistral / DeepSeek) turned out to
be unavailable in ap-southeast-2 — even via cross-region inference — the region
choice would reopen, invalidating every ap-southeast-2 literal in Phase C
(RDS, VPC, SGs), `.env`, bucket policies, and the gate script itself.

The gate harness (`scripts/bedrock/check-bedrock-availability.sh`) diffs every
alias in `litellm/config.yaml` against the account's live Bedrock catalog
(`list-foundation-models` + `list-inference-profiles`). It was run on
2026-08-11 with real AWS credentials against ap-southeast-2.

## Decision

**Lock `ap-southeast-2` as the production region.** The B2 premise gate is
**PASS**. Do not reopen the region decision.

`litellm/config.yaml` now carries **10 active aliases** (verified against the
account's ap-southeast-2 catalog):

| Family | Alias → Bedrock id (ap-southeast-2) |
|---|---|
| Claude | `claude-sonnet-5` → `au.anthropic.claude-sonnet-5` |
| Claude | `claude-fable-5` → `global.anthropic.claude-fable-5` |
| Claude | `claude-opus-5` → `au.anthropic.claude-opus-5` |
| Claude | `claude-opus-4-8` → `au.anthropic.claude-opus-4-8` |
| Claude | `claude-opus-4-7` → `au.anthropic.claude-opus-4-7` |
| Claude | `claude-opus-4-6` → `au.anthropic.claude-opus-4-6-v1` |
| Claude | `claude-sonnet-4-6` → `au.anthropic.claude-sonnet-4-6` |
| Claude | `claude-haiku-4-5-20251001` → `au.anthropic.claude-haiku-4-5-20251001-v1:0` |
| DeepSeek | `deepseek-chat` → `deepseek.v3-v1:0` (native foundation model) |
| DeepSeek | `deepseek-v3p2` → `deepseek.v3.2` (native foundation model) |

The Claude entries use `au.*` / `global.*` cross-region inference profiles
(capacity across the geography, served from ap-southeast-2). The DeepSeek
entries use **native foundation models** that exist in-region — and are the
*correct* models (V3 / V3.2), replacing the earlier `us.deepseek.r1-v1:0`
routing that served R1 (a different model) from us-west-2.

## Rationale

- **The primary family (Claude) is fully served from ap-southeast-2** — all 8
  aliases resolve via `au.*` / `global.*` profiles. Claude is the load-bearing
  family for the product, so its availability is the bar that matters most.
- **DeepSeek V3 / V3.2 are native to ap-southeast-2.** The original config
  routed `deepseek-chat` and `deepseek-v3p2` to R1 (wrong model, us-west-2)
  because the gate-era assumption was "no DeepSeek chat/V3 profile exists."
  The catalog shows `deepseek.v3-v1:0` and `deepseek.v3.2` foundation models
  are present in ap-southeast-2 — so the correct models serve in-region, no
  region move needed.
- **A multi-region survey confirmed no region does meaningfully better.** The
  5 aliases with no ap-southeast-2 Bedrock equivalent (`mistral-large-latest`,
  `mistral-medium-3-5`, `mistral-small-latest`, `codestral-latest`,
  `deepseek-v4-pro`) were checked across us-east-1, us-west-2, eu-west-1, and
  ap-northeast-1. Four of them (`mistral-medium-3-5`, `mistral-small-latest`,
  `codestral-latest`, `deepseek-v4-pro`) have **no Bedrock presence in any
  region** — a region change cannot recover them. Only `mistral-large-latest`
  exists elsewhere (us-west-2 has the older `2402` build, not the alias's
  `2407`), which is not worth a region move.
- **Native fallback already covers the gaps.** Uday's "Bedrock-default,
  native-fallback" routing serves a model from its native endpoint when no
  LiteLLM alias is active for it. So the 5 Bedrock-absent models continue to
  work via their native APIs; no functionality is lost.
- **Rework cost is high and one-directional.** ap-southeast-2 is baked into
  Phase C infra, the live test RDS endpoint, `.env`, and the gate script.
  Moving regions would restart Phase B/C for a 3-model gain (large-2407 +
  deepseek-chat/v3p2, which are already covered in ap-southeast-2 via the
  native foundation models above).

## Consequences

- **Positive:** the region decision is closed; Phase C/D may proceed against
  ap-southeast-2 without the B2 reopen vector. Bedrock serves the two
  load-bearing families (Claude, DeepSeek) from the locked region.
- **Negative:** 5 models (`mistral-large-latest`, `mistral-medium-3-5`,
  `mistral-small-latest`, `codestral-latest`, `deepseek-v4-pro`) are NOT
  Bedrock-served; their Bedrock attribution / consolidated-billing benefit is
  absent until Bedrock ships them in-region.
- **Coupling — required follow-up (code ticket):** the 5 native-only models
  still have registered Uday-side LiteLLM endpoint classes + tests in `front/`
  (added before this gate resolved). They MUST be de-registered at the 3
  completeness-checked registration sites
  (`lib/model_constructors/stream/index.ts`, `lib/llms/stream/index.ts`,
  `lib/model_constructors/test/endpoints/setups.ts`) and their
  `*_global_litellm.ts(.test.ts)` files removed, so that
  `PREFERRED_LLM_HOST=litellm` never routes traffic to a dead alias. The
  `satisfies Record<StreamEndpointId, …>` guards + `npx tsgo --noEmit` enforce
  completeness. Until that pruning lands, leave `PREFERRED_LLM_HOST` unset
  (native-first) in any environment that uses these models.
- **Issue #3 closure:** the gate's Step 2 (end-to-end LiteLLM smoke) must still
  run before issue #3 is closed — catalog membership is necessary but not
  sufficient (it does not prove model-access is granted or that the live proxy
  handshake works). See the B2 runbook §Smoke.

### Cross-branch doc follow-up checklist

These planning docs carry the "B2 can reopen the region" framing and live on
other branches; update them when those branches are next touched / merged so
the repo tells one consistent story:

- [ ] `Production Grade/CHANGELOG.md` (ws-3) — move **B2** from "Open premise
      gates" to "Architectural decisions locked in" (RESOLVED 2026-08-11, PASS).
- [ ] `Production Grade/2026-08-06_V2-aws-tickets.md` (ws-2) — TICKET-B2
      "Why gate first": note the gate ran and the region holds.
- [ ] `Production Grade/2026-08-10_Phase-C-Status-and-Remaining-Work.md` (ws-2)
      — §P-1 "B2 premise gate … OPEN (can reopen the REGION decision)": mark
      RESOLVED / PASS; remove the "do NOT apply any C Terraform" gate.
- [ ] `Production Grade/2026-08-06_V2b-aws-deployment-plan-grilled.md` (ws-2)
      — Phase B premise-gate line: note B2 passed.

## Revisit triggers

Re-evaluate when **any** of these become true:

- **A must-have model is required on Bedrock and absent in ap-southeast-2**
  even via `au.*` / `global.*` / `apac.*` cross-region inference — i.e. a model
  the product cannot serve from its native endpoint (unlike today's 5
  native-fallback models). Re-run the B2 gate first to confirm.
- **Data-residency / compliance change** forces a different geography. (Today
  ap-southeast-2 satisfies the assumed AU residency; if that assumption
  changes, re-open both this ADR and migration plan §2.)
- **Bedrock ships the 5 absent models in ap-southeast-2** — then re-enable
  their aliases in `litellm/config.yaml` (uncomment) and re-run the gate; no
  region change needed, but update this ADR's Consequences.
