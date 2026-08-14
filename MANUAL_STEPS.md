# Manual Setup Steps — what the maintainer must do

This file is the **action list for the human operator**. The code/doc work in
this change is done (see `AGENTS.md` → "Boot-time env validator"); everything
below requires real credentials, GCP resources, or third-party accounts that only
the maintainer can provision. Edit `.env` for each, then restart front-api
(`process-compose process restart front-api`) and read the `[env-check]` boot
report to confirm it now shows fewer failures.

> The boot validator (`front-api/lib/env-check.ts`, TICKET-21/23) now flags
> every item below at startup — these are no longer silent failures. Treat a
> clean `[env-check]` report as the definition of "done".

---

## 🔴 P0 — unblock chat (do these first)

### 1. `SERVICE_ACCOUNT` — GCS authentication  (TICKET-09, the #1 blocker)
- **Why:** `FileStorage` builds the GCS client with `keyFilename:
  SERVICE_ACCOUNT`. A placeholder → `ENOENT` on the first file op → **500 on
  `GET .../plan_mode`** → conversation load aborts → chat looks broken for all
  models.
- **Two supported modes** (pick one — both satisfy the boot validator):

  **Mode A — Application Default Credentials (ADC), recommended for prod.**
  Set `GCP_USE_ADC=true`. The GCS client then ignores `SERVICE_ACCOUNT` and
  authenticates via ADC:
  - **Production (Cloud Run / GKE / GCE):** attach a Runtime Service Account
    with **Storage Object Admin** on the buckets via Workload Identity. The
    SDK auto-discovers the metadata server. **Do NOT set
    `GOOGLE_APPLICATION_CREDENTIALS`** in prod — it would point at a file the
    runtime doesn't have.
  - **Local dev:** run `gcloud auth application-default login` on a
    browser-equipped machine (the file lands at
    `~/.config/gcloud/application_default_credentials.json` on Linux/macOS, or
    `%APPDATA%\gcloud\application_default_credentials.json` on Windows). Then
    set `GOOGLE_APPLICATION_CREDENTIALS` to that path so the SDK can find it.
    Grant your personal Google account **Storage Object Admin** on each bucket
    (a project Owner already has it by inheritance).
  - ADC bypasses the `constraints/iam.disableServiceAccountKeyCreation` org
    policy because no JSON key is ever created.

  **Mode B — Service-account JSON key (legacy / when ADC isn't possible).**
  Create a service account with **Storage Object Admin** on the buckets,
  export its JSON key, and set `SERVICE_ACCOUNT` to the **absolute path** of
  that file (or the JSON contents inline). Requires
  `constraints/iam.disableServiceAccountKeyCreation` to be unenforced. Leave
  `GCP_USE_ADC` unset.
- **Then:** set `DUST_PRIVATE_UPLOADS_BUCKET` and the 6 buckets in P1 step 6.
  Code reference: `front/lib/file_storage/index.ts` (constructor),
  `front/lib/api/config.ts:getGcpUseAdc`.

### 2. `GOOGLE_CLOUD_PROJECT_ID`  (TICKET-25)
- **Why:** Required getter (`config.ts:641`); currently **missing**. The
  validator flags it critical.
- **Do:** Set to the GCP project ID that owns the buckets (e.g.
  `my-dust-dev-12345`).

### 3. `ELASTICSEARCH_PASSWORD` and `E2B_API_KEY` — replace placeholders  (TICKET-23)
- **Why:** Both are placeholder-shaped in `.env`. ES auth is disabled for the
  local container so ES works locally anyway, but a non-local deploy will break.
  `E2B_API_KEY` is required for sandboxes.
- **Do:** Set `ELASTICSEARCH_PASSWORD` to the real ES password (from
  `.env.infra` `ELASTICSEARCH_PASSWORD` / `KIBANA_LOCAL_PASSWORD`) — or keep the
  local container's no-auth setup and accept the dev-only caveat. Set
  `E2B_API_KEY` to a real E2B key (https://e2b.dev) if you use sandboxes.

### 4. front migration tracker reconciliation  (TICKET-02 caveat)
- **Why:** `dust_front` has all 127 tables (app works), but the
  `schema_migrations` tracker has **0 rows**, so `migration:status` reports 77
  "pending" that are actually already applied. This is a tracker/DB
  disagreement, not a missing schema.
- **Do (pick one):**
  - **Safe:** re-sync the tracker without re-running: investigate
    `npm run migration:mark:pre-deploy` / `:post-deploy` (marks applied without
    executing) — verify it matches the live schema first.
  - **Only if idempotent:** `npm run migration:apply` — but **review first**;
    some migrations may not be idempotent and could fail on existing objects.
- **Do nothing is also valid** for local dev (tables exist, app serves). Just be
  aware the "77 pending" is expected noise until reconciled.

---

## 🟡 P1 — full feature coverage (each only fails when its feature runs)

### 5. LLM provider keys  (TICKET-13)
Only `DUST_MANAGED_DEEPSEEK_API_KEY` is set. For each provider you want, add a
real key and live-verify against its `/models` endpoint:
- `DUST_MANAGED_ANTHROPIC_API_KEY`, `DUST_MANAGED_OPENAI_API_KEY`,
  `DUST_MANAGED_GOOGLE_AI_STUDIO_API_KEY`, `DUST_MANAGED_MISTRAL_API_KEY`,
  `DUST_MANAGED_FIREWORKS_API_KEY`, `DUST_MANAGED_XAI_API_KEY`,
  `DUST_MANAGED_TEXTSYNTH_API_KEY`, `DUST_MANAGED_AZURE_OPENAI_API_KEY` (+ the
  Azure endpoint `DUST_MANAGED_AZURE_OPENAI_ENDPOINT`).

### 6. The 6 missing GCS buckets  (TICKET-20)
Each has a getter but no env var; each throws lazily on first use of its feature:
- `DUST_DATA_SOURCES_BUCKET` — data-source sync
- `DUST_UPSERT_QUEUE_BUCKET` — upsert queue
- `DUST_WEBHOOK_REQUESTS_BUCKET` — webhook capture
- `DUST_LLM_TRACES_BUCKET` — LLM traces
- `DUST_POKE_USER_CONFIG_BUCKET` — poke user config
- `DUST_TABLES_BUCKET` — tables (has a `TODO` at `file_storage/config.ts:29`)
- **Do:** Create the buckets in GCS (needs `SERVICE_ACCOUNT` from P0-1) and set
  all 6 to real bucket names, **or** leave unset and accept those features are
  degraded in this env.

### 7. Connectors shared secrets  (TICKET-14)
`DUST_CONNECTORS_SECRET` and `DUST_CONNECTORS_WEBHOOKS_SECRET` are present but
verify they are the **same** string front-api and connectors read. A mismatch →
any connector CRUD 401s. Confirm an HMAC round-trip between `:3000` and `:3002`.

### 8. OAuth providers  (TICKET-15)
~40 `OAUTH_*_CLIENT_ID` / `OAUTH_*_CLIENT_SECRET` pairs are **empty** (Slack,
Notion, Google Drive, GitHub, Confluence, Jira, Linear, Microsoft, Intercom,
Gong, Zendesk, Hubspot, Monday, Freshworks, Productboard, Discord, Fathom).
Provision per-provider OAuth apps and fill the pairs you need. `OAUTH_ENCRYPTION_KEY`
is already set.

### 9. SendGrid email  (TICKET-16)
Set `SENDGRID_API_KEY` + `SENDGRID_INVITATION_EMAIL_TEMPLATE_ID` +
`SENDGRID_INVITATION_REMINDER_EMAIL_TEMPLATE_ID` +
`SENDGRID_GENERIC_EMAIL_TEMPLATE_ID` (all absent). Send a test invite.

### 10. Stripe billing  (TICKET-17)
Set `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`,
`STRIPE_SECRET_WEBHOOK_KEY` (all absent). Optionally run `stripe listen`
forwarding to `/api/stripe/webhook`.

### 11. Novu notifications  (TICKET-18)
`NOVU_SECRET_KEY` and `NEXT_PUBLIC_NOVU_API_URL` are set, but
`NEXT_PUBLIC_NOVU_APPLICATION_IDENTIFIER` is a placeholder and `NOVU_SECRET_KEY`
is placeholder-shaped — replace both with real Novu values. ⚠️ the `novu`
process defaults to port **3000, which conflicts with front-api** — start it on
a different port.

### 12. Text extraction / document rendering / image proxy  (TICKET-19)
Set when you use these features: `TEXT_EXTRACTION_URL`, `CONVERTAPI_API_KEY`,
`IMGPROXY_URL` / `IMGPROXY_KEY` / `IMGPROXY_SALT`. Optional containers
`gotenberg` (`DOCUMENT_RENDERER_URL`) and `apache-tika` (`TIKA_URL`→`:9998`)
already exist in `docker-compose.yml`.

---

## 🟢 P2 — production hardening

### 13. WorkOS webhook/action secrets  (TICKET-24)
Set `WORKOS_WEBHOOK_SECRET`, `WORKOS_WEBHOOK_SIGNING_SECRET`,
`WORKOS_ACTION_SECRET`, `WORKOS_ACTION_SIGNING_SECRET` — only needed once the
`/api/workos/webhooks/:secret` and `/api/workos/actions/:secret` endpoints are
exercised (production webhooks).

---

## 🟦 RDS Postgres cutover (SSL code is done; you own infra + env + migrations)

The **Phase 1 SSL code is complete and verified** across front, connectors, and
core (Rust) — see `AGENTS.md` → "RDS Postgres cutover". What remains is
provisioning, the `.env` DSN swap, and running migrations. The three runtimes
now support TLS and are **env-gated** so local Docker dev is unaffected:

| Env var        | Where            | Default (`require`/TLS)        | Local-Docker override |
|----------------|------------------|--------------------------------|------------------------|
| `DB_SSL`       | front, connectors | encrypt, no CA verify         | `DB_SSL=disable` *(set in `tools/process-compose.yaml`)* |
| `CORE_DB_TLS`  | core (Rust)      | rustls encrypt, no CA verify  | `CORE_DB_TLS=disable` *(set in `tools/process-compose.yaml`)* |

> ⚠️ **Do NOT set `DB_SSL=disable` or `CORE_DB_TLS=disable` in `.env` for RDS.**
> Those flags are local-Docker-only and already live in
> `tools/process-compose.yaml`. RDS must keep the default (TLS). Setting them
> globally would disable encryption to RDS.

### R1. Provision RDS  (you, AWS — before editing `.env`)
1. RDS PostgreSQL **16.x** (match the live instance's `16.14` — the local-Docker
   `14.1` is dev-only; do **not** provision 14), `db.t4g.small`
   (~1,500 max_connections headroom; `micro` is too tight for ~64 app conns),
   20 GB gp3, **private subnets only**, Publicly accessible = No. Single-AZ is
   the throwaway/dev instance shape; production is Multi-AZ — see **C1-RDS**.
2. Security group: inbound TCP 5432 only from the app VPC/subnets.
3. Create the role + the **5 logical DBs** with the **versioned script** — do NOT
   hand-run inline SQL (the old inline sequence ran `ALTER DATABASE … OWNER TO
   reminder_agent` before ever creating that role and omitted
   `dust_databases_store` from the ownership pass — it failed on the first
   statement). The script creates `reminder_agent` **first** (with `CREATEDB`,
   password via psql `-v`), then creates all 5 DBs and makes `reminder_agent`
   the **owner of each** — ownership is required because PostgreSQL 15+ `PUBLIC`
   no longer has `CREATE` on schema `public` (migrations would fail with
   `permission denied for schema public`), and pg-schema-diff requires the
   migrating role to own the objects it diffs:
   ```bash
   psql "postgresql://<master-user>:<pw>@<rds-host>:5432/postgres?sslmode=require" \
     -v app_password='<reminder_agent_pw>' \
     -f infra/aws/scripts/init-app-databases.sql   # ON_ERROR_STOP=1 — fail-closed
   ```

### R2. Point `.env` at RDS  (you — has your password)
Replace the 5 DSNs with the RDS endpoint + `?sslmode=require`, and **add the 4
read-replica vars** (= primary; they are currently missing and front's replica
getter throws at runtime if a replica code-path runs). Keep a backup of the
current local-Docker values as `.env.local-docker`.

```bash
FRONT_DATABASE_URI=postgresql://reminder_agent:<pw>@<rds-host>:5432/dust_front?sslmode=require
FRONT_DATABASE_READ_REPLICA_URI=postgresql://reminder_agent:<pw>@<rds-host>:5432/dust_front?sslmode=require
CONNECTORS_DATABASE_URI=postgresql://reminder_agent:<pw>@<rds-host>:5432/dust_connectors?sslmode=require
CONNECTORS_DATABASE_READ_REPLICA_URI=postgresql://reminder_agent:<pw>@<rds-host>:5432/dust_connectors?sslmode=require
CORE_DATABASE_URI=postgresql://reminder_agent:<pw>@<rds-host>:5432/dust_api?sslmode=require
CORE_DATABASE_READ_REPLICA_URI=postgresql://reminder_agent:<pw>@<rds-host>:5432/dust_api?sslmode=require
OAUTH_DATABASE_URI=postgresql://reminder_agent:<pw>@<rds-host>:5432/dust_oauth?sslmode=require
OAUTH_DATABASE_READ_REPLICA_URI=postgresql://reminder_agent:<pw>@<rds-host>:5432/dust_oauth?sslmode=require
DATABASES_STORE_DATABASE_URI=postgresql://reminder_agent:<pw>@<rds-host>:5432/dust_databases_store?sslmode=require
```
> front/connectors get SSL **both** ways: `?sslmode=require` in the URI (covers
> `psql` migrations) **and** the Sequelize `dialectOptions.ssl` (now the default
> TLS via `DB_SSL` unset). The two are consistent.

### R3. Apply schema to RDS  (run once `.env` points at RDS — fresh empty DBs)
```bash
npm -w front run migration:apply        # ~57 pre + ~20 post on dust_front
npm -w connectors run migration:apply   # 3 pre-deploy on dust_connectors
( cd core && cargo run --bin init_db )   # CREATE TABLE IF NOT EXISTS on dust_api + dust_oauth (idempotent)
# optional seed: front/admin/init_plans.sh
```
> Fresh empty RDS = clean `schema_migrations` ledger (resolves the local
> tracker/DB disagreement in P0-4). front migrations are mostly **not**
> idempotent, so only run against the empty RDS — do NOT re-run against the
> messy local DB.

### R4. Verify the cutover
- `psql "<FRONT_DATABASE_URI>" -c 'select 1'` from an app host (SSL + SG).
- `psql "<FRONT_DATABASE_URI>" -c 'show ssl'` → `on`.
- `npm -w front run migration:status` → 0 pending; `npm -w connectors run migration:status` → 0 pending.
- `dust_front` ~127 tables; `dust_connectors` ~63; core tables in `dust_api`/`dust_oauth`.
- `process-compose process restart front-api` → `[env-check]` clean → `GET :3000/api/healthz` 200.
- `process-compose process restart core-api` → `GET :3001/` → `dust_api server ready`.
- `[MODELS_DEBUG]` still returns 27 models incl. `deepseek-chat`.

### R5. Rollback (if cutover fails)
Restore `.env` from `.env.local-docker` (points DSNs back at Docker). Restart
front-api / core-api / connectors. The SSL code is backward-compatible: local
Docker uses the `=disable` flags in `process-compose.yaml`. Delete the RDS
instance/DBs if the cutover failed before traffic (or take a snapshot first if
the DB will hold data).

---

## 🟦 Phase C — Greenfield production RDS in the foundation VPC (TICKET-C1 / GitHub #7)

> **Decision (2026-08-10):** `reminder-agent-prod` (the current ap-southeast-2
> instance) is a **throwaway test DB**. The production RDS is a **greenfield
> create in the B1 foundation VPC**, NOT a `terraform import` of the existing
> instance. *(2026-08-14: the contradictions this section originally flagged are
> resolved — `TICKET-C1` now specifies fresh-create Path A (merged #45), and the
> V2b plan is stamped **HISTORICAL** with a known-stale delta list. This runbook
> and the tickets file are the operative sources; issue #7 is retitled to
> Path A.)*
>
> **Why greenfield is lower risk than the import the plan originally assumed:**
> the test DB lives in the **default** VPC and is `PubliclyAccessible=true`; RDS
> cannot change VPCs in-place, so an import would have forced a
> snapshot/restore maintenance window anyway. Greenfield sidesteps that, carries
> no live data to corrupt, has no drift to reconcile, and starts a clean
> `schema_migrations` ledger. `terraform destroy` is safe until the DB holds
> real data — so the Phase C "blast radius HIGH / never destroy" warning does
> **not** apply to this C1 (it does apply once data lands).
>
> **The TLS code is already done** (`DB_SSL` / `CORE_DB_TLS` env-gating landed
> 2026-08-01) — no new DB code in Phase C. This section is IaC + `.env` + a
> migration re-run.

### C1-RDS. Provision greenfield RDS  (Terraform — create, not import)

The foundation VPC + private subnets + KMS CMK already exist in `infra/aws/`
(B1). Create inside that stack:

1. **`aws_db_subnet_group`** across ≥2 of the B1 **private** subnets (Multi-AZ
   requires ≥2 AZs; the foundation has 3). **Never** the public subnets.
2. **`aws_db_instance.primary`** — greenfield create:
   - Engine **PostgreSQL 16.x** (match the live test DB's `16.14` — the app has
     been running on 16; do **not** downgrade to the local-Docker `14.1`).
   - `multi_az = true`, `storage_encrypted = true`,
     `kms_key_id = aws_kms_key.foundation.arn`
     (**reuse the B1 CMK**). C1-RDS lives in the same `infra/aws` stack that
     defines `resource "aws_kms_key" "foundation"`, so reference it directly;
     the key policy grants the account, so RDS can use it. Do not create a
     per-service key. **If C1-RDS is moved to a separate Terraform root**,
     define a `data "terraform_remote_state" "foundation" {}` there and use
     `data.terraform_remote_state.foundation.outputs.foundation_kms_key_arn`
     (the output exists in `infra/aws/outputs.tf`).
   - `backup_retention_period = 30` (PITR), `publicly_accessible = false`,
     `deletion_protection = true` (once it holds data; `false` until then so a
     pre-traffic destroy is possible).
   - Instance class: `db.t4g.small` for dev, or `db.m7g.large` to match the test
     instance.
   - SG: inbound TCP 5432 **only from the app** — the ECS task SG (lands in D2);
     until then allow from `var.vpc_cidr`. **Never `0.0.0.0/0`.**
3. **`aws_db_instance.replica`** — read replica, same subnet group, different AZ.
   This becomes the **real** `*_READ_REPLICA_URI` (the `.env` replicas currently
   all point at the primary).
4. **5 logical DBs + make `reminder_agent` the owner of each** (same DBs as R1 step 3:
   `dust_front`, `dust_connectors`, `dust_api`, `dust_oauth`,
   `dust_databases_store`). **Owner, not just `GRANT … ON DATABASE`** —
   PostgreSQL 16 revoked `CREATE` on `public` from `PUBLIC`, so a non-owner role
   cannot run migrations (`CREATE TABLE` → `permission denied for schema
   public`), and pg-schema-diff requires the migrating role to own the objects it
   diffs. Same `ALTER DATABASE … OWNER TO reminder_agent;` per DB as R1 step 4.

### C1-ENV. Point `.env` at the new RDS  (when the app is ready to use it)

Same DSN swap as **R2**, new endpoint, `?sslmode=require` on every DSN, and the
4 read-replica URIs → the **replica** host. **Do NOT set** `DB_SSL=disable` or
`CORE_DB_TLS=disable` in `.env` for RDS — those are local-Docker-only (they live
in `tools/process-compose.yaml`); RDS keeps the default (TLS).

### C1-MIGRATE. Fresh schema on the new RDS  (clean ledger)

Same as **R3** — fresh empty DBs so the `schema_migrations` ledger is clean.
front migrations are mostly **not** idempotent, so only run against the empty
new RDS:
```bash
npm -w front run migration:apply
npm -w connectors run migration:apply
( cd core && cargo run --bin init_db )   # assert CORE + OAUTH URIs non-empty — init_db.rs:12 silently no-ops if missing
```

### C1-VERIFY
- `terraform plan` after apply → **no changes** (no import drift to reconcile).
- `psql "<FRONT_DATABASE_URI>" -c 'show ssl'` → `on`.
- Replica reachable: `SELECT * FROM pg_stat_replication;` on primary lists it.
- `npm -w front run migration:status` → 0 pending; same for connectors.
- `process-compose process restart front-api` → `[env-check]` clean → `GET :3000/api/healthz` 200.

### C1-ROLLBACK (pre-traffic only) — the real break-glass sequence
A plain `terraform destroy` **cannot run as-is**: the merged `infra/aws/rds.tf`
sets `lifecycle.prevent_destroy = true` on the primary, deletion protection is
on by default, and a final snapshot is retained by default — deliberately
fail-closed. The actual pre-traffic teardown:
1. **In code**, temporarily remove the `prevent_destroy` lifecycle block on
   `aws_db_instance.primary` (Terraform forbids a variable there — it must be a
   literal flip).
2. Set the teardown variables: `db_deletion_protection = false` and
   `db_skip_final_snapshot = true` (the replica always skips).
3. `terraform apply` (accepts the guard removal) → `terraform destroy`.
4. **Restore the guardrails in code** (revert 1–2) in the same change — never
   leave the module destroyable.

Once the DB holds real data: keep the guards ON and use point-in-time recovery
(not destroy) for rollback.

### Residual risk (read before apply)
Greenfield is **materially lower risk than the import** the plan assumed — but
not zero:
- **Postgres 16 vs the plan's 14:** local Docker is `postgres:14.1`; this RDS is
  `16.x` (a major-version jump from local dev). SQL migrations are
  version-tolerant, but run the full migration set against the **empty 16.x DB
  first** and confirm 0 pending before flipping traffic.
- **Test-DB data:** if `reminder-agent-prod` holds anything you want to keep,
  `pg_dump | psql` it across **before** the `.env` flip — after the flip it
  stops receiving writes.
- **SG / KMS on first apply:** a too-open SG (`0.0.0.0/0` on 5432) or a CMK the
  RDS service can't use will block the create. The foundation CMK grants the
  account so RDS can use it; scope the SG to the app, not the world.

---

## ✅ Already done (no action needed)

- **TICKET-21/23** — boot-time env validator + placeholder guard: built, wired,
  tested. (`front-api/lib/env-check.ts`)
- **TICKET-22** — `.env` is untracked and gitignored (`.gitignore:38`).
- **TICKET-27** — broken `@AGENTS.local.md` import removed from `AGENTS.md`.
- **P0 sweep** — infra/DB/Redis/ES/Qdrant/Temporal/core-api all verified live;
  see `SETUP_VERIFICATION.md` "Verification (2026-08-01)" notes per ticket.

## Verification cheat-sheet (after editing `.env`)

```bash
process-compose process restart front-api
process-compose process logs front-api | grep -A40 env-check
# A clean report = "[env-check] all checked environment variables are set and non-placeholder"
```
