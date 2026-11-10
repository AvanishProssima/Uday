# Uday Local Setup — Progress & Context (Reference for New Sessions)

> **Machine:** Windows 11 laptop, 5.85 GB total RAM (very constrained).
> **WSL2 Ubuntu** at `~/uday` (= `\\wsl.localhost\Ubuntu\home\uday\uday` from Windows).
> **Toolchain:** Node v24.16.0 (nvm), Rust stable, GCC 15, Docker Desktop with WSL integration.
> Last updated: session that got through ES-index creation + Qdrant collection.

---

## 1. Critical environment constraints (READ FIRST)

- **WSL RAM: 4 GB + 4 GB swap**, set in `C:\Users\7CIN\.wslconfig`:
  ```ini
  [wsl2]
  memory=4GB
  swap=4GB
  processors=4
  ```
- **`vm.max_map_count=262144`** persisted via `/etc/wsl.conf` (for Elasticsearch).
- **Cargo MUST run single-threaded** or the build OOM-kills `rustc`. Every cargo shell needs:
  ```bash
  export CXXFLAGS="-include cstdint"          # GCC 15 fix for sentencepiece-sys
  export OPENSSL_NO_VENDOR=1                   # use system openssl (libssl-dev + pkg-config installed)
  export CARGO_BUILD_JOBS=1
  export MAKEFLAGS="-j1"
  ```
  **DO NOT** also set `CFLAGS="-include cstdint"` — `<cstdint>` is C++ only and breaks cmake's C compiler test.
- For very heavy builds (e.g. `core-api`), may need to `docker stop dev-elasticsearch` to free ~700 MB, then restart after.

---

## 2. Problems already solved (don't redo)

| Symptom | Root cause | Fix |
|---|---|---|
| `sentencepiece-sys` compile error: `'uint32_t' does not name a type` | GCC 15 stopped transitively including `<cstdint>` | `export CXXFLAGS="-include cstdint"` |
| `cmake` C compiler test fails: `fatal error: cstdint: No such file` | `CFLAGS` was also set to `-include cstdint` (C++ header in C) | Only set `CXXFLAGS`, never `CFLAGS` |
| `REGION is required but not set` | `.env` missing `REGION=local` | Added `REGION=local` to `.env` |
| `dev-elasticsearch` exits "unhealthy" + logs spam `failed to authenticate user [kibana_system]` | ES volume bootstrapped earlier without `ES_LOCAL_*` vars; password mismatch persisted in volume | `docker compose rm -sf elasticsearch; docker volume rm uday_dev-elasticsearch; docker compose up -d elasticsearch` (fresh bootstrap with correct `ELASTIC_PASSWORD=devpassword`) |
| `rustc` killed, `signal: 9, SIGKILL` mid-build | OOM — WSL had only 2.8 GB | `.wslconfig` → `memory=4GB swap=4GB`; reduced ES heap to 512m; `-j1` |
| ES still OOMs at 2 GB heap | Dev doesn't need that much | `.env.infra`: `ES_LOCAL_HEAP_INIT=512m`, `ES_LOCAL_HEAP_MAX=512m` |
| `Error creating collection ... h2 protocol error` from `qdrant_create_collection` | Qdrant Rust client uses gRPC (port 6334), not REST (6333) | `QDRANT_CLUSTER_0_URL=http://localhost:6334` (NOT 6333) |
| `QDRANT_CLUSTER_0_URL is not set` | Per-cluster env var required by `core/src/data_sources/qdrant.rs:83` | Added `QDRANT_CLUSTER_0_URL` and `QDRANT_CLUSTER_0_API_KEY=dev` to `.env` |
| `.env` secrets ended up as literal `$(openssl rand -hex 32)` text | Heredoc was `<<'EOF'` (single-quoted suppresses substitution) | Use `<<EOF` (unquoted) so `$(...)` executes |
| `wsl: command not found` when user ran `wsl --shutdown` inside Ubuntu | `wsl.exe` is a Windows command, not Linux | Run from PowerShell, or `powershell.exe -Command "wsl --shutdown"` from inside WSL |

---

## 3. Setup state — what is DONE

### Config files
- `~/uday/.env` — populated with: REGION=local, PORT=3000, all DB URIs, REDIS_*, QDRANT_URL (REST, 6333), QDRANT_CLUSTER_0_URL (gRPC, 6334) + API_KEY=dev, ELASTICSEARCH_* (elastic/devpassword), CORE_API(_KEY)/OAUTH_API/CONNECTORS_API, all NEXT_PUBLIC_* URLs, internal UDAY_* secrets (all generated via openssl, 64-char hex), UDAY_UPLOAD_BUCKET (dummy), E2B_API_KEY=local-dummy, VIZ_*.
  - **Still empty (intentional for now):** `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, `WORKOS_AUTHKIT_DOMAIN`, `WORKOS_ENVIRONMENT_ID`, `UDAY_MANAGED_OPENAI_API_KEY`. Needed only for login/agents later.
- `~/uday/.env.infra` — ES_LOCAL_VERSION=8.16.0, ES_LOCAL_CONTAINER_NAME=dev-elasticsearch, ES_LOCAL_PORT=9200, ES_LOCAL_HEAP_INIT=512m, ES_LOCAL_HEAP_MAX=512m, ELASTICSEARCH_PASSWORD=devpassword, KIBANA_LOCAL_PASSWORD=kibanapassword, KIBANA_LOCAL_CONTAINER_NAME=dev-kibana, KIBANA_LOCAL_PORT=5601, KIBANA_ENCRYPTION_KEY=00000000000000000000000000000000.

### Docker containers (all healthy/running)
- `uday-db-1` (postgres, port 5432)
- `uday-redis-1` (6379)
- `uday-qdrant_primary-1` (6333 REST, 6334 gRPC)
- `uday-qdrant_secondary-1`
- `dev-elasticsearch` (9200, 512m heap, **healthy**)
- `uday-apache-tika-1` (9998)
- **NOT running:** kibana/kibana_settings (optional, skipped), temporal + temporal-elasticsearch (temporal-elasticsearch has same corrupted-volume issue as dev-elasticsearch had; fix when needed using same wipe-and-recreate pattern).

### Postgres databases (all 7 created)
`uday_api`, `uday_front`, `uday_connectors`, `uday_oauth`, `uday_databases_store`, `uday_front_test`, `uday_connectors_test`.
**Tables: still 0 in every DB** — init scripts not yet run.

### Qdrant
- Collection `c_openai_text-embedding-3-large-1536` created on cluster-0 with 24 shard keys (key_0..key_23) + indexes.

### Elasticsearch indices
- `core.data_sources_nodes_4`
- `core.data_sources_1`
- `front.agent_message_analytics_2` (+ alias `front.agent_message_analytics`)
- `front.user_search_1` (+ alias `front.user_search`)

### Rust build state
- `~/uday/core/target/debug/` has compiled binaries: `qdrant_create_collection`, `elasticsearch_create_index`.
- `init_db`, `core-api`, `oauth`, `sqlite-worker` NOT yet built (will compile on first `cargo run --bin <name>` — fast since deps are cached, ~2–5 min each).

---

## 4. Setup state — what is NEXT (in order)

1. **Create DB tables:**
   ```bash
   cd ~/uday/front      && ./admin/init_db.sh --unsafe && ./admin/init_plans.sh --unsafe && cd ..
   cd ~/uday/connectors && ./admin/init_db.sh --unsafe && cd ..
   cd ~/uday/core       && cargo run --bin init_db && cd ..
   ```
   If `init_db.sh` refuses on git branch: `ALLOW_UNSAFE_INITDB=true ./admin/init_db.sh --unsafe`

2. **Build shared UI lib:**
   ```bash
   cd ~/uday/sparkle && npm run build && cd ..
   ```
   (sdks/js usually doesn't need a build — workspace symlinks it.)

3. **Verify table counts:**
   ```bash
   for db in uday_front uday_connectors uday_api; do
     n=$(psql "postgresql://dev:dev@localhost:5432/$db" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';")
     echo "$db: $n tables"
   done
   ```
   Each should show dozens.

4. **Start services** (either manual 4-terminal or process-compose):
   - Manual: core-api (3001), oauth (3006), sqlite-worker, connectors (3002), front-api (3000), front-spa (5173) — see `uday_local_setup_guide.md` Steps 5–8.
   - Easy way: `./tools/dev.sh` (needs `process-compose` + `cargo-watch` on PATH).

5. **Credentials to obtain when ready to actually USE Uday** (login/agents):
   - **WorkOS** (free, dashboard.workos.com) — `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, `WORKOS_AUTHKIT_DOMAIN`, `WORKOS_ENVIRONMENT_ID`. Required for login.
   - **LLM key** — `UDAY_MANAGED_OPENAI_API_KEY` (OpenAI easiest, ~$5 prepaid). Required for agents. Alternative: Ollama local + `UDAY_MANAGED_OPENAI_BASE_URL=http://localhost:11434/v1`.
   - **OAuth apps** per connector (Slack/Notion/Drive/Gmail) — optional, one at a time.
   - **GCS or fork** for real file uploads (dummy buckets only let boot succeed).

---

## 5. Standard session bootstrap

Every new shell that runs cargo or services should start with:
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

If Docker containers aren't running after a WSL restart:
```bash
cd ~/uday
set -a; source .env.infra; set +a
docker compose up -d db redis qdrant_primary qdrant_secondary apache-tika elasticsearch
until [ "$(docker inspect -f '{{.State.Health.Status}}' dev-elasticsearch 2>/dev/null)" = "healthy" ]; do sleep 5; done
```

---

## 6. Port reference

| Service | Port |
|---|---|
| front-api | 3000 |
| core-api | 3001 |
| connectors | 3002 |
| oauth | 3006 |
| front-spa | 5173 |
| postgres | 5432 |
| redis | 6379 |
| qdrant REST | 6333 |
| qdrant gRPC | 6334 |
| elasticsearch | 9200 |
| temporal (not yet running) | 7233 + UI 8080 |

---

## 7. Gotchas to remember

- `.env`'s `QDRANT_URL=http://localhost:6333` (REST) must stay as-is; only `QDRANT_CLUSTER_0_URL` should be 6334 (gRPC). The Rust client reads `QDRANT_CLUSTER_0_*`.
- `OPENSSL_NO_VENDOR=1` requires `libssl-dev` + `pkg-config` installed on the system (already done).
- ES volume corruption re-occurs if `ES_LOCAL_*` vars aren't sourced before `docker compose up`. Always `set -a; source .env.infra; set +a` first.
- The `<<'EOF'` (single-quoted) heredoc suppresses `$(...)`. Use `<<EOF` (unquoted) when secrets need to be generated.
- WSL `--shutdown` is a Windows command — run from PowerShell, not inside Ubuntu.
- Uday init scripts (`init_db.sh`, `init_dev_container.sh`) do NOT use `set -e`, so they print their "success" message even when intermediate steps fail. Always verify outputs (tables count, indices list, qdrant collections) explicitly.
