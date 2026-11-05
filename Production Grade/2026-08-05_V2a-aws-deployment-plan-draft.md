# AWS Deployment Plan — V2a (draft, 2026-08-05)

> **Decisions locked in from the audit + your answers:**
> - Cloud: **AWS** (ap-southeast-2), GCP kept warm during cutover then decommissioned.
> - Sandbox code-execution: **required at launch** (WS-5 in scope).
> - Storage abstraction: **shallow now** (interface + bucket-level methods + 4 bypass-site fixes + S3 backend), **deep neutral-StorageFile refactor deferred** to a follow-up ticket.
> - Plan scope: **full path** WS-3 → WS-7, plus folding the audit corrections into the existing AWS doc.
>
> **Honest timeline:** 6–10 weeks, one engineer. WS-3 first because it's the only dual-cloud-safe work and the prerequisite for WS-5.

---

## Phase A — Storage Abstraction (WS-3) · ~5 days · dual-cloud-safe

**Goal:** object storage behind a swappable interface; GCS keeps working (`STORAGE_BACKEND=gcs`, the default), S3 becomes available (`=s3`).

**Files read during planning (exact public surface confirmed):**
`front/lib/file_storage/index.ts` (the concrete `FileStorage` class, 508 lines), `config.ts` (9 getters, all GCS-named), `types.ts` (`GCSAPIError`/`isGCSNotFound`/`isGCSPreconditionFailed`).

### A1. New `StorageBackend` interface — `front/lib/file_storage/backend.ts` (new file)

Mirrors the current bucket-level surface + adds direct methods so the 4 bypass sites can stop importing the GCS SDK:

```ts
export interface StorageFile {
  name: string;
  generation?: string;
  updated?: Date;
  contentType?: string;
  size?: number;
}
export interface FileMetadata { contentType?: string; size?: number; updated?: Date; }
export interface StorageBackend {
  readonly name: string;
  // existing surface (return StorageFile, not native File)
  uploadFileToBucket(file: formidable.File, destPath: string): Promise<void>;
  uploadBufferToBucket(args: { buffer: Buffer; contentType: AllSupportedFileContentType; filePath: string }): Promise<void>;
  uploadRawContentToBucket(args: RawContentUpload): Promise<void>;
  uploadSmallRawContentToBucketAsNewFile(args: RawContentUpload): Promise<void>;
  fetchFileContent(filePath: string): Promise<string>;
  fetchFileBuffer(filePath: string): Promise<Uint8Array>;
  getSignedUrl(filename: string, opts?: { expirationDelayMs?: number; promptSaveAs?: string }): Promise<string>;
  getFiles(args: { prefix?: string; maxResults: number }): Promise<StorageFile[]>;
  getAllFilesByPrefix(args: { prefix: string; pageSize?: number }): Promise<{ files: StorageFile[]; pageFetchCount: number }>;
  getSortedFileVersions(args: { filePath: string; maxResults?: number }): Promise<Result<StorageFile[], Error>>;
  getFileContentType(filename: string): Promise<Result<string | undefined, StorageAPIError>>;
  delete(filePath: string, opts?: { ignoreNotFound?: boolean }): Promise<void>;
  copyFile(srcPath: string, destPath: string, opts?: { sourceGeneration?: string }): Promise<void>;
  deleteByPrefix(prefix: string): Promise<void>;
  // NEW direct methods (replace file()-handle usage at the 4 bypass sites)
  exists(filePath: string): Promise<boolean>;
  stat(filePath: string): Promise<FileMetadata>;
  readStream(filePath: string): Promise<Readable>;
  writeStream(filePath: string, opts?: { contentType?: string; resumable?: boolean; chunkSize?: number }): Promise<Writable>;
  save(filePath: string, buf: Buffer, opts?: { contentType?: string }): Promise<void>;
  getPublicUrl?(filePath: string): string;   // GCS-only; S3 throws or returns a signed URL
}
```

**Decision:** `copyFile` drops the `destinationStorage` param — audit confirmed all 12 callers use same-bucket. `file()` (the leaky handle factory) is **not** on the interface; the new direct methods replace it. The deep refactor that rewrites the ~22 `file()` callers onto direct methods is **deferred** — those callers keep using the GCS class directly (see A3).

### A2. `GCSStorageBackend` — rename, no behavior change

Rename current `FileStorage` → `GCSStorageBackend` implementing `StorageBackend`. Internally keeps `file()` for its own use and for the ~22 still-native callers (backward-compat: keep `FileStorage` as a deprecated type alias = `GCSStorageBackend` so nothing breaks). Map native `File` → `StorageFile` at the boundary (project `.name/.metadata.{generation,updated,contentType,size}`). Keep all retry/backoff constants and `withRetryOnTransientGCSError`.

### A3. Bucket factories become backend-agnostic — `front/lib/file_storage/index.ts`

```ts
export const getPrivateUploadBucket = (opts?) => getBucketInstance(config.getPrivateUploadsBucket(), opts);
// ... 8 factories, all now read from a provider-neutral config getter (see A5)
```
`getBucketInstance` reads `STORAGE_BACKEND` env (default `gcs`) and instantiates `GCSStorageBackend` or `S3StorageBackend`. **Callers unchanged** because the factory return type widens to `StorageBackend`.

**Important caveat for the shallow approach:** the ~22 sites that call `.file()` directly on the bucket will fail to typecheck against `StorageBackend` (no `file()` on the interface). Two options, pick during impl:
- (preferred) Add a `/** @deprecated */ file(name): StorageFileHandle` to the interface where `StorageFileHandle` is a minimal neutral type covering the actual consumer methods (`createReadStream/createWriteStream/save/download/getMetadata/delete/copy/exists`). This is a *small* neutral handle, not the deep refactor.
- OR keep the factories returning `FileStorage` (the GCS alias) and provide separate `getS3*Bucket` factories. Less clean but zero churn. Decide at impl time based on which compiles cleaner.

### A4. `S3StorageBackend` — new file `front/lib/file_storage/s3.ts`

Deps to add (`front/package.json`): `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`. Method mapping:

| GCS | S3 |
|---|---|
| `getSignedUrl` | `getSignedUrl` (presigner, v4) |
| `getFiles`/`getAllFilesByPrefix` | `ListObjectsV2Command` (paginated) |
| `getSortedFileVersions` (generations) | `ListObjectVersionsCommand` (requires bucket versioning) |
| `ifGenerationMatch=0` create-only | `PutObject` with `IfNoneMatch: '*'` |
| resumable upload | `CreateMultipartUpload` / `UploadPart` / `CompleteMultipartUpload` |
| `delete` | `DeleteObject` (404 → `NoSuchKey`, mapped to NOT_FOUND) |
| `copyFile` | `CopyObject` (same-bucket; `sourceGeneration` → `versionId`) |
| `deleteByPrefix` | paginated `DeleteObjects` |
| `readStream`/`writeStream`/`save`/`stat`/`exists` | `GetObject`/`PutObject`/`HeadObject` |

Credential chain: default AWS SDK chain (task role on ECS, `AWS_*` env locally). No key in code.

### A5. Provider-neutral error model — `front/lib/file_storage/types.ts`

```ts
export class StorageAPIError extends Error { code?: number; }
export const isStorageNotFound = (e): boolean;     // GCS 404 / S3 NoSuchKey
export const isStoragePreconditionFailed = (e): boolean; // GCS 412 / S3 412
// keep GCS* as deprecated aliases → GCS* fns delegate to Storage* fns
```

### A6. Config layer — `front/lib/file_storage/config.ts`

Add provider-neutral aliases: `getPrivateUploadsBucket()` → `getGcsPrivateUploadsBucket()` (keep GCS names as the impl, add neutral names as the canonical). Add `getStorageBackend(): "gcs"|"s3"` reading `STORAGE_BACKEND` (default `gcs`). No bucket-name change needed — same env vars.

### A7. Re-point the 4 SDK-bypass sites

| Site | Current | Replace with |
|---|---|---|
| `front/lib/api/actions/servers/files/tools/utils.ts:33,127-143` | `import File as GCSFile`; `bucket.file().getMetadata()` | `bucket.stat(candidate)` + return path/name (not a File) |
| `front/lib/resources/file_resource.ts:101,870-873,920-978,741-745` | `bucket.file().createWriteStream/createReadStream/publicUrl`; `.copy(destinationFile)` in `revert()` | `bucket.writeStream()/readStream()/getPublicUrl()`; restructure `revert()` to `bucket.copyFile(prev.name, filePath, {sourceGeneration})` |
| `front/temporal/upsert_queue/activities.ts:14,58-63` | own `new Storage()`; `.bucket().file().download()` | `getUpsertQueueBucket().fetchFileBuffer(path)` |
| `front/temporal/upsert_tables/activities.ts:10,17-19` | same own-Storage pattern | `getUdayTablesBucket()`-equivalent `.fetchFileBuffer(path)` |

### A8. Tests & gate

- New `front/lib/file_storage/backend.test.ts` — contract test suite that both backends must pass (upload/download/round-trip/signed-url/delete/copy/version-list/not-found). Skip if no real bucket configured.
- Keep `signed_url_cache.test.ts` green.
- **Gate:** `cd front && npx tsgo --noEmit` must be clean across front, front-api, connectors. Manual smoke: `STORAGE_BACKEND=s3` upload + download round-trip against a real test S3 bucket; `STORAGE_BACKEND=gcs` (default) unchanged.

### A9. Doc fix (audit corrections) — `Production Grade/2026-08-04_V1-aws-migration-plan.md`

Apply the audit's corrections in place so there's one canonical doc:
1. **Delete WS-1 step 2** (connectors migrate.js patch) — `connectors/esbuild.config.ts:28-29` already builds `dist/migrate.js`.
2. Fix the "37 consumers" figure → "~26–32" with a note.
3. Correct `types.ts:127-128` → `:126-127` (GCP egress IPs).
4. Add the gotchas the audit discovered that the plan missed (see Phase C/D/E below) as new "VERIFIED GOTCHA" notes.

---

## Phase B — AWS Foundation + Images (WS-0, WS-1) · ~1 week

### B1. WS-0 Foundation (Terraform bootstrap + Bedrock validation)
- New repo `uday-aws-infra`. Terraform: S3 tfstate + DynamoDB lock; VPC (3 AZ pub/private, NAT, VPC endpoints for S3/ECR/STS/SecretsManager/Logs); KMS key; CloudTrail; root MFA/account password policy.
- **Same-day deliverable / premise gate:** `aws bedrock list-foundation-models --region ap-southeast-2` + `list-inference-profiles`. Diff against all 15 `litellm/config.yaml` aliases. **Known-wrong:** the 3 DeepSeek aliases (`deepseek-chat/v3p2/v4-pro`) all route to `us.deepseek.r1-v1:0` (R1, a different model) per `litellm/config.yaml:82-98` — either drop them or keep them on native host. Rewrite `config.yaml` with verified profile ids, then smoke-test 1 Claude + 1 Mistral + 1 DeepSeek via `RUN_LLM_TEST=true`.

### B2. WS-1 Images → ECR
- ECR repos: `uday/front-api`, `uday/front-workers`, `uday/core`, `uday/connectors`, `uday/oauth`, `uday/egress-proxy`, `uday/litellm`. Lifecycle policy (keep last N).
- GHA OIDC → no long-lived keys. New `.github/workflows/build-aws.yml` mirroring `.github/actions/build-image/action.yml` but: `aws-actions/configure-aws-credentials` + ECR login instead of WIF/gcloud. **Replicate the front dual-target pattern** (`action.yml:187-240` builds workers + front-api from one Dockerfile with two tags).
- **Real gap fix (audit-confirmed):** add `init_db` to `dockerfiles/core.Dockerfile:14` `cargo build --release --bin core-api --bin sqlite-worker --bin check_table --bin init_db`.
- **Skip** the connectors-migrate patch (audit proved it's unnecessary).
- **Migration-task images need `psql` on PATH** — the runner shells out to `psql -f` (`scripts/db/migration-runner.ts:82-108`). Either bake `postgresql-client` into the front/connectors images or use a dedicated migration image.

---

## Phase C — Managed Stateful Infra (WS-2) · ~4 days · blast radius HIGH

- **RDS:** `terraform import` the live instance (`reminder-agent-prod.c5sc0awek0ei...`), reconcile config, add Multi-AZ + read replica + PITR. `*_READ_REPLICA_URI` currently = primary (`.env:206-209`) — wire a real replica.
- **ElastastiCache Redis** (Multi-AZ) → `REDIS_URI`/`REDIS_CACHE_URI`.
- **OpenSearch Service** — **UNVERIFIED:** the exact ES version/features the app uses. Confirm before creating the domain (`aws opensearch describe-domain` parity check).
- **Qdrant on EC2** (primary + secondary, EBS, `aws_backup_plan`) — no managed offering. Ports 6333/6334.
- **Temporal self-hosted on ECS** + its own RDS DB + OpenSearch. Image `temporalio/auto-setup` (`temporal/docker-compose.yml:49`). **CRITICAL GOTCHA the original plan missed:** `front/lib/temporal.ts:79` and `connectors/src/lib/temporal.ts:74` hardcode `${TEMPORAL_NAMESPACE}.tmprl.cloud:7233` for production. Self-hosting requires a code change — add a `TEMPORAL_ADDRESS` env override so the address isn't derived from the namespace suffix. Also re-run the 3 search-attribute registrations post-boot: `temporal operator search-attribute create --name connectorId --type Int --name conversationId --type Text --name workspaceId --type Text`.
- **9 S3 buckets** (`data-sources`, `upsert-queue`, `webhook-requests`, `llm-traces`, `poke-user-config`, `tables`, `private-uploads`, `public-uploads`, `egress-policy`) with versioning, SSE-KMS, public-access-block, TLS-only bucket policy.

---

## Phase D — Stateless Services on ECS (WS-4) · ~4 days · chat goes live

- ALB (public, ACM cert) + target groups + 443 TLS listener. WAF in WS-6.
- ECS Fargate cluster, 6 task definitions (front-api, front-workers, core-api, oauth, connectors, litellm) in private subnets.
- **Health probes (audit-corrected):** front-api uses `/api/healthz/ready` + `/startup` (real checks). The others have only a trivial `GET /` returning 200 — usable as **liveness**, but add substantive readiness checks if you want honest ECS gating (core-api `core/bin/core_api.rs:329`, oauth `core/src/oauth/app.rs:652`, connectors `connectors/src/api_server.ts:56`, egress-proxy `egress-proxy/src/health.rs:38`).
- Secrets Manager → task `secrets` (`valueFrom`). ~100 distinct env keys total; ~5 secrets × ~20 keys, or shared. Many current `.env` keys are build-args, not runtime.
- **Migration pre-deploy gate:** ECS run-task before each deploy: front/connectors `node dist/migrate.js --command pre-deploy --execute` (post-deploy runs after). **`init_db` GOTCHA:** `core/bin/init_db.rs:12` silently no-ops if `CORE_DATABASE_URI` is missing — assert non-empty in the task def or it'll look like success.
- Cloud Map for inter-service DNS (core-api/oauth/connectors by name). LiteLLM as an ECS service → Bedrock; `LITELLM_BASE_URL` → its private DNS; `PREFERRED_LLM_HOST=litellm`.
- **Region config GOTCHA:** `front/lib/api/regions/config.ts:5-8,29-31` hardcodes `europe-west1`/`us-central1` and `isMainRegion()` keys on `us-central1`. For single-region ap-southeast-2, introduce the region alias + timezone, update `RegionType` union (`front/types/region.ts`), and `.github/configs/` region dirs. Decision: run single-region (no `REGION` split) for v1 — simplest.

**At this point clients can use chat, agents, connectors, tables — no sandbox yet.**

---

## Phase E — Sandbox Subsystem (WS-5) · ~3 weeks · riskiest, security review required

Goal: E2B runtime unchanged; storage axis → S3. Decision point: **Mountpoint-for-S3 vs goofys** (recommend Mountpoint — AWS-supported, IAM/STS-native). **UNVERIFIED premise:** whether Mountpoint survives E2B's `betaPause` snapshot restore — verify before committing.

- **E1 Credential model:** new `front/lib/api/sandbox/s3/token.ts` — AWS STS with inline session policy enforcing `s3:prefix` scope per mount (analog of CAB). Replaces `front/lib/api/sandbox/gcs/token.ts:71,177` + custom role `sandbox_storage_mount`. One role session per mount (blast-radius isolation).
- **E2 `S3SandboxMountAdapter`** implementing `SandboxMountAdapter` (`front/lib/api/file_system/sandbox/sandbox_mount_adapter.ts:11`, verified real interface, 2 methods `setup`/`refreshCredential`). New `SandboxCapability = "s3fuse"` (or repurpose `"gcsfuse"`); register on prod image (`image/registry.ts:803`).
- **E3 In-sandbox broker:** gcsfuse used `--token-url http://127.0.0.1:987`. Mountpoint consumes creds via `credential_process` — rewrite the 3 broker scripts (`image/token/uday-gcs-*` → `uday-s3-*`), keep the nftables UID-1003 firewall concept (new port/protocol).
- **E4 Bedrock image rebuild** (separate repo): `gcsfuse` apt → Mountpoint; bake `uday-s3-*` scripts; push to ECR; update `e2b_template.ts:34,46` from `fromGCPRegistry` → E2B ECR factory. New template version.
- **E5 Pod-state durability (deepest coupling):** litestream currently writes to a gcsfuse-mounted `file://` path. Switch litestream to **native S3 replica** (`litestream.yml` config change). Update `db.ts` restore to read via S3 SDK/`aws s3 cp`. `deletePodStatePrefix` (`db.ts:708`) → S3 `DeleteObjects` by prefix. Test cold-start restore exhaustively.
- **E6 Egress-proxy policy store:** `egress-proxy/src/gcs.rs` → `s3.rs` (`aws-sdk-s3`); `gcp_auth` crate → AWS default creds chain. Hardcoded GCP IPs `104.199.4.80`/`104.154.146.142` at `front/lib/api/sandbox/image/types.ts:126-127` → AWS-hosted egress + new IPs; update `PROXY_ONLY_NETWORK_POLICY` allowlist + `regions/config.ts`. Keep TLS/jwt/handshake modules (cloud-agnostic).

---

## Phase F — Hardening + Cutover (WS-6, WS-7) · ~1.5 weeks

- **WS-6:** WAF (OWASP + rate rules) on ALB; GuardDuty + Security Hub; CloudTrail (from B1); CodeDeploy blue/green (auto-rollback on alarm); Datadog APG for all services (`dd-trace` already in images — verified); backups (RDS 30d PITR, Qdrant EBS snapshots, S3 versioning + CRR); cost alarms + tagging policy.
- **WS-7 cutover:** Route53 DNS → ALB. Smoke tests: WorkOS auth, conversation create, model list (`[MODELS_DEBUG]` count > 0), streaming Claude via Bedrock, a connector (Google Drive), sandbox code-exec. k6 load test. **48h soak with GCP stack warm** for rollback. Lower DNS TTL pre-cutover, raise post.

---

## GO/NO-GO gate (already in the doc §8 — unchanged): TLS everywhere, secrets in Secrets Manager not plaintext, IAM least-priv per task role + scoped sandbox STS role, WAF, GuardDuty, RDS Multi-AZ+PITR, S3 versioning+CRR, health checks on every service, CloudWatch alarms, tested rollback per service, `STORAGE_BACKEND=s3` verified end-to-end, sandbox cold-start/wake/refreshCredential/pod-state-restore verified, Bedrock serving every dropdown model (no orphaned aliases 404-ing), `tsgo --noEmit` + `cargo check` clean, migrations automated as pre-deploy gate, 48h soak clean.

---

## Sequencing & critical path

```
WS-3 (storage, dual-cloud-safe) ──┐
                                  ├─► WS-4 (ECS) ──► WS-7 (cutover)
WS-0 ► WS-1 ► WS-2 (stateful) ────┘                    ▲
                                                       │
WS-5 (sandbox→S3, depends on WS-3) ───────────────────┤
WS-6 (hardening, parallel) ───────────────────────────┘
```
**Critical path:** WS-3 → WS-5 → WS-7 (sandbox is the long pole). Parallel: WS-0/1/2, WS-6.

## What I will do first (upon approval)
Start Phase A (WS-3). I'll work in this order: A1 (interface) → A2 (GCS rename/alias) → A6 (config) → A5 (errors) → A4 (S3 backend) → A3 (factories) → A7 (4 bypass sites) → A8 (tests + `tsgo` gate) → A9 (doc fixes). Each step is a reviewable diff; GCS path stays green throughout because `STORAGE_BACKEND` defaults to `gcs`. I'll add the `@aws-sdk` deps to `front/package.json` and run `npx tsgo --noEmit` after each touched workspace.

**Out of scope for this implementation pass (separate plans/PRs):** the deep neutral-StorageFile refactor (deferred), the AWS Terraform itself (B–F — operator provisions AWS, I write IaC on request), the `TEMPORAL_ADDRESS` code change (Phase D), and the region-config change (Phase D). I'll flag each when we reach it.
