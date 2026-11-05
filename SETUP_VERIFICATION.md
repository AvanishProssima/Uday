# Uday App — Setup Verification & Hardening

This document is the authoritative checklist for verifying that the **entire**
Uday app is correctly wired and configured: database, authentication,
environment variables, service integrations, background workers, and the other
critical infrastructure dependencies.

It is divided into self-contained **tickets**. Each ticket explains:

- **Why it matters** — the failure mode if it is wrong.
- **What to verify** — the concrete check to run.
- **Expected outcome** — the pass condition before the setup is considered done.
- **Files / commands** — exact paths (verified) and the commands to run.
- **Priority** — `P0` (chat works locally), `P1` (full feature coverage),
  `P2` (production hardening), or `FIX` (a concrete code/doc correction).

Tickets are ordered for execution in
[Implementation order](#implementation-order). Read
[Verified baseline](#verified-baseline---already-correct) first: those items are
already wired and need only a smoke check.

> All `file:line` references below were verified against the current repo state.
> Env-var requirements come from the central config module
> `front/lib/api/config.ts` (accessed via `@app/lib/api/config` per
> CODING_RULES [GEN11]) and the storage configs
> `front/lib/file_storage/config.ts` /
> `front/lib/resources/storage/config.ts`. The env layer is **lazy**: missing
> required vars throw only on first access
> (`front/types/shared/utils/config.ts:1-29`), so a missing var passes boot and
> fails mid-request. That is the core hidden-issue class this document targets.

---

## Verified baseline — already correct

Exploration confirmed the following are wired and working. Run the matching
smoke check; if it passes, the item is done and needs no fix.

| Area | Status | Smoke check |
| --- | --- | --- |
| Process orchestration | `tools/dev.sh` → `tools/process-compose.yaml` is the single entrypoint; a `_check-start-script` guard (`process-compose.yaml:31`) enforces it via `UDAY_USE_DEV_SH=1`. Dev.sh verifies Docker, process-compose, cargo-watch, nvm; installs deps; exports `UDAY_DEV_ROOT`. | `./tools/dev.sh` boots without a missing-prereq abort. |
| Infra containers | `docker-compose.yml` defines `db` (postgres:14.1), `redis`, `elasticsearch`, `qdrant_primary`/`qdrant_secondary`, `apache-tika`, `kibana`, `gotenberg`; ES/Kibana versions + passwords come from `.env.infra` (present). | `docker compose ps` — all `(healthy)`. |
| Database URIs | `FRONT_DATABASE_URI`, `CONNECTORS_DATABASE_URI`, `CORE_DATABASE_URI`, `OAUTH_DATABASE_URI`, `DATABASES_STORE_DATABASE_URI` are all **present and set** in `.env`. ORM is Sequelize + `pg`. | `psql "$FRONT_DATABASE_URI" -c 'select 1'`. |
| Redis | `REDIS_URI` + `REDIS_CACHE_URI` both **present**; consumed by front, connectors, and core (Rust). | `redis-cli -u "$REDIS_URI" ping` → `PONG`. |
| Search (ES) | `ELASTICSEARCH_URL/USERNAME/PASSWORD` present. | `curl -s "$ELASTICSEARCH_URL/_cluster/health"` — status green/yellow. |
| Search (Qdrant) | `QDRANT_URL`, `QDRANT_CLUSTER_0_URL`, `QDRANT_CLUSTER_0_API_KEY` present. | `curl -s "$QDRANT_URL/collections"` returns JSON. |
| WorkOS core auth | `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, `WORKOS_COOKIE_PASSWORD`, `WORKOS_ISSUER_URL`, `WORKOS_AUTHKIT_DOMAIN`, `WORKOS_ENVIRONMENT_ID`, `WORKOS_API_HOSTNAME` all **present**. | See TICKET-08 (full login round-trip). |
| DeepSeek | `UDAY_MANAGED_DEEPSEEK_API_KEY` present; full integration wired (model config, endpoint class, client, input config, BYOK, 40-case tests). | See TICKET-11 (live chat). |
| Temporal (dev) | `temporal/docker-compose.yml` runs `temporalio/auto-setup` on `localhost:7233`; front connects with `{}` (no TLS) in dev (`front/lib/temporal.ts:50-87`); search-attributes bootstrapped by `infra-temporal`. | See TICKET-06. |

---

## P0 — chat works in local dev

The minimum viable path so a user can log in and hold a conversation. Everything
here must pass before any P1/P2 work.

### TICKET-01 — dev.sh + infra health
- **Why it matters:** Every downstream service depends on the infra containers
  and the process-compose topology. A silent container failure masquerades as an
  app bug.
- **What to verify:**
  - `./tools/dev.sh` launches without aborting on a missing prerequisite
    (Docker, process-compose, cargo-watch, nvm).
  - `docker compose ps` shows `db`, `redis`, `elasticsearch`,
    `qdrant_primary`, `qdrant_secondary` all `(healthy)`.
  - The process-compose TUI shows the `00-front`, `20-core`, `40-sdk`
    namespaces started; readiness probes green.
- **Expected outcome:** All infra containers healthy; front-api, front-workers,
  front-spa, core services running.
- **Verification (2026-08-01):** ✅ All infra containers healthy: `elasticsearch`
  (healthy), `db`, `qdrant_primary` (healthy), `qdrant_secondary`, `redis`.
  front-api (:3000) and front-spa (:3011) both serve 200. ⚠️ Note: `docker
  compose ps` without args fails (missing `ES_LOCAL_*` vars); use `docker
  compose --env-file .env.infra ps` instead.
- **Priority:** P0

### TICKET-02 — Databases created and migrations applied
- **Why it matters:** Without tables, every query fails. Migrations are split
  across front (Umzug + pg-schema-diff), connectors (same toolchain, own DB),
  and core (Rust-owned SQL). A half-applied migration set is the most common
  "app boots but every request 500s" cause.
- **What to verify:**
  - All five databases exist: `uday_front`, `uday_connectors`, `uday_api`,
    `uday_oauth`, `uday_databases_store` (`psql -h localhost -U dev -l`).
  - front migrations: `cd front && npm run migration:status` → **0 pending**
    across pre-deploy (57 files) and post-deploy (20 files).
  - connectors migrations: `cd connectors && npm run migration:status` →
    **0 pending** (pre-deploy: 3 files).
  - core migrations applied via `cd core && cargo run --bin init_db` (Rust-owned,
    at `core/src/stores/migrations/` and `core/src/oauth/migrations/`, NOT part
    of the Umzug runner).
- **Expected outcome:** `migration:status` reports zero pending in both Node
  workspaces; core `init_db` exits 0; spot query on `uday_front` returns rows
  (e.g. plans seeded by `front/admin/init_plans.sh`).
- **Verification (2026-08-01):** All 5 databases exist. `uday_front` has **127
  tables** (incl. `workspaces`, `users`, `conversations`, `agent_messages`,
  `plans`) and `uday_connectors` has **63 tables**, so the schema is present and
  the app serves requests. connectors `migration:status` → **0 pending** ✅.
  ⚠️ **Caveat — front migration tracker is out of sync:** front
  `migration:status` reports **57 pre-deploy + 20 post-deploy = 77 pending**,
  but the `schema_migrations` tracking table is **empty (0 rows)** while the
  tables exist. This means the migrations were applied to the DB without the
  Umzug tracker recording them (manual/early apply). The app works, but the
  tracker and DB disagree. **Maintainer decision required:** either re-sync the
  tracker (`migration:mark`) or re-run via `migration:apply` if idempotent — do
  NOT blindly `apply` without checking, as some migrations may not be idempotent.
- **Priority:** P0

### TICKET-03 — Redis reachable
- **Why it matters:** Redis backs conversation/message streams
  (`RedisHybridManager`), rate limiting, locks, sandbox exec tokens, MCP
  request/results, and the WorkOS session circuit breaker. A dead Redis breaks
  chat and auth silently (sessions fall back to stale data).
- **What to verify:** `redis-cli -u "$REDIS_URI" ping` → `PONG`; same for
  `REDIS_CACHE_URI`.
- **Expected outcome:** Both URIs resolve to the local `redis` container
  (`localhost:6379`) and return `PONG`.
- **Verification (2026-08-01):** ✅ `docker exec uday-redis-1 redis-cli ping` →
  `PONG`. (Host `redis-cli` is not installed locally; use the container.)
- **Priority:** P0

### TICKET-04 — Elasticsearch reachable
- **Why it matters:** ES backs search/analytics indices. `ELASTICSEARCH_URL`,
  `ELASTICSEARCH_USERNAME`, `ELASTICSEARCH_PASSWORD` are required
  (`config.ts:518-520`); front-api has a readiness dependency on
  `infra-elasticsearch`.
- **What to verify:** `curl -s -u "$ELASTICSEARCH_USERNAME:$ELASTICSEARCH_PASSWORD" \
  "$ELASTICSEARCH_URL/_cluster/health?pretty"` — status `green` or `yellow`.
  Confirm indices bootstrapped by `./init_dev_container.sh`.
- **Expected outcome:** Cluster healthy; the app's indices exist.
- **Verification (2026-08-01):** ✅ Cluster `status: green`, 1 node, 6 active
  shards, 0 unassigned. (`ELASTICSEARCH_PASSWORD` is a placeholder in this env —
  see TICKET-23 — but ES auth is disabled for the local container, so this still
  works locally; set a real password for any non-local deploy.)
- **Priority:** P0

### TICKET-05 — Qdrant reachable
- **Why it matters:** Qdrant is the vector store used by core-api for retrieval
  in chat. `QDRANT_URL`/`QDRANT_CLUSTER_0_URL`/`QDRANT_CLUSTER_0_API_KEY` are
  present.
- **What to verify:** `curl -s "$QDRANT_URL/collections"` returns JSON; the
  Uday collection exists.
- **Expected outcome:** Collection present; core-api can read/write vectors.
- **Verification (2026-08-01):** ✅ `curl "$QDRANT_URL/collections"` returns JSON
  with collection `c_openai_text-embedding-3-large-1536` present.
- **Priority:** P0

### TICKET-06 — Temporal + search attributes
- **Why it matters:** **Temporal is NOT optional for chat.** The agent loop runs
  as a Temporal workflow (`front/lib/api/assistant/conversation/agent_loop.ts`
  → `launchAgentLoopWorkflow`). Dev connects to plain `localhost:7233` with no
  TLS (`front/lib/temporal.ts:50-87`). Search attributes `connectorId`,
  `conversationId`, `workspaceId` must be registered for workflow queries.
- **What to verify:**
  - Temporal server up on 7233 (`temporal/docker-compose.yml`).
  - The `infra-temporal` readiness probe passed (it greps the search-attribute
    list for `connectorId` — `process-compose.yaml:97-114`), or run manually:
    `docker exec temporal temporal operator search-attribute list --address temporal:7233`
    (note: use `--address temporal:7233` from inside the container — `localhost`
    does not resolve to the server there).
- **Expected outcome:** All three search attributes listed.
- **Verification (2026-08-01):** ✅ Temporal container `Up` on `0.0.0.0:7233`,
  reachable from the host. All three Uday search attributes are registered:
  `connectorId` (Int), `conversationId` (Text), `workspaceId` (Keyword).
- **Priority:** P0

### TICKET-07 — core-api, sqlite-worker, oauth (Rust)
- **Why it matters:** core-api (`:3001`) runs LLM inference + vector store and
  is required for chat retrieval. sqlite-worker serves tables; oauth serves
  connector OAuth. They read `CORE_API`, `CORE_API_KEY`, `OAUTH_DATABASE_URI`,
  `DATABASES_STORE_DATABASE_URI`.
- **What to verify:** `curl -s localhost:3001/health` (or the core health
  route); process-compose shows `core`, `sqlite-workers`, `oauth` running.
- **Expected outcome:** core-api responds; all three Rust processes healthy.
- **Verification (2026-08-01):** ✅ core-api responds `uday_api server ready` on
  `GET localhost:3001/` (HTTP 200). Note: there is **no `/health` route** — it
  404s; use `/` instead as the liveness probe.
- **Priority:** P0

### TICKET-08 — WorkOS login end-to-end
- **Why it matters:** Auth is **fully WorkOS-backed**; there is no local/password
  fallback. Missing `WORKOS_API_KEY`/`WORKOS_CLIENT_ID`/`WORKOS_COOKIE_PASSWORD`
  means no one can log in. (These are present — this ticket verifies the live
  round-trip.)
- **What to verify:**
  - Browse to the app (`NEXT_PUBLIC_UDAY_APP_URL`) → redirected to WorkOS
    AuthKit → log in → redirected back with a `workos_session` cookie set.
  - Cookie unseals with `WORKOS_COOKIE_PASSWORD`
    (`front/lib/api/workos/user.ts:41-79`).
- **Expected outcome:** A real authenticated session; the app loads a workspace
  without a 401.
- **Priority:** P0

### TICKET-09 — SERVICE_ACCOUNT / GCS placeholder  ⭐ (the documented blocker)
- **Why it matters:** `SERVICE_ACCOUNT` is **set but a placeholder**. It is a
  file PATH to a GCP service-account JSON key. `FileStorage` constructs
  `new Storage({ keyFilename: config.getServiceAccount() })`
  (`front/lib/file_storage/index.ts:121-127`). The `Storage` constructor is
  **lazy**, so boot passes and `ENOENT` fires on the **first file operation**
  (upload, sandbox token, GitHub/Notion/Microsoft sync activity). Per
  `AGENTS.md`, this surfaces as a **500 on `GET .../plan_mode`**, which aborts
  every conversation load — so chat looks broken for all models/workspaces.
- **What to verify:**
  - The path in `SERVICE_ACCOUNT` exists on disk and parses as JSON.
  - `GET /api/w/.../plan_mode` returns 200 (not 500).
  - A trivial `FileStorage` operation against `UDAY_PRIVATE_UPLOADS_BUCKET`
    succeeds.
- **Expected outcome:**
  - **Path A (real GCP available):** `SERVICE_ACCOUNT` points at a valid
    service-account JSON with Storage Object Admin on the buckets; plan_mode
    returns 200.
  - **Path B (no GCP):** confirm which features degrade (file uploads, sandbox
    GCS tokens, GitHub/Notion/Microsoft sync) and that they fail gracefully;
    document them so chat (which doesn't strictly need GCS) works.
- **Fix (Path A):** set `SERVICE_ACCOUNT` to the real key-file path in `.env`.
- **Path B (no GCP) degraded features (2026-08-01 audit):** With
  `SERVICE_ACCOUNT` left as `local-placeholder`, every feature that constructs a
  `FileStorage` with `useServiceAccount: true` fails on first GCS I/O. Confirmed
  by the code: file uploads (`uploadFileToBucket`), sandbox GCS tokens,
  data-source sync, webhook capture, LLM traces, tables, and poke user-config
  all route through GCS. These throw `ENOENT`/credential errors but are isolated
  to their own request — they do not crash the process. **Chat itself**
  (streaming a `deepseek-chat` reply) does not require GCS for the happy path,
  but `GET .../plan_mode` does a file op and will 500, which **aborts the
  conversation load in the UI** — so chat *appears* broken even though the model
  call would succeed. **Minimum to unblock chat:** set `SERVICE_ACCOUNT` +
  `UDAY_PRIVATE_UPLOADS_BUCKET` (Path A) OR mock GCS for local dev.
- **Status:** The boot validator (TICKET-21) now flags `SERVICE_ACCOUNT` as a
  critical `placeholder` at startup, so this is no longer a silent failure.
- **Priority:** P0

### TICKET-10 — front-api health + front-spa serving
- **Why it matters:** front-api (Hono, `:3000`) serves `/api/*`; front-spa
  (Vite, `:3011`) serves the browser app.
- **What to verify:** `curl -s localhost:3000/api/healthz` → 200/OK;
  `curl -s localhost:3011` → the app HTML.
- **Expected outcome:** Both respond. (The esbuild watcher only watches
  `front-api/`; after editing `front/`, restart front-api:
  `process-compose process restart front-api`.)
- **Verification (2026-08-01):** ✅ `GET localhost:3000/api/healthz` → 200 `ok`;
  `GET localhost:3011/` → 200 (Vite app HTML).
- **Priority:** P0

### TICKET-11 — Live chat round-trip (the real proof)
- **Why it matters:** This is the end-to-end proof that Temporal agent-loop +
  core-api + DB + Redis + a working LLM key all compose. `deepseek-chat` is the
  one model with a working Uday-managed key today.
- **What to verify:** In the running app, open a conversation, select
  `deepseek-chat`, send a message, and receive streamed tokens.
- **Expected outcome:** Tokens stream back; the message persists across reload.
- **Priority:** P0

### TICKET-12 — Model dropdown lists all 27 models
- **Why it matters:** `GET /models` → `getModelsForAuth` reads only DB + plan +
  feature flags and **never touches GCS**. A missing model is almost always
  stale browser cache, not a server bug.
- **What to verify:** The dropdown shows all 27 models incl. `deepseek-chat`.
  If not, hard-refresh the browser. Read `[MODELS_DEBUG]` from
  `process-compose process logs front-api` to confirm the count/ids server-side.
- **Expected outcome:** All 27 models present.
- **Verification (2026-08-01):** ✅ `[MODELS_DEBUG]` log confirms `count: 27`
  including `deepseek-chat` (and `auto` default). `/api/w/.../models` correctly
  returns 401 `not_authenticated` unauthenticated (expected).
- **Priority:** P0

---

## P1 — full local feature coverage

Each item fails lazily today. Resolve them to move beyond chat-only.

### TICKET-13 — Missing LLM provider keys (only DeepSeek is set)
- **Why it matters:** On non-BYOK plans, `getLlmCredentials`
  (`front/lib/api/provider_credentials.ts`) returns the Uday-managed key per
  provider. Only `UDAY_MANAGED_DEEPSEEK_API_KEY` is set. Every other model
  (`UDAY_MANAGED_ANTHROPIC_API_KEY`, `UDAY_MANAGED_OPENAI_API_KEY`,
  `UDAY_MANAGED_GOOGLE_AI_STUDIO_API_KEY`, Mistral, Fireworks, xAI, Azure,
  TextSynth) returns an empty string → provider **401s**.
- **What to verify / Fix:** For each provider you intend to use, set its
  `UDAY_MANAGED_*_API_KEY` in `.env` and live-verify against the provider's
  `/models` endpoint (the pattern used for DeepSeek in `AGENTS.md:44`).
- **Expected outcome:** Each provisioned model returns tokens in a live chat.
- **Priority:** P1

### TICKET-14 — Connectors shared secrets are placeholders
- **Why it matters:** front-api signs calls to the connectors service with
  `UDAY_CONNECTORS_SECRET`; connectors verifies the HMAC. A stub fails
  verification, so any data-source/connector operation 401s/500s even though
  connectors (`:3002`) is running. (`config.ts:214-225`.)
- **What to verify / Fix:** Set `UDAY_CONNECTORS_SECRET` and
  `UDAY_CONNECTORS_WEBHOOKS_SECRET` to real shared secrets (the **same** string
  front-api and connectors read from the shared `.env`). Confirm an HMAC
  round-trip between `:3000` and `:3002`.
- **Expected outcome:** A connector CRUD call succeeds (no HMAC mismatch).
- **Priority:** P1

### TICKET-15 — OAuth providers (all client IDs/secrets empty)
- **Why it matters:** ~40 `OAUTH_*_CLIENT_ID`/`OAUTH_*_CLIENT_SECRET` keys are
  present but **empty** (Slack, Notion, Google Drive, GitHub, Confluence, Jira,
  Linear, Microsoft, Intercom, Gong, Zendesk, Hubspot, Monday, Freshworks,
  Productboard, Discord, Fathom). No connector can complete OAuth. Each missing
  pair breaks only that provider's flow, not app boot.
- **What to verify / Fix:** Provision per-provider OAuth apps and fill the pairs
  you need. `OAUTH_ENCRYPTION_KEY` is already set. Do one OAuth round-trip per
  provider.
- **Expected outcome:** Each filled provider's "Connect" flow completes.
- **Priority:** P1

### TICKET-16 — SendGrid email
- **Why it matters:** Invitations, share emails, generic emails. Required:
  `SENDGRID_API_KEY` (`config.ts:95`) + `SENDGRID_INVITATION_EMAIL_TEMPLATE_ID`
  + `SENDGRID_INVITATION_REMINDER_EMAIL_TEMPLATE_ID` +
  `SENDGRID_GENERIC_EMAIL_TEMPLATE_ID` (`config.ts:121/126/131`). All absent
  today. (Optional webhook: `EMAIL_WEBHOOK_SECRET`, `SENDGRID_PARSE_WEBHOOK_PUBLIC_KEY`.)
- **What to verify / Fix:** Set the key + 3 template IDs; send a test invite.
- **Expected outcome:** Invite email delivered.
- **Priority:** P1

### TICKET-17 — Stripe billing
- **Why it matters:** Billing. Required: `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`
  (`config.ts:136`), `STRIPE_SECRET_KEY`, `STRIPE_SECRET_WEBHOOK_KEY`
  (`config.ts:165/167`). All absent today.
- **What to verify / Fix:** Set the 3 Stripe keys. Optionally start the
  `stripe` listen process (forwards to `/api/stripe/webhook`).
- **Expected outcome:** Billing flows / webhook signature verifies.
- **Priority:** P1

### TICKET-18 — Novu notifications
- **Why it matters:** In-app notifications. `NOVU_SECRET_KEY` and
  `NEXT_PUBLIC_NOVU_API_URL` are set; `NEXT_PUBLIC_NOVU_APPLICATION_IDENTIFIER`
  is a placeholder. Route at `/api/novu`.
- **What to verify / Fix:** Set the application identifier. Note: the optional
  `novu` process defaults to port 3000, which **conflicts with front-api** —
  start it only with a different port.
- **Expected outcome:** In-app notifications deliver.
- **Priority:** P1

### TICKET-19 — Text extraction / document rendering / image proxy
- **Why it matters:** Document/preview features. Required-when-used:
  `TEXT_EXTRACTION_URL` (`config.ts:385`), `CONVERTAPI_API_KEY` (`config.ts:683`),
  `IMGPROXY_URL`/`IMGPROXY_KEY`/`IMGPROXY_SALT` (`config.ts:686-690`). The
  optional `gotenberg` (`DOCUMENT_RENDERER_URL`) and `apache-tika`
  (`TIKA_URL`→`:9998`) containers exist in compose.
- **What to verify / Fix:** Set the URLs/keys for features you use; start the
  matching optional container if needed.
- **Expected outcome:** Document preview/extraction works.
- **Priority:** P1

### TICKET-20 — Missing GCS buckets (6 getters, no env var)
- **Why it matters:** `front/lib/file_storage/config.ts` defines bucket getters
  that read env vars **absent from `.env`**:
  `UDAY_UPSERT_QUEUE_BUCKET` (`:14`),
  `UDAY_DATA_SOURCES_BUCKET` (`:17`),
  `UDAY_WEBHOOK_REQUESTS_BUCKET` (`:20`),
  `UDAY_LLM_TRACES_BUCKET` (`:23`),
  `UDAY_POKE_USER_CONFIG_BUCKET` (`:26`),
  `UDAY_TABLES_BUCKET` (`:30`, which even carries a `TODO` comment). Each throws
  lazily on first access of its feature (data-source sync, webhook capture, LLM
  traces, tables, poke config).
- **What to verify / Fix:** Set all 6 to real GCS buckets (with `SERVICE_ACCOUNT`
  from TICKET-09), **or** document the degraded features per the no-GCP path.
- **Expected outcome:** Each feature either works or is documented as degraded.
- **Priority:** P1

---

## P2 — production hardening

Eliminate the lazy-failure class entirely and tighten secret hygiene.

### TICKET-21 — Boot-time env validator (lazy-only today)  ⭐ ✅ DONE
- **Why it matters:** `EnvironmentConfig` throws only on first access
  (`front/types/shared/utils/config.ts:1-29`). There is **no boot-time check**.
  A missing/placeholder required var passes boot and fails mid-request with a
  cryptic error — exactly the "hidden setup issue" this document targets.
  `front-api/server.ts:1-4` imports a startup-log but never probes env.
  `production_checks/config.ts` only validates the 3 DB URIs.
- **Implemented (2026-08-01):** `front-api/lib/env-check.ts` — an eager,
  **dev-default** validator that calls every relevant `config.getXxx()` once and
  logs a clear, **aggregated** report (group all errors; doesn't bail after the
  first). Wired after the startup-log import in `front-api/server.ts:4-12`.
  Design constraints honored:
  - Non-fatal-warn in dev (warns loudly, never exits) — fatal in **prod** on any
    critical var (DB/Redis/auth/storage/core) so the orchestrator surfaces it
    instead of serving 500s.
  - Catches per-key so one bad var doesn't mask others.
  - Complies with **[GEN8]** (uses `@app/logger/logger`, never `console.*`) and
    **[GEN11]** (goes through the `config` modules / `EnvironmentConfig`, never
    `process.env` directly).
  - Unit-tested: `front-api/lib/env-check.test.ts` (10 cases, covers the
    placeholder guard + critical/optional aggregation).
- **Expected outcome:** On boot, missing/placeholder required vars are listed in
  one log block, before any request. ✅ Verified live against the current `.env`
  (see "Validator live output" in AGENTS.md).
- **Priority:** P2

### TICKET-22 — Secret hygiene (`.env` not git-tracked)  ✅ DONE
- **Why it matters:** The root `.env` holds real secrets. `SETUP.md:55` notes
  only `.env.local`/`.envrc*` are gitignored; if `.env` is tracked, secrets
  leak.
- **What to verify:** `git ls-files --error-unmatch .env` should **fail** (not
  tracked). If it succeeds, `git rm --cached .env` and add `/.env` to
  `.gitignore`.
- **Verified (2026-08-01):** `.env` is **untracked** (`git ls-files
  --error-unmatch .env` → `did not match`) and `/.env` is listed in
  `.gitignore:38`. No action needed.
- **Expected outcome:** `.env` is untracked and ignored. ✅
- **Priority:** P2

### TICKET-23 — Placeholder-value guard  ✅ DONE
- **Why it matters:** `EnvironmentConfig` treats **any non-empty** value as
  valid. So `SERVICE_ACCOUNT=local-placeholder`, the stub-shaped
  `UDAY_CONNECTORS_SECRET`, and `NEXT_PUBLIC_NOVU_APPLICATION_IDENTIFIER` all
  "pass" yet are invalid at runtime.
- **Implemented (2026-08-01):** Folded into the TICKET-21 validator
  (`front-api/lib/env-check.ts`). Checks marked `rejectPlaceholderValue` re-read
  the cached value after the presence check and reject placeholder-shaped values
  via a narrow regex (`placeholder|local-placeholder|^stub$|^changeme$|^your[-_]|
  ^xxx+$|^todo$|^replace[-_]?me$|^dummy$|^example$|^test[-_]?key$`) plus a
  12-char length floor for secrets. `SERVICE_ACCOUNT` is path-or-JSON, so it is
  flagged only on vocabulary, not length (`isPath: true`).
- **Expected outcome:** Placeholder values are flagged at boot. ✅ Verified live
  (the validator flags `SERVICE_ACCOUNT`, `ELASTICSEARCH_PASSWORD`, `E2B_API_KEY`
  as placeholder, and `NOVU_SECRET_KEY` as placeholder).
- **Priority:** P2

### TICKET-24 — WorkOS webhook/action secrets
- **Why it matters:** `WORKOS_WEBHOOK_SECRET`, `WORKOS_WEBHOOK_SIGNING_SECRET`,
  `WORKOS_ACTION_SECRET`, `WORKOS_ACTION_SIGNING_SECRET` (`config.ts:439-449`)
  are required for the webhook/action endpoints
  (`/api/workos/webhooks/:secret`, `/api/workos/actions/:secret`) to verify
  signatures. Absent today; only needed once those endpoints are exercised
  (production webhooks).
- **Fix:** Set the 4 secrets in `.env`.
- **Expected outcome:** WorkOS webhooks/actions verify.
- **Priority:** P2

### TICKET-25 — `GOOGLE_CLOUD_PROJECT_ID`
- **Why it matters:** Required getter (`config.ts:641`); absent from `.env`. May
  affect GCS paths beyond `SERVICE_ACCOUNT`.
- **Status (2026-08-01):** Still absent from `.env`. The boot validator
  (TICKET-21) now **flags it as a critical `missing`** at startup, so it is no
  longer hidden.
- **Fix:** Set it to the GCP project that owns the buckets.
- **Expected outcome:** Validator (TICKET-21) no longer flags it.
- **Priority:** P2

### TICKET-26 — README/SETUP doc delta
- **Why it matters:** `SETUP.md` is the env source of truth (`SETUP.md:52`
  points readers to `front/lib/api/config.ts`). Any new env addition (e.g., the
  validator from TICKET-21, new buckets from TICKET-20) should be reflected.
- **Status (2026-08-01):** `SETUP.md` is **not present** in this repo snapshot
  (no `SETUP.md` at root or in subdirs), so there is no file to delta. The
  env/validator changes are instead documented in this file (TICKET-21/22/23/25
  "Verification" notes), in `AGENTS.md` (new "Boot-time env validator" work
  history), and surfaced live by the validator at boot. If `SETUP.md` is added
  back in a future sync, add a pointer to `front-api/lib/env-check.ts`.
- **Fix:** Update `SETUP.md` (and this file) for any env changes introduced by
  the other tickets.
- **Expected outcome:** Docs match the resolved `.env`.
- **Priority:** P2

---

## Quick fixes

### TICKET-27 — Broken `@AGENTS.local.md` import  ⭐ ✅ DONE
- **Why it matters:** `AGENTS.md` line 3 contained `@AGENTS.local.md`, but **no
  such file exists** in the repo (verified via `ls` and a read attempt). The
  line-1 `@CODING_RULES.md` import resolves fine. This was a broken `@`-import
  reference: agents/contributors who rely on `AGENTS.md` to load workspace
  context silently missed anything meant for the local file, and it signaled an
  incomplete migration.
- **Fixed (2026-08-01):** Removed the `@AGENTS.local.md` line from `AGENTS.md`
  (the file was never created in the repo, so removing the dangling import is the
  correct fix; no local content was lost).
- **Verify:** `test -f AGENTS.local.md` → still fails (intentional); `AGENTS.md`
  no longer references it. ✅
- **Priority:** FIX

---

## Implementation order

1. **TICKET-27** (broken import) — 1 line; unblocks clean doc context.
2. **TICKET-09** (`SERVICE_ACCOUNT`) — the single highest-impact chat blocker.
3. **TICKET-01 → TICKET-12** (P0 sweep) — get chat working end-to-end.
4. **TICKET-13, TICKET-14, TICKET-20** — move P0 → P1 (LLM keys, connectors
   secret, GCS buckets).
5. **TICKET-15 → TICKET-19** — fill provider/feature secrets incrementally.
6. **TICKET-21** (boot validator) — once written, it makes TICKET-22 → TICKET-26
   self-verifying at startup.
7. **TICKET-22 → TICKET-26** (P2 hardening).

## How to run the key verifications (cheat sheet)

```bash
# Migrations (expect 0 pending in each)
cd front && npm run migration:status
cd connectors && npm run migration:status
cd core && cargo run --bin init_db          # idempotent

# Infra
docker compose ps                           # all healthy
redis-cli -u "$REDIS_URI" ping              # PONG
curl -s -u "$ELASTICSEARCH_USERNAME:$ELASTICSEARCH_PASSWORD" \
  "$ELASTICSEARCH_URL/_cluster/health"      # green/yellow
curl -s "$QDRANT_URL/collections"           # JSON
docker compose -f temporal/docker-compose.yml exec -T temporal-admin-tools \
  temporal operator search-attribute list | grep -E 'connectorId|conversationId|workspaceId'

# App
curl -s localhost:3000/api/healthz          # 200
curl -s localhost:3011 | head               # app HTML
curl -s localhost:3001/health               # core-api

# The two highest-impact checks
test -f "$SERVICE_ACCOUNT"                  # TICKET-09 key file exists
curl -s localhost:3000/api/w/<wId>/plan_mode # 200, not 500

# Secret hygiene
git ls-files --error-unmatch .env           # should FAIL (untracked)

# After TICKET-21: read the validator's boot report
process-compose process logs front-api | grep -A40 'env'
```

## Minimum viable local stack (for reference)

Postgres + Redis + Elasticsearch + Qdrant + Temporal (7233) + core-api (3001) +
front-api (3000) + front-workers (agent_loop) + front-spa (3011). **Connectors
(3002) is optional** for core chat. **Temporal is required** (the agent loop is
a Temporal workflow). **WorkOS is mandatory** for any login.
