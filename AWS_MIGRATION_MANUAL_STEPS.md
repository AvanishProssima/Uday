# AWS Migration — Manual Steps (operator-owned)

> **Audience:** the human operator (you). This is the consolidated action list for
> the **manual, credential/resource-dependent** work that the code in this branch
> (`feat/bedrock-litellm-and-deepseek-providers`) cannot do for you. Every item
> below requires real AWS/GCP credentials, real GitHub repo settings, or a live
> running service — none of which can be committed.
>
> **What is already done (code/doc, by this branch):** see `AGENTS.md` work
> history — the storage abstraction (WS-3 / Phase A), the RDS SSL cutover code,
> the DeepSeek + Bedrock-via-LiteLLM provider plumbing, the B1 Terraform
> foundation, B3 ECR + OIDC role, B4 build workflow, and the B2 Bedrock
> availability gate harness are all committed and typecheck-clean. This file is
> only what *you* must do to make them run for real.
>
> **Related files:** `MANUAL_STEPS.md` (the GCP/local-dev action list — still
> valid for the non-AWS parts), `BEDROCK_LITELLM_PLAN.md` (the LiteLLM design),
> `infra/aws/README.md` (Terraform specifics), `Production Grade/runbooks/B2-bedrock-availability-gate.md`
> (the Bedrock premise gate), and `Production Grade/2026-08-04_V1-aws-migration-plan.md`
> (the full multi-week plan + GO/NO-GO checklist).

## How to use this file

The sections are ordered by dependency, not by priority. Each block states:
**why it matters**, **what to do** (exact commands), **expected result**, and
(where relevant) **rollback**. Work top-to-bottom on a first pass. Items marked
**GATE** block later work — do not skip ahead past an open GATE.

> A clean `[env-check]` boot report
> (`process-compose process logs front-api | grep -A40 env-check`) is the
> definition of "env is done" for the application. The AWS-side gates (Terraform
> plan clean, Bedrock catalog + smoke PASS, OIDC role assumable) are the
> definition of "infra is done".

---

## Phase 0 — One-time prerequisites (before anything AWS)

### 0.1 Local tooling  (GATE for everything below)
- **Why:** every AWS step uses these. Fail closed here so later steps don't
  break cryptically.
- **Do:** install and authenticate:
  ```bash
  aws --version              # AWS CLI v2
  aws sts get-caller-identity  # proves creds resolve
  terraform version          # >= 1.5 (see infra/aws/versions.tf pin)
  python3 -c 'import yaml'   # PyYAML — needed by the B2 gate script
  gh auth status             # GitHub CLI — for capturing repo/org IDs (B3)
  docker version             # for the LiteLLM sidecar + image smoke
  ```
  If `import yaml` fails: `pip3 install pyyaml` (or `apt-get install python3-yaml`).
- **Expected:** every command succeeds; `get-caller-identity` prints your
  12-digit account ID. Record that ID — it is used by Terraform and in several
  buckets/policies.

### 0.2 Confirm the AWS account + region  (GATE)
- **Why:** the entire plan locks **`ap-southeast-2` (Sydney)** as the single
  production region (see `Production Grade/2026-08-04_V1-aws-migration-plan.md` §2, §6). Every
  Terraform default, the Bedrock gate, and `infra/aws/variables.tf:16` assume it.
  The region decision **reopens** only if the B2 gate FAILS with a
  `NOT_AVAILABLE` (see B2 runbook §On FAIL).
- **Do:** set the region in your shell for the rest of the work:
  ```bash
  export AWS_REGION=ap-southeast-2
  ```
  Confirm the account you're authenticated against is the **production**
  account (not a scratch account), unless you're deliberately testing in a
  scratch account first.

---

## Phase B — Foundation infrastructure (WS-0 / B1, B3, B4)

The Terraform in `infra/aws/` provisions VPC, KMS, CloudTrail, account
baseline (B1), the 7 ECR repos + GitHub OIDC build role (B3), and is the push
target for the `build-aws.yml` workflow (B4). It cannot bootstrap its own state
backend, and it cannot know your GitHub org/repo IDs.

### B1. Bootstrap the Terraform state backend  (GATE for `terraform init`)
- **Why:** the S3 backend + DynamoDB lock table must exist *before* `terraform
  init` can use them — they cannot manage themselves. (`infra/aws/README.md`
  references `backend.tf`, which is **operator-created and gitignored**.)
- **Do** (one-time, `infra/aws/README.md` §Bootstrap):
  ```bash
  aws s3api create-bucket \
    --bucket prossima-aws-tfstate \
    --region ap-southeast-2 \
    --create-bucket-configuration LocationConstraint=ap-southeast-2
  aws s3api put-bucket-versioning --bucket prossima-aws-tfstate \
    --versioning-configuration Status=Enabled
  aws s3api put-bucket-encryption --bucket prossima-aws-tfstate \
    --server-side-encryption-configuration \
      '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
  aws dynamodb create-table \
    --table-name prossima-aws-tfstate-lock \
    --attribute-definitions AttributeName=LockID,AttributeType=S \
    --key-schema AttributeName=LockID,KeyType=HASH \
    --billing-mode PAY_PER_REQUEST \
    --region ap-southeast-2
  ```
- **Then** create `infra/aws/backend.tf` (gitignored — do not commit) wiring
  the `s3` backend to `prossima-aws-tfstate` + the DynamoDB lock table. The
  README's layout comment describes the expected block.

### B2. Capture the GitHub org/repo IDs for the OIDC trust  (GATE for B3 apply)
- **Why:** `infra/aws/variables.tf:113-121` requires `github_owner_id` and
  `github_repo_id` (numeric, immutable IDs — *not* the `owner/name` string) with
  **no defaults**, because the OIDC trust policy uses the immutable-ID subject
  format and a plan must not silently trust the wrong repo.
- **Do:**
  ```bash
  # Canonical name is prossima-ai/Beta-App-ProssimaAI (the git remote
  # AvanishProssima/Beta-App---ProssimaAI is a GitHub redirect). Use the
  # canonical form so the IDs match variables.tf:110 default.
  gh api repos/prossima-ai/Beta-App-ProssimaAI --jq '{owner:.owner.id, repo:.id}'
  # → {"owner": "<numeric>", "repo": "<numeric>"}
  ```
  Put both values into `infra/aws/terraform.tfvars` (gitignored for v1 per
  `infra/aws/.gitignore`; the README says it is committed for v1 prod — choose
  one policy and be consistent). Also set `organization_id` and
  `organization_management_account_id`:
  ```bash
  aws organizations describe-organization --query Organization.Id   # o-xxxxxxxxxx
  aws organizations describe-organization --query MasterAccountId    # 12-digit
  ```
- **Note:** the CloudTrail is an **organization trail** — Terraform MUST run in
  the org management (or CloudTrail delegated-admin) account, or apply fails.

### B3. Confirm the GitHub OIDC subject format  (GATE for the build role to be assumable)
- **Why:** the OIDC trust policy in `ecr.tf` matches the **immutable-ID**
  subject `repo:<owner_id>@<repo_id>:ref:refs/heads/main` and requires the
  `job_workflow_ref` claim. If the repo still emits the classic
  `repo:owner/repo:ref` subject (repos created before ~2026-07-15), neither
  condition matches and the role is **unassumable** — `build-aws.yml` will fail
  at the `Configure AWS credentials` step.
- **Do** (see `infra/aws/README.md` §Operator verification steps):
  1. In the GitHub repo/org settings, ensure the OIDC subject template includes
     `job_workflow_ref`.
  2. Capture a live token from a throwaway workflow with `id-token: write`,
     decode the JWT `sub` + `job_workflow_ref`, and verify it matches
     `repo:<owner_id>@<repo_id>:ref:refs/heads/main` and the workflow path
     `prossima-ai/Beta-App-ProssimaAI/.github/workflows/build-aws.yml@refs/heads/main`.
  3. If the repo still emits the classic form, switch `local.github_oidc_sub`
     in `infra/aws/locals.tf`/`ecr.tf` back to the `repo:owner/name:ref` form
     (a code change — commit it).

### B4. Plan + apply the foundation
- **Why:** this creates the VPC, KMS CMK, CloudTrail, account password policy,
  AWS Config, the 7 ECR repos, and the GitHub OIDC build role that B4's workflow
  assumes.
- **Do:**
  ```bash
  cd infra/aws
  terraform init
  terraform plan          # must be CLEAN — no unexpected diff before apply
  terraform apply
  ```
- **Expected:** apply completes; `terraform output` lists `vpc_id`,
  `private_subnet_ids`, `foundation_kms_key_arn`, `cloudtrail_bucket`, etc.
- **Cost awareness:** 6 VPC interface endpoints (~$42/mo) + 3 NAT gateways
  (~$96/mo) dominate. To dry-run in a scratch account without the NAT cost,
  `terraform apply -var enable_nat_gateway=false`.

### B5. Enable root MFA  (GATE for production go-live)
- **Why:** there is no first-class Terraform resource to *enforce* root MFA
  (root creds aren't accessible to the provider). `account.tf` only **detects**
  non-compliance via the `IAM_ROOT_MFA_ENABLED` Config rule. This is a hard
  pre-production gate.
- **Do:** enable a virtual MFA on the root account via the AWS console, then:
  ```bash
  aws iam get-account-summary --query SummaryMap.AccountMFAEnabled
  # Expected: 1   (anything else = the Config rule flags it non-compliant)
  ```

### B6. Capture the build role ARN into the GitHub secret  (GATE for build-aws.yml)
- **Why:** `.github/workflows/build-aws.yml:99` reads
  `secrets.AWS_GHA_BUILD_ROLE_ARN` (not a Terraform output — the account id
  varies, so it is stored as a secret). Without it, the workflow cannot assume
  the OIDC role and every ECR push fails.
- **Do:** the role name is `prossima-prod-gha-build-aws`
  (`${local.name_prefix}-gha-${trimsuffix("build-aws.yml",".yml")}`). Capture
  its ARN and store it:
  ```bash
  aws iam get-role --role-name prossima-prod-gha-build-aws --query Role.Arn --output text
  # → arn:aws:iam::<account>:role/prossima-prod-gha-build-aws
  gh secret set AWS_GHA_BUILD_ROLE_ARN --body "<that arn>"
  ```

### B7. Create the remaining GitHub secrets + var for build-aws.yml  (GATE for image builds)
- **Why:** `build-aws.yml` reads these. Depot is the build engine; Datadog +
  Virtuoso are production telemetry/license parity with the GCP build path.
- **Do:** set each (skip Datadog/Virtuoso if not used — the workflow guards
  them, but Depot is required for any build):
  ```bash
  gh secret set DEPOT_PROJECT_TOKEN    --body "<depot token>"
  gh secret set DEPOT_PROJECT_ID       --body "<depot project id>"
  # Optional (telemetry/license parity with the GCP path):
  gh secret set DD_API_KEY             --body "<datadog api key>"
  gh secret set DD_CLIENT_TOKEN        --body "<datadog client token>"
  gh secret set VIRTUOSO_LICENSE_KEY   --body "<virtuoso license key>"
  # Required for front-api / front-workers builds (custom model config fetch):
  gh variable set MODEL_CONFIG_BUCKET  --body "<s3 bucket holding model-configs/custom.json>"
  ```
- **Note on `MODEL_CONFIG_BUCKET`:** the workflow does
  `aws s3 cp s3://$MODEL_CONFIG_BUCKET/model-configs/custom.json front/custom-models.json`
  and **fails closed** if the object is missing/empty (`test -s`). Create that
  object before the first front build; an empty `{}` is acceptable if you have
  no custom models.
- **Verify:** trigger one dispatched build
  (`Actions → Build & Push to ECR (AWS) → Run workflow → core`) and confirm the
  image lands in `uday/core` with both the short and long SHA tags.

---

## Phase B2 — Bedrock availability premise gate  (GATE — before any Phase C/D)

**Do not start Phase C/D until this gate passes.** If a required model is
unavailable even cross-region, the `ap-southeast-2` region decision reopens.
Full detail: `Production Grade/runbooks/B2-bedrock-availability-gate.md`.
The gate is **two required steps** — catalog check AND live smoke.

### B2.1 Run the catalog check
- **Why:** diffs every alias in `litellm/config.yaml` against what the target
  account + region actually exposes, and validates each entry's
  `aws_region_name`. Produces a PASS/FAIL verdict + an evidence bundle.
- **Do:**
  ```bash
  export AWS_REGION=ap-southeast-2
  ./scripts/bedrock/check-bedrock-availability.sh
  ```
- **Expected:** exit `0` = CATALOG CHECK PASSED; `1` = FAIL; `2` = could not
  run (missing tool/creds/parse error). The unit-test harness (no creds needed)
  is `./scripts/bedrock/test-check-bedrock-availability.sh`.
- **⚠️ A `0` is NOT a closed gate** — catalog membership is necessary, not
  sufficient. Proceed to B2.2.

### B2.2 Run the end-to-end LiteLLM smoke  (REQUIRED before closing issue #3)
- **Why:** catalog membership does not prove account access, IAM/SCP policy, or
  proxy config. This runs one live stream per family (Claude, Mistral,
  DeepSeek) through the real proxy.
- **Prereqs:** the LiteLLM proxy running with real AWS creds (`AWS_*` +
  `LITELLM_MASTER_KEY`) and `LITELLM_BASE_URL` pointing at it. See Phase C/L
  below to start it.
- **Do:**
  ```bash
  cd front
  NODE_ENV=test RUN_LLM_TEST=true \
    npm run test -- --config lib/model_constructors/test/vite.config.js --bail 1 \
    lib/model_constructors/test/endpoints/anthropic_claude_sonnet_five_global_litellm.test.ts \
    lib/model_constructors/test/endpoints/mistral_mistral_large_global_litellm.test.ts \
    lib/model_constructors/test/endpoints/deepseek_deepseek_chat_global_litellm.test.ts
  ```
- **Expected:** all three pass. Paste the catalog verdict + evidence-bundle
  path + smoke output into GitHub **issue #3**. Do **not** close #3 from the
  script.

### B2.3 Decide the DeepSeek-on-Bedrock question  (operator call, no code default)
- **Why:** Bedrock exposes `us.deepseek.r1-v1:0` (DeepSeek-R1) today; there is
  **no** V3/V3.2/V4-Pro profile. The three aliases `deepseek-chat`,
  `deepseek-v3p2`, `deepseek-v4-pro` all route to **R1 — a different model**
  (see `litellm/config.yaml:81-98`). The gate flags this as WARN, not FAIL,
  because it needs an explicit operator decision.
- **Do:** pick one:
  - **Keep-on-native** (recommended for correctness): remove the three DeepSeek
    aliases from `litellm/config.yaml`; `deepseek-chat` then serves via the
    native DeepSeek endpoint (already wired, key live). Edit + commit.
  - **Accept-R1:** document in `AGENTS.md` that `deepseek-chat` traffic serves
    R1 until a V3/V4 Bedrock profile ships.
- Record the decision in issue #3 before closing it.

### B2.4 Verify the Bedrock inference-profile ids
- **Why:** the `model:` ids in `litellm/config.yaml` are "the expected shape"
  and **MUST be verified** per account/region (the file's own banner says so).
  A wrong id surfaces as a Bedrock 404/`ValidationException` at request time.
- **Do:** cross-check against the catalog evidence bundle from B2.1
  (`01-foundation-models.json` + `02-inference-profiles.json`). Fix any id that
  does not resolve, re-run B2.1.

---

## Phase C — Storage cutover to S3 (WS-3 / Phase A code is done)

The provider-neutral `StorageBackend` + `S3StorageBackend` are **committed and
typecheck-clean** (`AGENTS.md` → "Storage abstraction — Phase A"). What remains
is the live-S3 verification (the one end-to-end proof that was never run) and
the bucket/IAM provisioning.

### C1. Provision the S3 buckets  (GATE for `STORAGE_BACKEND=s3`)
- **Why:** the storage layer reads bucket names from env; the buckets must
  exist, be **versioned** (for `getSortedFileVersions` parity with GCS
  generations), and be writable by the runtime role.
- **Do:** create the buckets the getters reference (see `MANUAL_STEPS.md` P1-6
  for the GCS list; the S3 names are yours to choose — set them in `.env`):
  the 6 content buckets (`UDAY_DATA_SOURCES_BUCKET`, `UDAY_UPSERT_QUEUE_BUCKET`,
  `UDAY_WEBHOOK_REQUESTS_BUCKET`, `UDAY_LLM_TRACES_BUCKET`,
  `UDAY_POKE_USER_CONFIG_BUCKET`, `UDAY_TABLES_BUCKET`) plus
  `UDAY_PRIVATE_UPLOADS_BUCKET`. Enable versioning on each:
  ```bash
  for b in <bucket-1> <bucket-2> ...; do
    aws s3api create-bucket --bucket "$b" \
      --region ap-southeast-2 \
      --create-bucket-configuration LocationConstraint=ap-southeast-2
    aws s3api put-bucket-versioning --bucket "$b" \
      --versioning-configuration Status=Enabled
  done
  ```
- **Future (Phase D2):** an ECS task role will be granted `s3:*` on these by
  IaC. The code is already task-role-ready (default AWS credential chain).

### C2. Run the live S3 contract suite  (GATE — the one missing proof)
- **Why:** the static conformance tests pass, but the **live** S3 contract
  suite has **never been run** — it is the single end-to-end proof that S3
  behaves like GCS for the ~42 callers. Green here = Phase A genuinely
  complete + mergeable.
- **Do** (against a real versioned bucket + real creds):
  ```bash
  STORAGE_BACKEND=s3 \
  UDAY_TEST_STORAGE_BACKEND=s3 UDAY_TEST_STORAGE_BUCKET=<bucket> \
  AWS_REGION=ap-southeast-2 AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… \
  npx vitest --run lib/file_storage/backend.test.ts
  ```
- **Expected:** 8 live cases pass (today they skip gracefully without a bucket).

### C3. Set `S3_PUBLIC_BASE_URL` if you serve public assets from S3
- **Why:** `S3FileHandle.publicUrl()` builds the canonical URL from this var
  and **throws if unset** (so the gap surfaces at the call site instead of
  emitting a silently-broken URL). Reserved for genuinely public assets
  (avatars, public uploads); private objects still use `getSignedUrl()`.
- **Do:** set `S3_PUBLIC_BASE_URL` (normally a CloudFront/custom domain fronting
  the bucket) in `.env`. env-check lists it as optional/warn-only — missing
  does not break the app, it throws only at the `publicUrl()` call site.

### C4. Flip the backend (when ready)
- **Why:** `STORAGE_BACKEND` defaults to `gcs`. Set `s3` to route object I/O
  through S3. The factory cache key includes the backend, so an env flip needs
  a process restart, not a hot reload.
- **Do:** set in `.env`:
  ```bash
  STORAGE_BACKEND=s3
  AWS_REGION=ap-southeast-2
  # S3_PUBLIC_BASE_URL=https://<cloudfront-or-custom-domain>   # if serving public assets
  ```
  Restart front-api and read `[env-check]`. With `s3`, env-check demotes
  `SERVICE_ACCOUNT` + `GOOGLE_CLOUD_PROJECT_ID` to non-critical and adds
  `AWS_REGION` as critical — a prod deploy with `s3` + no GCS creds no longer
  `process.exit(1)` at boot.
- **Rollback:** `STORAGE_BACKEND=gcs` (or unset) + restart. GCS stays default.

---

## Phase L — LiteLLM proxy (Bedrock sidecar)

The Uday-side client + 15 endpoints are wired; the proxy itself is an operator
dependency.

### L1. Set the LiteLLM + AWS credentials in `.env`
- **Why:** the proxy needs a master key, and real AWS creds to call Bedrock.
  Today these are **placeholder-shaped** (`AWS_ACCESS_KEY_ID=TODO_…`,
  `LITELLM_MASTER_KEY=TODO_…`, `UDAY_MANAGED_LITELLM_API_KEY=TODO_…`) — the
  env-check placeholder guard will flag them.
- **Do:** replace the placeholders with real values:
  ```bash
  AWS_ACCESS_KEY_ID=<real>            # Bedrock caller creds
  AWS_SECRET_ACCESS_KEY=<real>
  AWS_REGION=ap-southeast-2           # or us-west-2 if you serve cross-region
  LITELLM_MASTER_KEY=<real>           # what the sidecar reads
  UDAY_MANAGED_LITELLM_API_KEY=<same as LITELLM_MASTER_KEY>   # what Uday injects
  LITELLM_BASE_URL=http://localhost:4000/v1   # already set for local dev
  ```
  The two keys must **match** — Uday sends `UDAY_MANAGED_LITELLM_API_KEY` as
  the bearer; the proxy validates against `LITELLM_MASTER_KEY`.
- **⚠️ IAM least-privilege:** create a dedicated Bedrock caller IAM user/role
  scoped to `bedrock:InvokeModel` + `bedrock:InvokeModelWithResponseStream` on
  the in-scope profiles only — not your account root creds.

### L2. Start the proxy locally and verify
- **Why:** confirms the sidecar boots, loads `litellm/config.yaml`, and accepts
  an authenticated request before you point Uday at it.
- **Do:** the `infra-litellm` process in `tools/process-compose.yaml` runs
  `ghcr.io/berriai/litellm:main-latest` on port 4000 (off unless `AWS_*` +
  `LITELLM_MASTER_KEY` are set). Start it, then:
  ```bash
  curl -sS http://localhost:4000/v1/models \
    -H "Authorization: Bearer $LITELLM_MASTER_KEY" | jq '.data[].id'
  ```
- **Expected:** the 15 model aliases from `config.yaml` are listed. Then run
  the B2.2 smoke.

### L3. Decide the routing default
- **Why:** `PREFERRED_LLM_HOST` controls "Bedrock-default, native fallback".
  It is currently `litellm` in `.env` (Bedrock-first). Unset = native-first.
- **Do:** keep `PREFERRED_LLM_HOST=litellm` only after B2 passes. Until then,
  comment it out so native endpoints serve (DeepSeek native is already
  verified live).

### L4. Production sidecar (Phase D — out of scope here)
- **Do:** deploy LiteLLM as an ECS task sidecar alongside front-api (same
  `config.yaml`, same env). Documented in `AGENTS.md` → "Amazon Bedrock via
  LiteLLM proxy sidecar". Production routing shape is the operator's Phase D
  decision; this file covers only the local-dev + verification path.

---

## Phase R — RDS Postgres cutover  (SSL code done; you own infra + env + migrations)

**Status note:** `AGENTS.md` records the cutover as **COMPLETE & verified
(2026-08-01)** against a live RDS instance. The steps below are the standing
operator-run procedure for re-pointing, migrating, and verifying — keep them
for re-runs / new environments. The TLS code is env-gated so local Docker dev
is unaffected.

> **Superseded for PRODUCTION (2026-08-14):** the production RDS is
> **fresh-create (Path A)** in the foundation VPC — follow `MANUAL_STEPS.md` →
> "Phase C — Greenfield production RDS" (Terraform `infra/aws/rds.tf`, merged
> PR #45; PG 16, **Multi-AZ**, `init-app-databases.sql` for role+DBs). This
> Phase R is the manual/ad-hoc-instance procedure only.

> ⚠️ **Do NOT set `DB_SSL=disable` or `CORE_DB_TLS=disable` in `.env` for RDS.**
> Those are local-Docker-only and already live in `tools/process-compose.yaml`.
> RDS keeps the default (TLS). Setting them globally disables RDS encryption.

### R1. Provision RDS (if not already)
RDS PostgreSQL 16.x, `db.t4g.small`, 20 GB gp3, **Multi-AZ for production**
(single-AZ is only the throwaway/dev shape — production shape is defined by
`infra/aws/rds.tf`, merged #45), **private subnets
only**, Publicly accessible = No. SG inbound TCP 5432 only from app VPC
subnets. Create the 5 logical DBs (`uday_front`, `uday_connectors`, `uday_api`,
`uday_oauth`, `uday_databases_store`) and an app user with full DDL+data **and
`CREATEDB`** (migration `:generate` builds a shadow DB).

### R2. Point `.env` at RDS
Replace the DSNs with the RDS endpoint + `?sslmode=require`, and **add the 4
read-replica vars** (= primary; currently missing — front's replica getter
throws at runtime if a replica code-path runs). Back up current values as
`.env.local-docker`. Full DSN list + exact lines: `MANUAL_STEPS.md` §R2.

### R3. Apply schema to RDS (fresh empty DBs only)
```bash
npm -w front run migration:apply        # ~57 pre + ~20 post on uday_front
npm -w connectors run migration:apply   # 3 pre-deploy on uday_connectors
( cd core && cargo run --bin init_db )   # idempotent CREATE TABLE on uday_api + uday_oauth
```
> front migrations are mostly **not** idempotent — only run against empty RDS.
> The `init_db` binary is now built into the core image (the B5/ws-1 fix,
  commit `e71518f`).

### R4. Verify the cutover
- `psql "<FRONT_DATABASE_URI>" -c 'select 1'` from an app host (SSL + SG).
- `psql "<FRONT_DATABASE_URI>" -c 'show ssl'` → `on`.
- `npm -w front run migration:status` → 0 pending; `npm -w connectors run migration:status` → 0 pending.
- `process-compose process restart front-api` → `[env-check]` clean → `GET :3000/api/healthz` 200.
- `process-compose process restart core-api` → `GET :3001/` → `uday_api server ready`.
- `[MODELS_DEBUG]` returns 27 models incl. `deepseek-chat`.

### R5. Rollback
Restore `.env` from `.env.local-docker`; restart front-api / core-api /
connectors. SSL code is backward-compatible (local Docker uses the `=disable`
flags in `process-compose.yaml`).

---

## Phase G — GitHub repo configuration (for build-aws.yml + OIDC)

These are repo/org settings, not code.

### G1. OIDC subject template includes `job_workflow_ref`
Covered in B3 — repeated here because it lives in repo settings, not Terraform.
Without it the `StringLike` condition in the build-role trust policy never
matches and the role is unassumable.

### G2. Confirm the repo emits the immutable-ID subject
Repos created after ~2026-07-15 do by default. Older repos emit
`repo:owner/name:ref`. If yours is the classic form, the OIDC subject in
`ecr.tf` must be switched to the name form (a code change).

### G3. GitHub secrets + variables
Set in B7. Recap: `AWS_GHA_BUILD_ROLE_ARN`, `DEPOT_PROJECT_TOKEN`,
`DEPOT_PROJECT_ID` (required); `DD_API_KEY`, `DD_CLIENT_TOKEN`,
`VIRTUOSO_LICENSE_KEY` (optional telemetry/license parity); variable
`MODEL_CONFIG_BUCKET` (required for front builds).

---

## Verification cheat-sheet (after env edits)

```bash
# App-side: a clean [env-check] report = env done.
process-compose process restart front-api
process-compose process logs front-api | grep -A40 env-check

# Infra-side gates:
cd infra/aws && terraform plan       # clean, no unexpected diff
AWS_REGION=ap-southeast-2 ./scripts/bedrock/check-bedrock-availability.sh   # exit 0
# + the B2.2 live smoke (three live streams) before closing issue #3.
```

## Status summary (what this branch already did — no action needed)

- **WS-3 / Phase A** — provider-neutral `StorageBackend` + `S3StorageBackend`,
  strict-[GEN4] clean, env-check S3-aware. (`AGENTS.md` → "Storage abstraction")
- **RDS SSL code** — front/connectors/core TLS, env-gated, verified live.
  (`AGENTS.md` → "RDS Postgres cutover")
- **DeepSeek direct API** — `deepseek-chat` registered, key live, 40-case
  matrix passing. (`AGENTS.md` → "DeepSeek direct-API integration")
- **Bedrock via LiteLLM** — 15 endpoints, host-preference routing, proxy config.
  (`AGENTS.md` → "Amazon Bedrock via LiteLLM proxy sidecar")
- **B1 Terraform foundation** — VPC/KMS/CloudTrail/account baseline committed.
- **B3 ECR + OIDC build role** — 7 repos, lifecycle, scan-on-push, role.
- **B4 build-aws.yml** — Depot + OIDC → ECR, dual-target front, fail-isolated.
- **B2 Bedrock availability gate** — `check-bedrock-availability.sh` + runbook.
- **B5/ws-1 fix** — `init_db` built into core image; `psql` in connectors image.

## Open gates (what only YOU can close)

| Gate | Proof needed | Where to record |
|---|---|---|
| Bedrock premise (B2) | catalog check exit 0 **+** 3 live smokes pass | GitHub issue #3 (do not auto-close) |
| Terraform foundation | `terraform plan` clean, `apply` succeeds, outputs captured | — |
| OIDC build role | dispatched `build-aws.yml` push succeeds for one component | — |
| Live S3 contract | `backend.test.ts` 8 live cases pass against a versioned bucket | — |
| Root MFA | `AccountMFAEnabled = 1` | pre-production sign-off |
