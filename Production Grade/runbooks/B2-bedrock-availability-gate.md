# Runbook — B2 Bedrock availability premise gate

**Issue:** [#3](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/3) · **Phase:** B · **Type:** premise-gate (reopens the region decision on FAIL)

> ## ✅ RESOLVED 2026-08-11 — VERDICT: PASS (catalog check)
>
> The gate ran with real AWS creds against ap-southeast-2. **Outcome: region
> HOLDS — `ap-southeast-2` is locked.** See
> [ADR-002](../ADR-002-aws-region-ap-southeast-2.md) for the authoritative
> decision record.
>
> - **10/10 active aliases OK** (8 Claude via `au.*`/`global.*` profiles; 2
>   DeepSeek via native `deepseek.v3-v1:0` / `deepseek.v3.2` foundation models).
> - **5 aliases commented out** in `litellm/config.yaml` (4 Mistral +
>   `deepseek-v4-pro`) — no Bedrock equivalent in ap-southeast-2 (or any
>   surveyed region); served by their native host via fallback routing.
> - **DeepSeek corrected**: `deepseek-chat`/`deepseek-v3p2` now route to V3 /
>   V3.2 (the *right* models, in-region) — the old `us.deepseek.r1-v1:0` (R1,
>   us-west-2) routing is removed.
> - Evidence bundle: `.bedrock-gate-evidence/b2-gate-20260811T200104Z-36370/`.
> - **Still required before issue #3 closure:** the [Step 2](#step-2--end-to-end-litellm-smoke-required-before-pass--issue-closure)
>   end-to-end smoke (catalog membership ≠ live access). The "On FAIL" section
>   below is retained as the **historical decision tree** that produced this
>   outcome; the reopen vector is now closed by ADR-002.

This gate answers one question: **are all the Bedrock model aliases in
`litellm/config.yaml` actually available in the target region
(`ap-southeast-2`) for this AWS account, from the region LiteLLM will actually
call?** If any required model (Claude / Mistral / DeepSeek) is unavailable even
cross-region, the locked decision to host in `ap-southeast-2`
([§2 Architecture Target](../AWS-Production-Migration-Plan.md#2-architecture-target);
[§6 Open Decision Points](../AWS-Production-Migration-Plan.md#6-open-decision-points))
**reopens**.

This runbook is the **how**. The gate verdict (PASS / FAIL) is recorded by
the operator in [issue #3](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/3)
— do not close #3 automatically.

> **The gate has two required steps.** Step 1 (catalog check) is *necessary but
> not sufficient*. Step 2 (end-to-end LiteLLM smoke) is **mandatory** before
> PASS or issue closure. See [§Smoke](#step-2--end-to-end-litellm-smoke-required-before-pass--issue-closure).

---

## Why this is a gate, not a check

The plan
([§2 Architecture Target](../AWS-Production-Migration-Plan.md#2-architecture-target))
locks `ap-southeast-2` as the production region. Every Bedrock-served model in
the dropdown depends on a Bedrock inference profile existing in (or reachable
from) that region **and on the proxy calling from that same region**. Bedrock
availability is **account + region gated** — some profiles need a model-access
request, some families are not in every region, and a profile id that exists in
the catalog is no guarantee the live request will succeed (account access,
IAM/SCP policy, effective source region, or proxy configuration can still break
it). If a required model isn't there, the LiteLLM proxy 404s /
`ValidationException`s at request time, and the entire "Bedrock-default,
native-fallback" routing (AGENTS.md §Amazon Bedrock via LiteLLM) is broken.
Hence: run this **same-day, before any Phase C/D work.**

---

## Step 1 — The gate runner (catalog check)

`scripts/bedrock/check-bedrock-availability.sh` does the diff:

1. Parses every `model_name` alias + its configured Bedrock `model:` id **and
   `aws_region_name`** from `litellm/config.yaml`.
2. Fetches `aws bedrock list-foundation-models` + `list-inference-profiles`
   for the region, saving the **full JSON of both responses** into a
   timestamped evidence bundle (`.bedrock-gate-evidence/b2-gate-<timestamp>/`).
3. Diffs each configured id against the available set **and** validates each
   entry's `aws_region_name` against the gate region.
4. Classifies each alias:
   - **OK** — id in catalog AND region matches.
   - **WARN** — the 3 DeepSeek aliases (`deepseek-chat`, `deepseek-v3p2`,
     `deepseek-v4-pro`) route to `us.deepseek.r1-v1:0` (R1, a different model).
     *(Historical classification — **resolved 2026-08-11**: `deepseek-chat` →
     `deepseek.v3-v1:0` and `deepseek-v3p2` → `deepseek.v3.2` now serve the
     correct V3 / V3.2 models in ap-southeast-2; `deepseek-v4-pro` is commented
     out (no Bedrock equivalent). See the RESOLVED banner above + ADR-002.)*
   - **FAIL REGION_MISMATCH** — id is in the catalog, but the entry's
     `aws_region_name` differs from the gate region. **Fix `config.yaml` and
     rerun** — this does *not* by itself reopen the region decision.
   - **FAIL NOT_AVAILABLE** — no native or cross-region mapping exists in the
     region. This is what can reopen the region decision (see [§On FAIL](#on-fail)).

### Run it

```bash
# Prerequisites: aws CLI v2, python3 + PyYAML, credentials with
# bedrock:ListFoundationModels + bedrock:ListInferenceProfiles on the target account.
export AWS_REGION=ap-southeast-2
./scripts/bedrock/check-bedrock-availability.sh
```

The script's regression suite (mocked AWS, no creds needed) lives at
`scripts/bedrock/test-check-bedrock-availability.sh`:

```bash
./scripts/bedrock/test-check-bedrock-availability.sh   # all scenarios should PASS
```

Exit codes: `0` CATALOG CHECK PASSED · `1` FAIL · `2` could not run (aws/python/
PyYAML missing, no creds, config parse failure, AWS API error, empty/duplicate
alias set).

> **A `0` from Step 1 is NOT a closed gate** — it only proves catalog membership
> + region alignment. You must still run the smoke ([Step 2](#step-2--end-to-end-litellm-smoke-required-before-pass--issue-closure)).

---

## Step 2 — End-to-end LiteLLM smoke (REQUIRED before PASS / issue closure)

After the catalog check passes, confirm the proxy can actually serve one model
per family end-to-end (handshake, streaming, `ModelResponseEvent` conversion) —
not just the catalog listing. This is a **required** gate condition: catalog
membership does not prove account access, IAM/SCP policy, or proxy configuration.

Prerequisites: the LiteLLM proxy is running with real AWS creds (`AWS_*` +
`LITELLM_MASTER_KEY`) and `LITELLM_BASE_URL` points at it.

```bash
# From front/ — runs one live stream per family. RUN_LLM_TEST=true unlocks the
# live-call path; without it the tests skip. --bail 1 stops on first failure.
cd front
NODE_ENV=test RUN_LLM_TEST=true \
  npm run test -- --config lib/model_constructors/test/vite.config.js --bail 1 \
  lib/model_constructors/test/endpoints/anthropic_claude_sonnet_five_global_litellm.test.ts \
  lib/model_constructors/test/endpoints/mistral_mistral_large_global_litellm.test.ts \
  lib/model_constructors/test/endpoints/deepseek_deepseek_chat_global_litellm.test.ts
```

All three must pass. Paste the smoke output into
[issue #3](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/3)
alongside the catalog-check verdict.

---

## On PASS

1. Paste into [issue #3](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/3):
   (a) the script's summary table + verdict, (b) the **evidence-bundle path**
   (the raw `01-foundation-models.json` + `02-inference-profiles.json`), and
   (c) the smoke output from [Step 2](#step-2--end-to-end-litellm-smoke-required-before-pass--issue-closure).
2. Record the **DeepSeek decision**: keep-on-native (drop the 3 R1 aliases from
   `litellm/config.yaml`) or accept-R1 (document that `deepseek-chat` traffic
   serves R1 until a V3/V4 profile ships).
3. Edit `litellm/config.yaml` if dropping aliases.
4. Close [issue #3](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/3);
   remove the `blocked` label from any issue that depended on it.

## On FAIL

The verdict distinguishes two FAIL kinds — follow the matching path.

**All REGION_MISMATCH (id in catalog, but `aws_region_name` ≠ gate region):**

1. Paste the output into [issue #3](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/3).
2. Update the `aws_region_name` (and/or model ids) in `litellm/config.yaml` so
   every entry calls from the gate region, then **rerun the gate**. This does
   **not** reopen the region decision.

**Any NOT_AVAILABLE (no valid native or cross-region mapping):**

1. Paste the output into [issue #3](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/3).
2. Label [issue #3](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/3)
   `blocked`; keep it open.
3. Evaluate alternatives in this order:
   - **Cross-region inference profiles** (`us.*`, `apac.*` prefixes) — Bedrock
     can serve a model from another region transparently. Rewrite the `model:`
     ids in `config.yaml` to the cross-region profile id and re-run the gate.
   - **Different primary region** — if even cross-region is unavailable, the
     region decision **reopens**. Update
     [§6 Open Decision Points](../AWS-Production-Migration-Plan.md#6-open-decision-points)
     and every `ap-southeast-2` literal before proceeding. The in-repo targets
     today are `.env`, `bucket-policy.json`, `regions/config.ts`, and
     `scripts/bedrock/check-bedrock-availability.sh`; `infra/aws/*.tf` and a
     `build-aws.yml` will also need updating once
     [WS-0](../AWS-Production-Migration-Plan.md#ws-0-foundation--week-1--4-days)
     creates them (neither exists in this repo yet).
4. Re-run the gate until it passes (Step 1), then run the smoke (Step 2), then
   close [issue #3](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/3).

---

## What does NOT count as passing the gate

- ❌ "The model is in the Bedrock console" — must be `list-foundation-models` /
  `list-inference-profiles` output for **this account** (model-access request
  may be pending). Paste the evidence-bundle JSON, not a screenshot.
- ❌ "It worked in us-west-2" — the gate is for `ap-southeast-2` (or the
  cross-region profile that serves it). Cross-region is fine; a different
  primary region is the FAIL path.
- ❌ "The catalog check passed" — catalog membership is necessary but not
  sufficient. The [end-to-end smoke](#step-2--end-to-end-litellm-smoke-required-before-pass--issue-closure)
  is **mandatory** before PASS / closure.
- ❌ "The config region is us-west-2 but I ran the gate in ap-southeast-2" —
  that is a `REGION_MISMATCH` FAIL. The proxy must call from the gate region.
- ❌ Skipping the DeepSeek decision — the 3 R1 aliases are a WARN that needs an
  explicit operator call, not a silent pass.
