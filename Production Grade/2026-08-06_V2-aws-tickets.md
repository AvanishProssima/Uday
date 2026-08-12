# Production Deployment — Subagent Tickets

> **Source of truth:** `Production Grade/2026-08-06_V2b-aws-deployment-plan-grilled.md`.
> Each ticket is scoped for a single subagent: self-contained inputs, files to touch, definition-of-done, and dependencies.
> **Legend:** `[P]` = parallelizable (no blocking dep); `[SEQ]` = must wait on listed deps; `[CODE]` = in-repo code; `[IaC]` = Terraform / AWS; `[OPS]` = operator-run commands.

---

# Phase A — Storage Abstraction (WS-3)  · CODE · dual-cloud-safe  ✅ DONE (2026-08-06)

> All Phase A tickets default `STORAGE_BACKEND=gcs`; GCS path stays green throughout. Run `npx tsgo --noEmit` after each.
>
> **STATUS: all of Phase A is implemented.** `StorageBackend` interface + `GCSFileHandle`/`S3FileHandle` + `S3StorageBackend` + neutral error model landed in `front/`. `tsgo` clean across front/front-api/connectors. The 4 bypass sites are clean of runtime `@google-cloud/storage` imports. S3 live round-trip deferred to operator (run `lib/file_storage/backend.test.ts` with `DUST_TEST_STORAGE_BACKEND=s3`). Tickets below kept for reference with the as-built corrections folded in.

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
**Prompt seed:** "Create `front/lib/file_storage/backend.test.ts` — a contract suite parametrized over both backends (upload/download/round-trip/signed-url/list/version-list/delete/copy/not-found/precondition). Skip if no bucket env configured (`DUST_TEST_STORAGE_BACKEND` + bucket creds). Add a vitest run to the file header. Then run `npx tsgo --noEmit` across front, front-api, connectors and report exit code."
- **DoD:** test file exists and runs (skips gracefully without creds); `tsgo` exit 0.
- **Gate:** this ticket closes Phase A. No Phase B+ work until it's green.

## TICKET-A9 · Fold audit corrections into the AWS plan doc  [CODE/DOC] [SEQ: none]  [P]
**Prompt seed:** "Edit `Production Grade/2026-08-04_V1-aws-migration-plan.md`: (1) delete WS-1 step 2 (connectors migrate.js patch — already exists at `connectors/esbuild.config.ts:28-29`); (2) replace '37 non-test consumers' with '~26–32'; (3) fix `types.ts:127-128` → `types.ts:126-127` (Appendix B item 15 + security checklist); (4) add a VERIFIED GOTCHA box listing: Temporal `.tmprl.cloud:7233` hardcode (`front/lib/temporal.ts:79`, `connectors/src/lib/temporal.ts:74`), `init_db.rs:12` silent no-op, `psql`-on-PATH requirement, DeepSeek R1 placeholder (`litellm/config.yaml:82-98`)."
- **DoD:** doc edited; no contradiction with `2026-08-06_V2b-aws-deployment-plan-grilled.md`.

---

# Phase B — AWS Foundation + Images (WS-0, WS-1)

## TICKET-B1 · Terraform bootstrap + VPC + KMS + account baseline  [IaC] [SEQ: none]  [P]
**Scope:** new repo `dust-aws-infra`. S3 tfstate + DynamoDB lock; VPC (3 AZ pub/private, IGW, NAT); VPC endpoints (S3, ecr.api, ecr.dkr, sts, secretsmanager, logs); KMS key; CloudTrail; root MFA + account password policy.
- **DoD:** `terraform init && plan` clean; `apply` in a scratch account succeeds; no changes on re-plan.
- **Note:** this is operator-run (`[OPS]`); subagent writes the `.tf` files.

## TICKET-B2 · Validate Bedrock model availability (PREMISE GATE)  [OPS] [SEQ: B1]
**Scope:** `aws bedrock list-foundation-models --region ap-southeast-2` + `list-inference-profiles`. Diff all 15 `litellm/config.yaml` aliases against the listing. **Known-wrong:** 3 DeepSeek aliases route to R1 — drop or keep on native. Rewrite `config.yaml` with verified ids. Smoke 1 Claude + 1 Mistral + 1 DeepSeek via `RUN_LLM_TEST=true`.
- **DoD:** all aliases resolve to a real Bedrock model id; smoke test streams a response (not 404/ValidationException).
- **Why gate first:** if required models aren't in ap-southeast-2 even cross-region, the region decision reopens.

## TICKET-B3 · ECR repos + lifecycle + OIDC GHA role  [IaC] [SEQ: B1]  [P]
**Scope:** 7 ECR repos (`dust/front-api`, `dust/front-workers`, `dust/core`, `dust/connectors`, `dust/oauth`, `dust/egress-proxy`, `dust/litellm`); lifecycle (keep last N, expire untagged); GitHub OIDC provider + one IAM role per workflow (no long-lived keys).
- **DoD:** `terraform apply` clean; a test push from GHA succeeds.

## TICKET-B4 · `build-aws.yml` GHA workflow (Depot → ECR)  [CODE] [SEQ: B3]
**Scope:** new `.github/workflows/build-aws.yml` mirroring `.github/actions/build-image/action.yml` but with `aws-actions/configure-aws-credentials` + ECR login instead of WIF/gcloud. **Replicate the front dual-target pattern** (`action.yml:187-240`: workers + front-api from one Dockerfile, two tags). One workflow per service (dispatch `component`).
- **DoD:** push to main builds all 7 images to ECR; `aws ecr describe-images` lists each.

## TICKET-B5 · Fix `core.Dockerfile` to build `init_db`; ensure `psql` on PATH  [CODE] [SEQ: none]  [P]
**Scope:** add `init_db` to `dockerfiles/core.Dockerfile:14` `cargo build --release --bin core-api --bin sqlite-worker --bin check_table --bin init_db`. Ensure the front + connectors migration images have `psql` on PATH (bake `postgresql-client` or document a dedicated migrate image). **Skip the connectors-migrate patch** (audit: unnecessary — already built).
- **DoD:** `docker build` of core image succeeds; `docker run <core> init_db --help` (or equivalent) works; `docker run <front> which psql` returns a path.

---

# Phase C — Managed Stateful Infra (WS-2)  · blast radius HIGH

> Each ticket is `[OPS]` + `[IaC]`. Data-loss risk — never `terraform destroy` on imported RDS.

## TICKET-C1 · Adopt RDS into Terraform + Multi-AZ + replica + PITR  [SEQ: B1]
**Scope:** `terraform import aws_db_instance.primary <id>`; reconcile config; enable Multi-AZ; add read replica; enable PITR / 30-day backups. Wire real `*_READ_REPLICA_URI` (currently = primary, `.env:206-209`).
- **DoD:** `terraform plan` clean post-import; replica reachable; `SHOW ssl` on RDS = `on`.

## TICKET-C2 · ElastiCache Redis (Multi-AZ)  [SEQ: B1]  [P]
**Scope:** `aws_elasticache_replication_group` for cache + queues. Wire `REDIS_URI`/`REDIS_CACHE_URI`.
- **DoD:** app pings both; `redis-cli` from a private-subnet ECS task connects.

## TICKET-C3 · OpenSearch Service domain  [SEQ: B1]  [P]  ⚠ UNVERIFIED
**Scope:** first verify the exact ES version/features the app uses (grep `front/` for ES API surface), then create `aws_opensearch_domain` matching. Wire `ELASTICSEARCH_URL`/`USERNAME`/`PASSWORD`.
- **DoD:** version parity verified; app indexing works against the new domain.

## TICKET-C4 · Qdrant on EC2 (primary + secondary)  [SEQ: B1]  [P]
**Scope:** 2 × `aws_instance` + EBS + `aws_backup_plan`. Ports 6333/6334. Snapshot schedule.
- **DoD:** both nodes reachable; collection migration from docker qdrant succeeds; snapshots scheduled.

## TICKET-C5 · Temporal self-hosted on ECS (CODE + IaC)  [SEQ: C1, C3]  ⚠ needs code change
**Scope:** ECS deployment of `temporalio/auto-setup` + its own RDS + OpenSearch. **Code change (plan missed):** add `TEMPORAL_ADDRESS` env override to `front/lib/temporal.ts:79` and `connectors/src/lib/temporal.ts:74` so the address isn't derived from the `.tmprl.cloud` namespace suffix. Post-boot, register search attributes: `temporal operator search-attribute create --name connectorId --type Int --name conversationId --type Text --name workspaceId --type Text`.
- **DoD:** workers connect; workflows execute; `temporal operator search-attribute list` shows all 3.

## TICKET-C6 · 9 S3 buckets (versioned, SSE-KMS, TLS-only)  [SEQ: B1]  [P]
**Scope:** `aws_s3_bucket` × 9 + versioning + public-access-block + TLS-only bucket policy. Buckets: data-sources, upsert-queue, webhook-requests, llm-traces, poke-user-config, tables, private-uploads, public-uploads, egress-policy. IAM policy granting front task role access scoped to the 9.
- **DoD:** `aws s3api` confirms versioning + policy; app writes/reads with `STORAGE_BACKEND=s3`.

---

# Phase D — Stateless Services on ECS (WS-4)  · chat goes live

## TICKET-D1 · ALB + ACM cert + target groups + TLS listener  [SEQ: B1]
**Scope:** public ALB, ACM cert, target groups per service, 443 TLS listener. (WAF in F3.)
- **DoD:** `curl https://<alb>/api/healthz` → 200 (after D4).

## TICKET-D2 · ECS cluster + 6 task definitions  [SEQ: C1, C2, C3, C4, C5, C6, B4]
**Scope:** Fargate cluster; task defs for front-api, front-workers, core-api, oauth, connectors, litellm in private subnets. Secret refs via Secrets Manager `valueFrom`. Health probes: front-api `/api/healthz/ready` + `/startup`; others `GET /` (liveness only).
- **DoD:** each task boots and reaches healthy on the ALB target group.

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

## TICKET-E3 · In-sandbox broker scripts (`dust-s3-*`) + nftables  [CODE] [SEQ: E2]
**Scope:** rewrite the 3 in-image scripts (`front/lib/api/sandbox/image/token/dust-gcs-*` → `dust-s3-*`) for Mountpoint's `credential_process` model (rotating STS session from an atomically-replaced file, written by `refreshCredential` via `sandbox.execRoot`). Keep the nftables UID-1003 firewall concept (new port/protocol).
- **DoD:** scripts present; static review against the GCS originals for parity of isolation guarantees.

## TICKET-E4 · Rebuild `dust-sbx-bedrock` image (Mountpoint + ECR)  [OPS] [SEQ: E3]
**Scope:** in the separate sandbox-image repo: replace `gcsfuse` apt with Mountpoint-for-S3; bake `dust-s3-*` scripts; push to ECR. Update `front/lib/api/sandbox/image/e2b_template.ts:34,46` from `fromGCPRegistry` → E2B's ECR factory. New E2B template version.
- **DoD:** sandbox cold-start works; wake (post-`betaPause`) mount survives; `refreshCredential` re-mints; subsequent read works.

## TICKET-E5 · Pod-state durability → litestream native S3  [CODE] [SEQ: E4]  ⚠ deepest coupling
**Scope:** switch litestream to native S3 replica (`front/lib/api/sandbox/image/litestream/litestream.yml`). Update `db.ts` restore to read via S3 SDK / `aws s3 cp` (not through FUSE). `deletePodStatePrefix` (`db.ts:708`) → S3 `DeleteObjects` by prefix.
- **DoD:** create a pod session, force cold restart, SQLite restored from S3. Test exhaustively — this is load-bearing for pod sessions.

## TICKET-E6 · Egress-proxy policy store GCS → S3 + new egress IPs  [CODE+IaC] [SEQ: E2]  [P]
**Scope:** port `egress-proxy/src/gcs.rs` → `s3.rs` (`aws-sdk-s3`); `gcp_auth` crate → AWS default creds chain. Regional egress hostnames `eu/us.sandbox-egress.dust.tt` with hardcoded GCP IPs (`front/lib/api/sandbox/image/types.ts:126-127`) → AWS-hosted egress + new IPs. Update `PROXY_ONLY_NETWORK_POLICY` allowlist + `front/lib/api/regions/config.ts`.
- **DoD:** `cargo check` + `tsgo` clean; sandbox egress respects allow/deny policy from S3.

---

# Phase F — Hardening + Cutover (WS-6, WS-7)

## TICKET-F1 · WAF + GuardDuty + Security Hub + CloudTrail  [IaC] [SEQ: D1]  [P]
**Scope:** `aws_wafv2_web_acl` on ALB (OWASP managed rules + rate-based); `aws_guardduty_detector`; Security Hub; CloudTrail org trail (from B1).
- **DoD:** WAF blocks a test SQLi; GuardDuty detector active.

## TICKET-F2 · CodeDeploy blue/green + CI/CD pipeline  [IaC+CODE] [SEQ: D2, B4]  [P]
**Scope:** push → build to ECR → CodeDeploy blue/green to ECS; migration task as pre-deploy gate; auto-rollback on alarm.
- **DoD:** a bad task def auto-rolls back; a clean push deploys with zero downtime.

## TICKET-F3 · Datadog APG + backups + cost alarms + tagging  [IaC] [SEQ: D2]  [P]
**Scope:** Datadog APG for Node + Rust (dd-trace already in images); RDS 30d PITR; Qdrant EBS snapshots; S3 versioning + CRR; cost alarms; tagging policy (`Environment`/`Service`/`Owner`).
- **DoD:** APM traces appear in Datadog; backups verified restorable.

## TICKET-F4 · Runbooks per failure mode  [DOC] [SEQ: none]  [P]
**Scope:** write runbooks for: DB failover, ES recovery, Qdrant failover, Bedrock outage → native fallback, sandbox mount failure, secret rotation.
- **DoD:** runbooks in `Production Grade/runbooks/`; each has detection + mitigation + verification.

## TICKET-F5 · DNS cutover (Route53) + smoke + load + 48h soak  [OPS] [SEQ: all of D, E, F1–F3]
**Scope:** lower DNS TTL pre-cutover; Route53 → ALB; raise post. Smoke: WorkOS auth, conversation create, model list (`[MODELS_DEBUG]` count > 0), streaming Claude via Bedrock, a connector (Google Drive), sandbox code-exec. k6 load test. **48h soak with GCP stack warm** for rollback.
- **DoD:** GO/NO-GO checklist signed; 48h clean of Sev-1/Sev-2; GCP decommission plan ready.

## TICKET-F6 · SPA deploy confirmation (independent)  [OPS] [SEQ: none]  [P]
**Scope:** `front-spa/` deploys to Cloudflare Workers (`wrangler-app.toml`, `deploy-spa-production.yaml`) — fully independent of AWS. Confirm `DUST_API_URL` points at the new ALB; deploy via `cloudflare/wrangler-action@v4.0.0`.
- **DoD:** SPA live; reaches the AWS ALB; no AWS coupling introduced.

---

# Suggested subagent assignment order

**Wave 1 (now, all parallel, no deps):** A1, A6, A5, B1, B5, A9, D3, D6, F4, F6.
**Wave 2 (after A1):** A2, A4.
**Wave 3 (after A2/A4/A6):** A3, then A7a–d (parallel), then A8. **← Phase A gate.**
**Wave 4 (after B1):** B2 (premise gate), B3, C1–C6 (parallel), D1.
**Wave 5 (after Phase A + B4 + C*):** D2, then D4, D5, D7, B4, F1, F2, F3.
**Wave 6 (after WS-3 done):** E0 (premise gate) → E1 → E2 → E3 → E4 → E5; E6 parallel with E2.
**Wave 7:** F5 (cutover) — last.

**Critical path:** A1 → A2 → A3 → A8 → E0 → E1 → E2 → E4 → E5 → F5.
**Two premise gates that can change everything:** B2 (Bedrock availability) and E0 (Mountpoint + betaPause). Run both early.
