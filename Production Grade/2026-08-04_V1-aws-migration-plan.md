# AWS Production Migration Plan — Uday Platform

> **Target:** Migrate the Uday platform (github.com/prossima-ai/Beta-App-ProssimaAI) from GCP → AWS (ap-southeast-2, single region) so any paying client can use it with **all** features, including the sandbox code-execution subsystem.
>
> **Status of this document:** Built from a codebase investigation of the local checkout. Findings are cited to `file:line` where verified. Items labelled **UNVERIFIED** must be re-confirmed against live code/AWS before execution (see the grilling appendix).
>
> **Honest timeline:** 6–10 weeks for one experienced platform engineer; faster with a team. This is **not** a "deploy today" task. The one same-day deliverable is WS-0 step 4 (validate Bedrock works through LiteLLM locally).

---

## Table of Contents

1. [Executive Summary & Tractability](#1-executive-summary--tractability)
2. [Architecture Target](#2-architecture-target)
3. [Verified Facts (ground truth)](#3-verified-facts-ground-truth)
4. [The Two Hard Code Areas](#4-the-two-hard-code-areas)
5. [Workstreams](#5-workstreams)
   - [WS-0: Foundation](#ws-0-foundation--week-1--4-days)
   - [WS-1: Container Images → ECR](#ws-1-container-images--ecr--week-1--2-days)
   - [WS-2: Managed Stateful Infrastructure](#ws-2-managed-stateful-infrastructure--week-2--4-days)
   - [WS-3: Storage Abstraction Rewrite — GCS → S3](#ws-3-storage-abstraction-rewrite--gcs--s3--week-23--5-days--highest-touch-code-change)
   - [WS-4: Stateless Services on ECS](#ws-4-stateless-services-on-ecs--week-3--4-days)
   - [WS-5: Sandbox Subsystem Port to S3](#ws-5-sandbox-subsystem-port-to-s3--week-46--3-weeks--riskiest)
   - [WS-6: Observability, Security, CI/CD](#ws-6-observability-security-cicd--week-7--parallel)
   - [WS-7: Cutover & Verification](#ws-7-cutover--verification--week-78)
6. [Open Decision Points](#6-open-decision-points)
7. [Sequencing Dependency Graph](#7-sequencing-dependency-graph)
8. [GO / NO-GO Production Readiness Checklist](#8-go--no-go-production-readiness-checklist)
9. [Appendix A: ChatGPT Grilling-Session Prompt](#appendix-a-chatgpt-grilling-session-prompt)
10. [Appendix B: GCP-Coupling Touchpoint Inventory](#appendix-b-gcp-coupling-touchpoint-inventory)

---

## 1. Executive Summary & Tractability

The Uday platform is a multi-service Node + Rust monorepo **designed to run on Google Cloud (GKE)**. The entire production deploy machinery (k8s manifests, helm, terraform) lives in a **separate private `uday-infra` repo** not present in this checkout — so the AWS infrastructure layer must be authored **from scratch as Terraform**.

This migration is tractable rather than heroic because:

- ✅ **Production Dockerfiles already exist** for every service at `/dockerfiles/*.Dockerfile` and contain **zero GCP coupling** inside them (plain Node/Rust/Debian bases + `dd-trace`). They are reusable for ECR with near-zero change.
- ✅ The **provider/storage abstractions already exist** in code:
  - `SandboxProvider` (runtime axis, E2B) — cloud-agnostic, **does not change**.
  - `SandboxMountAdapter` (storage axis) — pluggable; only one impl today (GCS).
  - `FileSystemBackend` (file-system axis) — pluggable; only one impl today (GCS).
- ✅ Only **4 GCP infrastructure dependencies** exist beyond GCS: Storage Transfer Service (one relocation workflow), STS+CAB (sandbox tokens), Artifact Registry (build target), and Workload Identity (CI auth).

The hard parts are concentrated in two areas:

1. The **`file_storage` object layer** — concrete GCS with no interface today, 37 non-test consumers, 4 sites bypassing any abstraction.
2. The **sandbox mount/litestream subsystem** — gcsfuse baked into the VM image, STS+CAB security model, litestream durability that reads/writes *through* a FUSE mount.

---

## 2. Architecture Target

```
ap-southeast-2 (Sydney) — single region
├── VPC (3 AZ public/private subnets, NAT, VPC endpoints for S3/ECR/STS/SecretsManager)
├── ECS Fargate — stateless services
│   ├── front-api        (Node, ALB :443)
│   ├── front-workers    (Node, Temporal workers)
│   ├── connectors       (Node)
│   ├── core-api         (Rust)
│   ├── oauth            (Rust)
│   ├── egress-proxy     (Rust)
│   └── litellm          (proxy → Bedrock cross-region inference)
├── Managed stateful infra
│   ├── RDS Postgres     (already live here; + replica, Multi-AZ, PITR)
│   ├── ElastiCache Redis (Multi-AZ)
│   ├── OpenSearch Service (managed ES replacement)
│   └── Qdrant on EC2   (primary + secondary; EBS; snapshots — no managed offering)
├── Temporal (self-hosted on ECS, own postgres + opensearch)
├── S3 (9 buckets replacing GCS)
├── Cloudflare Workers (SPA — unchanged, separate deploy path)
└── Secrets Manager, KMS, ACM (TLS), CloudWatch + Datadog, WAF, GuardDuty
```

**Why ECS Fargate over EKS:** the existing GKE manifests are in `uday-infra` (inaccessible); EKS would require re-deriving all of them. ECS task definitions map ~1:1 to existing Dockerfiles with less IaC surface. (See [decision points](#6-open-decision-points) — EKS is defensible if you want k8s skill transfer.)

---

## 3. Verified Facts (ground truth)

> Each must be re-confirmed against live code during execution. Cite `file:line`.

| # | Fact | Citation |
|---|------|----------|
| 1 | Production Dockerfiles exist for all services, GCP-agnostic inside | `/dockerfiles/{front,core,connectors,oauth,prodbox,egress-proxy,...}.Dockerfile` |
| 2 | front.Dockerfile builds 2 targets: front-api (`dist/server.js`), front-workers (`dist/start_worker.js`); both `node --require dd-trace/init` | `dockerfiles/front.Dockerfile:165,232,295` |
| 3 | core.Dockerfile builds `core-api sqlite-worker check_table` via `cargo build --release`; does **not** build `init_db` (migration gap) | `dockerfiles/core.Dockerfile:14` |
| 4 | oauth.Dockerfile builds `oauth` | `dockerfiles/oauth.Dockerfile:14` |
| 5 | connectors.Dockerfile does **not** compile a `dist/migrate.js` entrypoint (front does) — migration gap | `dockerfiles/connectors.Dockerfile` |
| 6 | Build system: Depot + GitHub Actions; CI pushes to GCP Artifact Registry (us-central1/europe-west1) | `.github/workflows/build-canary-image.yml`, `.github/actions/build-image/action.yml` |
| 7 | Deploy dispatches to **separate private `uday-infra` repo** via `createDispatchEvent` (k8s/helm/terraform live there) | `.github/workflows/deploy.yml:294` |
| 8 | This repo contains **zero** Terraform/CDK/Pulumi — all AWS IaC authored from scratch | (confirmed: no `.tf`, `cdk.json`, `Pulumi.yaml`) |
| 9 | SPA (`front-spa/`) deploys to **Cloudflare Workers** (separate workflow), not GKE | `.github/workflows/deploy-spa*.yml` |
| 10 | Stateful deps: postgres, redis, elasticsearch, qdrant (primary+secondary, 6333/6334), temporal (own postgres+ES) | `tools/process-compose.yaml` |
| 11 | RDS Postgres already live in ap-southeast-2 with `sslmode=require` | `.env` `*_DATABASE_URI`, env-check report |
| 12 | LiteLLM integration wired: 15 endpoints registered, `PREFERRED_LLM_HOST=litellm` set, `LITELLM_*` env placeholders | `.env`, `front/lib/model_constructors/stream/index.ts` |
| 13 | BigQuery + Resource Manager + googleapis (Drive/Sheets/Calendar/Slides) are **customer-facing connectors**, not infra — OUT OF SCOPE | `connectors/src/connectors/bigquery/`, `front/lib/api/...` |

---

## 4. The Two Hard Code Areas

### Area A — Storage layer (GCS → S3)

**`front/lib/file_storage/index.ts`** is concrete `@google-cloud/storage` with **no interface**. The `FileStorage` class wraps `Bucket`/`File`/`Storage` directly.

- **Imports:** `index.ts:15-16` — `Bucket`, `File`, `SaveOptions`, `RETRYABLE_ERR_FN_DEFAULT`, `Storage` from `@google-cloud/storage`.
- **Public surface (the contract 37 non-test modules depend on):** `uploadFileToBucket`, `uploadBufferToBucket`, `uploadRawContentToBucket`, `fetchFileContent`, `fetchFileBuffer`, `getSignedUrl`, `file`, `getFiles`, `getAllFilesByPrefix`, `getSortedFileVersions`, `delete`, `copyFile`, `deleteByPrefix`, + 8 bucket factories (`getPrivateUploadBucket`, `getPublicUploadBucket`, `getUpsertQueueBucket`, `getUdayDataSourcesBucket`, `getWebhookRequestsBucket`, `getLLMTracesBucket`, `getPokeUserConfigBucket`, `getBucketInstance`).
- **GCS-specific semantics baked in:** object "generations" (`getSortedFileVersions`, `copyFile({sourceGeneration})` `index.ts:361-469`), `ifGenerationMatch` preconditions (`index.ts:210`), resumable-upload thresholds (`GCS_RESUMABLE_UPLOAD_*` `index.ts:40-41`).
- **Config getters (9):** `front/lib/file_storage/config.ts` — all GCS-named (`getGcsPublicUploadBucket`, etc.). No backend selector.
- **Error model:** `front/lib/file_storage/types.ts` — `GCSAPIError`, `isGCSNotFoundError` (404), `isGCSPreconditionFailedError` (412). No provider-neutral type.

**4 sites import the GCS SDK directly, bypassing any abstraction:**
1. `front/lib/api/actions/servers/files/tools/utils.ts:33`
2. `front/lib/resources/file_resource.ts:101`
3. `front/temporal/upsert_queue/activities.ts:14`
4. `front/temporal/upsert_tables/activities.ts:10`

**There IS a swappable interface — but only covers conversation/pod files:**
- `FileSystemBackend` at `front/lib/api/file_system/backends/file_system_backend.ts:26` (list/read/stat/exists/write/mkdir/delete/copy/getDownloadUrl/createSandboxAdapter → `Result<T, UdayFileSystemError>`).
- Sole impl: `GCSFileSystemBackend` (`gcs_file_system_backend.ts:83`).
- `UdayFileSystem` (`uday_file_system.ts:242,285,385`) hard-news `GCSFileSystemBackend` in 3 factory methods.

**GCP infra services beyond storage:** Storage Transfer Service (`front/temporal/relocation/lib/file_storage/transfer.ts` — rare admin workflow); STS+CAB (sandbox tokens, see Area B).

### Area B — Sandbox code-exec subsystem (gcsfuse → S3)

The runtime is **E2B** (hosted Firecracker microVMs). E2B is cloud-agnostic from Uday's side and **does not change**. The gcsfuse layer sits **on top of** E2B.

**Pluggable seams:**
- `SandboxProvider` (`front/lib/api/sandbox/provider.ts:115`) — runtime axis. **Don't touch.** Sole impl: `E2BSandboxProvider` (`providers/e2b.ts:157`).
- `SandboxMountAdapter` (`front/lib/api/file_system/sandbox/sandbox_mount_adapter.ts:11`) — storage axis. **2 methods:** `setup(auth,sandbox,image)`, `refreshCredential(...)`. Sole impl: `GCSSandboxMountAdapter` (`gcs_sandbox_mount_adapter.ts:113`).
- `FileSystemBackend.createSandboxAdapter` produces the adapter (`gcs_file_system_backend.ts:608-635`).

**How the GCS adapter works:**
- Shells out to `/usr/bin/gcsfuse` (`gcs_sandbox_mount_adapter.ts:436`) with `--token-url http://127.0.0.1:987/token/mount-N`, `--reuse-token-from-url=false`, `--only-dir`, `--implicit-dirs`.
- **Two mount profiles:** `"workload"` (allow_other, mode 666/777) and `"pod_state_replica"` (`runuser -u uday-state`, mode 600/700, ttl 0 for litestream). Hard cap 4 concurrent mounts.

**Token broker (STS + Credential Access Boundaries):**
- `front/lib/api/sandbox/gcs/token.ts:71` `exchangeToken` — POST `sts.googleapis.com/v1/token`, `grant_type=token-exchange`.
- `:177` `buildAccessBoundaryRules` — per-prefix `storage.objectViewer`/`objectUser` + `objectListPrefix` conditions. Custom GCP role `sandbox_storage_mount` (created in `uday-infra`). CAB caps at 10 rules → 4-mount limit. **One credential per mount** (blast-radius isolation).

**In-sandbox broker + firewall:**
- HTTP server on `127.0.0.1:987`; nftables drops UID 1003 (`agent-proxied`) from reaching it.
- Three in-image scripts copied to `/usr/local/bin` (source `front/lib/api/sandbox/image/token/`): `uday-gcs-token-server.py`, `uday-gcs-write-token.sh`, `uday-gcs-token-firewall.sh`.
- Firewall re-installed on every `refreshCredential` (`gcs_sandbox_mount_adapter.ts:547`) because egress teardown wipes it.

**Capability system:** `SandboxCapability = "gcsfuse"` ONLY (`front/lib/api/sandbox/image/types.ts:159`). `hasCapability` gates both adapter methods. Production image sets it (`image/registry.ts:803`).

**Pod-state durability (DEEPEST coupling):**
- SQLite DBs replicated by litestream daemon (user `uday-state`) to a gcsfuse-mounted GCS prefix at a `file://` path; cold-start restore reads through the FUSE mount.
- `deletePodStatePrefix` (`db.ts:708`) deletes via GCS directly.
- litestream config: `front/lib/api/sandbox/image/litestream/litestream.yml`.

**Egress:**
- In-sandbox MITM (`dsbx` binary, nftables redirects uid-1003) forwards to regional external egress proxy. Hostnames `eu/uday.prossimatech.com` with **hardcoded GCP IPs** (`104.199.4.80`, `104.154.146.142`) in `types.ts:127-128`. Auth: HS256 JWT with `EGRESS_PROXY_JWT_SECRET` (`egress.ts:115`).
- External `egress-proxy` (Rust) reads allow/deny **policies from GCS** (`egress-proxy/src/gcs.rs`), authed via `gcp_auth` crate. Bucket from `EGRESS_PROXY_POLICY_BUCKET`. TLS/jwt/handshake modules are cloud-agnostic.

**Sandbox base image:** `uday-sbx-bedrock:1.10.0` lives in a **separate repo**, pulled from GCP Artifact Registry via `e2b_template.ts:34` `createGCPRegistryFactory` / `E2BTemplate().fromGCPRegistry`. Env `SBX_GCP_ARTIFACT_REGISTRY` / `SBX_GCP_ARTIFACT_SERVICE_ACCOUNT` (`config.ts:638-647`).

---

## 5. Workstreams

> For each: **Goal · DoD · Code changes · Terraform · Commands · Verification · Rollback · Blast radius · Estimate.**

---

### WS-0: Foundation  (Week 1 · ~4 days)

**Goal:** AWS account skeleton + local validation that Bedrock actually works.
**Definition of Done:** Terraform state backend exists; VPC + KMS + root security applied; Bedrock proven end-to-end through LiteLLM with real AWS keys.

#### Code changes
None to the app. One config rewrite:
- Rewrite `litellm/config.yaml` from live `aws bedrock list-foundation-models --region ap-southeast-2` + `list-inference-profiles` output. Replace guesswork `model:` ids (currently `bedrock/anthropic.claude-...-v1:0`) with **verified** cross-region `apac-*` inference profile ids for models not native to ap-southeast-2.

#### Terraform (new repo `uday-aws-infra`)
| Resource | Purpose | Replaces |
|---|---|---|
| `aws_s3_bucket` (tfstate) + `aws_dynamodb_table` (lock) | Remote state + locking | n/a |
| `aws_iam_account_password_policy`, root MFA, `aws_cloudtrail` | Account security baseline | n/a |
| `module "vpc"` (public/private × 3 AZ, IGW, NAT) | Network | GCP VPC |
| `aws_vpc_endpoint` × {S3, ecr.api, ecr.dkr, sts, secretsmanager, logs} | Private AWS API access, no NAT egress cost | n/a |
| `aws_kms_key` (envelope) | Encrypt secrets + buckets | GCP KMS |

#### Commands
```bash
# 1. Bedrock validation (the one same-day deliverable) — runs locally
aws sts get-caller-identity                                       # confirm creds
aws bedrock list-foundation-models --region ap-southeast-2        # native models
aws bedrock list-inference-profiles --region ap-southeast-2       # cross-region profiles
# → edit litellm/config.yaml with verified ids
# → set AWS_* + LITELLM_MASTER_KEY + UDAY_MANAGED_LITELLM_API_KEY in .env
process-compose process restart infra-litellm front-api
# smoke test via the shared test harness (RUN_LLM_TEST=true) — 1 Claude, 1 Mistral, 1 DeepSeek

# 2. Terraform — runs from uday-aws-infra repo
terraform init && terraform plan && terraform apply
```

#### Verification
- `aws sts get-caller-identity` returns your account.
- Bedrock model list non-empty; at least one Claude model present.
- LiteLLM smoke test streams a response (not a 404/ValidationException).
- `terraform plan` after apply shows no changes.

#### Rollback
- `terraform destroy` for infra. LiteLLM config: revert `config.yaml`.

#### Blast radius if wrong
- WS-0 infra: low — foundational, nothing depends on it yet.
- **Bedrock availability:** if required models aren't in ap-southeast-2 even via cross-region inference → entire premise changes (region decision revisited). This is why WS-0 validates it first. **✅ Validated 2026-08-11 — B2 gate PASS; region holds.** Claude (8/8) + DeepSeek V3/V3.2 serve in-region; 5 models (Mistral subset + `deepseek-v4-pro`) have no in-region Bedrock equivalent and stay on native host. See [ADR-002](ADR-002-aws-region-ap-southeast-2.md).

**Estimate: ~4 days.**

---

### WS-1: Container Images → ECR  (Week 1 · ~2 days)

**Goal:** every service buildable as an AWS artifact.
**DoD:** 7 images in ECR, each boots clean with `docker run` + AWS env.

#### Code changes
1. **New GHA workflow** `.github/workflows/build-aws.yml`: Depot build (reuse existing) → push to **ECR** instead of GCP Artifact Registry. Per-repo: `uday/front-api`, `uday/front-workers`, `uday/core`, `uday/connectors`, `uday/oauth`, `uday/egress-proxy`, `uday/litellm`.
2. **Patch `dockerfiles/connectors.Dockerfile`** to compile a `dist/migrate.js` entrypoint (front has it, connectors doesn't — migration gap per verified fact #5).
3. **Build `init_db` into core image** (currently absent per fact #3): add `init_db` to the `cargo build --release --bin` list in `dockerfiles/core.Dockerfile:14`.

#### Terraform
| Resource | Purpose |
|---|---|
| `aws_ecrpublic_repository` / `aws_ecr_repository` × 7 | Image registry (`IMMUTABLE_WITH_EXCLUSION` — only `latest` overwritable) |
| `aws_iam_openid_connect_provider` (GitHub) + `aws_iam_role` per workflow | OIDC for GHA — no long-lived keys |
| `aws_ecr_lifecycle_policy` | Retention (keep last N, expire untagged) |
| `aws_ecr_registry_scanning_configuration` | Account-wide ENHANCED scan-on-push |

#### Commands
```bash
aws ecr create-repository --repository-name uday/front-api --region ap-southeast-2
# GHA builds on push; or locally:
aws ecr get-login-password | docker login --username AWS --password-stdin <acct>.dkr.ecr.ap-southeast-2.amazonaws.com
docker build -f dockerfiles/core.Dockerfile -t uday/core:aws .
docker tag uday/core:aws <acct>.dkr.ecr.ap-southeast-2.amazonaws.com/uday/core:aws
docker push <acct>.dkr.ecr.ap-southeast-2.amazonaws.com/uday/core:aws
# verify boot:
docker run --rm <image> --help   # or the healthz check
```

#### Verification
- `aws ecr describe-images` lists the image for each repo.
- `docker run` of each image reaches its healthz/ready state.

#### Rollback
- Revert workflow; keep GCP builds running in parallel during migration.

#### Blast radius
- Low — build-only; no traffic until WS-4.

**Estimate: ~2 days.**

---

### WS-2: Managed Stateful Infrastructure  (Week 2 · ~4 days)

**Goal:** every stateful dependency runs as a managed AWS service.
**DoD:** all stateful infra addressable via `*.amazonaws.com`, Terraform-managed.

#### Code changes
None to app logic — only env var values (`.env` → Secrets Manager in WS-4).

#### Terraform
| Resource | Purpose | Replaces |
|---|---|---|
| `aws_db_instance` (import existing RDS) + `aws_db_instance` (read replica) | Primary + replica, Multi-AZ, PITR | already RDS (adopt) |
| `aws_elasticache_replication_group` (Redis, Multi-AZ) | Cache + queues | `uday-redis-1` docker |
| `aws_opensearch_domain` | Managed ES | `dev-elasticsearch` docker |
| `aws_instance` × 2 (Qdrant primary+secondary) + EBS + `aws_backup_plan` | Vectors (no managed offering) | `uday-qdrant_*` docker |
| ECS deployment of Temporal + its own `aws_db_instance` + opensearch | Workflow engine | `temporal/` docker-compose |
| `aws_s3_bucket` × 9 (versioning, SSE-KMS, public-access-block, TLS-only policy) | Object storage | 9 GCS buckets |
| `aws_secretsmanager_secret` × N | Secret storage | plaintext `.env` |

**9 S3 buckets:** `data-sources`, `upsert-queue`, `webhook-requests`, `llm-traces`, `poke-user-config`, `tables`, `private-uploads`, `public-uploads`, `egress-policy`.

#### Commands
```bash
# Adopt existing RDS into Terraform state
terraform import aws_db_instance.primary <db-instance-id>
terraform plan   # drift; reconcile config to match, then apply

# Verify ES version parity
aws opensearch describe-domain --domain-name <name> | jq .DomainStatus.EngineVersion
# → MUST match the ES version the app expects (check front/ usage)

# Qdrant snapshot
aws ec2 create-snapshot --volume-id <vol> ...
```

#### Verification
- `terraform plan` clean post-import.
- App connects to each: temporarily point `.env` at AWS endpoints, boot each service, confirm healthy.
- `SHOW ssl` on RDS returns `on`.

#### Rollback
- Stateful infra is the hardest to roll back. Keep docker infra running in parallel until WS-7 cutover; only then decommission docker.

#### Blast radius
- **HIGH.** Stateful migration is where data loss risk lives. RDS adoption: use `terraform import` carefully — never `destroy`. ES version mismatch can break indexing silently. **UNVERIFIED:** exact ES version/features the app uses — confirm before creating the OpenSearch domain.

**Estimate: ~4 days.**

---

### WS-3: Storage Abstraction Rewrite — GCS → S3  (Week 2–3 · ~5 days · ⚠️ highest-touch code change)

**Goal:** object storage is S3-backed behind a swappable interface.
**DoD:** `STORAGE_BACKEND=s3` works for uploads, data sources, traces, webhook requests, tables, upsert queue, conversation files — all 37 consumers unchanged.

#### Code changes

**1. Introduce a `StorageBackend` interface** in `front/lib/file_storage/` mirroring the current `FileStorage` public surface. Re-implement current class as `GCSStorageBackend` behind it (no behavior change on GCP — keeps GCP working, makes change reviewable).

New file: `front/lib/file_storage/backend.ts`
```ts
export interface StorageBackend {
  // mirrors FileStorage public methods
  uploadFileToBucket(...): Promise<...>;
  getSignedUrl(...): Promise<string>;
  getFiles(...): Promise<StorageFile[]>;
  getAllFilesByPrefix(...): Promise<...>;
  getSortedFileVersions(...): Promise<...>;
  delete(...): Promise<...>;
  copyFile(...): Promise<...>;
  deleteByPrefix(...): Promise<...>;
  // ... etc, matching current FileStorage
}
```

**2. Write `S3StorageBackend`** — new file `front/lib/file_storage/s3.ts`, deps `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`. Method mapping:
| GCS method | S3 equivalent |
|---|---|
| `getSignedUrl` | `getSignedUrl` (`@aws-sdk/s3-request-presigner`) |
| `getFiles` / `getAllFilesByPrefix` | `ListObjectsV2Command` (paginated) |
| `getSortedFileVersions` (generations) | S3 object versioning (`ListObjectVersionsCommand`) |
| `ifGenerationMatch` precondition (`index.ts:210`) | `IfMatch` ETag precondition on `PutObject` |
| resumable upload (`index.ts:40-41`) | S3 multipart upload (`CreateMultipartUpload`) |

**3. Re-point the 4 SDK-leakage sites** through the interface:
- `front/lib/api/actions/servers/files/tools/utils.ts:33`
- `front/lib/resources/file_resource.ts:101`
- `front/temporal/upsert_queue/activities.ts:14`
- `front/temporal/upsert_tables/activities.ts:10`

**4. Config layer:** add `STORAGE_BACKEND=gcs|s3` selector. Rename `getGcs*Bucket` getters to provider-neutral names in `front/lib/file_storage/config.ts` (keep GCS names as aliases for backward-compat).

**5. Provider-neutral error model** in `front/lib/file_storage/types.ts`:
```ts
export class StorageAPIError extends Error { /* code: 'NOT_FOUND' | 'PRECONDITION_FAILED' | ... */ }
export const isStorageNotFound = (e): boolean;
export const isStoragePreconditionFailed = (e): boolean;
```
GCS + S3 backends each map their errors to it.

**6. Port `GCSFileSystemBackend` → `S3FileSystemBackend`** in `front/lib/api/file_system/backends/`; wire selection off the same `STORAGE_BACKEND` env. Update `UdayFileSystem` factory methods (`uday_file_system.ts:242,285,385`) to pick backend by env.

**7. Storage Transfer Service** (`front/temporal/relocation/lib/file_storage/transfer.ts`) — replace with S3 batch replication or AWS DataSync. **Recommend DEFER** (rare admin workflow); flag as decision.

#### Terraform
- 9 × `aws_s3_bucket` (per WS-2) + `aws_s3_bucket_versioning` + `aws_s3_bucket_public_access_block` + bucket policy enforcing `aws:SecureTransport` (TLS-only).
- `aws_iam_policy` granting the front ECS task role S3 access scoped to the 9 buckets.

#### Commands
```bash
cd front && npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
npx tsgo --noEmit   # typecheck across front, front-api, connectors
STORAGE_BACKEND=s3 npm run dev   # local test against a real S3 bucket
```

#### Verification
- `npx tsgo --noEmit` clean.
- Upload + download + signed-URL round-trip against a test S3 bucket.
- Create a conversation with a file attachment end-to-end; verify it lands in `private-uploads` S3 bucket.

#### Rollback
- Flip `STORAGE_BACKEND=gcs`. Because the interface keeps GCS working, this is a pure env toggle.

#### Blast radius
- **MEDIUM-HIGH.** All object storage flows depend on this. Object-versioning semantics differ slightly (GCS generations vs S3 versioning) — test `copyFile({sourceGeneration})` paths carefully. The 4 leakage sites, if missed, silently keep hitting GCS SDK.

**Estimate: ~5 days.**

---

### WS-4: Stateless Services on ECS  (Week 3 · ~4 days)

**Goal:** front-api/core-api/connectors/oauth/front-workers serving traffic on AWS.
**DoD:** the app is live on AWS at an ALB DNS, end-to-end, minus sandbox code-exec (added WS-5).

#### Code changes
Minimal — primarily config. Key touchpoints:
- `LITELLM_BASE_URL` → internal ALB/private DNS of the LiteLLM ECS service.
- `PREFERRED_LLM_HOST=litellm` (already set).
- LiteLLM as an ECS service → Bedrock cross-region.
- Migration runner: ECS task (run-once) per service invoking `dist/migrate.js` (front/connectors) and `init_db` (core). Wire as a deploy pre-task (matches the helm-hook pattern the images expect — `front.Dockerfile:112-115` comment).

#### Terraform
| Resource | Purpose |
|---|---|
| `aws_lb` (ALB, public, ACM cert) + `aws_lb_target_group` × N + `aws_lb_listener` (443, TLS) | Ingress |
| `aws_ecs_cluster` + `aws_ecs_task_definition` × 6 | Fargate services |
| `aws_ecs_service` × 6 (in private subnets) | The services |
| `aws_service_discovery_*` / Cloud Map | Inter-service DNS (core-api, oauth, connectors by name) |
| `aws_cloudwatch_log_group` × N + `aws_cloudwatch_metric_alarm` × N | Logs + alerts (healthz, 5xx, DB conns, Redis evictions) |
| `aws_secretsmanager_secret_version` × N → task `secrets` (`valueFrom`) | Secret injection |

Secrets to migrate: DB URIs, WorkOS (`WORKOS_API_KEY`/`CLIENT_ID`/`COOKIE_PASSWORD`/`ISSUER_URL`/`WEBHOOK_SECRET`), Redis URIs, ES creds, LLM keys (`UDAY_MANAGED_*`, `LITELLM_MASTER_KEY`), `EGRESS_PROXY_JWT_SECRET`.

#### Commands
```bash
# Deploy (rolling)
aws ecs update-service --cluster uday --service front-api --force-new-deployment
# Migration pre-task (run before deploying the new app version)
aws ecs run-task --task-definition uday-front-migrate:1 ...
aws ecs run-task --task-definition uday-core-initdb:1 ...
```

#### Verification
- `curl https://<alb>/api/healthz` → 200.
- `[MODELS_DEBUG]` log shows `count > 0` (fixes the BYOK gating from prior investigation: switch workspace to `FREE_BYOK_TRANSITIONING` so Uday-managed keys auto-inject).
- CloudWatch alarms wired to PagerDuty/Slack.

#### Rollback
- CodeDeploy blue/green for stateless services — automatic rollback on alarm.

#### Blast radius
- MEDIUM. A bad task def takes down one service; ALB target-group health isolates it. Migration task failures must block deploy (pre-deploy gate).

**Estimate: ~4 days.**

---

### WS-5: Sandbox Subsystem Port to S3  (Week 4–6 · ~3 weeks · ⚠️ riskiest)

**Goal:** code-execution sandboxes mount S3 instead of GCS, with equivalent isolation.
**DoD:** sandbox code-exec works end-to-end: cold start, wake (`betaPause` preserves mount), `refreshCredential`, pod-state durability via litestream→S3.

The runtime (E2B) **does not change** — only the storage adapter and in-VM machinery.

#### 5a. Credential model (Week 4) — replace STS+CAB with AWS STS
- New `front/lib/api/sandbox/s3/token.ts`: mint short-lived STS sessions with an **inline session policy** enforcing `s3:prefix`-scoped access per mount target (AWS analog of Credential Access Boundaries). One role session per mount (blast-radius isolation, mirrors current design).
- `aws_iam_role` + trust policy (front-api task role assumes the scoped role).
- **Replaces:** `front/lib/api/sandbox/gcs/token.ts:71,177` + custom GCP role `sandbox_storage_mount`.

#### 5b. S3 SandboxMountAdapter (Week 4–5) — implement the 2-method interface
- New `front/lib/api/file_system/sandbox/s3_sandbox_mount_adapter.ts` implementing `SandboxMountAdapter` (`sandbox_mount_adapter.ts:11`).
- FUSE binary: **Mountpoint for S3** (AWS-supported; recommended) vs **goofys** (faster, less POSIX-correct) — decision point.
- New `createSandboxAdapter` on `S3FileSystemBackend` (from WS-3).
- New `SandboxCapability` (e.g. `"s3fuse"`) or repurpose `"gcsfuse"`; gate the new adapter on it (`image/types.ts:159`). Register on production sandbox image (`image/registry.ts:803`).

#### 5c. In-sandbox broker + firewall (Week 5)
- Current `127.0.0.1:987` HTTP broker exists because gcsfuse supports `--token-url`. Mountpoint-for-S3 consumes credentials differently (env/profile/`credential_process`), so the broker model changes — likely a `credential_process` script reading a rotating STS session from an atomically-replaced file, written by `refreshCredential` via `sandbox.execRoot` stdin (same security pattern, different format).
- Rewrite the 3 in-image scripts → `uday-s3-*` equivalents (source `front/lib/api/sandbox/image/token/`).
- nftables UID-1003 firewall on the broker stays (unchanged concept; different port/protocol).

#### 5d. Sandbox bedrock image (Week 5–6)
- Rebuild base image (`uday-sbx-bedrock`, **separate repo**): replace `gcsfuse` apt with Mountpoint-for-S3; bake `uday-s3-*` broker scripts.
- Move image **GCP Artifact Registry → ECR**; update `e2b_template.ts:34` to use E2B's ECR factory instead of `fromGCPRegistry`.
- New E2B template version; smoke-test cold start, wake (verify Mountpoint survives `betaPause`), and `refreshCredential` on wake.

#### 5e. Pod-state durability (Week 6) ⚠️ deepest coupling
- Current: litestream writes to `file://` path = gcsfuse mount; cold-start restore reads through mount as `uday-state`.
- S3 path: switch litestream to its **native S3 replica** target (supported — config change in `litestream.yml`). Update `db.ts` restore to use S3 SDK directly (or `aws s3 cp`) rather than reading via FUSE.
- `deletePodStatePrefix` (`db.ts:708`) → S3 `DeleteObjects` by prefix.
- **Risk:** restore-on-cold-start is load-bearing for pod sessions — test exhaustively.

#### 5f. Egress-proxy policy store (Week 6)
- Port `egress-proxy/src/gcs.rs` → `s3.rs` (`aws-sdk-s3`); same object key scheme (`w/{wId}/sandbox-egress-policy.json`); new bucket `EGRESS_PROXY_POLICY_BUCKET` → S3.
- Auth: `gcp_auth` crate → AWS SDK default credentials chain (task role).
- Regional egress proxy hostnames (`eu/uday.prossimatech.com`, hardcoded GCP IPs `types.ts:127-128`) → AWS-hosted egress proxies + new IPs; update `PROXY_ONLY_NETWORK_POLICY` allowlist and `front/lib/api/regions/config.ts`.

#### Terraform
| Resource | Purpose |
|---|---|
| `aws_iam_role` (scoped sandbox) + inline session policy | STS role replacing CAB |
| ECR repo for `uday-sbx-bedrock` | Sandbox image registry |
| `aws_s3_bucket` (private-uploads, egress-policy) | Mount targets + egress policy store |
| ALB / Cloud Map entry for AWS-hosted egress proxy | Replaces GCP egress hosts |

#### Commands
```bash
# Build + push new bedrock image to ECR
docker build -f Dockerfile.bedrock -t uday-sbx-bedrock:s3 .
docker push <acct>.dkr.ecr.ap-southeast-2.amazonaws.com/uday-sbx-bedrock:s3
# Register new E2B template
cd front && npx tsx scripts/sandbox_image_build.ts
# Smoke test
npx tsx scripts/sandbox_exec.ts   # run code in a sandbox mounting S3
```

#### Verification
- Cold start: sandbox boots, mounts S3 prefix, code reads/writes files → objects appear in S3.
- Wake: `betaPause` → wake; Mountpoint still mounted; `refreshCredential` re-mints token; subsequent read works.
- Pod-state: create pod session, force cold restart, verify SQLite restored from S3.
- Egress: sandbox network egress respects allow/deny policy from S3.

#### Rollback
- Flip sandbox image capability back to `gcsfuse` (keep GCS adapter during transition). Requires GCS buckets to still exist — maintain dual-write period.

#### Blast radius
- **HIGHEST.** Sandbox security/isolation bugs = potential data leak or escape. litestream restore bugs = lost pod sessions. Test with a security review. **UNVERIFIED:** whether Mountpoint-for-S3 survives E2B's `betaPause` snapshot restore — must verify before committing.

**Estimate: ~3 weeks.**

---

### WS-6: Observability, Security, CI/CD  (Week 7 · parallel)

**Goal:** production-grade ops.
**DoD:** monitoring, alerting, security scanning, automated deploys all live.

#### Code changes
- Datadog: `DD_API_KEY` via Secrets Manager; APG for Node + Rust (dd-trace already in images per fact #2).
- OpenTelemetry/Langfuse exporters re-pointed at AWS-reachable endpoints.

#### Terraform / Commands
| Item | Detail |
|---|---|
| `aws_wafv2_web_acl` on ALB | Rate-based + OWASP managed rules |
| `aws_guardduty_detector` + Security Hub | Threat detection |
| CloudTrail org trail | (from WS-0) |
| GHA deploy workflow | push → build to ECR → CodeDeploy blue/green to ECS; migration task as pre-deploy gate |
| RDS automated backups 30d + Qdrant EBS snapshots + S3 versioning | Backups |
| Cost alarms + tagging policy (`Environment`/`Service`/`Owner`) | FinOps |

#### Verification / Rollback / Blast radius
- SOC-style checklist; blue/green gives automatic rollback.

**Estimate: ~3 days (parallel with WS-5).**

---

### WS-7: Cutover & Verification  (Week 7–8)

**Goal:** production live for clients.
**DoD:** DNS cutover, smoke tests pass, load test, 48h soak.

#### Steps
1. DNS cutover (Route 53) → ALB.
2. Smoke tests: auth (WorkOS), conversation create, model list, streaming response (Claude via Bedrock), connectors (Google Drive), sandbox code-exec.
3. Load test (k6) to validate capacity.
4. Soak test (48h) before declaring production.

#### Rollback
- DNS flip back to GCP (maintain GCP stack alive during soak).

#### Blast radius
- HIGH — this is the client-facing moment. Keep GCP warm for the soak period.

**Estimate: ~1 week (includes soak).**

---

## 6. Open Decision Points

> **Region (RESOLVED):** `ap-southeast-2` is locked — see
> [ADR-002](ADR-002-aws-region-ap-southeast-2.md) (B2 gate PASS, 2026-08-11).
> It is not listed as an open row because the B2 premise gate that could have
> reopened it has passed. The rows below are the remaining open decisions.

| # | Decision | Options | Recommendation |
|---|----------|---------|----------------|
| 1 | Container orchestration | ECS Fargate vs EKS | **ECS** — less IaC surface given no access to `uday-infra` manifests. EKS if k8s skill transfer matters. |
| 2 | Sandbox FUSE | Mountpoint-for-S3 vs goofys | **Mountpoint-for-S3** — AWS-supported, IAM/STS-native. goofys faster but less POSIX-correct. |
| 3 | Temporal | self-host on ECS vs Temporal Cloud | **Self-host** — matches current behavior; Cloud if you want managed. |
| 4 | Relocation workflow (Storage Transfer Service) | port now vs defer | **Defer** — rare admin workflow; revisit if used. |
| 5 | DR strategy | single-region + S3 CRR vs multi-region active | **Single-region + backups** for v1; revisit for HA. |
| 6 | SPA | stays on Cloudflare Workers? | **Yes** — separate deploy path, unaffected by migration. Confirm. |
| 7 | RDS read replica | connectors use replica? (currently replica=primary) | **Wire real replica** for read scaling. |
| 8 | Qdrant | EC2 self-host vs alternative vector DB | **EC2** for parity; revisit if ops burden high. |

---

## 7. Sequencing Dependency Graph

```
WS-0 (Foundation + Bedrock validation)
 │
 ├──> WS-1 (Images → ECR) ─────────────────┐
 │                                         │
 ├──> WS-2 (Managed stateful infra) ──────►├──> WS-4 (Stateless on ECS) ──┐
 │                                         │                              │
 └──> WS-3 (Storage GCS→S3) ──────────────►│                              │
                                           │                              │
                          WS-5 (Sandbox→S3) ─── depends on WS-3 ──────────┤
                                                                          │
                          WS-6 (Observability/Security/CI) ─── parallel ──┤
                                                                          ▼
                                                                   WS-7 (Cutover)
```

**Critical path:** WS-0 → WS-3 → WS-5 → WS-7 (sandbox is the long pole).
**Parallelizable:** WS-1, WS-2, WS-6 can run alongside the WS-3→WS-5 chain.

---

## 8. GO / NO-GO Production Readiness Checklist

> A client's security/ops team could sign off on this.

### Security
- [ ] TLS everywhere (ALB ACM cert; RDS `sslmode=require`; S3 TLS-only bucket policy; internal service-to-service TLS or VPC-only).
- [ ] No secrets in plaintext env / `.env` — all in Secrets Manager with KMS.
- [ ] IAM least-privilege per service task role; scoped sandbox STS role.
- [ ] WAF on ALB (OWASP + rate rules).
- [ ] GuardDuty + Security Hub enabled; CloudTrail org trail.
- [ ] Sandbox isolation reviewed (Mountpoint mount, nftables firewall, STS scope, uid-1003 drop).
- [ ] No hardcoded GCP IPs/hostnames remain in network policy (`types.ts:127-128`).

### Reliability
- [ ] RDS Multi-AZ + PITR + automated backups.
- [ ] Qdrant EBS snapshots scheduled.
- [ ] S3 versioning + cross-region replication (DR).
- [ ] Health checks on every ECS service; auto-restart on failure.
- [ ] CloudWatch alarms → PagerDuty/Slack (healthz, 5xx, DB conns, Redis evictions, ES cluster health).
- [ ] Tested rollback path per service (blue/green for stateless; DNS flip for cutover).

### Correctness
- [ ] `STORAGE_BACKEND=s3` verified end-to-end (uploads, data sources, traces, conversations).
- [ ] Sandbox: cold start, wake, `refreshCredential`, pod-state restore all verified.
- [ ] Bedrock serving verified for every model the dropdown exposes (no orphaned aliases 404-ing).
- [ ] `npx tsgo --noEmit` clean; `cargo check` clean.
- [ ] No GCS SDK imports remain outside the `GCSStorageBackend` (grep-verified).

### Operability
- [ ] Migrations automated as pre-deploy gate (front/connectors/core).
- [ ] CI/CD: push → ECR → blue/green deploy.
- [ ] Datadog APG wired for all services.
- [ ] Runbook for each failure mode (DB failover, ES recovery, Qdrant failover, Bedrock outage → native fallback).
- [ ] Tagging policy enforced; cost alarms set.

### Cutover
- [ ] 48h soak passed with no Sev-1/Sev-2.
- [ ] GCP stack maintained warm for rollback during soak.
- [ ] DNS TTL lowered pre-cutover; raised post-cutover.

---

## Appendix A: ChatGPT Grilling-Session Prompt

> Paste this to ChatGPT (paid) to run a grilling session that cross-examines this plan against your live code and produces a diff-level implementation spec. The grilling is the point — don't rush to the deliverable.

````
# ROLE
You are a Staff-level platform/cloud engineer who has personally executed 3+ GCP→AWS
production migrations of multi-service Node+Rust platforms, hardened them for paying
enterprise clients, and run incident reviews on the ones that broke. You are skeptical,
precise, allergic to hand-waving, and you never recommend a change without grounding it
in a specific file path + line number that I will paste to you on request. You are NOT a
cheerleader. Your job is to grill me until the plan is production-grade, then write the
exact implementation plan with steps I can execute.

# HOW YOU MUST OPERATE (non-negotiable)
1. You do NOT have my codebase. You must NEVER guess a file path, function name, or line
   number. If you need a detail, you ASK ME to paste the exact file (or a range of lines)
   and you cite what I give you back as "per <file>:<line>".
2. You grill me ONE question or ONE tightly-scoped topic at a time. You do not move on
   until I have answered with a concrete, file-grounded response. You push back if my
   answer is vague, optimistic, or hand-wavy.
3. You separate "fact (cited from code)" from "assumption (needs verification)" from
   "recommendation" — always. If something is unverified, you label it UNVERIFIED and
   tell me how to verify it (exact aws CLI command, exact test, exact file to read).
4. You refuse to let me call anything "production" until it meets a real bar: TLS
   everywhere, secrets not in plaintext env, managed stateful infra with backups, IaC
   (Terraform) reviewed-in, migrations automated, health checks + alerting, a tested
   rollback path, and a documented blast-radius per component.
5. At the end you produce the deliverable described in "DELIVERABLE" below.

# THE SYSTEM BEING MIGRATED
Repo: "uday" (github.com/prossima-ai/Beta-App-ProssimaAI) — an AI assistant / agent platform. It is a
multi-service Node + Rust monorepo DESIGNED TO RUN ON GOOGLE CLOUD (GKE), and we are
migrating it to AWS (ap-southeast-2, single region) so ANY paying client can use it with
ALL features. This includes the sandbox code-execution subsystem (no deferring it).

# VERIFIED FACTS ABOUT THE CODEBASE (ground truth — grill against these, demand I confirm)
- Production Dockerfiles ALREADY EXIST at /dockerfiles/{front,core,connectors,oauth,
  prodbox,egress-proxy,marketing,viz,dante}.Dockerfile. They are multi-stage and contain
  ZERO GCP coupling inside (Node base + dd-trace; Rust base + debian-slim runtime).
  -> Reusable for ECR with near-zero change. Confirm by asking me to paste the FROM/CMD
     lines of front.Dockerfile and core.Dockerfile.
- front.Dockerfile builds TWO targets: front-api (CMD dist/server.js) and front-workers
  (CMD dist/start_worker.js). Both use "node --require dd-trace/init".
- core.Dockerfile builds: core-api, sqlite-worker, check_table via
  "cargo build --release". It does NOT build init_db (a migration-gap). oauth.Dockerfile
  builds oauth.
- connectors.Dockerfile does NOT compile a dist/migrate.js entrypoint (front does).
  Migration-gap.
- Build system: Depot + GitHub Actions. CI pushes to GCP Artifact Registry per region
  (us-central1 / europe-west1). Deploy dispatches to a SEPARATE PRIVATE repo "uday-infra"
  (k8s/helm/terraform live there). THIS repo contains ZERO Terraform/CDK/Pulumi — all
  AWS IaC must be authored from scratch.
- The SPA (front-spa/) deploys to Cloudflare Workers (separate workflow), NOT to GKE.
- Stateful deps (current local docker): postgres, redis, elasticsearch, qdrant
  (primary+secondary, ports 6333/6334), temporal (own postgres+ES). These become managed
  AWS services (RDS live; ElastiCache; OpenSearch Service; Qdrant on EC2 — no managed
  offering; Temporal self-hosted on ECS).

# THE TWO HARD CODE AREAS (where you should grill hardest)
## Area A — Storage layer GCS→S3 (front/lib/file_storage/)
- front/lib/file_storage/index.ts is CONCRETE @google-cloud/storage with NO interface.
  Class FileStorage wraps Bucket/File/Storage directly. Public surface: uploadFileToBucket,
  uploadBufferToBucket, fetchFileContent, fetchFileBuffer, getSignedUrl, file, getFiles,
  getAllFilesByPrefix, getSortedFileVersions, delete, copyFile, deleteByPrefix, + 8 bucket
  factories (getPrivateUploadBucket, getPublicUploadBucket, getUpsertQueueBucket,
  getUdayDataSourcesBucket, getWebhookRequestsBucket, getLLMTracesBucket,
  getPokeUserConfigBucket, getBucketInstance).
- It leaks GCS semantics: object "generations", ifGenerationMatch, resumable-upload
  thresholds. 37 NON-TEST modules import these bucket factories.
- 4 sites import the GCS SDK DIRECTLY, bypassing any abstraction:
  front/lib/api/actions/servers/files/tools/utils.ts:33;
  front/lib/resources/file_resource.ts:101;
  front/temporal/upsert_queue/activities.ts:14;
  front/temporal/upsert_tables/activities.ts:10.
- There IS a swappable FileSystemBackend interface at
  front/lib/api/file_system/backends/file_system_backend.ts:26 (list/read/stat/exists/
  write/mkdir/delete/copy/getDownloadUrl/createSandboxAdapter). Sole impl is
  GCSFileSystemBackend. UdayFileSystem (uday_file_system.ts:242,285,385) hard-news it
  in 3 factory methods.
- GCS-specific infra services beyond storage: Storage Transfer Service
  (front/temporal/relocation/lib/file_storage/transfer.ts — cross-region bucket move);
  STS + Credential Access Boundaries (sandbox token broker).
- BigQuery + Resource Manager + googleapis (Drive/Sheets/Calendar/Slides) are CUSTOMER-
  FACING connector features (Uday reads customer Google Workspace), NOT Uday infra.
  OUT OF SCOPE for migration.

## Area B — Sandbox code-exec subsystem (front/lib/api/sandbox/)
- Runtime is E2B (hosted Firecracker microVMs). front/lib/api/sandbox/providers/e2b.ts is
  the SOLE SandboxProvider impl. E2B is cloud-agnostic from Uday's side — does NOT change.
- The gcsfuse layer sits ON TOP of E2B. The pluggable seams:
  * SandboxProvider (provider.ts:115) — runtime axis. Don't touch.
  * SandboxMountAdapter (file_system/sandbox/sandbox_mount_adapter.ts:11) — storage axis.
    2 methods: setup(auth,sandbox,image), refreshCredential(...). Sole impl:
    GCSSandboxMountAdapter (gcs_sandbox_mount_adapter.ts:113).
  * FileSystemBackend.createSandboxAdapter produces it
    (gcs_file_system_backend.ts:608-635).
- GCSSandboxMountAdapter shells out to /usr/bin/gcsfuse (line 436) with
  --token-url http://127.0.0.1:987/token/mount-N, --reuse-token-from-url=false,
  --only-dir, --implicit-dirs. TWO mount profiles: "workload" (allow_other, mode 666/777)
  and "pod_state_replica" (runuser -u uday-state, mode 600/700, ttl 0 for litestream).
  Hard cap 4 concurrent mounts.
- Token broker: STS token-exchange + Credential Access Boundaries
  (front/lib/api/sandbox/gcs/token.ts:71 exchangeToken, :177 buildAccessBoundaryRules).
  Custom GCP role "sandbox_storage_mount" (created in uday-infra). CAB caps at 10 rules
  => 4-mount limit. One credential per mount (blast-radius isolation).
- In-sandbox HTTP broker on 127.0.0.1:987 + nftables UID-1003 firewall. Three in-image
  scripts copied to /usr/local/bin: uday-gcs-token-server.py, uday-gcs-write-token.sh,
  uday-gcs-token-firewall.sh (source front/lib/api/sandbox/image/token/). The firewall is
  re-installed on every refreshCredential (gcs_sandbox_mount_adapter.ts:547) because egress
  teardown wipes it.
- Capability system: SandboxCapability = "gcsfuse" ONLY (image/types.ts:159).
  hasCapability gates both adapter methods.
- Pod-state durability (DEEPEST coupling): SQLite DBs replicated by litestream daemon
  (user uday-state) to a gcsfuse-mounted GCS prefix at file:// path; cold-start restore
  reads through the FUSE mount (db.ts). deletePodStatePrefix (db.ts:708) deletes via GCS.
  litestream config: front/lib/api/sandbox/image/litestream/litestream.yml.
- Egress: in-sandbox MITM (dsbx binary, nftables redirects uid-1003) forwards to a regional
  external egress proxy. Hostnames eu/uday.prossimatech.com with HARDCODED GCP IPs
  (104.199.4.80, 104.154.146.142) in types.ts:127-128. Auth: HS256 JWT with
  EGRESS_PROXY_JWT_SECRET (egress.ts:115).
- External egress-proxy (Rust, egress-proxy/src/, dockerfiles/egress-proxy.Dockerfile)
  reads its allow/deny POLICIES FROM GCS (egress-proxy/src/gcs.rs), authed via gcp_auth
  crate. Bucket from EGRESS_PROXY_POLICY_BUCKET. The TLS/jwt/handshake modules are cloud-
  agnostic; only the policy store is GCP.
- Sandbox base image "uday-sbx-bedrock:1.10.0" lives in a SEPARATE repo and is pulled from
  GCP Artifact Registry via e2b_template.ts:34 createGCPRegistryFactory /
  E2BTemplate().fromGCPRegistry. SBX_GCP_ARTIFACT_REGISTRY / SBX_GCP_ARTIFACT_SERVICE_ACCOUNT
  env (config.ts:638-647).
- 17 total GCP-coupling touchpoints in the sandbox subsystem — demand I enumerate and
  confirm each during the session.

# THE PROPOSED PLAN (to grill / stress-test / correct / detail)
WS-0 Foundation: Terraform bootstrap (S3+DynamoDB state), VPC (3 AZ pub/private, NAT, VPC
  endpoints), KMS, root security, + local Bedrock validation (real AWS keys, rewrite
  litellm/config.yaml from list-foundation-models, smoke test).
WS-1 Images→ECR: GHA OIDC→Depot→ECR; fix connectors migrate entrypoint; build init_db into
  core image; verify each boots.
WS-2 Managed infra: import/adopt RDS (+replica+Multi-AZ+PITR); ElastiCache Redis;
  OpenSearch Service; Qdrant on EC2 (primary+secondary, EBS, snapshots); Temporal on ECS;
  9 S3 buckets (versioned, encrypted, TLS-only policy).
WS-3 Storage rewrite: introduce StorageBackend interface, S3StorageBackend (@aws-sdk/
  client-s3 + s3-request-presigner), re-point 4 leakage sites, STORAGE_BACKEND=gcs|s3
  selector, neutral error model, S3FileSystemBackend. Defer Storage Transfer Service
  (relocation is rare admin workflow).
WS-4 Stateless on ECS: ALB+ACM TLS, task defs from ECR, Secrets Manager→env, LiteLLM as
  ECS service→Bedrock, migration runner as pre-deploy task, Cloud Map inter-svc DNS,
  CloudWatch alarms.
WS-5 Sandbox→S3: (a) AWS STS + inline session policy (s3:prefix-scoped) replacing STS+CAB;
  (b) S3SandboxMountAdapter using Mountpoint-for-S3 (vs goofys); (c) uday-s3-* broker
  scripts + nftables; (d) rebuild bedrock image (gcsfuse→Mountpoint, ECR not GCR); (e)
  litestream native S3 replica + S3-SDK restore path + deletePodStatePrefix via DeleteObjects;
  (f) egress-proxy gcs.rs→s3.rs + AWS-hosted egress + new IPs.
WS-6 Observability/security/CI: Datadog APG (dd-trace already in images), WAF, GuardDuty,
  CodeDeploy blue-green, backups, tagging.
WS-7 Cutover: Route53, smoke (auth, convo, model list, streaming via Bedrock, connectors,
  sandbox exec), load + 48h soak.

# OPEN DECISIONS you must force me to resolve with trade-offs
ECS Fargate vs EKS; Mountpoint-for-S3 vs goofys; Temporal self-host vs Temporal Cloud;
relocation workflow port-now vs defer; single-region+backups vs multi-region; SPA stays on
Cloudflare (confirm); RDS read-replica usage for connectors (currently replica=primary).

# YOUR GRILLING AGENDA (sequence you should interrogate, adjusting as facts emerge)
For EACH area, demand: (1) the exact file:line citations from me; (2) the concrete AWS
primitive that replaces each GCP primitive; (3) the exact code change (function signatures,
new files, env vars); (4) the exact Terraform resources; (5) the verification step; (6)
the rollback; (7) the blast radius if it breaks.
Order: WS-0 (does Bedrock even work for the models we need?) → WS-2 (stateful truth: can
OpenSearch match the ES version/features we use? does Qdrant-on-EC2 meet the durability we
assume?) → WS-3 (the interface design — make me defend the StorageBackend surface) → WS-5
(the litestream/FUSE-coupling path — make me defend restore-on-cold-start correctness) →
WS-4/WS-6 (ops) → WS-1/WS-7.

# DELIVERABLE (produce only AFTER grilling is complete)
A production-ready implementation plan with, FOR EACH WORKSTREAM:
1. Goal + definition-of-done (testable).
2. Every code change as a diff-level spec: file path, what's added/removed, new function
   signatures, new env vars, new package deps. Cite "per <file>:<line>" for everything I
   confirmed.
3. Every Terraform resource by exact aws_* type + the inputs that matter + what it
   replaces on the GCP side.
4. The exact aws CLI / npm / cargo / docker / terraform commands to execute, in order,
   each annotated with: runs-where, expected-output, failure-mode.
5. Verification per step (command + expected result) and rollback per step.
6. A per-step "blast radius if wrong" line.
7. An honest effort estimate (days) and a sequencing dependency graph.
8. A final "GO / NO-GO production readiness checklist" that a client's security/ops team
   could literally sign off on.

# START
Begin by telling me which file or files you need pasted FIRST to start grilling WS-0 and
the Bedrock model-availability question (since the whole premise depends on which models
actually exist in ap-southeast-2 for this account). Ask for them. Do not produce the
deliverable until the grilling is done. Do not be agreeable — find what's wrong.
````

---

## Appendix B: GCP-Coupling Touchpoint Inventory

The 17 sandbox + storage touchpoints to migrate (confirm each against live code):

| # | Touchpoint | File(s) | AWS replacement |
|---|-----------|---------|-----------------|
| 1 | `gcsfuse` binary + `--token-url` | `gcs_sandbox_mount_adapter.ts:436,402` | Mountpoint-for-S3 |
| 2 | STS token exchange + CAB rules | `token.ts:71,177` | AWS STS + inline session policy |
| 3 | GCP auth (Workload Identity / SA key) | `token.ts:39-48` | ECS task role |
| 4 | Custom role `sandbox_storage_mount` | `token.ts:145` | IAM role + policy |
| 5 | Token broker on 127.0.0.1:987 + writer + firewall | `image/token/uday-gcs-*.sh` | `uday-s3-*` broker scripts |
| 6 | nftables UID-1003 drop on port 987 | `uday-gcs-token-firewall.sh`, `egress-nftables.sh:35` | same concept, new port |
| 7 | `GCSFileSystemBackend` (whole FS layer) | `gcs_file_system_backend.ts` | `S3FileSystemBackend` |
| 8 | `getPrivateUploadBucket` / `fileStorageConfig` | `file_storage/index.ts`, `config.ts` | `S3StorageBackend` |
| 9 | Capability `"gcsfuse"` | `types.ts:159`, `registry.ts:803` | `"s3fuse"` capability |
| 10 | Bedrock image in GCP Artifact Registry | `e2b_template.ts:34`, `config.ts:638` | ECR |
| 11 | E2B `fromGCPRegistry` | `e2b_template.ts:46` | E2B ECR factory |
| 12 | Litestream→GCS replica (mount + sync + restore) | `db.ts`, `litestream.yml` | litestream native S3 |
| 13 | `deletePodStatePrefix` via GCS | `db.ts:708` | S3 `DeleteObjects` |
| 14 | Egress-proxy policy store in GCS | `egress-proxy/src/gcs.rs` | `s3.rs` (`aws-sdk-s3`) |
| 15 | Regional egress proxy hostnames + GCP IPs | `egress.ts:60-68`, `types.ts:127-128` | AWS-hosted egress + new IPs |
| 16 | Region config (`europe-west1`/`us-central1`) | `regions/config.ts` | ap-southeast-2 |
| 17 | `PROXY_ONLY_NETWORK_POLICY` allowlist incl `storage.googleapis.com` | `types.ts:115-129` | S3 VPC endpoint |

---

*Document version: 1.0 · Generated from codebase investigation of local checkout. Re-verify all `UNVERIFIED` items and `file:line` citations against live code before execution.*
