# Uday.tt — Local Setup Guide (WSL2 Ubuntu)

> Run ALL commands from inside the **Ubuntu** terminal (Start menu → "Ubuntu", or `wsl` in PowerShell).
> Repo path in WSL: `~/uday` (= `/home/uday/uday`). Do NOT use `/mnt/c/...` for running services (too slow + wrong binaries).

---

## STEP 0 — Finish prep (one-time)

### 0.1 Open Ubuntu, verify tools
```bash
nvm use default          # should say "Now using node v24.16.0"
node -v                  # v24.16.0
rustc --version          # 1.97.x
cargo-watch -V
process-compose version
psql --version
```
If `nvm use default` fails, run:
```bash
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm alias default 24.16.0
```

### 0.2 Verify Docker works inside Ubuntu
```bash
docker ps
```
You should see the running containers (qdrant, redis, etc.).
If you get "command not found" or "Cannot connect to the Docker daemon":
→ Docker Desktop → Settings → Resources → WSL Integration → enable **Ubuntu** → Apply & restart.

### 0.3 npm install in the WSL repo (REQUIRED — do this even if you did it on Windows)
```bash
cd ~/uday
npm install --no-audit --no-fund
```
This takes 5–10 min. When done, `ls node_modules | wc -l` should show thousands.

---

## STEP 1 — Create your `.env` file (the critical step)

`front-api` reads env vars via `front/lib/api/config.ts`, which **throws on any missing required var**. There is no `.env.example` in the repo, so create one.

Create `~/uday/.env` and fill it. Two categories: **local stubs** (use as-is) and **real credentials** (you must supply).

```bash
# ---- .env : copy below this line into ~/uday/.env ----

# === PUBLIC URLs ===
NEXT_PUBLIC_UDAY_API_URL=http://localhost:3000
NEXT_PUBLIC_UDAY_APP_URL=http://localhost:3000
NEXT_PUBLIC_UDAY_STATIC_WEBSITE_URL=http://localhost:3000
UDAY_WEBHOOKS_PUBLIC_URL=http://localhost:3000
UDAY_AUTH_REDIRECT_BASE_URL=http://localhost:3000

# === DATABASES (created in Step 2) ===
FRONT_DATABASE_URI=postgresql://dev:dev@localhost:5432/uday_front
CONNECTORS_DATABASE_URI=postgresql://dev:dev@localhost:5432/uday_connectors
CORE_DATABASE_URI=postgresql://dev:dev@localhost:5432/uday_api
OAUTH_DATABASE_URI=postgresql://dev:dev@localhost:5432/uday_oauth
DATABASES_STORE_DATABASE_URI=postgresql://dev:dev@localhost:5432/uday_databases_store

# === REDIS ===
REDIS_URI=redis://localhost:6379
REDIS_CACHE_URI=redis://localhost:6379

# === INTERNAL SERVICES ===
CORE_API=http://localhost:3001
CORE_API_KEY=soupinou
OAUTH_API=http://localhost:3006
CONNECTORS_API=http://localhost:3002
UDAY_CONNECTORS_SECRET=local-connectors-secret-change-me
UDAY_CONNECTORS_WEBHOOKS_SECRET=local-webhooks-secret-change-me

# === SEARCH ===
QDRANT_URL=http://localhost:6333
QDRANT_USE_SHARDING=true
ELASTICSEARCH_URL=http://localhost:9200
ELASTICSEARCH_USERNAME=elastic
ELASTICSEARCH_PASSWORD=devpassword    # MUST match what you pass to docker compose (Step 2)

# === REGION / MISC ===
REGI ON=local
PORT=3000

# === RANDOM SECRETS (generate with: openssl rand -hex 32) ===
WORKOS_COOKIE_PASSWORD=REPLACE_WITH_32PLUS_RANDOM_CHARS_xxxxxxxxxxxxxxxx
UDAY_SANDBOX_JWT_SECRET=REPLACE_RANDOM
UDAY_INVITE_TOKEN_SECRET=REPLACE_RANDOM
UDAY_DEVELOPERS_SECRETS_SECRET=REPLACE_RANDOM
UDAY_MCP_SERVER_CREDENTIALS_SECRET=REPLACE_RANDOM
VIZ_JWT_SECRET=REPLACE_RANDOM
VIZ_PUBLIC_URL=http://localhost:3000
UDAY_DEVELOPERS_SECRETS_SECRET=REPLACE_RANDOM

# === STORAGE (dummy for boot; real uploads need GCS or a fork) ===
UDAY_UPLOAD_BUCKET=local-uploads-bucket
UDAY_PRIVATE_UPLOADS_BUCKET=local-private-uploads-bucket
EGRESS_PROXY_POLICY_BUCKET=local-egress-policy-bucket

# === REQUIRED REAL CREDENTIALS (platform will not fully work without these) ===
# WorkOS (login) — get from https://dashboard.workos.com
WORKOS_API_KEY=
WORKOS_CLIENT_ID=
WORKOS_ISSUER_URL=https://api.workos.com
WORKOS_AUTHKIT_DOMAIN=               # e.g. your-app.authkit.app
WORKOS_ENVIRONMENT_ID=

# LLM — at least one provider (OpenAI is easiest)
UDAY_MANAGED_OPENAI_API_KEY=
# Or self-hosted (Ollama/vLLM):
# UDAY_MANAGED_OPENAI_API_KEY=anything
# UDAY_MANAGED_OPENAI_BASE_URL=http://localhost:11434/v1

# E2B sandbox (dummy OK if no agent runs code)
E2B_API_KEY=local-dummy

# === OAUTH APPS (one per connector you want to use) ===
# Leave empty until you register each app (Step 8)
OAUTH_SLACK_CLIENT_ID=
OAUTH_SLACK_BOT_CLIENT_ID=
OAUTH_GOOGLE_DRIVE_CLIENT_ID=
OAUTH_NOTION_CLIENT_ID=
# ...secrets come from the same registrations
```

> **Reality check:** The `.env` above will get the **process to boot** and `/api/healthz` to respond.
> Actual **login** needs real WorkOS values. **Agents** need a real LLM key. **Connectors** need their OAuth apps. Everything throws only when its code path runs, so you can bring the stack up with dummies and fill real creds in incrementally.

Generate random secrets:
```bash
for i in 1 2 3 4 5 6; do openssl rand -hex 32; done
```

---

## STEP 2 — Start infrastructure containers

### 2.1 Set Elasticsearch vars (these feed `docker-compose.yml`)
Put them in your shell or a separate `~/uday/.env.infra` you source:
```bash
export ES_LOCAL_VERSION=8.16.0
export ES_LOCAL_CONTAINER_NAME=dev-elasticsearch
export ES_LOCAL_PORT=9200
export ES_LOCAL_HEAP_INIT=1g
export ES_LOCAL_HEAP_MAX=2g
export ELASTICSEARCH_PASSWORD=devpassword     # must match .env above
export KIBANA_LOCAL_PASSWORD=kibanapassword
export KIBANA_LOCAL_CONTAINER_NAME=dev-kibana
export KIBANA_LOCAL_PORT=5601
export KIBANA_ENCRYPTION_KEY=$(openssl rand -hex 16)
```
> Tip: save these into `~/uday/.env.infra` and `set -a; source ~/uday/.env.infra; set +a` each session.

### 2.2 Bring up the infra
```bash
cd ~/uday
docker compose up -d                              # postgres, redis, qdrant, elasticsearch
(cd temporal && docker compose up -d)             # temporal + its own pg/es (port 7233, UI 8080)
```
Verify:
```bash
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
```
You should see: postgres on 5432, redis 6379, qdrant 6333/6334, elasticsearch 9200, temporal 7233, temporal-ui 8080.

Check ES responds:
```bash
curl -u elastic:devpassword http://localhost:9200
```

---

## STEP 3 — Create databases + search indices (one-time)

This runs `init_dev_container.sh`, which creates 7 Postgres DBs, the Qdrant collection, and core ES indices.

```bash
cd ~/uday
./init_dev_container.sh
```
If any DB already exists it will error on that line — that's fine, ignore "database already exists".

Then set up tables (the script prints these at the end — run them):
```bash
cd ~/uday/front      && ./admin/init_db.sh --unsafe && ./admin/init_plans.sh --unsafe && cd ..
cd ~/uday/connectors && ./admin/init_db.sh --unsafe && cd ..
cd ~/uday/core       && cargo run --bin init_db && cd ..
```
> `init_db.sh --unsafe` refuses unless on git `main` and up to date. `--unsafe` bypasses that. If it still complains, set `ALLOW_UNSAFE_INITDB=true`.

---

## STEP 4 — Build shared libraries (sparkle + sdks/js)

`front-api` imports `@uday-tt/sparkle` and `@uday-tt/client`. Build them once:
```bash
cd ~/uday/sparkle && npm run build && cd ..
cd ~/uday/sdks/js && npm run build && cd ..   # if it has a build script; check package.json
```
> If `npm run build` doesn't exist for sdks/js, the workspace `npm install` already symlinked it — check `ls sdks/js/dist`.

---

## STEP 5 — Run the Core services (Rust)

Open **3 separate Ubuntu terminals** (or use tmux). In each, load env first:
```bash
cd ~/uday
set -a; source .env; source .env.infra; set +a
. "$HOME/.cargo/env"
```

Terminal A — **core-api** (port 3001):
```bash
cd ~/uday/core && cargo run --bin core-api
```
Terminal B — **oauth** (port 3006):
```bash
cd ~/uday/core && cargo run --bin oauth
```
Terminal C — **sqlite-worker** (no port; polls core-api):
```bash
cd ~/uday/core
CORE_API=http://localhost:3001 IS_LOCAL_DEV=1 \
DATABASES_STORE_DATABASE_URI=postgresql://dev:dev@localhost:5432/uday_databases_store \
CORE_API_KEY=soupinou HOSTNAME=loc \
cargo run --bin sqlite-worker
```
> First Rust build is slow (10–25 min, many deps). Subsequent builds are fast. Use `cargo watch -x 'run --bin core-api'` later for auto-reload.

Verify core-api is up:
```bash
curl http://localhost:3001/healthz    # or just check the log shows "listening on :3001"
```

---

## STEP 6 — Run Connectors (port 3002)

New terminal, load env, then:
```bash
cd ~/uday
set -a; source .env; set +a
cd connectors && ./admin/dev.sh
```
`dev.sh` runs `tsx ./src/start.ts -p 3002` (Express server + all connector Temporal workers).

Verify:
```bash
curl http://localhost:3002/healthz    # or watch logs for "listening on 3002"
```

---

## STEP 7 — Run front-api (port 3000)

New terminal, load env, then:
```bash
cd ~/uday
set -a; source .env; set +a
cd front-api && npm run dev
```
This runs the Hono API via esbuild. Watch for errors — if it throws on a missing env var, add it to `.env` and restart.

Verify:
```bash
curl http://localhost:3000/api/healthz
```
If you get a JSON health response → **front-api is live.** 🎉

---

## STEP 8 — Run front-spa (browser UI, port 5173)

New terminal, load env, then:
```bash
cd ~/uday
set -a; source .env; set +a
cd front-spa && npm run dev:app
```
Open **http://localhost:5173** in your browser.

> Login will fail until WorkOS creds in `.env` are real. That's expected at this stage.

---

## STEP 9 (later) — Connect the apps (Slack/Notion/Google Drive/Gmail)

For each provider, register your own OAuth app and put client ID + secret in `.env`:

| App | Register at | Env vars |
|---|---|---|
| Slack | https://api.slack.com/apps | `OAUTH_SLACK_CLIENT_ID`, `OAUTH_SLACK_BOT_CLIENT_ID` (+ secrets) |
| Google Drive + Gmail | Google Cloud Console → enable Drive API + Gmail API → OAuth consent (Testing mode) | `OAUTH_GOOGLE_DRIVE_CLIENT_ID` (+ secret) |
| Notion | https://www.notion.so/my-integrations | `OAUTH_NOTION_CLIENT_ID` (+ secret) |

Set redirect URIs to your host (e.g. `http://localhost:3000/...` — check `connectors/src/` for exact paths). Then in the running UI: **Connectors → Connect** each one.

---

## THE EASY WAY — use process-compose instead of manual terminals

Once Steps 0–3 are done (env + infra + DBs), you can replace Steps 5–8 with one command:
```bash
cd ~/uday
./tools/dev.sh
```
This runs process-compose with `tools/process-compose.yaml` and boots core → front-api → workers → connectors → spa with health-gated ordering, in one TUI.

⚠️ `dev.sh` requires `process-compose` and `cargo-watch` on PATH (✅ installed) and **all env vars exported in the shell that launches it**. So:
```bash
cd ~/uday
set -a; source .env; source .env.infra; set +a
. "$HOME/.cargo/env"
nvm use default
./tools/dev.sh
```

---

## Troubleshooting cheat-sheet

| Symptom | Fix |
|---|---|
| `nvm: command not found` in a new shell | `export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh"` |
| `error: environment variable X is required` at boot | Add `X=` to `.env`, re-source, restart service |
| core-api: "cannot connect to postgres" | Check `docker ps` shows postgres, DBs created (Step 3) |
| elasticsearch won't start | You forgot to `export ES_LOCAL_*` before `docker compose up` |
| `init_db.sh` refuses | Add `--unsafe`, or `export ALLOW_UNSAFE_INITDB=true` |
| Rust build OOM / very slow | It's normal first time; close other apps. Subsequent builds cached. |
| Login fails / redirect to WorkOS error | WorkOS creds missing or wrong in `.env` |
| Port already in use | `lsof -i :3000` (or the port) to find & kill, or stop the old service |
| `docker compose` not found in Ubuntu | Re-enable Docker Desktop WSL integration (Step 0.2) |

---

## Port reference

| Service | Port |
|---|---|
| front-api | 3000 |
| core-api | 3001 |
| connectors | 3002 |
| oauth | 3006 |
| front-spa (app) | 5173 |
| postgres | 5432 |
| redis | 6379 |
| qdrant | 6333 / 6334 |
| elasticsearch | 9200 |
| temporal | 7233 (+ UI 8080) |
| apache-tika (optional) | 9998 |
| gotenberg (optional) | 3100 |

---

## What "live" means at each milestone
- **After Step 7:** front-api process boots, `/api/healthz` responds. You can read code, hit endpoints.
- **After Step 8:** UI loads in browser (but login fails without WorkOS).
- **With WorkOS filled in:** you can sign up/in, create a workspace.
- **With LLM key filled in:** agents can run.
- **With OAuth apps (Step 9):** connectors (Slack/Notion/Drive/Gmail) connect and sync.

Come back with any specific error and I'll help unblock it.
