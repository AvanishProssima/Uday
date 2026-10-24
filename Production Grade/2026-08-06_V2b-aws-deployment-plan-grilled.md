# AWS Deployment Plan — V2b (grilled, 2026-08-06)

> ⛔ **HISTORICAL (stamped 2026-08-14) — not operative truth.** This grilled plan is retained
> as the audit trail of the 2026-08-06 grilling decisions. Operative scope lives in
> `2026-08-06_V2-aws-tickets.md` (canonical per-ticket scope/DoD) + the GitHub tracker (epic
> #1) + `2026-08-10_Phase-C-Status-and-Remaining-Work.md` (current state). Do **not** follow
> this doc for implementation; read the delta below before citing anything from it.
>
> **Known-stale facts in this document (delta vs merged reality):**
> 1. **Phase B** says "new repo `uday-aws-infra`" → superseded by ADR-001: infra is in-monorepo
>    at `infra/aws/` (merged #37).
> 2. **Phase B** premise says "15 LiteLLM aliases / 3 DeepSeek aliases route to R1" → the
>    corrected config has **11 aliases**, all ap-southeast-2, DeepSeek = `deepseek.v3.2`
>    (not R1); **B2 verdict: PASS** (issue #3 closed 2026-08-12).
> 3. **Phase C RDS** describes a `terraform import`/snapshot lineage → **C1 = fresh-create
>    (Path A)**, merged in PR #45 (`infra/aws/rds.tf`).
> 4. **E5** offers a bare `aws s3 cp` restore alternative → **banned (SEC3)**; restore is a
>    direct-S3 design; a CLI is acceptable only with a validated absolute path resolved
>    outside the sandbox.
> 5. **Phase A** says the S3 contract suite is "deferred to operator" → **verified 2026-08-11**:
>    18 passed / 3 expected skips against a live versioned bucket (limitation: a test bucket —
>    see WS-3 for the prod bucket design).

> **Source:** Built from the audited `2026-08-04_V1-aws-migration-plan.md` (audit corrections folded in) + a live-code investigation of the storage layer, migration runner, Temporal wiring, CI build shape, LiteLLM config, and region config.
>
> **Decisions locked in:**
> - Cloud: **AWS** (ap-southeast-2), GCP kept warm during cutover then decommissioned.
> - Sandbox code-execution: **required at launch** (WS-5 in scope).
> - Storage abstraction: **shallow now** (interface + bucket-level methods + 4 bypass-site fixes + S3 backend), **deep neutral-StorageFile refactor deferred** to a follow-up.
> - Plan scope: **full path** WS-3 → WS-7.
>
> **Phase A (WS-3) — STATUS: IMPLEMENTED (2026-08-06).** Storage abstraction landed in `front/`: `StorageBackend` interface + `GCSFileHandle`/`S3FileHandle` polymorphic handles + `S3StorageBackend` + neutral error model. `tsgo --noEmit` clean across front / front-api / connectors. All 4 bypass sites free of runtime `@google-cloud/storage` imports. S3 live round-trip deferred to operator (contract test in `front/lib/file_storage/backend.test.ts` — run with `UDAY_TEST_STORAGE_BACKEND=s3` + a real bucket).
>
> **Honest timeline:** 6–10 weeks, one engineer. WS-3 first because it's the only dual-cloud-safe work and the prerequisite for WS-5.
>
> **Companion file:** `2026-08-06_V2-aws-tickets.md` (next to this doc) breaks this into subagent-assignable tickets.

---

## Phase A — Storage Abstraction (WS-3) · ~5 days · dual-cloud-safe

**Goal:** object storage behind a swappable interface; GCS keeps working (`STORAGE_BACKEND=gcs`, the default), S3 becomes available (`=s3`).

**Files read during planning (exact public surface confirmed):**
`front/lib/file_storage/index.ts` (concrete `FileStorage`, 508 lines), `config.ts` (9 getters, all GCS-named), `types.ts` (`GCSAPIError`/`isGCSNotFound`/`isGCSPreconditionFailed`).

### A1. New `StorageBackend` interface — `front/lib/file_storage/backend.ts` (new)

**IMPLEMENTED.** The interface declares a polymorphic `file(name): StorageFileHandle` (9-method + `name` surface, verified against the ~42 callers) so the existing `.file()` call sites compile unchanged against either backend. `StorageFile` is a pure-data shape returned by the listing methods; `StorageFileMetadata` carries an index signature so both GCS's typed `FileMetadata` and S3's plain object satisfy it.

```ts
export interface StorageFileHandle {
  readonly name: string;
  delete(opts?): Promise<unknown>;
  save(data, opts?): Promise<unknown>;
  download(): Promise<[Buffer]>;
  createReadStream(opts?): Readable;
  createWriteStream(opts?): Writable;
  exists(): Promise<[boolean]>;
  getMetadata(): Promise<[StorageFileMetadata, unknown]>;
  copy(destination: StorageFileHandle | string): Promise<unknown>;
  publicUrl(): string;
}
export interface StorageBackend {
  readonly name: string;
  file(filename: string): StorageFileHandle;
  // upload/fetch/signed-url/list/delete/copy/deleteByPrefix ...
  // + direct methods: exists / stat / readStream / writeStream / save
  copyFile(srcPath, destPath, destinationStorage?, opts?: {sourceGeneration?}): Promise<void>;
  // ... see front/lib/file_storage/backend.ts for the full surface
}
```

**Decisions (verified by grilling, folded in):**
- **`copyFile` KEEPS `destinationStorage`** — 1 of the 12 callers (`front/lib/utils/files.ts:16`) does a real cross-bucket copy; dropping it would silently break `copyContent`.
- **`file()` IS on the interface** as a polymorphic handle. The earlier draft's "file() not on interface" was a contradiction with TICKET-A1; resolved in favor of the handle (the ~42 callers stay compiling).
- **~42 `.file()` callers** (not ~22 — the original count was ~2× understated). They all compile unchanged via the polymorphic handle; the deep rewrite is still deferred but correctly scoped.

### A2. `GCSStorageBackend` — rename, no behavior change
Rename `FileStorage` → `GCSStorageBackend implements StorageBackend`. Keep `FileStorage` as a deprecated type alias so nothing breaks. Map native `File` → `StorageFile` at the boundary. Keep all retry/backoff constants and `withRetryOnTransientGCSError`.

### A3. Bucket factories become backend-agnostic — `front/lib/file_storage/index.ts` — IMPLEMENTED
`getBucketInstance` reads `STORAGE_BACKEND` (default `gcs`) and instantiates `GCSStorageBackend` or `S3StorageBackend`. Factory return type widens to `StorageBackend`. Cache key includes the backend so an env flip doesn't return a stale cached instance. The ~42 `.file()` callers compile unchanged because `StorageBackend.file()` returns the polymorphic `StorageFileHandle`. **Also added:** `getTablesBucket()` factory (the `getUdayTablesBucket()` config getter existed but no factory wrapped it — 7 named factories + `getBucketInstance` before, 8 named after).

### A4. `S3StorageBackend` — new file `front/lib/file_storage/s3.ts`
Deps to add (`front/package.json`): `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`.

| GCS | S3 |
|---|---|
| `getSignedUrl` | presigner v4 |
| `getFiles`/`getAllFilesByPrefix` | `ListObjectsV2Command` (paginated) |
| `getSortedFileVersions` | `ListObjectVersionsCommand` (versioning) |
| `ifGenerationMatch=0` | `PutObject` `IfNoneMatch: '*'` |
| resumable upload | multipart upload |
| `delete` 404 | `NoSuchKey` → NOT_FOUND |
| `copyFile` | `CopyObject` (`sourceGeneration`→`versionId`) |
| `deleteByPrefix` | paginated `DeleteObjects` |
| `readStream`/`writeStream`/`save`/`stat`/`exists` | `GetObject`/`PutObject`/`HeadObject` |

Credential chain: default AWS SDK chain (task role on ECS, `AWS_*` env locally).

### A5. Provider-neutral error model — `front/lib/file_storage/types.ts`
`StorageAPIError` + `isStorageNotFound` (GCS 404 / S3 `NoSuchKey`) + `isStoragePreconditionFailed` (GCS 412 / S3 412). GCS* fns become deprecated aliases delegating to Storage*.

### A6. Config layer — `front/lib/file_storage/config.ts`
Add neutral aliases: `getPrivateUploadsBucket()` (canonical) → `getGcsPrivateUploadsBucket()` (impl). Add `getStorageBackend(): "gcs"|"s3"` reading `STORAGE_BACKEND` (default `gcs`). Same env vars / bucket names.

### A7. Re-point the 4 SDK-bypass sites — IMPLEMENTED
Only **2 of the 4 sites needed real rewrites**; the other 2 were *type-only* imports that became S3-transparent automatically once the handle was polymorphic. Also: the plan's A7d assumed the tables bucket; reality is the upsert-queue bucket (table payloads are enqueued there).

| Site | What was actually done |
|---|---|
| `front/temporal/upsert_queue/activities.ts` | **Rewritten** — removed `new Storage()`; uses `getUpsertQueueBucket().fetchFileBuffer(path)`. |
| `front/temporal/upsert_tables/activities.ts` | **Rewritten** — removed `new Storage()`; uses `getUpsertQueueBucket().fetchFileBuffer(path)` (upsert queue, not tables bucket). |
| `front/lib/api/actions/servers/files/tools/utils.ts` | **Type-only** — `import type {File}` → `StorageFileHandle`; `ResolvedFile.file` widened. No behavior change. |
| `front/lib/resources/file_resource.ts` | **Type-only + revert refactor** — `import type {File}` → `StorageFile`; `getSortedFileVersions` returns `StorageFile[]`; `revert()` uses `bucket.copyFile(prev.name, destPath, undefined, {sourceGeneration: prev.generation})` + `bucket.delete(...)` instead of native `.copy()/.delete()` on version elements. |

**Downstream caller fixes (also landed):** `gcs_mount/files.ts`, `gcs_file_system_backend.ts`, `data_sources.ts`, `migrations/20260707_backfill_egress_policy_layout.ts` updated for the `StorageFile` flattened fields (`.updated`/`.generation`/`.contentType`/`.size` instead of `.metadata.*`).

### A8. Tests & gate — IMPLEMENTED
- `front/lib/file_storage/backend.test.ts` — contract suite parametrized over both backends. Static conformance checks always run; live round-trip (upload/fetch/stat/list/copy/delete/signed-url) skipped unless `UDAY_TEST_STORAGE_BACKEND` + bucket creds are set.
- **Gate MET:** `npx tsgo --noEmit` clean across front, front-api, connectors (exit 0, 0 errors).
- **S3 smoke deferred:** no real bucket in this phase — operator runs the live contract path before flipping `STORAGE_BACKEND=s3`.

### A9. Doc fix — fold audit corrections into `2026-08-04_V1-aws-migration-plan.md`
1. Delete WS-1 step 2 (connectors migrate.js — `connectors/esbuild.config.ts:28-29` already builds it).
2. Fix "37 consumers" → "~26–32".
3. `types.ts:127-128` → `:126-127`.
4. Add the new gotchas below as VERIFIED GOTCHA notes.

---

## Phase B — AWS Foundation + Images (WS-0, WS-1) · ~1 week

### B1. WS-0 Foundation
- New repo `uday-aws-infra`. Terraform: S3 tfstate + DynamoDB lock; VPC (3 AZ pub/private, NAT, VPC endpoints); KMS; CloudTrail; root MFA/account password policy.
- **Premise gate (same-day deliverable):** `aws bedrock list-foundation-models --region ap-southeast-2` + `list-inference-profiles`. Diff against all 15 `litellm/config.yaml` aliases. **Known-wrong:** 3 DeepSeek aliases route to `us.deepseek.r1-v1:0` (R1, a different model) per `litellm/config.yaml:82-98` — drop or keep on native. Rewrite `config.yaml` with verified ids; smoke 1 Claude + 1 Mistral + 1 DeepSeek via `RUN_LLM_TEST=true`.

### B2. WS-1 Images → ECR
- ECR repos per service. Lifecycle policy. GHA OIDC (no long-lived keys). New `.github/workflows/build-aws.yml` mirroring `.github/actions/build-image/action.yml` but with `aws-actions/configure-aws-credentials` + ECR login. **Replicate front dual-target** (`action.yml:187-240`).
- **Real gap fix:** add `init_db` to `dockerfiles/core.Dockerfile:14` build list.
- **Skip** connectors-migrate patch (audit: unnecessary).
- **Migration-task images need `psql` on PATH** (runner shells to `psql -f`, `scripts/db/migration-runner.ts:82-108`).

---

## Phase C — Managed Stateful Infra (WS-2) · ~4 days · blast radius HIGH

- **RDS:** `terraform import` the live instance, reconcile, add Multi-AZ + replica + PITR. `*_READ_REPLICA_URI` currently = primary (`.env:206-209`) — wire a real replica.
- **ElastiCache Redis** (Multi-AZ).
- **OpenSearch Service** — **UNVERIFIED** ES version/features; confirm before creating.
- **Qdrant on EC2** (primary + secondary, EBS, snapshots). Ports 6333/6334.
- **Temporal self-hosted on ECS** + own RDS + OpenSearch. Image `temporalio/auto-setup`.
  - **GOTCHA (plan missed):** `front/lib/temporal.ts:79` + `connectors/src/lib/temporal.ts:74` hardcode `${TEMPORAL_NAMESPACE}.tmprl.cloud:7233`. Self-hosting needs a code change — add `TEMPORAL_ADDRESS` env override.
  - Re-run search-attribute registration post-boot: `temporal operator search-attribute create --name connectorId --type Int --name conversationId --type Text --name workspaceId --type Text`.
- **9 S3 buckets** (versioned, SSE-KMS, public-access-block, TLS-only policy): data-sources, upsert-queue, webhook-requests, llm-traces, poke-user-config, tables, private-uploads, public-uploads, egress-policy.

---

## Phase D — Stateless Services on ECS (WS-4) · ~4 days · chat goes live

- ALB (public, ACM cert) + target groups + 443 TLS. WAF in WS-6.
- ECS Fargate cluster, 6 task definitions (front-api, front-workers, core-api, oauth, connectors, litellm) in private subnets.
- **Health probes (audit-corrected):** front-api uses `/api/healthz/ready` + `/startup` (real checks). Others have only trivial `GET /` → use as **liveness**; add substantive readiness if you want honest gating (core-api `core/bin/core_api.rs:329`, oauth `core/src/oauth/app.rs:652`, connectors `connectors/src/api_server.ts:56`, egress-proxy `egress-proxy/src/health.rs:38`).
- Secrets Manager → task `secrets`. ~100 distinct env keys; ~5 secrets × ~20 keys.
- **Migration pre-deploy gate:** front/connectors `node dist/migrate.js --command pre-deploy --execute`. **`init_db` GOTCHA:** `core/bin/init_db.rs:12` silently no-ops if `CORE_DATABASE_URI` missing — assert non-empty.
- Cloud Map inter-service DNS. LiteLLM as ECS service → Bedrock; `LITELLM_BASE_URL` → private DNS; `PREFERRED_LLM_HOST=litellm`.
- **Region config GOTCHA:** `front/lib/api/regions/config.ts:5-8,29-31` hardcodes `europe-west1`/`us-central1`; `isMainRegion()` keys on `us-central1`. Single-region v1: add ap-southeast-2 alias + tz, update `RegionType` union (`front/types/region.ts`).

**Milestone: clients can use chat, agents, connectors, tables — no sandbox yet.**

---

## Phase E — Sandbox Subsystem (WS-5) · ~3 weeks · riskiest, needs security review

Decision point: **Mountpoint-for-S3 vs goofys** (recommend Mountpoint). **UNVERIFIED premise:** whether Mountpoint survives E2B's `betaPause` snapshot restore — verify first.

- **E1 Credentials:** new `front/lib/api/sandbox/s3/token.ts` — AWS STS + inline session policy (`s3:prefix`-scoped). Replaces `front/lib/api/sandbox/gcs/token.ts:71,177` + role `sandbox_storage_mount`.
- **E2 `S3SandboxMountAdapter`** implementing `SandboxMountAdapter` (`front/lib/api/file_system/sandbox/sandbox_mount_adapter.ts:11`, verified real, 2 methods). New `SandboxCapability = "s3fuse"`; register on prod image (`image/registry.ts:803`).
- **E3 In-sandbox broker:** Mountpoint uses `credential_process` (not `--token-url`); rewrite 3 broker scripts (`image/token/uday-gcs-*` → `uday-s3-*`); keep nftables UID-1003 firewall concept.
- **E4 Bedrock image rebuild** (separate repo): `gcsfuse` → Mountpoint; bake `uday-s3-*`; push to ECR; `e2b_template.ts:34,46` `fromGCPRegistry` → E2B ECR factory.
- **E5 Pod-state durability (deepest):** litestream → native S3 replica (`litestream.yml`); `db.ts` restore via S3 SDK/`aws s3 cp`; `deletePodStatePrefix` (`db.ts:708`) → S3 `DeleteObjects`. Test cold-start restore exhaustively.
- **E6 Egress-proxy:** `egress-proxy/src/gcs.rs` → `s3.rs` (`aws-sdk-s3`); `gcp_auth` → AWS default creds. GCP IPs `104.199.4.80`/`104.154.146.142` at `front/lib/api/sandbox/image/types.ts:126-127` → AWS egress + new IPs; update `PROXY_ONLY_NETWORK_POLICY` + `regions/config.ts`.

---

## Phase F — Hardening + Cutover (WS-6, WS-7) · ~1.5 weeks

- **WS-6:** WAF (OWASP + rate); GuardDuty + Security Hub; CloudTrail (from B1); CodeDeploy blue/green (auto-rollback); Datadog APG (dd-trace already in images); backups (RDS 30d PITR, Qdrant EBS snapshots, S3 versioning + CRR); cost alarms + tagging.
- **WS-7 cutover:** Route53 → ALB. Smoke: WorkOS auth, conversation create, model list (`[MODELS_DEBUG]` count > 0), streaming Claude via Bedrock, a connector, sandbox exec. k6 load test. **48h soak with GCP warm** for rollback. DNS TTL down pre-, up post-.

---

## GO/NO-GO gate (unchanged from doc §8)
TLS everywhere · secrets in Secrets Manager (no plaintext) · IAM least-priv per task role + scoped sandbox STS role · WAF · GuardDuty · RDS Multi-AZ+PITR · S3 versioning+CRR · health checks every service · CloudWatch alarms · tested rollback per service · `STORAGE_BACKEND=s3` verified end-to-end · sandbox cold-start/wake/refreshCredential/pod-state-restore verified · **Bedrock serving every dropdown model that has a Bedrock equivalent** (the 4 with none — mistral-medium-3-5, mistral-small-latest, codestral-latest, deepseek-v4-pro — stay native by design and are exempt from the Bedrock matrix) · `tsgo --noEmit` + `cargo check` clean · migrations automated as pre-deploy gate · 48h soak clean.

## Sequencing & critical path
```
WS-3 (storage) ──┐
                  ├─► WS-4 (ECS) ──► WS-7 (cutover)
WS-0 ► WS-1 ► WS-2 ┘                    ▲
                                        │
WS-5 (sandbox→S3, needs WS-3) ──────────┤
WS-6 (hardening, parallel) ─────────────┘
```
**Critical path:** WS-3 → WS-5 → WS-7 (sandbox is the long pole). Parallel: WS-0/1/2, WS-6.
