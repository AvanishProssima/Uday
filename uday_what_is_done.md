# Uday Local Setup — What's DONE (quick reference)

> Short status for new sessions. Detailed history: `uday_setup_progress.md`.
> Full plan: `uday_plan.md`. Last updated: after completing Phase 0 + 1 + 2 + 3 + 4 (login works).

---

## DONE ✅

### Phase 0 — Infrastructure (containers up & healthy)
- `uday-db-1` (postgres, 5432) — up
- `uday-redis-1` (6379) — up
- `uday-qdrant_primary-1` (6333 REST / 6334 gRPC) — up, healthy
- `dev-elasticsearch` (9200) — up, **green**, 512m heap
- **Skipped** (to save RAM): `qdrant_secondary`, `apache-tika`, `kibana`
- Qdrant collection `c_openai_text-embedding-3-large-1536` exists
- ES indices already created previously

### Phase 1 — Database tables (THE blocker — now solved)
| Database | Tables | Created by |
|---|---|---|
| `uday_front` | **127** | `front/admin/init_db.sh` |
| `uday_connectors` | **63** | `connectors` `npx tsx src/admin/db.ts` |
| `uday_api` (core) | **16** | `core` `cargo run --bin init_db` |
| `uday_oauth` | **2** | `core` `cargo run --bin init_db` |
- **11 subscription plans** loaded via `front/admin/init_plans.sh`
- All 7 postgres DBs already existed from a prior session

### Phase 2 — Rust services (running, no creds needed to boot)
All three started from prebuilt debug binaries in `core/target/debug/`, logging to `~/uday/.logs/`:
- `core-api` — port **3001**, `GET /` → **200**
- `oauth` — port **3006**, "oauth server started"
- `sqlite-worker` — no HTTP port; heartbeats to core-api every ~1s (silent on success)
- Requires **`DISABLE_API_KEY_CHECK=true`** in `.env` (see corrections #5).

### Phase 3 — Web layer (running; UI loads; login still needs Phase 4)
- **front-api** — port **3000**, `GET /api/healthz` → **200 "ok"**, pid in `.logs/front-api.pid`
- **front-spa** (Vite) — port **3011** (NOT 5173 — see corrections #7), pid in `.logs/front-spa.pid`
- Required rebuilding **`sparkle`** first (see corrections #6) and several `.env` fixes (see corrections #8).
- **front-api is run from the prebuilt bundle directly** (`node dist/server.js`), NOT `npm run dev`,
  because the dev watcher's 120s upstream watchdog kills the child before cold-cache boot finishes
  (see corrections #9). It boots in ~65s warm, ~200s cold.
- **WARNING (4GB constraint):** the first browser load of front-spa triggers Vite's full dependency
  pre-bundling, which on this single-core/4GB box can **freeze the WSL VM** for minutes. If you hit this,
  build the SPA statically and serve that instead: `cd front-spa && npm run build` (see corrections #10).

**Manage front-api / front-spa** (use `setsid` for Node/npm procs — plain `nohup &` does NOT survive the
launching WSL invocation, unlike the single-binary Rust services):
```bash
cd ~/uday && set -a; source .env; source .env.infra; set +a; . "$HOME/.nvm/nvm.sh"; nvm use default

# front-api (prebuilt bundle, direct — reliable on 4GB)
pkill -f 'node dist/server.js'; fuser -k 3000/tcp
cd ~/uday/front-api
setsid bash -c 'NODE_PATH=../front/node_modules NODE_COMPILE_CACHE=.cache/node-compile-cache HOSTNAME=127.0.0.1 PORT=3000 node dist/server.js' \
  </dev/null > ~/uday/.logs/front-api.log 2>&1 &
disown

# front-spa (Vite dev)
pkill -f vite; fuser -k 3011/tcp
cd ~/uday/front-spa
setsid bash -c 'npm run dev:app' </dev/null > ~/uday/.logs/front-spa.log 2>&1 &
disown
```
Verify: `curl -s http://localhost:3000/api/healthz` → `ok`; open `http://localhost:3011`.

### Phase 4 — WorkOS auth ✅ DONE (login works; workspace created)
The real blocker was NOT blank credentials — it was a **hardcoded production gateway**. The WorkOS
client pointed at Uday's prod proxy `uday.prossimatech.com` (`front/lib/api/workos/client.ts`), which
only knows Uday's own client_ids and rejected this instance's client_id with `invalid_client`.
- **Fix (1-line, non-breaking):** added `config.getWorkOSApiHostname()` (defaults to
  `uday.prossimatech.com` → Uday prod unaffected). `front/lib/api/workos/client.ts` now uses it for both
  the normal client and the session-auth client.
- `.env` set: `WORKOS_API_HOSTNAME=api.workos.com`, `WORKOS_AUTHKIT_DOMAIN=passionate-pipe-37-staging.authkit.app`
  (the instance's real AuthKit app — found from the authorize redirect chain).
- front-api rebuilt (`cd front-api && npm run build`) + restarted. Verified:
  `GET /api/workos/login` → 307 to **`https://api.workos.com/user_management/authorize?…`** (was `uday.prossimatech.com`).
- API key + client_id both validated against `api.workos.com` (HTTP 200 / 302). ✅
- **CORS/dev-mode fix:** browser login also needed `NODE_ENV=development` (CORS + cookie Secure flag) + `UDAY_FRONT_API=http://localhost:3000` (dev-only required var). Verified: OPTIONS preflight from `:3011` → `access-control-allow-origin: http://localhost:3011`. ✅ (See corrections #16–17.)
- **Redirect URI added in WorkOS** → authorize lands on the real AuthKit sign-in page (no more `redirect-uri-invalid`). ✅
- **Post-login redirect fix:** `NEXT_PUBLIC_UDAY_APP_URL` pointed at `:3000` (API) instead of `:3011` (SPA) → `ERR_TOO_MANY_REDIRECTS` at `/w/<id>/welcome`. Set to `http://localhost:3011`. (See correction #19.)
- **Novu crash fix:** the SPA's `useNovuClient` throws if `NEXT_PUBLIC_NOVU_APPLICATION_IDENTIFIER` / `_API_URL` / `_WEBSOCKET_API_URL` are unset (only when logged in). Set to placeholders (notifications don't work locally; harmless). (See correction #20.)
- **RESULT:** sign-up/login works end-to-end. User + workspace created (`user lUDpXclsQt`, `workspace WGEw9lLqeJ`); auth-context / `/api/user` return 200; SPA loads.
- **Known limitation (4GB):** every authenticated request is slow (~8–16s) because the box **swap-thrashes** (1GB swap used; full stack + browser > 4GB). This is the plan's documented constraint — not a Phase-4 bug. The app is functional but sluggish. Mitigations if needed: stop Elasticsearch (~700MB), or `cd front-spa && npm run build` + serve static + stop Vite dev (~200–300MB).

---

## IMPORTANT corrections to the plan
1. **Docker Desktop must be started on Windows first** (`C:\Program Files\Docker\Docker\Docker Desktop.exe`), then wait ~10–60s for WSL integration. Docker CLI lives at `/usr/bin/docker` only while Desktop is running.
2. **`connectors/admin/init_db.sh` does NOT exist.** Use instead:
   ```bash
   cd ~/uday/connectors && NODE_ENV=development npx tsx src/admin/db.ts
   ```
3. **`front/admin/init_plans.sh` takes an optional PLAN CODE, not `--unsafe`.** Run it with **no args** to load all plans:
   ```bash
   cd ~/uday/front && ./admin/init_plans.sh   # no --unsafe!
   ```
4. **core-api health endpoint is `/`, not `/healthz`.** `/healthz` returns 404; `GET http://localhost:3001/` returns 200 when ready.
5. **Internal API auth needs `DISABLE_API_KEY_CHECK=true`.** core-api and oauth gate internal routes (incl. sqlite-worker heartbeat) behind `validate_api_key` which reads `API_KEYS` (unset locally). Add to `.env`: `DISABLE_API_KEY_CHECK=true`.
6. **`sparkle/dist` was NOT actually built** — only asset subdirs existed (`icons/`, `logo/`, …); there was **no** `dist/esm/index.js` and **no** `dist/cjs/`. This broke BOTH front-api (`Cannot find module …/sparkle/dist/cjs/index.js`) and front-spa (`Failed to resolve entry for package @uday-tt/sparkle`). Fix:
   ```bash
   cd ~/uday/sparkle && npm run build   # = tailwind + tsgo + tsc-alias + build:cjs
   ```
   Re-run if you change `sparkle/src`.
7. **front-spa dev port is 3011, not 5173.** `dev:app` runs Vite which binds 3011. The plan's "5173" is wrong.
8. **front-api does NOT boot credential-free** (contrary to the plan). At startup it validates many env vars at module-load time and throws `${key} is required but not set`. Vars that must be non-empty / valid to BOOT: `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, `WORKOS_AUTHKIT_DOMAIN`, `WORKOS_ENVIRONMENT_ID`, `UDAY_CLIENT_FACING_URL` (= `http://localhost:3000`), `NOVU_SECRET_KEY`, `SERVICE_ACCOUNT` (any non-empty string; GCS `Storage` reads it lazily). Added to `.env` for Phase 3 (real WorkOS values still needed for actual login — Phase 4).
9. **`REGION` must be `us-central1` (or `europe-west1`), NOT `local`.** front-api's `getRegionDisplay` calls `assertNever(region)` and `local` is not a valid `RegionType` → boot crash. `.env` changed `REGION=local` → `REGION=us-central1`. (core-api is unaffected by the value.)
10. **The front-api dev watcher (`npm run dev`) has a hardcoded 120s upstream-ready watchdog** (`front-api/esbuild.dev.ts:22`, `UPSTREAM_READY_TIMEOUT_MS = 120_000`, not env-configurable). On cold cache the child takes longer than 120s and gets SIGKILLed → permanent 503. Workaround used: skip the watcher and run the already-built bundle directly: `node dist/server.js` (see manage block). To go back to `npm run dev`, warm the cache by running the direct server once first.
11. **Detach Node/npm background procs with `setsid`, not just `nohup`.** `nohup cmd &` survives for the single-binary Rust services but the `npm`/`tsx` process tree gets torn down when the launching `wsl -- bash …` invocation returns. Use `setsid bash -c '…' </dev/null >log 2>&1 & disown`.
12. **Phase 4's real blocker was a hardcoded host, not blank creds.** `front/lib/api/workos/client.ts` set `apiHostname: "uday.prossimatech.com"` (Uday's prod gateway), which rejects any client_id that isn't Uday's own → `invalid_client`. Fix: new `getWorkOSApiHostname()` config getter (env `WORKOS_API_HOSTNAME`, default `uday.prossimatech.com`); set `WORKOS_API_HOSTNAME=api.workos.com` locally. Non-breaking (default unchanged) — Uday prod keeps working.
13. **`WORKOS_ENVIRONMENT_ID` is NOT needed for login** (contrary to the plan). Grep shows it's read only by poke/admin (`front/lib/api/poke/workspace_info.ts:254`, `front/lib/api/actions/servers/poke/tools/index.ts:43`). The placeholder can stay until you use poke.
14. **`WORKOS_AUTHKIT_DOMAIN` is NOT needed for login either.** It's read only by MCP server auth (`front/lib/api/mcp_server/urls.ts`, `mcp_server/auth.ts`, `front-api/routes/mcp/well-known.ts`). Login builds its URL from the WorkOS SDK + `WORKOS_CLIENT_ID`. The plan's "missing AUTHKIT_DOMAIN breaks login" is wrong. (Still set it to the real value `passionate-pipe-37-staging.authkit.app` for later MCP.)
15. **The WorkOS "Admin Portal redirects" panel is the WRONG place for the login redirect URI** (Logo URI / SSO success URI / Directory Sync success URI / Log Streams success URI / Domain Verification success URI — all unrelated to login). The login redirect URI goes on the **Application → Redirect URIs** page in the WorkOS dashboard.
16. **Browser login needs `NODE_ENV=development` (CORS + cookie) — without it the SPA is blocked.** front-spa runs on `:3011`, front-api on `:3000` → cross-origin. The global CORS middleware (`front-api/middlewares/cors.ts`) only echoes `Access-Control-Allow-Origin` when `isDevelopment()` is true; otherwise it 403s unlisted origins with no header → `No 'Access-Control-Allow-Origin'` in the browser. The same flag also drops the session cookie's `Secure` flag (`routes/workos/[action].ts:507`), which is required for the `workos_session` cookie to stick over `http://localhost`. Fix: set `NODE_ENV=development` in `.env`. `isDevelopment()` = `NODE_ENV==="development" || IS_DEVELOPMENT==="true"` (`front/types/shared/env.ts`).
17. **`NODE_ENV=development` pulls in a dev-only required var: `UDAY_FRONT_API`.** With dev mode on, `getMcpResourceServerUrl` (`front/lib/api/mcp_server/urls.ts:44`) takes its dev branch and calls `getEnvVariable("UDAY_FRONT_API")` at module-load → front-api crashes `UDAY_FRONT_API is required but not set`. Set `UDAY_FRONT_API=http://localhost:3000` (per the code comment, in dev it's "the API url"). After this, front-api boots in dev mode and the CORS preflight from `:3011` returns the full header set. (esbuild does NOT bake in NODE_ENV — no `define` — so the runtime value is what counts.)
18. **SPA infinite-loader / no login screen → missing `UDAY_INTERNAL_API_URL`.** The SPA's API base is `import.meta.env.VITE_UDAY_API_URL` (`front/lib/auth/RegionContext.tsx:18`). `front-spa/package.json` `dev:app` sets it via `VITE_UDAY_API_URL=$UDAY_INTERNAL_API_URL vite` — so the source of truth is `UDAY_INTERNAL_API_URL`. If that's unset, the browser gets `""` and every API call resolves against `:3011` → 404 → permanent spinner. Fix: `UDAY_INTERNAL_API_URL=http://localhost:3000` in `.env`, then restart front-spa. Note: Vite populates `import.meta.env` from **process-env `VITE_` vars + `front-spa/.env*` files** (NOT the repo-root `.env`); setting `VITE_UDAY_API_URL` directly in `~/uday/.env` does NOT work because `dev:app`'s inline `VITE_UDAY_API_URL=$UDAY_INTERNAL_API_URL` overrides it. Verify the bake with: `curl -s http://localhost:3011/@fs/.../front/lib/auth/RegionContext.tsx | grep -o 'import.meta.env = {[^}]*}'` — must show `"VITE_UDAY_API_URL":"http://localhost:3000"`.
19. **Post-login `ERR_TOO_MANY_REDIRECTS` at `/w/<id>/welcome` → `NEXT_PUBLIC_UDAY_APP_URL` pointed at the API.** `performLogin`'s `buildPostLoginUrl` (`front/lib/api/login.ts:401`) uses `config.getAppUrl()` = `NEXT_PUBLIC_UDAY_APP_URL`. With split origins locally (SPA `:3011`, API `:3000`), it was `http://localhost:3000` → the API's `/*` catch-all → 302 loop. Fix: `NEXT_PUBLIC_UDAY_APP_URL=http://localhost:3011` (the SPA). front-api reads it at runtime (no rebuild); front-spa bakes it at Vite startup — restart both. Keep `NEXT_PUBLIC_UDAY_API_URL` / `UDAY_INTERNAL_API_URL` at `:3000`.
20. **SPA crash after login: `NEXT_PUBLIC_NOVU_APPLICATION_IDENTIFIER is not set`.** `useNovuClient` (`front/hooks/useNovuClient.ts:60-68`) throws (only when logged in) if any of `NEXT_PUBLIC_NOVU_APPLICATION_IDENTIFIER` / `_API_URL` / `_WEBSOCKET_API_URL` is unset. These are client-side vars not present in `.env`. Fix: set placeholders (`=local-dev-placeholder`, `=https://api.novu.co`, `=wss://ws.novu.co`) — in-app notifications won't work locally (Novu returns 400 on the bogus identifier) but the SPA renders. Restart front-spa. (Server-side `NOVU_SECRET_KEY` is separate and already a placeholder.)
21. **Post-login phone-verify wall (`PERSONA_API_KEY is required`) — the doc's "PERSONA is optional / not for OTPs" note was WRONG.** After login the SPA lands on `/w/<id>/trial` (VerifyPage), and submitting a number POSTs `/api/w/<id>/verification/start`, which calls Persona `lookupPhoneNumber` (`front/lib/api/workspace_verification/start_verification.ts:119`) BEFORE Twilio sends the OTP → throws `PERSONA_API_KEY is required but not set` with no PERSONA key. Even with a Persona (sandbox) key, the full flow additionally requires Cloudflare **Turnstile** (captcha step), **Twilio Verify** (real SMS), and **Metronome** (`/trial/start` → `activateCreditPricedFreePlan`, on by default per `isMetronomeBillingEnabled` `front/lib/api/subscription.ts:39`) — three more external paid services. None of that is useful for a personal local instance. **Bypass:** the SPA's only real gate is `canUseProduct` (`front-spa/src/app/layouts/WorkspacePage.tsx:66`) — if the workspace has ANY `active` subscription to a `canUseProduct=true` plan, it skips `/trial`, `/subscribe`, and `/select-subscription` entirely. So insert/update one row directly. **Use `FREE_BYOK`** (Free / bring-your-own-key, `canUseProduct=true`, all limits `-1`, `isByok=t`) — it's genuinely a Free tier AND fits a local instance using its own OpenAI/Ollama key:
    ```sql
    -- PGPASSWORD=dev psql -h localhost -U dev -d uday_front
    INSERT INTO subscriptions
      ("sId", status, "startDate", "endDate", "workspaceId", "planId", "createdAt", "updatedAt")
    SELECT 'LocalFree01','active', now(), NULL, w.id, p.id, now(), now()
    FROM workspaces w, plans p
    WHERE w."sId"='<YOUR_WS_sId>' AND p.code='FREE_BYOK';
    -- (to change an existing row instead:) UPDATE subscriptions SET "planId"=(SELECT id FROM plans WHERE code='FREE_BYOK'), "updatedAt"=now() WHERE id=<id>;
    ```
    **Do NOT use `CP_ENT_DEFAULT_PLAN` for this.** It works (`canUseProduct=true`) but it's a PAID plan: `useRedirectAwayFromCheckoutIfAlreadyPaid` (`front/lib/client/subscription.ts:285`, `!isFreePlan(plan.code)`) then hides the plan-picker, and if the browser ever serves a stale auth context you get bounced to `/w/<id>/subscribe` → `CPSubscribePage` (`front/components/pages/onboarding/SubscribePage.tsx:106`) which shows **only Pro+Max (no Free card)** — confusing. `FREE_BYOK` reads as free everywhere.
    **Client cache gotcha (IMPORTANT) — TWO caches, the server one bites hard:** (1) SPA caches auth context client-side (SWR) → hard-refresh / log out & in to clear. (2) **front-api caches the active subscription in Redis** via `cacheWithRedis` (`front/lib/resources/subscription_resource.ts:379`) with **NO TTL**, and it caches the non-null `FREE_NO_PLAN` placeholder too (cacheNullValues:false does NOT help — the placeholder is an object, not null). The cache key is **prefixed**: `cacheWithRedis-_fetchActiveByWorkspaceModelIdUncached-subscription:active:workspaceId:<id>:v2` (NOT bare `subscription:active:...`). So the FIRST auth-context call for a fresh workspace (no sub yet) caches the FREE_NO_PLAN placeholder forever, and later inserting a subscription via SQL does NOTHING visible until that prefixed key is deleted. This was the real cause of the stuck `/subscribe` loop. **Correct purge (use the prefix or a pattern):**
    ```bash
    docker exec uday-redis-1 redis-cli --scan --pattern '*subscription:active*' \
      | while read k; do docker exec uday-redis-1 redis-cli DEL "$k"; done
    ```
    (`REDIS_CACHE_URI=redis://localhost:6379` = same `uday-redis-1`, so this is the right instance.) Then hard-refresh the SPA. Note `auth-context.ts` itself has no server cache — it's `fetchActiveByWorkspaceModelIdCached` (called from the Authenticator) that caches. Persona sandbox key `persona_sandbox_…` was NOT used — kept out of `.env` since the verify flow is never reached now.
22. **Per-workspace SQL (#21) is NOT durable — every new signup hits the wall again.** Root cause: `createWorkspace` (`front/lib/iam/workspaces.ts:25`) hardcoded `planCode: null`, so `createWorkspaceInternal` skipped subscription creation (`if (planCode)` at line ~119) → new workspace has no subscription → `canUseProduct=false` → verify/subscribe wall. Each new WorkOS login that creates a workspace (different email) re-triggers it. **Durable fix (dev-gated, non-breaking for prod):** in `createWorkspace`, default `planCode: isDevelopment() ? FREE_BYOK_PLAN_CODE : null` (added imports `FREE_BYOK_PLAN_CODE` from `@app/lib/plans/plan_codes` and `isDevelopment` from `@app/types/shared/env`). Requires **rebuilding front-api** (`cd front-api && npm run build`) since front-api bundles `front` via `@app/*` into `dist/server.js` — and **restarting front-api**. After this, every new local workspace starts on FREE_BYOK and skips the wall. (`isDevelopment()` is true locally because `NODE_ENV=development`, correction #16; esbuild does not bake NODE_ENV, so runtime value counts, correction #17.)
    - **Restarting front-api non-interactively (from `wsl -d Ubuntu -- bash script.sh`) is unreliable** — a plain `setsid ... & disown` launch got torn down when the `wsl` invocation returned, leaving an empty log and nothing on :3000. front-api cold-boots in 65–217s and logs nothing until ready, so "empty log" does NOT mean it crashed (verify with a foreground `timeout 45 node dist/server.js` — exit 124 = timed out while still booting, not a crash). Reliable non-interactive pattern: launch with `setsid nohup node dist/server.js </dev/null >log 2>&1 & disown`, then **poll `ss -tln | grep :3000` in-script for up to ~240s before returning** (so the process is fully booted + detached before wsl returns). Most reliable overall: run the manage block from the done §Phase-3 in an **interactive** Ubuntu shell.
23. **DEFINITIVE root cause of the stuck `/subscribe` loop (after #21+#22 the user STILL bounced to `/subscribe`): a stale Redis cache entry under a PREFIXED key.** Symptom: DB had active `FREE_BYOK` (canUseProduct=true), `auth-context.ts` returned 200, yet the SPA kept routing to `/subscribe` (= canUseProduct=false). Diagnosis technique: added a temp `logger.info` in `front-api/routes/w/[wId]/auth-context.ts` logging `auth.subscription()` → it printed `subStatus:"ended", planCode:"FREE_NO_PLAN", canUseProduct:false` = the `createFreeNoPlanSubscription` placeholder (`front/lib/resources/subscription_resource.ts:1521`), which `fetchActiveByWorkspacesModelId` returns AND caches when no active row exists. That placeholder was cached on the workspace's very first auth-context call (before the SQL insert), under key `cacheWithRedis-_fetchActiveByWorkspaceModelIdUncached-subscription:active:workspaceId:2:v2` (the `cacheWithRedis-` prefix from `getCacheKey`, `front/lib/utils/cache.ts:37`), with NO TTL. The earlier `DEL 'subscription:active:workspaceId:2:v2'` (no prefix) was a NO-OP. **Fix:** delete the prefixed key (purge pattern in #21), then reload → server reads fresh DB → `FREE_BYOK` → `canUseProduct:true` → straight into workspace. Verified via the same debug log (now `planCode:FREE_BYOK, canUseProduct:true`). Lesson: when SQL-changing any `cacheWithRedis`-backed value, purge by pattern (`*<key-suffix>*`) not by the bare resolver string.
24. **Phase 5 (chat/agents) needs MORE than an LLM key — it runs on Temporal + a front worker.** Every assistant message calls `launchAgentLoopWorkflow` (`front/lib/api/assistant/conversation.ts:121`) → a Temporal workflow on the `agent-loop-queue-v2` task queue. So chat requires, on top of core-api/front-api: (a) **Temporal server** on `localhost:7233`, (b) the **front agent-loop worker** polling that queue. Without them, sending a message throws a gRPC `Failed to connect before the deadline`.
    - **Temporal (lean, ~400MB):** the bundled `temporal/docker-compose.yml` ships its own ES (256m) + UI + admin-tools — unnecessary for chat. Created `temporal/docker-compose.override.yml` to set `ENABLE_ES=false`, `depends_on: !override [postgresql]`, and put elasticsearch/temporal-ui/temporal-admin-tools under `profiles:["full"]`. Start: `cd temporal && set -a; source .env; set +a && docker compose up -d temporal` (brings only temporal + temporal-postgresql). NB on restart temporal can race postgresql (`unable to refresh database connection pool` / exits 1) — just `docker compose up -d temporal` again once postgresql is up; ready when logs say "Search attributes have been added". Version vars live in `temporal/.env` (TEMPORAL_VERSION=1.29.1, POSTGRESQL_VERSION=16).
    - **Agent-loop worker (tsx, dev):** `cd front && set -a; source .env; source .env.infra; set +a; . ~/.nvm/nvm.sh; nvm use default; setsid nohup npx tsx ./start_worker.ts --workers agent_loop </dev/null >~/uday/.logs/front-worker.log 2>&1 & disown`. In dev, `getConnectionOptions` (`front/lib/temporal.ts:62`) returns `{}` → SDK defaults to `localhost:7233` / namespace `default` (no TEMPORAL_*_NAMESPACE vars needed). Ready when log shows `Worker state changed … RUNNING` (it webpack-bundles the workflow first, ~30–90s).
    - **4GB memory (the binding constraint):** full stack + dev-elasticsearch + Temporal + worker FROZE the WSL VM (even `echo ok` timed out, `Wsl/Service/0x8007274c`). Recovery = `wsl --shutdown` (Windows) then restart LEAN: skip `dev-elasticsearch` (chat/agent-loop for a no-knowledge assistant does NOT need ES; frees ~700MB). Steady-state lean budget: db 100 + redis 15 + qdrant 150 + temporal+pg 400 + 3 Rust 230 + front-api 120 + front-spa 200 + worker ~300 ≈ 1.5GB. Comfortable. ES only needed again when adding knowledge/data-source search.
    - **LLM key = BYOK, NOT a managed env var.** `FREE_BYOK` deliberately ignores `UDAY_MANAGED_GOOGLE_AI_STUDIO_API_KEY` (`front/lib/api/provider_credentials.ts:122-139` only uses stored BYOK keys for plain BYOK workspaces). The Gemini provider id is **`google_ai_studio`** (not "google"/"gemini"); BYOK-enabled chat models registered in `front/lib/llms/stream/index.ts`: `gemini-3.5-flash`, `gemini-3.6-flash`, `gemini-3.1-pro-preview`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`. **Key format:** Google AI Studio keys can be either classic `AIza…` OR the newer `AQ.…` format — BOTH are valid; don't reject on prefix (health check = `models.list`, which 200s for valid keys of either shape).
    - **Registering a BYOK key programmatically** (the UI path = Workspace Settings → Developer/Provider Keys → Google): `ProviderCredentialResource.makeNew(auth,…)` does health-check → `OAuthAPI.postCredentials` (stores secret in the oauth service) → `provider_credential` row → cache-invalidate. The oauth service (Rust, 3006) **REQUIRES `OAUTH_ENCRYPTION_KEY`** (`core/src/oauth/encryption.rs:13`, base64 of 32 bytes, CHACHA20-POLY1305) to encrypt stored secrets — without it the service PANICS (`Result::unwrap() on Err NotPresent`) on first store and the HTTP call dies with `fetch failed: other side closed`. Generate ONCE and keep stable in `.env`: `printf 'OAUTH_ENCRYPTION_KEY="%s"\n' "$(openssl rand 32 | base64 -w0)" >> .env`, then restart oauth. After any direct SQL/cache change to provider credentials, purge `cacheWithRedis-_fetchProvidersHealthUncached-provider_credentials_health:workspaceId:<id>` (10-min TTL cache) so front-api sees the new key.
    - **Google quota gotcha:** a valid key can still return **429 "You exceeded your current quota… check your plan and billing details"** on generation (while `models.list` still 200s, so the health check passes and the key registers fine). All keys created under the SAME Google Cloud project SHARE one free-tier daily quota (per-project, not per-key), so minting more keys doesn't help. Fix: wait for the daily reset (midnight Pacific) OR enable billing on that project (pay-as-you-go removes the free-tier rate limit). Until then, chat will 429 at the model-call step even though everything else is wired.

---

## How to RE-RUN Phase 0 + 1 if containers go down (WSL restart)
```bash
cd ~/uday
set -a; source .env; source .env.infra; set +a
# Phase 0
docker compose up -d db redis qdrant_primary elasticsearch
until [ "$(docker inspect -f '{{.State.Health.Status}}' dev-elasticsearch 2>/dev/null)" = "healthy" ]; do sleep 5; done
# Phase 1
cd ~/uday/front      && ALLOW_UNSAFE_INITDB=true ./admin/init_db.sh --unsafe && ./admin/init_plans.sh && cd ..
cd ~/uday/connectors && NODE_ENV=development npx tsx src/admin/db.ts && cd ..
cd ~/uday/core       && cargo run --bin init_db && cd ..
```
> `--unsafe` IS valid for `init_db.sh` (skips git-branch check). It is NOT valid for `init_plans.sh`.

---

## NEXT (in order) — only running services + creds remain

### Phase 4 — WorkOS → login works ✅ DONE
Login works end-to-end; user + workspace created. See DONE §Phase 4 + corrections #12–20 for the
full set of fixes (auth host, CORS/dev-mode, SPA API URL, APP URL, Novu). No further `.env` or code
changes needed for login. (Reminder after a WSL/Docker restart: re-source `.env`, re-up Phase 0
containers, restart the 3 Rust bins + front-api `node dist/server.js` + front-spa `npm run dev:app`.)

### Phase 5 — LLM key → chat works ← CURRENT
Add to `.env`: `UDAY_MANAGED_OPENAI_API_KEY=sk-...` (OpenAI ~$5) OR local Ollama + `UDAY_MANAGED_OPENAI_BASE_URL=http://localhost:11434/v1`. Restart core-api.
> Note: agent chat may also need Temporal (agent-loop workflows run on Temporal). If chat hits a
> gRPC/Temporal error, start Temporal first (see Phase 6a) before debugging the model.

### Phase 6 — Google Drive connector → docs become knowledge
Needs Temporal: `cd ~/uday/temporal && docker compose up -d`. Add `OAUTH_GOOGLE_DRIVE_CLIENT_ID/SECRET`, restart `oauth`, then `cd connectors && ./admin/dev.sh`.

---

## Session bootstrap (run in EVERY new Ubuntu shell)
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

## Still blank / placeholder in `.env` (fix when you reach that phase)
- `WORKOS_ENVIRONMENT_ID` (placeholder) — only needed for **poke/admin**, NOT login; leave it.
- `UDAY_MANAGED_OPENAI_API_KEY` — Phase 5 (chat).
- `OAUTH_GOOGLE_DRIVE_CLIENT_ID`, `OAUTH_GOOGLE_DRIVE_CLIENT_SECRET` — Phase 6.
- `PERSONA_API_KEY` — **paid** phone-risk service. **WRONG (old note):** it is NOT optional for the OTP flow. `startVerification` (`front/lib/api/workspace_verification/start_verification.ts:119`) calls Persona `lookupPhoneNumber` BEFORE Twilio sends the OTP, so the verify screen (`/w/<id>/trial`) always needs it. Completing the verify flow ALSO needs Cloudflare Turnstile (captcha) + Twilio Verify (SMS) + Metronome (billing at `/trial/start`). For a local instance the whole gate is moot — see correction #21 (we bypass it by inserting an Enterprise subscription directly). Leave blank.
- (Phase 3 placeholders that can stay as-is for local boot: `NOVU_SECRET_KEY`, `SERVICE_ACCOUNT`, `UDAY_CLIENT_FACING_URL`.)
- (Phase 4 now set for real: `WORKOS_API_HOSTNAME=api.workos.com`, `WORKOS_AUTHKIT_DOMAIN=passionate-pipe-37-staging.authkit.app`, `NODE_ENV=development`, `UDAY_FRONT_API=http://localhost:3000`, `UDAY_INTERNAL_API_URL=http://localhost:3000`, `NEXT_PUBLIC_UDAY_APP_URL=http://localhost:3011`, `NEXT_PUBLIC_NOVU_APPLICATION_IDENTIFIER`/`_API_URL`/`_WEBSOCKET_API_URL` = placeholders.)

## Gotchas
- Docker must be on (Windows Docker Desktop) — `/usr/bin/docker` only exists while it runs.
- `init_db.sh` prints "Done" even on failure (no `set -e`) — always verify table counts.
- ES volume corrupts if `.env.infra` not sourced BEFORE `docker compose up`.
- `QDRANT_URL=6333` (REST) stays; only `QDRANT_CLUSTER_0_URL=6334` (gRPC) for Rust client.
- A hard WSL VM freeze (thrash) is recovered with `wsl --shutdown` from Windows (PowerShell); docker volumes/DB tables persist, but all running processes stop and must be restarted (Phase 0 containers + Phase 2 Rust + Phase 3 web).
- front-api cold boot is slow (~65–217s); the dev watcher kills it at 120s — use the direct `node dist/server.js` runner.
