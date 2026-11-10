# Phase C — Status, Remaining Work & Phase-D Readiness Reference

> **Purpose:** a single, complete reference for proceeding with Phase C (Managed
> Stateful Infra, WS-2) so that the app is **fully working after Phase D ends**.
> Read this before touching any Phase C ticket. **For canonical per-ticket
> scope + DoD, see `2026-08-06_V2-aws-tickets.md` (Phase C tickets) — this doc
> summarizes current state and ordering only; where the two differ on scope, the
> ticket wins.** It pins the ordering the other docs (plan + tickets + workflow)
> assume.
>
> **Snapshot date:** 2026-08-10 (updated 2026-08-14). **Tracking:** GitHub issues #7–#12, #50 (C7)
> (Phase C milestone), epic #1. **Source docs:** `2026-08-06_V2-aws-tickets.md`
> (canonical tickets — scope/DoD), this doc (current state), `2026-08-06_V2-github-workflow.md`
> (how to work an issue). The V2b grilled plan is **historical** (audit trail only).

---

## 1. Where things stand right now (2026-08-10)

### ✅ DONE — landed on `feat/bedrock-litellm-and-deepseek-providers`

| What | Issue | PR | Notes |
|---|---|---|---|
| **Phase A** storage abstraction (`StorageBackend` + GCS + S3) | — | #35 | `STORAGE_BACKEND=s3` works in code; live S3 smoke is operator-owned. |
| **B1** Terraform foundation (VPC 3-AZ, KMS, CloudTrail, account baseline) | #2 | #37 | `infra/aws/` in monorepo (ADR-001). Outputs: `vpc_id`, `private_subnet_ids`, `foundation_kms_key_arn`, VPC endpoints (S3/ECR/STS/secretsmanager/logs). |
| **B3** ECR repos (7) + lifecycle + GitHub OIDC build role | #4 | #38 | `infra/aws/ecr.tf`. |
| **B4** `build-aws.yml` GHA (build → ECR) | #5 | #39 | Depot engine, front dual-target. |
| **B5** `core.Dockerfile` builds `init_db`; `psql` in connectors image | #6 | #36 | Migration runner images now have what they need. |
| **B2** Bedrock availability gate | #3 | #40 | ✅ **PASS** (2026-08-12, #3 closed). Region locked ap-southeast-2; DeepSeek + Mistral proven live. Claude account-access is a non-blocking follow-up. |
| **C5 code half** — `TEMPORAL_ADDRESS` env override | #11 | #42 ✅ merged | Dual-cloud-safe. Both Phase C code changes now landed (the C3 client swap merged #67, 2026-08-18). |
| **C1 RDS** — fresh-create (Path A) | #7 | #45 ✅ merged + **APPLIED 2026-08-15** | Primary live (Multi-AZ, 130/63/16/2 tables migrated, fresh ledger, ssl=on). Replica deferred (AWS PG+MMUP limitation); `.env` swap held until D2; creds in `.env.aws-prod-rds.local` (gitignored). |
| TLS-for-Postgres code (`DB_SSL` / `CORE_DB_TLS`) | — | (2026-08-01) | Already verified live; no new DB code in Phase C. |

### ✅ PR queue — CLEAR (synced 2026-08-14, after the #52 workstream merge)

Everything previously listed as "open" is now landed on `main`:

| PR | What | State |
|---|---|---|
| **#42** | C5 code half (`TEMPORAL_ADDRESS`) | ✅ merged — issue #11 stays open (IaC half + `TEMPORAL_MTLS` remain) |
| **#46** | Plan V2 docs (tickets + workflow + V2b HISTORICAL stamp) | ✅ merged |
| **#47** | This status doc (stacked on #46) | ✅ merged |
| **#49** | C6 all-8-bucket smoke matrix (`UDAY_TEST_STORAGE_BUCKETS`) | ✅ merged |
| **#51** | C3 enabling code (`*.settings.ap-southeast-2.json` × 3 + dead-entry retire) | ✅ merged |
| **#52** | Workstream landing merge (Phases A–C onto `main`) | ✅ merged |

*Closed **unmerged**: #41 (superseded by #46 — its unique TICKET-D0 content was ported into the tickets doc), #43 and #48 (Path-B → Path-A supersession; #48's runbook content is folded into `MANUAL_STEPS.md`).*

### 🔶 Phase C infrastructure — 5 of 6 authored (synced 2026-08-18)

**C5-IaC is the only unbuilt half.** C1 ✅ merged #45 + APPLIED. C2 ✅ merged
#54/#59/#60 + APPLIED + smoked. C3 ✅ merged #67 (client swap) + #68 (domain
IaC) — **apply still pending**. C4 ✅ merged #66 — apply/smoke close-out
pending (unrecorded — verify before relying). C6 ✅ merged #63/#64 + APPLIED
+ DoD 9/9. The work breakdown is in §3.

---

## 2. ⛔ Prerequisites for `terraform apply`

Authoring the `.tf` (no spend) is safe now. **Applying** Phase C requires the
state backend below; the B2 premise gate is **clear**.

### P-1. B2 premise gate — ✅ PASS (issue #3 closed 2026-08-12)

`#3` verified every required Bedrock model (Claude / Mistral / DeepSeek
families) is available in **ap-southeast-2**. **Verdict: PASS** — catalog
confirmed, DeepSeek + Mistral proven live end-to-end; the region decision is
locked. Claude account-access requests are a **non-blocking operational
follow-up**, not an apply gate. **Phase C `terraform apply` is unblocked by B2.**

(The gate is retained in the plan because a *future* "required model absent"
finding would reopen the region; it does not block the current cutover.)

### P-2. Terraform state backend — ✅ VERIFIED BOOTSTRAPPED + foundation APPLIED (live-checked 2026-08-14)

Checked live in the deploy account (`372303522230`, via
`ProssimaWorkspacesAdminRole` — `infra/aws/tf.sh` assumes it and auto-bootstraps):

- ✅ **S3 bucket** `prossima-aws-tfstate` (ap-southeast-2) exists, holds
  `terraform.tfstate` (serial 11, 2026-08-11). Versioning was missing; **fixed
  2026-08-14** (`put-bucket-versioning Status=Enabled`).
- ✅ **DynamoDB lock table** `prossima-aws-tfstate-lock` — ACTIVE,
  PAY_PER_REQUEST.
- ✅ **Root MFA** on the deploy account — `AccountMFAEnabled = 1`.
- ✅ **B1 foundation is APPLIED:** `prossima-prod-vpc` (10.42.0.0/16) + IGW +
  subnets + route tables + KMS + CloudTrail + Config rules + VPC endpoints,
  and all **7 ECR repos** (B3) — confirmed both in the state file and live.
- ✅ **C1 pre-apply pin set:** `db_engine_version = "16.14"` in
  `terraform.tfvars`.
- ❌ **C1 RDS NOT applied yet** — no `aws_db_instance` in state, no live DB
  instances. `rds.tf` is merged but never applied.

> **Note:** `tf.sh` (repo) is the canonical runner — it assumes the deploy
> role, auto-bootstraps the backend idempotently, then runs
> init → plan → apply. **Phase C `terraform apply` is fully unblocked** (P-1 ✅
> + P-2 ✅). The README's manual bootstrap commands are superseded by `tf.sh`.
> The backend block lives in `versions.tf` (the README's `backend.tf` layout
> line is stale).

---

## 3. Phase C remaining work — ticket by ticket

> **All six are `[IaC]` + `[OPS]` — and TWO are also `[CODE]`: C3** (ES→OpenSearch
> client swap + the ap-southeast-2 settings files, PR #51; issue #9 updated) **and
> C5** (`TEMPORAL_ADDRESS` via #42 + the `TEMPORAL_MTLS` flag).
> C1/C2/C3/C4/C6 depend only on B1 (✅ merged). **C5 IaC depends on C1 + C3.**

### C1 · Production RDS — fresh-create (Path A) in the foundation VPC · #7 · [IaC+OPS]
**Status: ✅ APPLIED + INITIALIZED + MIGRATED (executed 2026-08-15). #7 stays open for: replica re-enable + D2 DSN wiring + D7 secrets.**

- **Executed:** `./tf.sh apply` (Multi-AZ primary live in 15m17s) → SSM bastion
  (standard AL2023 AMI — the *minimal* AMI lacks `amazon-ssm-agent`) → tunnel on
  local port **15432** (local Docker postgres owns 5432) → `init-app-databases.sql`
  (5 DBs + `prossima_app` CREATEDB role, `SHOW ssl=on` ✅) → `migration:apply`
  (front + connectors) + `init_db` (core) through the tunnel → re-plan
  **"No changes"** ✅. **Fresh ledger converged to 130/63/16/2 tables — identical
  to the old instance** (`uday_front`/`uday_connectors`/`uday_api`/`uday_oauth`).
- **Replica DEFERRED (AWS limitation):** PG read replicas are unsupported from a
  source with `manage_master_user_password=true` (`InvalidParameterValue`, hit
  live). `db_create_read_replica=false` in tfvars; `*_READ_REPLICA_URI` alias the
  primary. Re-enable path: TF-managed master-password secret + `password_wo`.
- **`.env` swap HELD until D2 (decision 2026-08-15):** new endpoint is private;
  local dev stays on `reminder-agent-prod` until the D2 task defs carry the DSNs.
  **Credentials: `.env.aws-prod-rds.local`** (repo root, **gitignored**, 0600) —
  `prossima_app` password there is the ROTATED one (original leaked in a
  migration error log). Rotate again before D7.
- **DSN rule learned live:** never put `sslmode=` in a DSN — Node pg maps
  `require`→verify-full and psql rejects Node-only params. TLS comes from the
  app's `dialectOptions.ssl` and libpq `prefer`. Folded into README.
- **Est:** done in one session (~2h incl. debugging); bastion terminated after.

### C2 · ElastiCache Redis (Multi-AZ) · #8 · [IaC]
**Status: ✅ AUTHORED — PR #54 open (2026-08-15). Apply + env swap + app-ping remain.**

- **What (as-authored, `infra/aws/elasticache.tf`):** two replication groups —
  `prossima-prod-redis` (REDIS_URI, cache.t4g.small ×2, 1-day snapshots) +
  `prossima-prod-redis-cache` (REDIS_CACHE_URI, cache.t4g.micro ×2), Multi-AZ +
  automatic failover, TLS-in-transit **required** (`rediss://` URIs — node-redis
  is URI-scheme-driven, zero code change), KMS at-rest, private subnets, SG 6379
  from `vpc_cidr` (D2 tightens). Engine 7.1 (region max, verified live). No auth
  token v1 (SG-scoped; ACL/token = D2/D7 option). ~$48/mo.
- **DoD:** app pings both; `redis-cli --tls` from a private-subnet task connects.

### C3 · OpenSearch Service domain + ES→OpenSearch client swap · #9 · [CODE+IaC]
**Status: NOT started. ⚠ reopened — a client swap IS required (was "de-risked / no code change").**

- **What:** `aws_opensearch_domain` (engine OpenSearch 2.x) **AND swap the app's
  client to `@opensearch-project/opensearch`.** Investigation: front uses
  `@elastic/elasticsearch ^8.15.0` as a **plain v8 client**
  (`front/lib/api/elasticsearch.ts:107-111`, no `compatibility:7` mode) whose
  product-check can reject a non-Elastic server — so a swap is needed (the query
  DSL itself is 7.x-compatible). The `user_search` index uses **`analysis-icu`**
  (bundled on OpenSearch 2.x, but the domain must ship it). **Canonical scope/DoD:
  see TICKET-C3.** (C3 is now a code change, not "no code change".)
- **After apply + code swap:** create the 3 live indices — `tsx front/scripts/create_elasticsearch_index.ts --index-name agent_message_analytics --index-version 2` (**v2 is the live analytics version** — v1 files also exist on disk and the script has no safe default), then `--index-name user_search --index-version 1` and `--index-name agent_document_outputs --index-version 1`. **#51 ✅ merged** — the `*.settings.ap-southeast-2.json` files exist in-tree, so this step is runnable once the domain is up. Then set `ELASTICSEARCH_URL`/`USERNAME`/`PASSWORD`.
- **Est: ~0.5–1 day.**
- **DoD:** client swapped (`tsgo` clean); live `ping()` + index + search works.

### C4 · Qdrant on EC2 (primary + secondary, authenticated) · #10 · [IaC+OPS]
**Status: NOT started.**

- **What:** 2 × `aws_instance` in B1 private subnets replicating the
  `docker-compose.yml` Qdrant topology: image `qdrant/qdrant:v1.18.3`, ports
  **6333 (REST) / 6334 (gRPC) / 6335 (gossip)**, secondary joins via
  `--bootstrap`, EBS for `/qdrant/storage`, `aws_backup_plan` for snapshots, SG
  scoped to the ECS task SG. Point `QDRANT_CLUSTER_0_URL` at the primary's 6334.
- **⚠ Auth is mandatory at boot:** core reads `QDRANT_CLUSTER_0_URL` **AND**
  `QDRANT_CLUSTER_0_API_KEY` (`core/src/data_sources/qdrant.rs:83-96`) and
  **fails to start** if the API key is absent (`core/bin/core_api.rs:92`).
  Provision Qdrant API-key auth and inject the key via D2/D7.
- **Key fact:** the app talks to **one** endpoint (`QDRANT_CLUSTER_0_URL`, gRPC
  6334, in `core/` Rust); the "secondary" is a Qdrant-native cluster peer
  (`replication_factor=2` in `create_collection.rs`), not an app read-replica.
- **Correction:** dimensions are **embedder-dependent** (`create_collection.rs:137`
  → `embedder.embedding_size()`: OpenAI=1536, **Mistral=1024**), not a fixed
  1536; quantization is scalar int8 with **`always_ram: true`** (not "on-disk").
  **Canonical scope/DoD: see TICKET-C4.**
- **Est: ~1 day.**
- **DoD:** both nodes reachable + cluster healthy; **authenticated**; migration succeeds; snapshots scheduled.

### C5 · Temporal self-hosted on ECS · #11 · [CODE+IaC]
**Status: CODE half ✅ merged (PR #42, landed via #52 — `TEMPORAL_MTLS` flag + env-check still open); IaC half NOT started (blocked on C1+C3).**

- **Code (`TEMPORAL_ADDRESS`, ✅ merged #42):** env override in
  `front/lib/temporal.ts` + `connectors/src/lib/temporal.ts`. Unset = current
  `.tmprl.cloud` behavior. *(The `TEMPORAL_MTLS=off` opt-out and its env-check
  boot-warn are **not yet landed** — they remain part of #11's DoD.)*
- **⚠ TLS/mTLS contract (DECIDED 2026-08-14):** conditional client mTLS via an
  **explicit `TEMPORAL_MTLS=off` opt-out** — not silent inference from absent
  cert vars (both clients currently *require* `TEMPORAL_CERT_PATH`+`_KEY_PATH`
  in prod and always send `clientCertPair`, `front/lib/temporal.ts:66-86`). Add
  an env-check boot-warn for prod-plaintext. Self-hosted Temporal runs
  **plaintext inside the VPC**; Temporal Cloud keeps full mTLS. GO gate: "TLS
  everywhere" is scoped to internet-facing endpoints. **Canonical scope: TICKET-C5.**
- **IaC (❌ not started) — self-contained, cycle broken:** ECS `temporalio/auto-setup`
  + its own RDS (separate from the app RDS) + its own OpenSearch. C5 provisions
  its **own** cert/secret material (Secrets created in C5, not D7) and proves
  itself via a **direct VPC endpoint + `temporal` CLI** (clients take a bare
  host:port — no Cloud Map/ECS machinery needed). The **Phase-D integration
  acceptance** (workers connecting from ECS, Cloud Map DNS, Secrets-Manager
  delivery) is written into **D5 (#17) and D7 (#19)** — that breaks the old
  C5→D7/D5→D2→C5 cycle.
- **Post-boot (operator):** register the 3 search attributes
  (`temporal operator search-attribute create --name connectorId --type Int --name conversationId --type Text --name workspaceId --type Text`),
  then set `TEMPORAL_ADDRESS` to the self-hosted endpoint (private DNS from D5).
- **Est: ~1–1.5 days** (after C1+C3).
- **DoD (infra-level — closes the infra half of #11):** `tsgo` clean (✅) +
  `TEMPORAL_MTLS` flag + env-check landed; frontend up on a direct endpoint; a
  CLI workflow reaches `Running`; `search-attribute list` shows all 3.

### C6 · 9 S3 buckets (versioned, SSE-KMS, TLS-only) · #12 · [IaC]
**Status: ✅ APPLIED (2026-08-15, 55/0/0) + DoD loop 9/9 green. #12 stays open for: one clean 8/8 smoke run + the D2 flip (C7-gated).**

- **Applied:** 9 buckets live (`prossima-prod-<purpose>-372303522230`) —
  versioning Enabled ✅ ×9, PAB all-true ✅ ×9, TLS-deny policy ✅ ×9, SSE-KMS
  + bucket keys, lifecycle bounds (30d noncurrent / 7d multipart, #64),
  `prevent_destroy`. Outputs `app_bucket_names` / `app_bucket_env_vars` /
  `front_task_s3_policy_arn` ready for D2.
- **Smoke (#49 matrix):** every bucket passed a live write/read/cleanup at
  least once across 3 runs; no single 8/8 — failures are host-network
  `ETIMEDOUT` TCP connects to S3 (WSL2 egress degradation, evidence on #12),
  not infra. One clean run remains (retry later or in-VPC at D2).
- **`STORAGE_BACKEND=s3` flip stays D2-gated** (C7 avatar fallback must land
  first — `publicUrl()` throws without `S3_PUBLIC_BASE_URL`).

---

## 4. Ordering — what to do when

```
                 ┌─ P-1 B2 gate (operator, same-day) ──────────┐
                 │   PASS → proceed;  FAIL → region reopens    │
                 └─ P-2 tfstate bootstrap (operator) ──────────┘
                              │  (both must be green)
                              ▼
   ┌── C1 RDS ──┐  ┌── C2 Redis ──┐  ┌── C3 OpenSearch ──┐  ┌── C4 Qdrant ──┐  ┌── C6 S3 ──┐
   │  Path A     │  │              │  │  +client swap     │  │  2-node cluster│  │  9 buckets│
   │  ~1d        │  │  ~0.5d       │  │   ~0.5-1d         │  │  ~1d           │  │  ~0.5d    │
   └──────┬──────┘  └──────────────┘  └────────┬──────────┘  └────────────────┘  └───────────┘
          │                                     │
          └────────────────┬────────────────────┘
                           ▼
                   ┌── C5 Temporal IaC ──┐   (the critical-path long pole)
                   │  ECS + own RDS + OS  │
                   │  ~1-1.5d             │
                   └──────────┬───────────┘
                              │  + register search attributes
                              ▼
                        Phase C DONE → Phase D (ECS services)
```

### Waves

- **Wave 0 (operator, blocks apply only):** ✅ **DONE, verified 2026-08-14** —
  tfstate backend bootstrapped, root MFA on, B1 foundation applied (P-2 above).
  No operator action remains before apply.
- **Wave 1 (code/author, parallel, no spend):** C1 ✅ done (merged #45). Author
  C2, C3, C4, C6 Terraform + the C3 ES→OpenSearch client-swap code. The doc
  chain (#46/#47), #42 (C5 code), #49 and #51 are ✅ all merged — the plan of
  record matches the code.
- **Wave 2 (apply, after tfstate green):** `terraform apply` C1 → (C2, C3, C4, C6
  in parallel) → C5 IaC last (needs C1+C3 outputs).
- **Wave 3 (operator, after each apply):** `.env` / Secrets Manager swaps +
  migration runs + smoke per ticket (§3 "operator steps").

**Critical path:** C1 apply → C5 (P-1 B2 ✅ PASS and P-2 tfstate ✅ verified — both off the path). **Longest pole:** C5 (sits on C1+C3).
**Phase C total: ~4–5 engineer-days** (matches the plan's "~4 days"), assuming
Wave 0 is clear and one engineer works sequentially after the parallel applies.

---

## 5. ⛔ COMPULSORY — what Phase C MUST deliver for Phase D to produce a working app

> Phase D's milestone is *"clients can use chat, agents, connectors, tables — no
> sandbox yet."* The Phase D ECS services (D2) boot into private subnets and
> reach their stateful deps over the VPC. **If any Phase C deliverable below is
> missing or mis-wired, a Phase D service fails its health check and the app is
> broken.** D2 explicitly depends on "all of C" — this is why.

### Every Phase C ticket is a hard Phase-D dependency — no exceptions

| Phase C deliverable | If missing at Phase D → | Who breaks |
|---|---|---|
| **C1 RDS** (the 5 DBs) | No databases. `init_db` no-ops; every query 500s. | **ALL services** (front-api, core-api, connectors, oauth) |
| **C2 Redis** (`REDIS_URI` + `REDIS_CACHE_URI`) | No session cache / rate-limit / queue backend. | **front-api** (sessions, caching, upsert queue coordination) |
| **C3 OpenSearch** | Search returns empty; analytics indices missing. | **front-api** (user_search, agent analytics, observability dashboards) |
| **C4 Qdrant** (`QDRANT_CLUSTER_0_URL`) | Data-source retrieval (RAG) returns nothing; `core-api` vector search fails. | **core-api** (data source retrieval — the core of the product) |
| **C5 Temporal** (`TEMPORAL_ADDRESS` → self-hosted) | **ALL background workflows fail to start.** No data-source sync, no agent loops, no upsert queue, no analytics queue. | **front-workers + connectors** (Temporal workers) — chat appears to work then silently drops every async task |
| **C6 S3 buckets** (`STORAGE_BACKEND=s3` + 8 `UDAY_*_BUCKET`) | File uploads 500; data-source documents can't be stored; traces drop. | **front-api** (every object-storage flow) |

### The runtime wiring that MUST happen during Phase D (not C)

Phase C builds the infra; Phase D **points the app at it**. These env flips are
compulsory for the C infra to actually be used — they land in Phase D tickets
(noted so you don't miss them):

| Env / config | Value for AWS | Set in Phase D ticket |
|---|---|---|
| The 9 `*_DATABASE*_URI` + 4 `*_READ_REPLICA_URI` DSNs | New RDS endpoint, `?sslmode=require`, replicas → real replica | **D2** (task defs) / **D7** (Secrets Manager) |
| `REDIS_URI` / `REDIS_CACHE_URI` | ElastiCache endpoints | **D2 / D7** |
| `ELASTICSEARCH_URL` / `USERNAME` / `PASSWORD` | OpenSearch domain master-user | **D2 / D7** |
| `QDRANT_CLUSTER_0_URL` **+ `QDRANT_CLUSTER_0_API_KEY`** | Qdrant primary gRPC 6334 (private DNS) **+ the API key as a task secret** — core **fails to boot** without it (`core/src/data_sources/qdrant.rs:83-96`) | **D2** (task def) / **D7** (secret) |
| `TEMPORAL_ADDRESS` **+ the cert/key/mount contract** | Self-hosted endpoint (Cloud Map, D5) **+**, if mTLS is on: `TEMPORAL_CERT_PATH`/`TEMPORAL_CERT_KEY_PATH` as **mounted files** delivered via Secrets Manager, and `TEMPORAL_MTLS` set **explicitly** (never inferred — env-check warns on prod plaintext) | **D5** (DNS) / **D7** (secrets + mounts) |
| `STORAGE_BACKEND` | `s3` | **D2** (task env) |
| The 8 `UDAY_*_BUCKET` | The 9 C6 bucket names | **D2 / D7** |
| `PREFERRED_LLM_HOST` | `litellm` (LiteLLM → Bedrock) | **D5** (LiteLLM ECS service) |
| `LITELLM_BASE_URL` | LiteLLM private DNS (D5) | **D5** |
| `REGION` / region config | `ap-southeast-2` (D6 code change) | **D6** |

> **The trap:** Phase D tasks will *boot* (pass liveness) even if a stateful dep
> is mis-wired — but they'll **fail readiness or 500 on first request**. The
> substantive readiness probes (D3) exist precisely to catch this. **Do not
> declare Phase D "working" without exercising each service's real path**
> (chat create, data-source sync, a file upload, a search) — not just a `GET /` 200.

### Specifically for Temporal (C5) — the easiest to get subtly wrong

Because Temporal is async, a broken `TEMPORAL_ADDRESS` or missing search
attributes won't crash the app at boot — **chat will look alive but every
background workflow silently fails.** Compulsory checks before declaring Phase D
done:
1. `TEMPORAL_ADDRESS` resolves to the self-hosted endpoint (not `.tmprl.cloud`).
2. `temporal operator search-attribute list` shows `connectorId`, `conversationId`,
   `workspaceId` — without these, list/query filters return empty and
   `checkRunningUpsertWorkflows` breaks.
3. Trigger a real workflow (e.g. start a data-source sync) and confirm it reaches
   `Running` in the Temporal UI, not just "queued."

---

## 6. The one subtle risk to carry forward

**ECS task role ↔ Phase C infra IAM.** C6 creates the S3 access policy but the
task role it attaches to lands in D2; C1/C4 SGs are scoped to "the ECS task SG"
which also lands in D2. **Author these references by name/variable now; they
resolve at apply once D2 exists.** If you apply C in isolation before D2, use
`var.vpc_cidr` for SG ingress and a broad S3 policy, then tighten in D2. This is
expected — Phase C and the IAM/SG wiring in D2 are designed to converge.

---

## 7. Quick reference — what to do next (in order)

1. **(✅ done)** tfstate bootstrap + root MFA + B1 foundation (verified 2026-08-14).
2. **(✅ done 2026-08-14)** Doc chain #46/#47 + #42/#49/#51 + #52 workstream merge.
3. **(✅ done 2026-08-15)** **C1 APPLIED + INITIALIZED + MIGRATED** (130/63/16/2
   tables, ssl=on; replica deferred — AWS PG+MMUP limitation; `.env` swap held
   to D2; creds in `.env.aws-prod-rds.local`).
4. **(✅ done 2026-08-15)** **C2 APPLIED + SMOKED** (PONG + round-trip on both
   groups over TLS+AUTH; token in `.env.aws-prod-redis.local`; #8 open for D2
   wiring only). **C6 APPLIED + DoD 9/9** (55 adds; smoke partial — host
   ETIMEDOUT, every bucket passed ≥1 run; #12 open for one clean 8/8 + the
   D2/C7-gated flip). **B4 code merged** (#62, deep-reviewed; first image
   operator-gated on GHA billing + `DEPOT_*` secrets — see issue #5).
5. **(✅ merged 2026-08-15..17)** **C4 Qdrant (#10)** — merged #66 + review
   fixes; **apply + authenticated smoke close-out still pending/unrecorded —
   verify before relying on the nodes.**
6. **(✅ merged 2026-08-18)** **C3 OpenSearch (#9)** — both halves merged
   (#67 client swap, #68 domain IaC + round-2 review fixes). **Domain apply
   STILL PENDING** (~15-45 min; then the README C3 DoD — curl proofs now,
   index creations gated on #67's client being deployed). #9 stays open
   until apply + DoD.
7. **(✅ done 2026-08-19)** **C5 Temporal (#11)** — remaining scope: **(a) code:**
   `TEMPORAL_MTLS=off` explicit opt-out (NOT silent inference — a forgotten
   cert secret must not quietly yield plaintext) + the `env-check.ts`
   prod-plaintext boot warning; **(b) IaC in `infra/aws/` (ADR-001 — the
   issue body's old `uday-aws-infra` reference is corrected):**
   `temporalio/auto-setup` on ECS with its **OWN RDS + OWN OpenSearch**
   (pattern-deps on C1/C3 — NOT shared resources; C3's un-applied state does
   NOT block C5), own cert/secret material (created in C5, not D7),
   self-proving DoD via direct VPC endpoint + `temporal` CLI; then register
   the 3 search attributes + set `TEMPORAL_ADDRESS`. **Sizing note:** the
   3 custom search attributes REQUIRE the OpenSearch visibility store
   (SQL-only visibility won't do) — budget a second small domain (~t3.small
   ×2 class) unless the operator explicitly chooses to share the C3 domain
   (which would need a #9 sizing amendment — the recorded sizing covers the
   3 app index families only).
8. **Phase C done →** Phase D (D1–D7), carrying the §5 runtime-wiring checklist
   (C7 avatar fallback MUST land before any `STORAGE_BACKEND=s3` flip).

---

## §8 Phase C CLOSED — 2026-08-19 (terminal state)

All six Phase C tickets built, applied, and DoD-verified live: C1/C2/C6
(previously), C3 (#9 closed), C4 (#10 closed; live-caught XFS-label fix
#78), C5 (#11 closed; ES empty-auth bootstrap-split fix #79, RDS
break-glass replace with protections restored). **B4's 7/7 images landed
in ECR** (#70 OIDC trust fix applied live; model-config bucket #74
applied; Depot billing resolved by operator). Phase D inputs: ACM cert for
app.prossimatech.com ISSUED (Hostinger CNAME path — their DNS editor has
no NS records, so subdomain delegation is out; PR #80). Next: D1 (ALB +
listener on the cert) → D2 (7 task defs) → D4 → chat-live. D0 (#77)
in flight: notion+microsoft+webhook ported; github + relocation remain.

### §9 D1 handoff (2026-08-19, latest state)

D1 = PR #80 (RENAMED to the full D1 scope; branch ws-4/d1-route53-zone):
zone + cert ALREADY APPLIED LIVE (cert **ISSUED**: app.prossimatech.com +
wildcard, arn ...certificate/7ef6f5b6-ff9f-46d3-a26f-c553dde9651f). Remaining
in-PR: ALB (public subnets, deletion protection), target groups, 443 listener
on the cert, ALB SG, README + Hostinger `app`→ALB CNAME instruction.
Hostinger path: NO NS records in their editor — CNAME-only. Open code PRs:
#77 (D0, ready), #81 (C7 code half) — gate D2, NOT D1. Session gotchas:
awscli arg-parser broken for several commands → use botocore
(PYTHONPATH=/usr/lib/python3/dist-packages/awscli); source ALL TF_VARs
(.env.aws-prod-opensearch/qdrant/redis.local) before applies; tunnels only
survive as run_in_background tasks.

**§9.1 Update (2026-08-20):** D1 continues as **PR #82** (replaces the
merged-in-error #80). All 8 review findings closed (1×GEN1 + 1×P1 + 6×P2);
the three scope additions beyond this section's list (80→443 redirect,
ALB-logs bucket, dormant-zone alias) and the connectors routing decision
(public ingress deferred to D2, wildcard-SAN host rule) are RECORDED on
#13 (issuecomment-5353035160); issue #13's DoD now expects pre-D2 **503**
with SNI-correct probes. Real `./tf.sh plan` = 17 add / 0 change / 4
destroy (the 4 = #78's pending Qdrant replacement — NOT D1).

### §8 correction (2026-08-19, later): C7 straddles — six of seven

The §8 "all six Phase C tickets" line refers to C1-C6; **C7 is the seventh
phase-C-labelled ticket and is NOT done**: its **infra half** (CloudFront +
OAC + the shared ACM cert) is D1-gated by design; its **code half — the
avatar publicUrl degraded fallback, the hard pre-`STORAGE_BACKEND=s3` gate —
is PR #81** (signed-URL fallback on the `public` object when
S3_PUBLIC_BASE_URL is unset, per the ticket's letter; see the amended
AGENTS.md work-history entry for the review-fix details). D0
(#77) is COMPLETE and ready for review. Pre-D2 code gates: merge #77 + #81.

---

## §10 D1 COMPLETE — public entrypoint live (2026-08-21)

D1 is applied, DoD-verified, and publicly reachable. The merge queue of
2026-08-20 landed everything through D1 (#83 CI gate → #77 D0 → #85 ECR
roll-latest fix → #82 D1 → #81 C7 code half; docs #86), followed by a
TARGETED terraform apply (D1 ALB/listeners/TG/alias + D0 buckets + C4
qdrant replacement; temporal drift deliberately excluded — see AGENTS.md
apply-targeting rule while PR #84 is parked).

**Verified live 2026-08-21:** `app.prossimatech.com` CNAME (Hostinger) →
ALB; TLS CN=app.prossimatech.com (Amazon, expires Mar-2027, auto-renews
via the ACM validation record); HTTPS → 503 over HTTP/2 (empty TG —
correct pre-D2); :80 → 301 https; both qdrant nodes running with data
volumes attached + termination guards restored; closing plan 0 add /
2 change / 0 destroy (only the parked C5 temporal drift).

**Next: D2 (issue #14) — ECS cluster + task definitions.** Inputs: the C5
cluster is reused; TG `prossima-prod-front-api` awaits first targets; ECR
images build per main push; outputs carry all service endpoints. The 503
turns 200 when front-api registers. C7's infra half (CloudFront + OAC) is
now unblocked and feeds the same D2 flip (STORAGE_BACKEND=s3).
