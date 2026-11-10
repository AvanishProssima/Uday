# Local Development Setup

This guide gets a new contributor from a fresh clone to a running dev stack.
Everything here is automated by existing scripts — you should not need to do any
manual wiring beyond installing prerequisites and providing environment variables.

The stack is macOS / Linux / WSL2 only (the dev scripts are bash and rely on
`nvm` + Homebrew). It is a polyglot monorepo:

| Service        | Lang | What it is                                  |
| -------------- | ---- | ------------------------------------------- |
| `front`        | TS   | Business logic, React components, workers   |
| `front-api`    | TS   | HTTP API (Hono) — serves `/api/*` on :3000  |
| `front-spa`    | TS   | Browser app + poke (Next)                   |
| `connectors`   | TS   | Connector service + Temporal workers (:3002)|
| `core`         | Rust | core-api (:3001), sqlite-worker, oauth      |
| `sparkle`      | TS   | Design system (build target, not a server)  |
| `sdks/js`      | TS   | TypeScript SDK (build target)               |

## 1. Prerequisites

Install once:

- **Node 24.x** via [nvm](https://github.com/nvm-sh/nvm). The version is pinned in
  `.nvmrc` (currently `24.16.0`). `tools/dev.sh` runs `nvm install` for you, so
  `~/.nvm/nvm.sh` must exist.
- **npm 11.x** (the repo pins `npm@11.11.0` via `packageManager`). Enable corepack
  once: `corepack enable`.
- **Rust toolchain** (stable) — required to build `core/`.
- **Docker** (Docker Desktop or OrbStack), running. All infrastructure
  (Postgres, Redis, Elasticsearch, Qdrant, Temporal) runs in Docker.
- **process-compose**: `brew install f1bonacc1/tap/process-compose`
- **cargo-watch** (live reload for Rust services): `cargo install cargo-watch`

`tools/dev.sh` checks for Docker, process-compose and cargo-watch and exits with
the install command if any is missing.

## 2. Environment variables

There is **no committed `.env` template**. You need two kinds of env config:

1. **Infrastructure defaults** — already committed in `.env.infra` (Elasticsearch
   version, local dev passwords like `ELASTICSEARCH_PASSWORD=devpassword`, Kibana
   keys). Docker Compose reads these. You do not edit this.
2. **Application secrets** — live in the root `.env` (LLM provider keys, WorkOS,
   Stripe, SendGrid, OAuth client IDs, JWT secrets, etc.). This file is **not**
   shared in git. Get it from a teammate or the internal
   **"Runbook - Local Dev setup"** Notion page, and drop it at the repo root as `.env`.

Personal overrides go in `.env.local` (gitignored). The app reads env lazily; many
vars are optional and only needed for specific features (see `front/lib/api/config.ts`
for the full, authoritative list of what is read).

> Security: before pushing, confirm the root `.env` is **not** tracked by git. Only
> `.env.local`, `.envrc`, and `.envrc.local` are listed in `.gitignore`. If `.env`
> is tracked, untrack it (`git rm --cached .env`) and add `/.env` to `.gitignore`.

## 3. First-time setup (do once)

These one-time steps create the databases, search indices, and seed data. Run them
from the repo root.

```bash
# 1. Start infrastructure containers (db, redis, ES, qdrant) so the init scripts
#    can connect. `tools/dev.sh` also does this, but starting infra first lets the
#    one-time bootstrap run cleanly.
docker compose up -d db redis elasticsearch qdrant_primary qdrant_secondary

# 2. Create the Postgres databases, the Qdrant collection, and the Elasticsearch
#    indices. (Requires `cargo` because it runs core binaries.)
./init_dev_container.sh
```

`init_dev_container.sh` prints the remaining follow-up commands at the end:

```bash
# 3. Create tables + seed plans. `--unsafe` bypasses the "must be on main & clean"
#    guard that protects production; it is required for local dev branches.
cd front  && ./admin/init_db.sh   --unsafe && cd -
cd front  && ./admin/init_plans.sh --unsafe && cd -
cd connectors && npm run migration:apply && cd -
cd core   && cargo run --bin init_db && cd -
```

Notes:
- `front/admin/init_db.sh` refuses to run unless you are on `main` and up to date
  with `origin/main`, **unless** you pass `--unsafe` (or set `ALLOW_UNSAFE_INITDB=true`).
  Always use `--unsafe` locally.
- To wipe and recreate everything: `./init_dev_container.sh --reset-db`, then repeat step 3.

## 4. Daily run

```bash
./tools/dev.sh
```

This single command does everything: selects the Node version via nvm, clears stale
SDK build artifacts, runs `npm install` for all workspaces, and launches
**process-compose** with `tools/process-compose.yaml`. process-compose then brings up:

- infra (Docker: Postgres, Redis, ES, Qdrant, Temporal + search-attribute bootstrap),
- SDK build watchers (`sparkle`, `sdks/js`) — readiness gates for the app,
- core Rust services with live reload (`core-api`, `sqlite-worker`, `oauth`),
- the app: `front-api`, `front-workers`, `connectors`, `front-spa`, `front-poke`.

> Always run `tools/dev.sh`, never `process-compose` directly. A guard process
> (`_check-start-script`) fails the launch if you skip the wrapper, because the
> wrapper sets up nvm, clears stale artifacts, and installs deps.

The process-compose TUI lets you start/stop/restart individual services and view
per-service logs. Closing the TUI stops all managed processes.

## 5. Ports

| Port | Service        | Check                              |
| ---- | -------------- | ---------------------------------- |
| 3000 | front-api      | `curl localhost:3000/api/healthz`  |
| 3001 | core-api       | Rust service                       |
| 3002 | connectors     | Connector API                      |
| 5432 | postgres       | `dev:dev`                          |
| 6379 | redis          |                                    |
| 9200 | elasticsearch  | user `elastic` / pw from `.env.infra` |
| 6333 | qdrant         |                                    |
| 7233 | temporal       |                                    |

The browser app is served by `front-spa`; its URL is `NEXT_PUBLIC_UDAY_APP_URL`
(set in your `.env`).

## 6. Tests, type-check, lint

```bash
# front tests (watch mode)
cd front && ./admin/test.sh              # or: npm run test -- <file>

# connectors tests (requires a test DB URI)
cd connectors && ./admin/test.sh         # needs TEST_CONNECTORS_DATABASE_URI

# core tests
cd core && cargo test

# type-check the front workspace
cd front && npx tsgo --noEmit

# format / lint changed files (Biome) — run from repo root
npm run format:changed
```

## 7. Common gotchas

- **"ERROR: Run tools/dev.sh instead of invoking process-compose directly"** — you
  launched process-compose without the wrapper. Use `./tools/dev.sh`.
- **Docker not running** — start Docker Desktop / OrbStack first.
- **`nvm: command not found`** — `tools/dev.sh` sources `~/.nvm/nvm.sh`; install nvm.
- **init_db.sh aborts with "Not on main branch"** — pass `--unsafe` for local dev.
- **Elasticsearch won't start / OOM** — give Docker enough memory; the ES heap is
  `512m` (see `.env.infra`). Raise `ES_LOCAL_HEAP_MAX` if needed.
- **Stale SDK errors after switching branches** — `tools/dev.sh` clears
  `sdks/js/dist`; if you bypass it, run `rm -rf sdks/js/dist` manually.

## 8. Optional services

Disabled by default in process-compose (start from the TUI or REST as needed):
`marketing-site`, `sparkle-storybook`, `viz`, browser extensions, `ngrok` (for
Slack/webhooks), `stripe` CLI (billing webhooks), `apache-tika` (text extraction),
`kibana` (ES UI), `gotenberg` (document preview), `novu` (notifications).
