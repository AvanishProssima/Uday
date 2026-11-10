# Production Deployment — Subagent Tickets

> **Source of truth:** `Production Grade/2026-08-06_V2b-aws-deployment-plan-grilled.md`.
> Each ticket is scoped for a single subagent: self-contained inputs, files to touch, definition-of-done, and dependencies.
> **Legend:** `[P]` = parallelizable (no blocking dep); `[SEQ]` = must wait on listed deps; `[CODE]` = in-repo code; `[IaC]` = Terraform / AWS; `[OPS]` = operator-run commands.

---

# Phase A — Storage Abstraction (WS-3)  · CODE · dual-cloud-safe  ✅ DONE (2026-08-06)

> All Phase A tickets default `STORAGE_BACKEND=gcs`; GCS path stays green throughout. Run `npx tsgo --noEmit` after each.
>
> **STATUS: all of Phase A is implemented.** `StorageBackend` interface + `GCSFileHandle`/`S3FileHandle` + `S3StorageBackend` + neutral error model landed in `front/`. `tsgo` clean across front/front-api/connectors. The 4 bypass sites are clean of runtime `@google-cloud/storage` imports. S3 live round-trip deferred to operator (run `lib/file_storage/backend.test.ts` with `UDAY_TEST_STORAGE_BACKEND=s3`). Tickets below kept for reference with the as-built corrections folded in.

## TICKET-A1 · Author the `StorageBackend` interface  [CODE] [SEQ: none] ✅
**Subagent prompt seed:** "Read `front/lib/file_storage/index.ts`, `config.ts`, `types.ts`. Create `front/lib/file_storage/backend.ts` with the `StorageBackend`, `StorageFile`, `FileMetadata`, `StorageFileHandle`, `StorageFileMetadata` interfaces exactly per `2026-08-06_V2b-aws-deployment-plan-grilled.md` §A1. Export `RawContentUpload` type if not already exported. Do not implement anything."
- **Touch:** `front/lib/file_storage/backend.ts` (new).
- **DoD:** file exists; interfaces exported; `tsgo --noEmit` clean (no consumers yet).
- **As-built:** `file(name): StorageFileHandle` is ON the interface (9-method polymorphic handle, not "minimal"). This resolves the earlier §A1/TICKET-A1 contradiction — the handle approach won because the ~42 callers use ≥6 distinct methods on the handle.

## TICKET-A2 · Rename `FileStorage` → `GCSStorageBackend` (no behavior change)  [CODE] [SEQ: A1]
**Prompt seed:** "Rename class `FileStorage` to `GCSStorageBackend implements StorageBackend` in `front/lib/file_storage/index.ts`. Keep `FileStorage` as `export type FileStorage = GCSStorageBackend` (deprecated alias). Map native GCS `File` → `StorageFile` at method boundaries. Preserve every retry/backoff constant and `withRetryOnTransientGCSError` verbatim. Implement all new interface methods (`exists`, `stat`, `readStream`, `writeStream`, `save`) as thin wrappers over existing `file().` calls."
- **Touch:** `front/lib/file_storage/index.ts`.
- **DoD:** `tsgo --noEmit` clean; GCS smoke (upload+download via existing flows) unchanged.
- **Risk:** the ~22 `file()` callers must still compile — that's why A1 puts a minimal `file()` on the interface.

## TICKET-A3 · Make bucket factories backend-agnostic  [CODE] [SEQ: A1, A2, A6]
**Prompt seed:** "`getBucketInstance` in `front/lib/file_storage/index.ts` reads `config.getStorageBackend()` and instantiates `GCSStorageBackend` or `S3StorageBackend`. The 8 exported factory functions (`getPrivateUploadBucket`, etc.) keep their names but now return `StorageBackend`."
- **Touch:** `front/lib/file_storage/index.ts` (factories + `getBucketInstance`).
- **DoD:** `tsgo --noEmit` clean; default (gcs) unchanged.
- **Decide at impl:** if widening the return type breaks `file()` callers, fall back to keeping GCS alias return + separate `getS3*Bucket` factories. Document the choice in the file header.

## TICKET-A4 · Implement `S3StorageBackend`  [CODE] [SEQ: A1, A5, A6]  [P]
**Prompt seed:** "Add `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` to `front/package.json`. Create `front/lib/file_storage/s3.ts` with `class S3StorageBackend implements StorageBackend`. Implement every method per the GCS→S3 mapping table in §A4. Credentials: default AWS SDK chain (no keys in code). Map S3 errors to `StorageAPIError` (NoSuchKey→NOT_FOUND, PreconditionFailed→412)."
- **Touch:** `front/package.json`, `front/lib/file_storage/s3.ts` (new).
- **DoD:** `tsgo --noEmit` clean; `S3StorageBackend` satisfies the interface (compile-time check via `const _check: StorageBackend = new S3StorageBackend(...)`).
- **Cannot fully verify without a real S3 bucket** — leave a `// TODO(smoke)` and provide a manual smoke command in the file header.

## TICKET-A5 · Provider-neutral error model  [CODE] [SEQ: A1]  [P]
**Prompt seed:** "In `front/lib/file_storage/types.ts`, add `StorageAPIError`, `isStorageNotFound`, `isStoragePreconditionFailed`. Make existing `GCSAPIError`/`isGCSNotFound`/`isGCSPreconditionFailed` deprecated aliases that delegate to the new fns. GCS 404→NOT_FOUND; S3 NoSuchKey→NOT_FOUND."
- **Touch:** `front/lib/file_storage/types.ts`.
- **DoD:** `tsgo --noEmit` clean; no caller changes required (aliases).

## TICKET-A6 · Config layer: neutral bucket getters + `STORAGE_BACKEND` selector  [CODE] [SEQ: none]  [P]
**Prompt seed:** "In `front/lib/file_storage/config.ts`, add provider-neutral canonical getters (`getPrivateUploadsBucket`, etc.) that delegate to the existing `getGcs*` fns. Add `getStorageBackend(): 'gcs'|'s3'` reading env `STORAGE_BACKEND` (default `gcs`) via `EnvironmentConfig`. Same env vars / bucket names — no rename of env vars."
- **Touch:** `front/lib/file_storage/config.ts`.
- **DoD:** `tsgo --noEmit` clean.

## TICKET-A7 · Re-point the 4 GCS-SDK bypass sites  [CODE] [SEQ: A2, A4]  [P per site]
Split into 4 mini-tickets (one per site) so they can run in parallel and fail independently:
- **A7a** `front/lib/api/actions/servers/files/tools/utils.ts:33,127-143` → `bucket.stat()` + return `{path, name}` instead of a native `File`. Check downstream `file_utils.ts:116,213` for `.createReadStream()/.name` usage and adjust.
- **A7b** `front/lib/resources/file_resource.ts:101,870-873,741-745,920-978` → `writeStream/readStream/getPublicUrl`; restructure `revert()` to `copyFile(prev.name, destPath, {sourceGeneration})` instead of `.copy(destinationFile)`.
- **A7c** `front/temporal/upsert_queue/activities.ts:14,58-63` → remove `new Storage()`; use `getUpsertQueueBucket().fetchFileBuffer(path)`.
- **A7d** `front/temporal/upsert_tables/activities.ts:10,17-19` → remove `new Storage()`; use `getUpsertQueueBucket().fetchFileBuffer(path)` (**correction:** the payload lives in the upsert-queue bucket, NOT the tables bucket — table payloads are enqueued there).
- **DoD (each):** no `@google-cloud/storage` import remains in that file; `tsgo --noEmit` clean; existing tests for that file pass.

## TICKET-A8 · Contract test suite + typecheck gate  [CODE] [SEQ: A1–A7]
**Prompt seed:** "Create `front/lib/file_storage/backend.test.ts` — a contract suite parametrized over both backends (upload/download/round-trip/signed-url/list/version-list/delete/copy/not-found/precondition). Skip if no bucket env configured (`UDAY_TEST_STORAGE_BACKEND` + bucket creds). Add a vitest run to the file header. Then run `npx tsgo --noEmit` across front, front-api, connectors and report exit code."
- **DoD:** test file exists and runs (skips gracefully without creds); `tsgo` exit 0.
- **Gate:** this ticket closes Phase A. No Phase B+ work until it's green.

## TICKET-A9 · Fold audit corrections into the V1 AWS plan doc  [CODE/DOC] [SEQ: none]  [P]  🔶 OPEN (remaining work)
**Prompt seed:** "Edit `Production Grade/2026-08-04_V1-aws-migration-plan.md`: (1) delete WS-1 step 2 (connectors migrate.js patch — already exists at `connectors/esbuild.config.ts:28-29`); (2) replace '37 non-test consumers' with '~26–32'; (3) fix `types.ts:127-128` → `types.ts:126-127` (Appendix B item 15 + security checklist); (4) add a VERIFIED GOTCHA box listing: Temporal `.tmprl.cloud:7233` hardcode (`front/lib/temporal.ts:79`, `connectors/src/lib/temporal.ts:74`), `init_db.rs:12` silent no-op, `psql`-on-PATH requirement, DeepSeek R1 placeholder (`litellm/config.yaml:82-98`)."
- **Status:** 🔶 **OPEN.** The V1 plan is **superseded by V2** (`2026-08-06_V2b-…grilled.md` + this tickets file), so these corrections are low-priority — but A9 is not "done" until they land. Remaining deltas in `2026-08-04_V1-aws-migration-plan.md`: the "37 consumers" count (→ ~26–32), the connectors-storage "migration gap" (no gap — A7 is done), and the `types.ts:127-128` → `:126-127` line refs. Either apply them, or close A9 as superseded-by-V2 with the deltas noted.
- **DoD:** V1 plan corrected (or A9 closed as superseded-by-V2 with deltas noted); no contradiction with V2b.

---

# Phase B — AWS Foundation + Images (WS-0, WS-1)

## TICKET-B1 · Terraform foundation — VPC + KMS + CloudTrail + account baseline  [IaC] [SEQ: none]  [P]  ✅ MERGED (#37)
**Scope (as-built, in-monorepo per ADR-001 — NOT a separate `uday-aws-infra` repo):** `infra/aws/` — S3 tfstate + DynamoDB lock; VPC (3 AZ pub/private, IGW, NAT); VPC endpoints (S3, ecr.api, ecr.dkr, sts, secretsmanager, logs); KMS key; CloudTrail; root MFA + account password policy.
- **Status:** code merged via #37. Issue #2 stays OPEN until the operator DoD is evidenced (tfstate bootstrap, a real `terraform apply`, an idempotent re-plan, root-MFA enabled) — a merge is not operational acceptance.
- **DoD (operational, gates closing #2):** `terraform init && plan` clean; `apply` succeeds; no changes on re-plan; `aws iam get-account-summary --query SummaryMap.AccountMFAEnabled` → `1`.
- **Note:** `[OPS]` — operator runs `terraform apply`; the `.tf` is already in-tree.

## TICKET-B2 · Validate Bedrock model availability (PREMISE GATE)  [OPS] [SEQ: B1]  ✅ PASS (#3 closed 2026-08-12)
**Scope:** `aws bedrock list-foundation-models --region ap-southeast-2` + `list-inference-profiles`. Diff the **11** `litellm/config.yaml` aliases against the listing. The corrected config has **11** aliases, all `ap-southeast-2`, DeepSeek → `deepseek.v3.2` (**not R1** — R1 was the known-wrong mapping, now fixed); the 4 models with no Bedrock equivalent (mistral-medium-3-5, mistral-small-latest, codestral-latest, deepseek-v4-pro) stay native by design. Smoke 1 Claude + 1 Mistral + 1 DeepSeek via `RUN_LLM_TEST=true`.
- **Status:** ✅ VERDICT: PASS (2026-08-12, #3 closed). Catalog confirmed; DeepSeek + Mistral proven live end-to-end; Claude account-access request is a non-blocking operational follow-up, not an apply gate. **Phase C `terraform apply` is unblocked.**
- **DoD caveat (2026-08-14 audit):** the DoD line "smoke 1 Claude + 1 Mistral + 1 DeepSeek" is only **two-thirds met** — the Claude live smoke was never run (blocked on the Bedrock console model-access request). #3 was closed on the strength of the catalog + 2 live families. **Before `PREFERRED_LLM_HOST=litellm` serves Claude traffic in prod, run the Claude smoke** (`scripts/bedrock/run-b2-smoke.sh`) once access is granted.
- **DoD:** all aliases resolve to a real Bedrock model id (or stay native by design); smoke streams a response.
- **Why it was a gate:** had a required family been absent even cross-region, the region decision would have reopened.

## TICKET-B3 · ECR repos + lifecycle + OIDC GHA role  [IaC] [SEQ: B1]  [P]
**Scope:** 7 ECR repos (`uday/front-api`, `uday/front-workers`, `uday/core`, `uday/connectors`, `uday/oauth`, `uday/egress-proxy`, `uday/litellm`); lifecycle (keep last N, expire untagged); GitHub OIDC provider + one IAM role per workflow (no long-lived keys).
- **DoD:** `terraform apply` clean; a test push from GHA succeeds.

## TICKET-B4 · `build-aws.yml` — add the 7th component: LiteLLM thin build · #5  ✅ CODE MERGED (#62, deep-reviewed; first image operator-gated)
**Scope:** `build-aws.yml` (merged #39) builds **6** components today (`front-api`, `front-workers`, `core`, `connectors`, `oauth`, `egress-proxy`) — add **LiteLLM** as a **thin build**: new `dockerfiles/litellm.Dockerfile` (`FROM ghcr.io/berriai/litellm@<pinned-digest>` + `COPY litellm/config.yaml /app/config.yaml`) pushed to the existing `uday/litellm` ECR repo (`infra/aws/ecr.tf:20`). Config changes then ride the normal build → deploy pipeline — no Fargate runtime file-mounting (bind mounts don't exist on Fargate; an S3/Secrets boot-fetch would put a runtime dependency in front of the LLM path). Add `litellm` to the dispatch choice list, the push-to-main matrix, the Dockerfile mapping, and deploy verification.
- **Status (2026-08-15):** ✅ merged via PR #62 (two-axis deep review: Standards clean, Spec gaps closed in-commit — litellm-gated ECR verify step + `Production Grade/runbooks/litellm-digest-bump.md`). Base pinned to the multi-arch index digest `sha256:1f16117e…` (registry-reverified at merge). Local boot DoD proven: config baked (4705 B), `/health/liveliness` → 200.
- **⛔ Remaining (operator, blocks ALL images not just litellm):** (1) **GHA billing** — every `build-aws.yml` run fails pre-step: *"recent account payments have failed or your spending limit needs to be increased"*; (2) secrets — `AWS_GHA_BUILD_ROLE_ARN` ✅ now set (= `arn:aws:iam::372303522230:role/prossima-prod-gha-build-aws`), still missing `DEPOT_PROJECT_TOKEN` + `DEPOT_PROJECT_ID` (+ optional `DD_*`; front needs the `MODEL_CONFIG_BUCKET` repo var). After both: `gh workflow run "Build & Push to ECR (AWS)" -f component=litellm`.
- **⚠ Digest rot:** the pinned upstream digest means LiteLLM security fixes don't arrive until someone bumps it — the digest-bump check **is** the ops cadence now: `Production Grade/runbooks/litellm-digest-bump.md` (monthly; detection/bump/rollback/verification).
- **Local dev unchanged:** the volume-mounted upstream sidecar (`tools/process-compose.yaml:107-109`) stays as-is. ✅ (untouched by #62)
- **DoD (truthful 7-image):** push to main builds all **7** images to ECR (`aws ecr describe-images` lists each); the LiteLLM image boots with the baked config (`docker run <ecr>/uday/litellm --config /app/config.yaml` starts the proxy). *Boot half ✅ locally; the 7-image half awaits the operator gates above — #5 stays open until then.*

## TICKET-B5 · Fix `core.Dockerfile` to build `init_db`; ensure `psql` on PATH  [CODE] [SEQ: none]  [P]
**Scope:** add `init_db` to `dockerfiles/core.Dockerfile:14` `cargo build --release --bin core-api --bin sqlite-worker --bin check_table --bin init_db`. Ensure the front + connectors migration images have `psql` on PATH (bake `postgresql-client` or document a dedicated migrate image). **Skip the connectors-migrate patch** (audit: unnecessary — already built).
- **DoD:** `docker build` of core image succeeds; `docker run <core> init_db --help` (or equivalent) works; `docker run <front> which psql` returns a path.

---

# Phase C — Managed Stateful Infra (WS-2)  · blast radius HIGH

> Each ticket is `[OPS]` + `[IaC]`. Data-loss risk — never `terraform destroy` on imported RDS.

## TICKET-C1 · Production RDS — fresh-create (Path A) in the foundation VPC + Multi-AZ + PITR · #7  ✅ APPLIED+INITIALIZED+MIGRATED (2026-08-15; replica deferred)
> **Strategy: fresh-create (Path A).** A brand-new, empty RDS is created in the B1 foundation VPC — NOT a `terraform import` and NOT a snapshot-restore. The operator then creates the 5 app DBs + the `prossima_app` role (`infra/aws/scripts/init-app-databases.sql`) and runs migrations for a clean `schema_migrations` ledger. The snapshot-restore (Path B, decided then reverted 2026-08-13) was blocked: the throwaway `reminder-agent-prod` is in a different AWS account, encrypted with AWS's un-shareable default key (`alias/aws/rds`), and carried no data worth preserving.
> **Status (executed 2026-08-15):** apply ✅ (Multi-AZ primary live in 15m17s, CMK-encrypted, `ssl=on`) · init ✅ (5 DBs + `prossima_app` CREATEDB) · migrations ✅ — **fresh ledger converged to exactly 130/63/16/2 tables** (front/connectors/api/oauth, identical to the old instance; the `20260710_deduplicate_user_tool_approvals.ts` fixup verified vacuous on 0 rows) · re-plan ✅ "No changes".
> **⚠ Read replica DEFERRED (AWS limitation, hit live):** `CreateDBInstanceReadReplica` rejects PG sources with `manage_master_user_password=true` (`InvalidParameterValue`). `db_create_read_replica=false` in tfvars; the 4 `*_READ_REPLICA_URI` keep aliasing the primary. To re-enable: TF-managed Secrets Manager secret for the master password (`random_password` + `password_wo`), then flip the var.
> **`.env` swap HELD until D2 (operator decision 2026-08-15):** the new endpoint is PRIVATE — a laptop `.env` would need the SSM tunnel permanently. Local dev stays on `reminder-agent-prod` until D2's task defs carry the DSNs. **Credentials: `.env.aws-prod-rds.local` (repo root, gitignored, 0600)** — its `prossima_app` password is the ROTATED one (the original leaked into a migration error log; rotate again before D7).
> **Gotchas folded into `infra/aws/README.md`:** AL2023 *minimal* AMI lacks `amazon-ssm-agent` (use `al2023-ami-kernel-default-x86_64`); tunnel on a non-5432 port (local Docker postgres binds 5432 and swallows connections); NEVER put `sslmode=` in a DSN (Node pg maps `require`→verify-full; psql rejects Node-only params — the app layer's `dialectOptions.ssl` + libpq `prefer` handle TLS instead).
**Scope (as-built, `infra/aws/rds.tf`):** `aws_db_subnet_group` (B1 private subnets) + `aws_db_parameter_group` (postgres16, `rds.force_ssl=1`, `name_prefix`) + `aws_security_group` (5432 from `var.vpc_cidr` → ECS task SG in D2) + `aws_db_instance.primary` (PostgreSQL 16.14, Multi-AZ, storage-encrypted w/ foundation CMK, `manage_master_user_password=true`, `publicly_accessible=false`, `lifecycle.prevent_destroy=true`) + `aws_db_instance.replica` (different AZ, `replicate_source_db=primary.arn`) — **replica currently disabled via tfvars**. Wire the 4 `*_READ_REPLICA_URI` to the replica when re-enabled (Secrets-Manager wiring is D7; #7 stays open until then + replica + D2 wiring land).
- **DoD status:** `terraform plan` clean post-apply ✅ · 5 DBs present ✅ · `SHOW ssl=on` ✅ · migrations 0 pending ✅ · replica reachable ⛔ deferred (above).

## TICKET-C2 · ElastiCache Redis (Multi-AZ)  [SEQ: B1]  [P]
**Scope:** `aws_elasticache_replication_group` for cache + queues. Wire `REDIS_URI`/`REDIS_CACHE_URI`.
- **DoD:** app pings both; `redis-cli` from a private-subnet ECS task connects.

## TICKET-C3 · OpenSearch Service domain + ES→OpenSearch client swap  [SEQ: B1]  [P]  [CODE+IaC]
**Scope:** create `aws_opensearch_domain` (engine OpenSearch 2.x, B1 private subnets, foundation KMS, master-user auth) **AND swap the app's client to `@opensearch-project/opensearch`.** Investigation: front uses `@elastic/elasticsearch ^8.15.0` as a **plain v8 client** (`front/lib/api/elasticsearch.ts:107-111`, no `compatibility:7` mode) — its product-check can reject a non-Elastic server, so a client swap is required. The query DSL itself is 7.x-compatible (no kNN/dense_vector/runtime-fields in use). The `user_search` index uses the **`analysis-icu`** plugin (`front/lib/user_search/indices/user_search_1.settings.*.json`) — present on OpenSearch 2.x, but the domain must ship it. Wire `ELASTICSEARCH_URL`/`USERNAME`/`PASSWORD`.
- **Code prereq — region settings (✅ merged #51):** the index script loads `*.settings.${REGION}.json` and **no `ap-southeast-2` settings existed** (only `local`/`us-central1`/`europe-west1`; the prod variants are byte-identical across regions — only `local` differs in shards/replicas/refresh). PR #51 added `*.settings.ap-southeast-2.json` for the 3 live families (`user_search_1`, `agent_message_analytics_2`, `agent_document_outputs_1` — copies of `us-central1`) and retired the **dead** `conversation_search` registry entry (`front/lib/api/elasticsearch.ts:23` — no index files on disk, zero runtime usage, deletion script already exists; NOT a live family). The settings files are in-tree — the operator step below is runnable once the domain exists.
- **Operator step (after apply + code swap + settings PR):** create the 3 live indices — `tsx front/scripts/create_elasticsearch_index.ts --index-name agent_message_analytics --index-version 2` (**v2 is live** — v1 files also exist on disk and the script has no safe default), then `--index-name user_search --index-version 1` and `--index-name agent_document_outputs --index-version 1`. `analysis-icu` ships on OpenSearch Service domains.
- **DoD:** client swapped (`tsgo` clean); domain engine OpenSearch 2.x; `analysis-icu` present; live `client.ping()` + index + search works against the new domain.

## TICKET-C4 · Qdrant on EC2 (primary + secondary, authenticated) · #10  ⬅ NEXT UP (2026-08-15)  [SEQ: B1]  [P]  [IaC+OPS]
> **Resume note (2026-08-15):** C1/C2/C6 are applied — carry their conventions exactly (`prevent_destroy` + README break-glass, foundation CMK, private subnets, `Phase=C` tags, validated vars pinned in tfvars, **ASCII-only AWS resource descriptions** — the ElastiCache em-dash failure, AGENTS.md C2 gotcha 1). Plans need the real `TF_VAR_redis_auth_token` from gitignored `.env.aws-prod-redis.local` (dummy values show phantom drift). SSM-bastion role `prossima-ssm-bastion` + instance profile are retained for the smoke; use the STANDARD AL2023 AMI. Branch `ws-2/c4-qdrant-ec2`, PR `Refs #10`, **operator review before merge** (the B4 lesson). Qdrant API key: generate `openssl rand -hex 24` → gitignored `.env.aws-prod-qdrant.local` (+gitignore line) — injected at D2/D7 as `QDRANT_CLUSTER_0_API_KEY`.
**Scope:** 2 × `aws_instance` in B1 private subnets replicating the `docker-compose.yml` Qdrant topology: image `qdrant/qdrant:v1.18.3`, ports **6333 (REST) / 6334 (gRPC) / 6335 (gossip)**; secondary joins the primary via `--bootstrap`; EBS for `/qdrant/storage`; `aws_backup_plan` for snapshots; SG scoped to the ECS task SG (D2). **Auth is mandatory at boot:** core reads `QDRANT_CLUSTER_0_URL` **AND** `QDRANT_CLUSTER_0_API_KEY` (`core/src/data_sources/qdrant.rs:83-96`) and **fails to start** if the API key is absent (`core/bin/core_api.rs:92`) — provision Qdrant API-key auth and inject the key via D2/D7. Point `QDRANT_CLUSTER_0_URL` at the primary's 6334.
- **Operator step:** migrate collections from docker Qdrant (snapshot/restore or re-embed). Dimensions are **embedder-dependent** (`core/bin/qdrant/create_collection.rs:137` → `embedder.embedding_size()`: OpenAI=1536, **Mistral=1024**), distance Cosine; quantization is scalar int8 with **`always_ram: true`** (the quantized vectors stay in RAM; the original vectors and payloads are `on_disk`).
- **DoD:** both nodes reachable + cluster healthy; **authenticated** connectivity (key injected); collection migration succeeds; snapshots scheduled.

## TICKET-C5 · Temporal self-hosted on ECS (CODE + IaC)  [SEQ: C1, C3]  ⚠ needs code change
**Scope:** ECS deployment of `temporalio/auto-setup` + its own RDS + OpenSearch (reuse C1/C3 patterns, separate DB from the app RDS). **Self-contained DoD (cycle broken):** C5 provisions its **own** cert/secret material in its Terraform (Secrets created *in C5*, not D7) and proves itself via a **direct VPC endpoint** — the clients take a bare `host:port` and the `temporal` CLI smoke needs no ECS/Cloud Map machinery. "Workers connect from ECS + private DNS" acceptance lives in **D5/D7** (written into their issue bodies — see tracker sync).
- **Code — `TEMPORAL_ADDRESS` (✅ merged #42):** env override in `front/lib/temporal.ts` + `connectors/src/lib/temporal.ts` so the address isn't derived from `.tmprl.cloud`. Unset = `.tmprl.cloud` behavior. *(The `TEMPORAL_MTLS=off` opt-out + env-check boot-warn below are **not yet landed** — they remain part of this ticket's DoD.)*
- **TLS/mTLS contract (decided 2026-08-14):** **conditional client mTLS via explicit opt-out.** Both clients today *require* `TEMPORAL_CERT_PATH`+`TEMPORAL_CERT_KEY_PATH` in prod and always send `clientCertPair` (`front/lib/temporal.ts:66-86`, `connectors/src/lib/temporal.ts:61-81`). The change: build `clientCertPair` unless **`TEMPORAL_MTLS=off`** is explicitly set — an explicit flag, **not** silent inference from absent cert vars (a forgotten secret must not quietly yield plaintext). Add an **`env-check` entry** (`front-api/lib/env-check.ts`) so a prod deploy running Temporal plaintext logs a visible boot warning. Self-hosted Temporal then runs **plaintext inside the VPC**; Temporal Cloud keeps full mTLS. **GO-gate note:** "TLS everywhere" is scoped to internet-facing endpoints — VPC-internal Temporal is the documented exception (recorded in the GO gate).
- **Post-boot (operator):** register the 3 search attributes — `temporal operator search-attribute create --name connectorId --type Int --name conversationId --type Text --name workspaceId --type Text` — then set `TEMPORAL_ADDRESS` to the self-hosted endpoint.
- **DoD (infra-level — closes the infra half of #11):** `tsgo` clean (✅ #42) + `TEMPORAL_MTLS` flag + env-check landed; Temporal frontend up on a direct VPC endpoint; a CLI-executed workflow reaches `Running`; `search-attribute list` shows all 3. (Phase-D integration acceptance — workers connecting from ECS, Cloud Map DNS, Secrets-Manager delivery — is written into D5/D7.)

## TICKET-C6 · 9 S3 buckets (versioned, SSE-KMS, TLS-only)  [SEQ: B1]  [P]  [IaC]
**Scope:** `aws_s3_bucket` × 9 + versioning + public-access-block + SSE-KMS (foundation CMK) + TLS-only (`aws:SecureTransport`) bucket policy. The 9, by consumer: **8 consumed by `front/lib/file_storage/config.ts`** — `UDAY_UPLOAD_BUCKET` (public), `UDAY_PRIVATE_UPLOADS_BUCKET`, `UDAY_UPSERT_QUEUE_BUCKET`, `UDAY_DATA_SOURCES_BUCKET`, `UDAY_WEBHOOK_REQUESTS_BUCKET`, `UDAY_LLM_TRACES_BUCKET`, `UDAY_POKE_USER_CONFIG_BUCKET`, `UDAY_TABLES_BUCKET`; **1 consumed by egress-proxy** — `EGRESS_PROXY_POLICY_BUCKET` (not exercised until E6, create now for parity). IAM: policy granting the front task role access scoped to the 9 (task role lands in D2 — create the policy now, attach then).
- **Operator step (after apply):** set the 8 `UDAY_*_BUCKET` env vars + flip `STORAGE_BACKEND=s3`; smoke via `lib/file_storage/backend.test.ts`. Buckets MUST be versioned for `getSortedFileVersions` parity.
- **DoD:** versioning + public-access-block + TLS-only policy confirmed (`aws s3api`); app writes/reads with `STORAGE_BACKEND=s3`. The all-8-bucket smoke matrix is the strong gate — **#49 ✅ merged** (`UDAY_TEST_STORAGE_BUCKETS`, plural), so the matrix is the acceptance for #12 (update the issue body to match).
- **Public-bucket split:** `UDAY_UPLOAD_BUCKET` (public uploads) is created here with public-access-block like the rest, but its **public-delivery path is owned by the new TICKET-C7** — `publicUrl()` serves **avatars only** (`front/lib/resources/file_resource.ts:744`) and its S3 implementation **throws** without `S3_PUBLIC_BASE_URL`, so without C7 (or its fallback) avatar-serializing endpoints hard-fail.

## TICKET-C7 · Public S3 delivery — CloudFront + OAC + `S3_PUBLIC_BASE_URL` + avatar fallback  · #50  [SEQ: D1, C6]  [IaC+CODE]
**Scope:** the public-upload delivery path C6 deliberately doesn't own. **Infra:** CloudFront distribution + Origin Access Control fronting the C6 public bucket, ACM cert **shared with D1** (a real dependency — write it down), DNS record, restrictive bucket policy (CloudFront-access only) with public-access-block **enabled**. **Runtime:** set `S3_PUBLIC_BASE_URL` (D2 task env). **Code (do regardless of the infra):** **avatar `publicUrl()` → signed-URL fallback** — the serializers call `publicUrl()` unconditionally for avatar files (`file_resource.ts:2221,2264`) and the S3 handle throws when `S3_PUBLIC_BASE_URL` is unset (`s3.ts:412`), so a missing env is a hard 500 on user-settings/agent-builder endpoints today. A catch → `getSignedUrl()` fallback converts that to a degraded-but-working avatar and covers CloudFront/DNS misconfig windows at cutover.
- **DoD:** with public-access-block enabled, an app-uploaded avatar is fetchable through the CloudFront URL; with `S3_PUBLIC_BASE_URL` deliberately unset, the same endpoint still works (signed-URL fallback) instead of 500ing; `aws s3api get-public-access-block` confirms block-on.

---

# Phase D — Stateless Services on ECS (WS-4)  · chat goes live

## TICKET-D0 · Runtime storage: GCS → neutral backend (connectors ×4 + front relocation ×1) · #53  [CODE] [SEQ: Phase A]  ✅ CLOSED (merged #77, 2026-08-19)
> **Why:** Phase A (WS-3) only ported `front/` to the neutral `StorageBackend`. The `connectors/` runtime still imports `@google-cloud/storage` directly in **4 places**, and a 2026-08-14 audit found a **5th site in `front/` itself** (the relocation workflow, untouched by Phase A) — so an AWS-only deployment would either keep GCP credentials/buckets alive or lose webhook / Notion / Microsoft / GitHub-code / **storage-relocation** functionality. The Phase A "runtime GCS gone" claim is scoped to the 4 bypass sites only.
**Scope:** port these 5 runtime sites to the neutral backend + scoped IAM, with integration tests:
- `connectors/src/lib/webhook_router_config.ts:4` (instantiation :55)
- `connectors/src/connectors/notion/temporal/activities.ts:88` (:3672)
- `connectors/src/connectors/microsoft/temporal/activities.ts:86` (:107)
- `connectors/src/connectors/github/lib/code/gcs_repository.ts:11` (:77)
- `front/temporal/relocation/lib/file_storage/transfer.ts:9` — imports **`@google-cloud/storage-transfer`** (a different GCS SDK package, not covered by the Phase A bypass-site audit). Options: port to S3-native transfer (e.g. S3 Batch / copyFile loop) or gate the relocation workflow off for AWS v1 — decide in-ticket.
- **DoD:** no runtime `@google-cloud/storage` OR `@google-cloud/storage-transfer` import remains in `connectors/src/` or `front/temporal/relocation/` (type-only imports allowed); `tsgo` clean; each affected path writes/reads through `STORAGE_BACKEND=s3` in an integration test.

## TICKET-D1 · ALB + ACM cert + target groups + TLS listener  [SEQ: B1]  ✅ CLOSED 2026-08-21 (#13; DNS live, DoD verified)
**Scope:** public ALB, ACM cert, target groups per service, 443 TLS listener. (WAF in F3.)
- **DoD:** `curl https://<alb>/api/healthz` → 200 (after D4).

## TICKET-D2 · ECS cluster + 6 task definitions  [SEQ: D1, B4, C1, C2, C3, C4, C5, C6]  ✅ CLOSED 2026-08-29 (#14; deployed + 16/16 close-out tickets — spec #100, issues #88–#113; connectors webhook host = connectors.prossimatech.com per CHANGELOG V2.3)
**Scope:** Fargate cluster; task defs for front-api, front-workers, core-api, oauth, connectors, litellm in private subnets. Secret refs via Secrets Manager `valueFrom`. Depends on **D1** (ALB + target groups) and **B4** (images in ECR) — both land before D2.
- **Health checks (corrected):** `front-api` exposes HTTP → `/api/healthz/ready` + `/startup` on its ALB target group. **`front-workers` is worker-only** — it runs `start_worker.js` (`dockerfiles/front.Dockerfile:165`) with **no HTTP listener**, so an ALB health check cannot pass; gate it on **ECS task/container health or Temporal worker registration**, not an ALB probe. Same for any other worker-only service.
- **egress-proxy is deliberately NOT a 7th task def here:** it polices **sandbox** egress (Phase E only — the Phase-D milestone is "no sandbox yet") and its policy store is GCS until E6 ports it; deploying it from AWS pre-E6 would drag GCP credentials into the task. Its AWS deployment is owned by **E6** (port + deploy, one deliverable).
- **DoD:** each task boots; HTTP services reach healthy on the ALB target group; worker-only services register with Temporal (or pass container health) — not an ALB 200.

## TICKET-D3 · Add substantive readiness probes to core-api / oauth / connectors / egress-proxy  [CODE] [SEQ: none]  [P]
**Scope:** each currently has only a trivial `GET /` → 200. Add a `/ready` that pings its DB/cache with a 2s timeout (mirror front-api's `routes/healthz/ready.ts` pattern). Sites: `core/bin/core_api.rs:329`, `core/src/oauth/app.rs:652`, `connectors/src/api_server.ts:56`, `egress-proxy/src/health.rs:38`.
- **DoD:** `cargo check` + `tsgo` clean; `/ready` returns 503 with a failed-dependency list when DB is down.

## TICKET-D4 · Migration pre-deploy gate (ECS run-task)  [SEQ: B5, D2]
**Scope:** ECS run-task before each deploy: front/connectors `node dist/migrate.js --command pre-deploy --execute` (post-deploy runs after the new code is live). core `init_db` (set both `CORE_DATABASE_URI` + `OAUTH_DATABASE_URI`; **assert non-empty** — `core/bin/init_db.rs:12` silently no-ops if missing).
- **DoD:** a deploy runs migrations first and blocks the service deploy on migration failure.

## TICKET-D5 · Cloud Map inter-service DNS + LiteLLM ECS service  [SEQ: D2]
**Scope:** Cloud Map entries for core-api/oauth/connectors. LiteLLM as ECS service → Bedrock cross-region. `LITELLM_BASE_URL` → LiteLLM private DNS. `PREFERRED_LLM_HOST=litellm`.
- **DoD:** front-api reaches core-api by name; `[MODELS_DEBUG]` shows model count > 0.

## TICKET-D6 · Region config: single-region ap-southeast-2  [CODE] [SEQ: none]  [P]  ⚠ needs code change
**Scope:** `front/lib/api/regions/config.ts:5-8,29-31` hardcodes `europe-west1`/`us-central1`; `isMainRegion()` keys on `us-central1`. Add ap-southeast-2 alias + timezone; update `RegionType` union (`front/types/region.ts`). Decision: single-region for v1 (no region split).
- **DoD:** `tsgo` clean; app boots with `REGION=ap-southeast-2`; `isMainRegion()` true.

## TICKET-D7 · CloudWatch alarms + Secrets Manager population  [SEQ: D2]  [P]
**Scope:** log groups per service; metric alarms (healthz, 5xx, DB conns, Redis evictions, ES cluster health) → SNS → PagerDuty/Slack. Populate ~100 env keys into Secrets Manager (~5 secrets × ~20 keys; many current `.env` keys are build-args, not runtime).
- **DoD:** alarms fire to a test channel; all task defs resolve secrets at boot.

**🎯 Milestone (after D1–D7): clients can use chat, agents, connectors, tables — no sandbox yet.**

---

# Phase E — Sandbox Subsystem (WS-5)  · riskiest, needs security review

> **Verify first (E0):** whether Mountpoint-for-S3 survives E2B's `betaPause` snapshot restore. If not, the FUSE choice (goofys) or the durability model changes.

## TICKET-E0 · Verify Mountpoint survives `betaPause` (PREMISE GATE)  [OPS/RESEARCH] [SEQ: WS-3 done]
**Scope:** build a throwaway bedrock image with Mountpoint; run a sandbox; pause/wake; confirm the mount is still usable. If it fails, evaluate goofys or a credential_process-refresh-on-wake model.
- **DoD:** written verdict (Mountpoint-OK / need-alternative) with reproduction steps.

## TICKET-E1 · AWS STS credential model for sandbox mounts  [CODE] [SEQ: E0]
**Scope:** new `front/lib/api/sandbox/s3/token.ts` — mint short-lived STS sessions with an inline session policy enforcing `s3:prefix`-scoped access per mount (analog of GCP CAB). One role session per mount (blast-radius isolation). Replaces `front/lib/api/sandbox/gcs/token.ts:71,177` + custom role `sandbox_storage_mount`.
- **DoD:** `tsgo` clean; unit test mints a scoped session against LocalStack or real STS.

## TICKET-E2 · `S3SandboxMountAdapter` + `s3fuse` capability  [CODE] [SEQ: E1]
**Scope:** new `front/lib/api/file_system/sandbox/s3_sandbox_mount_adapter.ts` implementing `SandboxMountAdapter` (`sandbox_mount_adapter.ts:11`, 2 methods: `setup`, `refreshCredential`). New `SandboxCapability = "s3fuse"` at `front/lib/api/sandbox/image/types.ts:159`; register on prod image (`image/registry.ts:803`). `S3FileSystemBackend.createSandboxAdapter` produces it.
- **DoD:** `tsgo` clean; capability gating works; adapter structurally complete (live test in E4).

## TICKET-E3 · In-sandbox broker scripts (`uday-s3-*`) + nftables  [CODE] [SEQ: E2]
**Scope:** rewrite the 3 in-image scripts (`uday-gcs-*` → `uday-s3-*`) for Mountpoint's `credential_process` model (rotating STS session from an atomically-replaced file, written by `refreshCredential` via `sandbox.execRoot`). Keep the nftables UID-1003 firewall concept.
- **Hardening contract (mirrors the GCS originals exactly):** fixed absolute paths under `/usr/local/bin`, **root-owned `0755` with non-writable parent dirs**, registered in `SANDBOX_ROOT_INVOKED_HELPERS` (`front/lib/api/sandbox/hardening.ts:40-49`) so `hardenRootInvokedHelpers` + `assertRootInvokedHelpersSafe` enforce them, installed as root at image build (the `image/registry.ts:313-330` pattern), and covered by `front/scripts/sandbox_security_check.ts`.
- **DoD (contract-level):** a regression test proves the workload user **cannot replace or write** any `uday-s3-*` helper (attempt fails; helpers remain root:root 0755); static parity review vs the GCS originals' isolation guarantees. Detailed design at the pre-Phase-E grill (after the E0 verdict).


## TICKET-E4 · Rebuild `uday-sbx-bedrock` image (Mountpoint + ECR)  [OPS] [SEQ: E3]
**Scope:** in the separate sandbox-image repo: replace `gcsfuse` apt with Mountpoint-for-S3; bake `uday-s3-*` scripts; push to ECR. Update `front/lib/api/sandbox/providers/e2b_template.ts:34,46` from `fromGCPRegistry` → an **`fromAWSRegistry`** factory. Fact: the E2B SDK **does ship `fromAWSRegistry`** (`e2b/dist/index.d.ts:7859`) — but its credential type is **static keys** (`{accessKeyId, secretAccessKey, region}`; no IAM-role assumption), which is exactly the long-lived-credential trap.
- **Credential contract (short-lived only):** mint **short-lived STS keys** via E1's token machinery and feed them to `fromAWSRegistry`; rotation re-mints and rebuilds the credentials on `refreshCredential`. **No long-lived ECR keys in the template path.** Typed configuration + CLI changes (wiring at `front/scripts/sandbox_image_build.ts:148-155`) + tests. Detailed design at the pre-Phase-E grill.
- **DoD (contract-level):** a test asserts no long-lived credential reaches the E2B template config; rotation produces a working refreshed mount; sandbox cold-start + post-`betaPause` wake work.


## TICKET-E5 · Pod-state durability → litestream native S3  [CODE] [SEQ: E4]  ⚠ deepest coupling
**Scope:** today `litestream.yml` is a **single directory-watcher `dbs:` entry** (`*.db` under `/pod-state/databases`) whose per-database replica chains are created **dynamically by the watcher** under one replica path (`/pod-state/replica/{db}.db/ltx/...`, a gcsfuse mount). The S3 move = **switch the replica from `type: file` to `type: s3`** with a canonical per-pod S3 prefix — the watcher's per-DB subdirectory layout maps 1:1 onto `s3://<bucket>/<pod-prefix>/{db}.db/…`. **Restore is Litestream's own `restore` against the replica chain** — not "S3 SDK GetObject → restore" (one object cannot reconstruct a snapshot/LTX chain) and **not** a bare `aws s3 cp` (SEC3: a PATH-resolved `aws` in the root-command path could be attacker-swapped; a CLI is acceptable only with a validated absolute path resolved outside the sandbox).
- **Contract:** canonical per-pod/per-DB replica URL scheme; trusted credential delivery/refresh (E1's STS model); Litestream executed from its **fixed absolute path** (`/opt/bin/litestream` — already in `SANDBOX_ROOT_INVOKED_HELPERS`); **keep the provider-neutral `deletePodStatePrefix()`** (`db.ts:708` — already a `StorageBackend.deleteByPrefix` call, not GCS-specific) — no ad-hoc S3 deletion replacing it.
- **DoD (contract-level):** empty-replica cold start, corrupt-LTX, multi-DB pod, and integrity-check tests; pod session → force cold restart → SQLite restored from S3. Load-bearing for pod sessions — test exhaustively. Detailed design at the pre-Phase-E grill (after E0).


## TICKET-E6 · Egress-proxy: GCS→S3 policy port **+ full AWS deployment**  [CODE+IaC] [SEQ: E2]  [P]
**Scope (port + deploy — deliberately one deliverable):** port `egress-proxy/src/gcs.rs` → `s3.rs` (`aws-sdk-s3`, default creds chain — today it scopes GCP `devstorage.read_only` via `gcp_auth`, a hard GCP dependency), **and** deploy it on AWS as a Fargate service: topology, TLS listener (cert/key files, `EGRESS_PROXY_LISTEN_ADDR`), `EGRESS_PROXY_JWT_SECRET` via D7 (shared with front), policy bucket = C6's `EGRESS_PROXY_POLICY_BUCKET`, health (`/healthz` + D3's substantive readiness), rollout/rollback, and the sandbox-egress acceptance. Also: hardcoded GCP egress IPs (`front/lib/api/sandbox/image/types.ts:126-127`) → AWS egress + new IPs; `PROXY_ONLY_NETWORK_POLICY` allowlist + `front/lib/api/regions/config.ts` updates.
- **Why one ticket:** "S3-backed policy store" is only provable on a running AWS instance — a port-only PR would be merged-but-unverifiable, and deploying pre-port would drag GCP credentials into an AWS task. D2 stays at 6 task defs; this ticket owns the 7th service.
- **DoD:** the deployed proxy enforces allow/deny from S3 (`cargo check` + `tsgo` clean); a sandbox's egress respects the policy end-to-end.


---

# Phase F — Hardening + Cutover (WS-6, WS-7)

## TICKET-F1 · WAF + GuardDuty + Security Hub + CloudTrail  [IaC] [SEQ: D1]  [P]
**Scope:** `aws_wafv2_web_acl` on ALB (OWASP managed rules + rate-based); `aws_guardduty_detector`; Security Hub; CloudTrail org trail (from B1).
- **⚠ Open CloudTrail findings (live-checked 2026-08-14, org `o-tq9ny6o1b8`, mgmt acct `372303522230`):**
  1. **Stray second org trail** — `prossima-workspace-trail` (org + multi-region) exists live but is **not in Terraform state** (state has exactly one `aws_cloudtrail`). Every org API event is logged twice into two buckets; Insights anomalies would double-bill; and it's invisible to `terraform plan` (drift by omission). **Decide: import into Terraform or delete.** Lean: delete — one canonical org trail.
  2. **Trail KMS encryption disabled** — `infra/aws/cloudtrail.tf` has `kms_key_id` *temporarily removed* (debugging note in-file: isolating `InsufficientEncryptionPolicyException`). Logs are currently SSE-S3, not SSE-KMS with the foundation CMK. Root cause is usually a missing `kms:GenerateDataKey` grant for `cloudtrail.amazonaws.com` in the key policy — fix and re-add before F1 closes.
- **DoD:** WAF blocks a test SQLi; GuardDuty detector active; exactly ONE org trail in Terraform state, KMS-encrypted with the foundation CMK.

## TICKET-F2 · CodeDeploy blue/green + CI/CD pipeline  [IaC+CODE] [SEQ: D2, B4]  [P]
**Scope:** push → build to ECR → CodeDeploy blue/green to ECS; migration task as pre-deploy gate; auto-rollback on alarm.
- **DoD:** a bad task def auto-rolls back; a clean push deploys with zero downtime.

## TICKET-F3 · Datadog APM + backups + cost alarms + tagging  [IaC] [SEQ: D2]  [P]
**Scope:** Datadog APM for Node + Rust (dd-trace already in images); RDS 30d PITR; Qdrant EBS snapshots; S3 versioning + CRR; cost alarms; tagging policy (`Environment`/`Service`/`Owner`).
- **DoD:** APM traces appear in Datadog; backups verified restorable.

## TICKET-F4 · Runbooks per failure mode  [DOC] [SEQ: none]  [P]
**Scope:** write runbooks for: DB failover, ES recovery, Qdrant failover, Bedrock outage → native fallback, sandbox mount failure, secret rotation.
- **DoD:** runbooks in `Production Grade/runbooks/`; each has detection + mitigation + verification.

## TICKET-F5 · DNS cutover (Route53) + smoke + load + 48h soak  [OPS] [SEQ: all of D, E, F1–F3]
**Scope:** lower DNS TTL pre-cutover; Route53 → ALB; raise post. Smoke: WorkOS auth, conversation create, model list (`[MODELS_DEBUG]` count > 0), streaming Claude via Bedrock, a connector (Google Drive), sandbox code-exec. k6 load test. **48h soak with GCP stack warm** for rollback.
- **DoD:** GO/NO-GO checklist signed; 48h clean of Sev-1/Sev-2; GCP decommission plan ready.

## TICKET-F6 · SPA deploy confirmation (independent)  [OPS] [SEQ: none]  [P]
**Scope:** `front-spa/` deploys to Cloudflare Workers (`wrangler-app.toml`, `deploy-spa-production.yaml`) — fully independent of AWS. Confirm `UDAY_API_URL` points at the new ALB; deploy via `cloudflare/wrangler-action@v4.0.0`.
- **DoD:** SPA live; reaches the AWS ALB; no AWS coupling introduced.

---

# Suggested subagent assignment order

**Wave 1 (now, all parallel, no deps):** A1, A6, A5, B1, B5, A9, D3, D6, F4, F6. *(DONE.)*
**Wave 2 (after A1):** A2, A4. *(DONE.)*
**Wave 3 (after A2/A4/A6):** A3, then A7a–d (parallel), then A8. **← Phase A gate.** *(DONE.)*
**Wave 4 (after B1):** B2 (premise gate ✅ PASS), **B3** (ECR repos), **D1** (ALB — depends only on B1), and **C1, C2, C3, C4, C6** authoring (parallel — B1-only deps). **C5 IaC deferred** (needs C1 + C3). *(B-tickets + C1 merged; C2–C6 IaC authoring open.)*
**Wave 5 (after B3):** **B4** — the build workflow needs B3's ECR repos first (adds the LiteLLM 7th component).
**Wave 6 (after C1 + C3 applied):** **C5 IaC** — self-contained DoD (own secrets, direct-endpoint CLI smoke; needs no D5/D7 machinery).
**Wave 7 (after D1 + B4 + ALL of C1–C6 including C5):** **D2** (D1's target groups + B4's images + every C endpoint), then D4, D5, D7, F1, F2, F3.
**Wave 8 (after WS-3 done):** E0 (premise gate) → E1 → E2 → E3 → E4 → E5; E6 parallel with E2.
**Wave 9:** F5 (cutover) — last.

**Critical path:** A1 → A2 → A3 → A8 → E0 → E1 → E2 → E4 → E5 → F5. **For Phase C specifically:** C1 → C5 (the long pole) → D2 — B2 is ✅ PASS (off the path); the remaining apply gate is tfstate (P-2).
**Premise gates:** B2 ✅ PASS (2026-08-12). **E0 remains open — run it early** (it gates all of E1–E6).
