# Runbook — B2 Bedrock availability premise gate

**Issue:** #3 · **Phase:** B · **Type:** premise-gate (reopens the region decision on FAIL)

This gate answers one question: **are all the Bedrock model aliases in
`litellm/config.yaml` actually available in the target region
(`ap-southeast-2`) for this AWS account?** If any required model (Claude /
Mistral / DeepSeek) is unavailable even cross-region, the locked decision to
host in `ap-southeast-2` **reopens**.

This runbook is the **how**. The gate verdict (PASS / FAIL) is recorded by
the operator in issue #3 — do not close #3 automatically.

---

## Why this is a gate, not a check

The plan (§Decisions) locks `ap-southeast-2` as the production region. Every
Bedrock-served model in the dropdown depends on a Bedrock inference profile
existing in (or reachable from) that region. Bedrock availability is
**account + region gated** — some profiles need a model-access request, some
families are not in every region. If a required model isn't there, the LiteLLM
proxy 404s / `ValidationException`s at request time, and the entire
"Bedrock-default, native-fallback" routing (AGENTS.md §Amazon Bedrock via
LiteLLM) is broken. Hence: run this **same-day, before any Phase C/D work.**

---

## The gate runner

`scripts/bedrock/check-bedrock-availability.sh` does the diff:

1. Parses all 15 `model_name` aliases + their configured Bedrock `model:` ids
   from `litellm/config.yaml`.
2. Fetches `aws bedrock list-foundation-models` + `list-inference-profiles`
   for the region.
3. Diffs each configured id against the available set.
4. Flags the 3 known-wrong DeepSeek aliases (`deepseek-chat`, `deepseek-v3p2`,
   `deepseek-v4-pro`) that route to `us.deepseek.r1-v1:0` (R1, a different
   model) — these are **WARN**, not FAIL: they're a known placeholder pending
   a Bedrock V3/V4 profile, and the operator decides keep-on-native vs
   accept-R1.

### Run it

```bash
# Prerequisites: aws CLI v2, credentials with bedrock:ListFoundationModels +
# bedrock:ListInferenceProfiles on the target account.
export AWS_REGION=ap-southeast-2
./scripts/bedrock/check-bedrock-availability.sh
```

Exit codes: `0` PASS · `1` FAIL · `2` could not run (no aws CLI / creds).

---

## On PASS

1. Paste the script's summary table + verdict into issue #3 as a comment.
2. Record the **DeepSeek decision**: keep-on-native (drop the 3 R1 aliases
   from `litellm/config.yaml`) or accept-R1 (document that `deepseek-chat`
   traffic serves R1 until a V3/V4 profile ships).
3. Edit `litellm/config.yaml` if dropping aliases.
4. Close #3; remove the `blocked` label from any issue that depended on it.

## On FAIL (region decision reopens)

1. Paste the output into #3.
2. Label #3 `blocked`; keep it open.
3. Evaluate alternatives in this order:
   - **Cross-region inference profiles** (`us.*`, `apac.*` prefixes) — Bedrock
     can serve a model from another region transparently. Rewrite the
     `model:` ids in `config.yaml` to the cross-region profile id and re-run
     the gate.
   - **Different primary region** — if even cross-region is unavailable,
     re-open the region decision. Update the plan §Decisions + every
     `ap-southeast-2` literal (infra/aws/*.tf, build-aws.yml, regions/config
     in Phase D6) before proceeding.
4. Re-run the gate until PASS, then close #3.

---

## Post-gate smoke (optional but recommended)

After the gate passes and the LiteLLM proxy is running with real AWS creds,
smoke one model per family via the shared test harness to confirm end-to-end
(not just the catalog listing):

```bash
# From front/ — runs one live stream per model. RUN_LLM_TEST=true unlocks the
# live-call path; without it the tests skip.
RUN_LLM_TEST=true npx vitest --run \
  lib/model_constructors/test/endpoints/claude_sonnet_5_global_litellm.test.ts \
  lib/model_constructors/test/endpoints/mistral_large_latest_global_litellm.test.ts \
  lib/model_constructors/test/endpoints/deepseek_chat_global_litellm.test.ts
```

The gate confirms the alias→id mapping; this confirms LiteLLM handshake,
streaming, and `ModelResponseEvent` conversion.

---

## What does NOT count as passing the gate

- ❌ "The model is in the Bedrock console" — must be `list-foundation-models` /
  `list-inference-profiles` output for **this account** (model-access request
  may be pending).
- ❌ "It worked in us-west-2" — the gate is for `ap-southeast-2` (or the
  cross-region profile that serves it). Cross-region is fine; different
  primary region is the FAIL path.
- ❌ Skipping the DeepSeek decision — the 3 R1 aliases are a WARN that needs
  an explicit operator call, not a silent pass.
