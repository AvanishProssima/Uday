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
1. RDS PostgreSQL **14.x** (match local `postgres:14.1`), `db.t4g.small`
   (~1,500 max_connections headroom; `micro` is too tight for ~64 app conns),
   20 GB gp3, single-AZ, **private subnets only**, Publicly accessible = No.
2. Security group: inbound TCP 5432 only from the app VPC/subnets.
3. Create the **5 logical DBs**:
   ```sql
   CREATE DATABASE dust_front; CREATE DATABASE dust_connectors;
   CREATE DATABASE dust_api; CREATE DATABASE dust_oauth;
   CREATE DATABASE dust_databases_store;  -- orphaned; parity only
   ```
4. App user with full DDL+data on the 4 live DBs **and `CREATEDB`** (migration
   `:generate` builds a shadow DB):
   ```sql
   GRANT ALL ON DATABASE dust_front TO dust_app;  -- repeat per DB
   ```

### R2. Point `.env` at RDS  (you — has your password)
Replace the 5 DSNs with the RDS endpoint + `?sslmode=require`, and **add the 4
read-replica vars** (= primary; they are currently missing and front's replica
getter throws at runtime if a replica code-path runs). Keep a backup of the
current local-Docker values as `.env.local-docker`.

```bash
FRONT_DATABASE_URI=postgresql://dust_app:<pw>@<rds-host>:5432/dust_front?sslmode=require
FRONT_DATABASE_READ_REPLICA_URI=postgresql://dust_app:<pw>@<rds-host>:5432/dust_front?sslmode=require
CONNECTORS_DATABASE_URI=postgresql://dust_app:<pw>@<rds-host>:5432/dust_connectors?sslmode=require
CONNECTORS_DATABASE_READ_REPLICA_URI=postgresql://dust_app:<pw>@<rds-host>:5432/dust_connectors?sslmode=require
CORE_DATABASE_URI=postgresql://dust_app:<pw>@<rds-host>:5432/dust_api?sslmode=require
CORE_DATABASE_READ_REPLICA_URI=postgresql://dust_app:<pw>@<rds-host>:5432/dust_api?sslmode=require
OAUTH_DATABASE_URI=postgresql://dust_app:<pw>@<rds-host>:5432/dust_oauth?sslmode=require
OAUTH_DATABASE_READ_REPLICA_URI=postgresql://dust_app:<pw>@<rds-host>:5432/dust_oauth?sslmode=require
DATABASES_STORE_DATABASE_URI=postgresql://dust_app:<pw>@<rds-host>:5432/dust_databases_store?sslmode=require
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
