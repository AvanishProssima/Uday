# Uday.tt — Local Execution Plan (working personal instance)

> **Target:** login (WorkOS) + agents (LLM) + one connector (Google Drive), running locally.
> **Machine:** Windows 11 + WSL2 Ubuntu, **4GB RAM + 4GB swap** (hard ceiling ~3.3GB usable).
> **Repo:** `~/uday` (= `\\wsl.localhost\Ubuntu\home\uday\uday`).
> **Reality:** this repo *is* uday.prossimatech.com (Apache-2.0). Features already exist in code. The work is:
> boot it -> wire real SaaS creds -> run services. No feature re-implementation needed.
> Companion docs: `uday_local_setup_guide.md` (how-to), `uday_setup_progress.md` (solved bugs).

---

## Verified current state (probed this session)

| Item | Status |
|---|---|
| Docker containers | **ALL DOWN** (WSL restart) |
| DB tables | **0** across every DB (hard blocker) |
| Qdrant / Elasticsearch | not responding (down) |
| App services (3000/3001/3002/3006/5173) | none listening |
| Rust bins (`core-api`,`oauth`,`init_db`,`sqlite-worker`) | **BUILT** (expensive part done) |
| `sparkle/dist` | **BUILT** |
| `.env` infra vars | all set (REGION, DB URIs, QDRANT_CLUSTER_0_*, ES, CORE_API_KEY) |
| `.env` real creds | **BLANK**: `UDAY_MANAGED_OPENAI_API_KEY`, `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, `WORKOS_AUTHKIT_DOMAIN`, `WORKOS_ENVIRONMENT_ID`, `OAUTH_GOOGLE_DRIVE_CLIENT_ID/SECRET` |
| Memory available | ~3.3GB with infra down |

**Net:** nothing is broken in code. It's just down + unprovisioned. The two blockers are
(1) zero DB tables and (2) blank credentials.

---

## Session bootstrap (run in EVERY new Ubuntu shell before any command)

```bash
cd ~/uday
set -a; source .env; source .env.infra; set +a
export CXXFLAGS="-include cstdint"
export OPENSSL_NO_VENDOR=1
export CARGO_BUILD_JOBS=1
export MAKEFLAGS="-j1"
. "$HOME/.nvm/nvm.sh" && nvm use default
. "$HOME/.cargo/env"
```

---

## Architecture (so the phases make sense)

| Service | Lang | Port | Role |
|---|---|---|---|
| front-api | Node (Hono/esbuild) | 3000 | main API the browser talks to |
| front-spa | Node (Vite/React) | 5173 | browser UI |
| core-api | Rust | 3001 | agents, LLM calls, embeddings, data sources |
| oauth | Rust | 3006 | centralized OAuth manager (holds connector creds) |
| sqlite-worker | Rust | — | syncs DB-store |
| connectors | Node | 3002 | connector sync; every sync = a Temporal workflow |
| temporal | docker | 7233 | workflow engine for connectors |
| postgres / redis / qdrant / elasticsearch | docker | 5432/6379/6333/9200 | infra |

Key fact (from `connectors/src/lib/temporal.ts:54-59`): when `NODE_ENV` is NOT
production/staging, connectors connect to Temporal on **localhost:7233 by default**
— **no `TEMPORAL_*` address env vars needed** locally. Just run the temporal container.

---

## Phase 0 — Resurrect infrastructure  (no creds needed)

```bash
cd ~/uday
set -a; source .env.infra; set +a   # CRITICAL: source BEFORE up, or ES volume corrupts
docker compose up -d db redis qdrant_primary elasticsearch
# wait for ES health:
until [ "$(docker inspect -f '{{.State.Health.Status}}' dev-elasticsearch 2>/dev/null)" = "healthy" ]; do sleep 5; done
```

**Deliberately skip** `qdrant_secondary`, `apache-tika`, `kibana` to save ~600MB RAM.
(Add tika back only if syncing PDF/DOCX through Drive later.)

Verify:
```bash
psql "postgresql://dev:dev@localhost:5432/uday_front" -tAc "select 1"   # -> 1
curl -s -u elastic:devpassword http://localhost:9200/_cluster/health | grep status  # green/yellow
curl -s http://localhost:6333/collections                                          # lists c_openai_...
```

Errors to pre-empt:
- ES "unhealthy / failed to authenticate [kibana_system]" => corrupted volume from a prior
  boot without `.env.infra`. Fix: `docker compose rm -sf elasticsearch; docker volume rm uday_dev-elasticsearch; docker compose up -d elasticsearch` (fresh bootstrap).

---

## Phase 1 — Create DB tables  (THE hard blocker; no creds needed)

```bash
cd ~/uday/front      && ALLOW_UNSAFE_INITDB=true ./admin/init_db.sh --unsafe && ./admin/init_plans.sh --unsafe
cd ~/uday/connectors && ALLOW_UNSAFE_INITDB=true ./admin/init_db.sh --unsafe
cd ~/uday/core       && cargo run --bin init_db
```

`cargo run --bin init_db` is fast (binary built). `init_db.sh` builds no Rust.

**Verify (mandatory — these scripts print "success" even on failure, no `set -e`):**
```bash
for db in uday_front uday_connectors uday_api uday_oauth; do
  n=$(psql "postgresql://dev:dev@localhost:5432/$db" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';")
  echo "$db: $n tables"
done
```
Each must show **dozens**. If any is 0, that script silently failed — re-run it and read its output.

---

## Phase 2 — Rust core services  (no creds needed to BOOT)

Three terminals (or tmux), each with the session bootstrap sourced:
```bash
# core-api (3001)
cd ~/uday/core && cargo run --bin core-api
# oauth (3006)
cd ~/uday/core && cargo run --bin oauth
# sqlite-worker
cd ~/uday/core && CORE_API=http://localhost:3001 IS_LOCAL_DEV=1 \
  DATABASES_STORE_DATABASE_URI=postgresql://dev:dev@localhost:5432/uday_databases_store \
  CORE_API_KEY=soupinou HOSTNAME=loc cargo run --bin sqlite-worker
```
First launch of `oauth`/`sqlite-worker` compiles (single-threaded, ~2-5 min each; deps cached).
Verify: `curl -s http://localhost:3001/healthz` and the oauth log shows listening on 3006.

> RAM tip: these three Rust bins idle ~230MB total. Fine on 4GB now that builds are done.

---

## Phase 3 — Web layer  (no creds needed to BOOT)

```bash
cd ~/uday/front-api && npm run dev      # port 3000
cd ~/uday/front-spa && npm run dev:app  # port 5173
```
Verify: `curl -s http://localhost:3000/api/healthz`; open http://localhost:5173.
**UI loads now; login will fail until Phase 4.** That's expected.

Error to pre-empt: if front-api throws "X is required", add `X=` to `.env`, re-source, restart.

---

## Phase 4 — Real auth (WorkOS)  -> login works

1. Sign up free at dashboard.workos.com -> create an **AuthKit** app.
2. In AuthKit, set the application redirect URI to `http://localhost:3000/...`
   (match the front-api auth callback route) and note the domain `xxx.authkit.app`.
3. From the WorkOS dashboard copy: API Key, Client ID, Environment ID.
4. Fill `.env`:
   ```
   WORKOS_API_KEY=<...>
   WORKOS_CLIENT_ID=<...>
   WORKOS_AUTHKIT_DOMAIN=xxx.authkit.app
   WORKOS_ENVIRONMENT_ID=<...>
   ```
5. Restart core-api + front-api (re-source `.env`).
6. Test: http://localhost:5173 -> sign up -> **workspace created** = success.

Errors to pre-empt:
- redirect_400 / "redirect_uri mismatch" => the URI in WorkOS doesn't exactly match what the
  app sends. Copy the exact URI from the failing browser URL into WorkOS.
- Missing `WORKOS_ENVIRONMENT_ID` => redirect/auth flow 400s.

---

## Phase 5 — Agents (LLM)  -> chat works

Easiest: OpenAI prepaid (~$5). Add to `.env`:
```
UDAY_MANAGED_OPENAI_API_KEY=sk-...
```
Local alternative (no spend, slower):
```
UDAY_MANAGED_OPENAI_API_KEY=anything
UDAY_MANAGED_OPENAI_BASE_URL=http://localhost:11434/v1
```
(and run Ollama with a model + an embedding model). Restart core-api.

Test: create an Assistant -> send a message -> it replies; embeddings hit Qdrant.
> Use skill `uday-llm` here if wiring a non-default model/region.

---

## Phase 6 — Google Drive connector  -> docs become knowledge

Connectors' sync runs as **Temporal workflows**, so Temporal is mandatory.

### 6a. Run Temporal (its own compose; note version env vars it needs)
```bash
cd ~/uday/temporal
# set versions it references:
export TEMPORAL_VERSION=1.24.1
export POSTGRESQL_VERSION=15
export ELASTICSEARCH_VERSION=7.17.0
docker compose up -d   # temporal + temporal-postgresql + temporal-elasticsearch (256m heap)
```
- If `temporal-elasticsearch` misbehaves (same corruption bug as the main ES): wipe+recreate its
  volume the same way as Phase 0.
- Verify: `curl -s http://localhost:7233` (or `docker logs temporal` shows "default" namespace up).

### 6b. Set the Drive OAuth creds (consumed by the `oauth` Rust service)
Confirmed var names (from `core/src/oauth/providers/google_drive.rs:22-25`):
```
OAUTH_GOOGLE_DRIVE_CLIENT_ID=<google oauth client id>
OAUTH_GOOGLE_DRIVE_CLIENT_SECRET=<google oauth client secret>
```
Restart `oauth` after setting these.

### 6c. Register the Google Cloud OAuth app
- Google Cloud Console -> new project -> enable **Google Drive API** (+ Gmail API if wanted).
- OAuth consent screen -> "Testing" -> add yourself as a test user.
- Credentials -> OAuth client ID (Web). Authorized redirect URI: the Uday oauth callback
  (confirm the exact path from the connectors/oauth routes at runtime; register it in Google).
- Put the resulting client id/secret into the two vars above.

### 6d. Start connectors
```bash
cd ~/uday && set -a; source .env; set +a
cd connectors && ./admin/dev.sh    # port 3002, starts Express + Temporal workers
```
The workers auto-connect to Temporal on localhost:7233 (no `TEMPORAL_*` address config needed
locally). Verify: `curl -s http://localhost:3002/healthz`.

### 6e. Connect + sync
In the UI: Assistant knowledge -> add Google Drive -> OAuth -> pick a folder -> sync.
Success: files appear as data-source nodes; querying the assistant surfaces their content.
> Use skill `uday-temporal` if Temporal workflow issues arise.

---

## 4GB memory strategy (the binding constraint)

Steady-state estimates (Phases 0-5): postgres ~100 + redis ~15 + qdrant ~150 + ES ~700 +
3 Rust ~230 + front-api ~120 + front-spa ~200 = **~1.5GB**. Comfortable.

Phase 6 adds temporal ~300 + temporal-ES ~350 + connectors ~150 = **+0.8GB** -> tightest point.
Mitigations if you OOM here:
- Run Temporal with **postgres visibility only**: in `temporal/docker-compose.yml` set
  `ENABLE_ES=false` and drop the `elasticsearch` + `ES_*` bits (saves ~350MB). Visibility
  queries are slower but fine for one workspace.
- `cd front-spa && npm run build` and serve the static build instead of Vite dev (saves ~200MB)
  when you're not editing the UI.
- Stop `qdrant_secondary` permanently (already skipped).
- Close browsers/other apps; the earlier OOMs were during Rust *builds*, which are now done.

---

## Skills to invoke while executing

| Phase | Skill | When |
|---|---|---|
| 5 | `uday-llm` | wiring a non-default model/region/base-url |
| 6 | `uday-temporal` | Temporal/workers issues |
| 6 | `uday-db-migration` | if a schema change is ever needed |
| later | `uday-webhook-source` | adding a webhook-style connector |
| later | `uday-mcp-server` | adding an internal MCP integration |

---

## Standing gotchas (from solved history)

- `init_db.sh` / `init_dev_container.sh` have no `set -e` -> "success" lies. Always re-verify.
- ES volume corruption recurs if `.env.infra` isn't sourced before `docker compose up`.
- `QDRANT_URL=6333` (REST) stays; only `QDRANT_CLUSTER_0_URL=6334` (gRPC) for the Rust client.
- Heredoc with `<<'EOF'` suppresses `$(...)`; use `<<EOF` when generating secrets.
- `wsl --shutdown` is a Windows command, not Linux.

---

## Milestone meanings

- After Phase 3: stack boots, UI loads, `/api/healthz` green.
- After Phase 4: can sign up / log in / create a workspace.
- After Phase 5: can chat with an assistant.
- After Phase 6: assistant reads your Google Drive.
