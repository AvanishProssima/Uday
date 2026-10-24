# Prossima — Post-Deployment Full Review & Implementation Plan

*2026-08-22 · full-codebase + live-deployment audit · branch audited: `main` @ `2b1048b` (worktree `/home/uday/uday-d2`) · live AWS account `372303522230` (read-only, role-assumed)*

> **STATUS 2026-08-29: every audit finding is resolved** — Waves 0–3 by the
> D2 close-out (see `2026-08-26_D2-Closeout-Resolution.md` + its 08-29
> addendum), the operator tail included (#108/#112/#113 closed; NOVU real,
> WorkOS production, connectors.prossimatech.com live, L1 apex TLS fixed).
> The register below is the historical point-in-time record.

---

## 1. Executive summary

The platform is **deployed and the core loop works**: login, chat (DeepSeek family), S3 storage, TLS Redis, OpenSearch-backed search, Temporal job enqueue — all verified live (API healthz 200, ALB targets healthy, data plane fully `available`, zero error-level logs in front-api/connectors/core over 24h).

But the "errors surfacing one by one" pattern has a structural cause, now fully mapped: **the deployment is complete in infrastructure and incomplete in wiring**. Seven hotfixes in 24h (#92–#99) were each a config placeholder discovered at runtime. This audit diffed *every env/config read by every runtime* against *what the ECS task definitions actually provide*, swept all four codebases, and probed the live system. The result: **4 live incidents (2 user-facing, 1 security, 1 stability), 11 first-use breakages** that will 500 the moment specific features are exercised, and a tail of security/hygiene items — all consolidated below into a 5-wave implementation plan so they stop being discovered one at a time.

**Do these four things today:** fix the apex-host DNS (`app.prossimatech.com` is TLS-broken), rotate the Datadog API key (still plaintext in the *running* temporal task def), bump front-workers memory (episodic OOM loop), and de-register the Mistral-Large→LiteLLM route (points at an unresolvable docker-compose name).

---

## 2. Method

| Axis | What was done |
|---|---|
| Live ECS | describe-services/tasks (all 6), stopped-task forensics, task-def shapes |
| Live logs | CloudWatch error-level scan, 24h, all 7 groups; retention audit of every log group |
| Public plane | curl `api.` (healthz/ready), `app.` + `www.app.` (TLS probe + cert SANs), DNS resolution compare |
| Data plane | RDS ×2, ElastiCache ×2 groups, OpenSearch ×2, Qdrant EC2 ×2, CloudMap, Secrets Manager |
| Drift | real `terraform plan -lock=false` → **exactly 2 changes** (both temporal park-risk resources) |
| Code sweeps | 4 parallel deep sweeps: env-completeness (per-runtime env reads vs task defs), front/front-api/front-spa TS, core-Rust + connectors, infra/TF + CI/CD + SPA deploy |
| Tracker | all open issues cross-referenced (known vs new findings) |

---

## 3. Findings register

Severity: **P0** = live breakage/security now · **P1** = breaks a user-facing flow at first use · **P2** = correctness/security risk · **P3** = hygiene.

### 3.1 Live incidents (acting now)

| # | Sev | Finding | Evidence |
|---|---|---|---|
| L1 | **P0** | **Apex SPA host TLS-broken.** `app.prossimatech.com` resolves to `92.249.46.170` (Hostinger web IP) which serves **no cert** for the SNI (`tlsv1 alert internal_error`), while `www.app.prossimatech.com` resolves elsewhere and serves the correct cert (SANs: `app` + `www.app`). The canonical URL users type fails at TLS. wrangler intends this host as a Cloudflare custom domain (`front-spa/wrangler-app.toml:8-10`) — the Hostinger DNS record for `app` still points at the old static host. | live curl + openssl + DNS, 2026-08-22 |
| L2 | **P0** | **front-workers episodic OOM loop.** Tasks run ~30 Temporal workers in one Node process (`front/start_worker.ts` default CMD `ALL_WORKERS_BUT_RELOCATION`) in a **2048 MB** container; stopped tasks show exit 137 `OutOfMemoryError` + health-check failures in a repeating pattern (16:21→16:56 cluster; stable-then-dies cycles). Every kill interrupts in-flight workflow tasks (agent loops, queues). | ECS stopped-task forensics; `ecs_app.tf` sizing 1024/2048 |
| L3 | **P0 sec** | **Datadog API key still plaintext in the RUNNING temporal task def.** Revision `:6` (registered *after* the 2026-08-20 rotate call) re-embeds `apikey=<plaintext>` in the log_router's awsfirelens options. Readable by any principal with `ecs:DescribeTaskDefinition`. The codification PR **#84 is still open** — main's temporal.tf lacks the 3rd role statement, and drift-plan confirms an untargeted apply PUTs the 2-statement policy back (re-breaking temporal, the exact 2026-08-20 incident). | live task-def describe (value masked); drift plan = 2 changes on `aws_ecs_service.temporal` + `aws_iam_role_policy.temporal_task_execution` |
| L4 | **P0** | **Mistral Large chat routes to the undeployed LiteLLM proxy.** Task def sets `REGION=us-central1` → preferred region GLOBAL; Mistral Large's LiteLLM endpoint is GLOBAL while its native endpoint is EUROPE → the region sort puts LiteLLM **first**; `LITELLM_BASE_URL` is unset → defaults to `http://litellm-proxy:4000/v1` (docker-compose name, unresolvable in the ECS VPC). No runtime fallback exists (the sort *is* the fallback). Claude/DeepSeek are safe (native GLOBAL twins registered before LiteLLM twins + stable sort). | `ecs_app.tf:872`, `region_mapping.ts:10`, `sort_endpoints.ts:34`, `config.ts:739-744` |

### 3.2 First-use breakages (deployed, will 500 when exercised)

| # | Sev | Finding | Evidence |
|---|---|---|---|
| F1 | **P1** | **All binary-document uploads fail**: `TEXT_EXTRACTION_URL` read-but-not-provided on front-api + connectors (+workers); no tika service deployed. PDF/DOCX/etc. upload → throwing getter → 500 on the main file-processing path. | `front/lib/api/files/processing/index.ts:65`, `connectors/src/lib/api/config.ts:20`, `ecs_app.tf` |
| F2 | **P1** | **Every OAuth-based connector breaks at token refresh** (wider than the documented core issue): oauth's `rslock` lock manager + core's redis have **no TLS feature** (`core/Cargo.toml:179,184` — `redis 0.24`/`rslock 0.4` without `tls-*`), but all REDIS_URIs are composed `rediss://` and ElastiCache is TLS-mandatory. Core: cache silently dead forever + table-upsert background worker dies permanently + table upsert API path 500s. Oauth: connection finalize/refresh fails → all connectors (slack/notion/microsoft/github/…) break. One-line Cargo fix. | `core/src/cache.rs:9-21`, `table_upserts_background_worker.rs:19-30`, `oauth/connection.rs:750,917` (issue #89 + new oauth scope) |
| F3 | **P1** | **connectors-workers service missing** (issue #90): deployed image CMD is `start:web` only; all 15 connector sync workers never run. Workflow starts return 200 + workflowId that silently never executes. Zero code needed — same image, command override `npm run start:worker`. | `dockerfiles/connectors.Dockerfile:64`, `connectors/package.json:11-12` |
| F4 | **P1** | **core storage is GCS-only** (issue #88): tables, data-source document blobs, sqlite DB files, background upserts — no S3 backend exists in Rust core; bucket vars not even provided. All table APIs and doc retrieval 500/degrade. Largest code item (port ~6 store files + wiring). | `core/bin/core_api.rs:76-79`, `databases_store/gcs.rs:54`, `data_sources/file_storage_document.rs` |
| F5 | **P1** | **Sandbox / agent code-execution complex broken + error-contract violation**: default egress host is Uday's `uday.prossimatech.com`; missing `EGRESS_PROXY_JWT_SECRET` getter **throws uncaught** through `ensureOwnerSandboxReady`'s try/finally, bypassing the Result contract → whole request path errors rather than a clean tool error. `uday-base` image also registers `gcsfuse` capability → GCS mount adapter leg fails. | `front/lib/api/sandbox/egress.ts:65-68,552`, `lifecycle.ts:60,205`, `image/registry.ts:803` |
| F6 | **P1** | **MCP-as-a-server OAuth discovery broken in the SPA/API split**: the advertised resource server URL is `UDAY_CLIENT_FACING_URL + /mcp` = the SPA origin, but the Cloudflare worker serves `index.html` for `/mcp` + `/.well-known/*`. MCP clients get HTML. | `front/lib/api/mcp_server/urls.ts:43-51`, `front-spa/worker/app.ts:94-132` |
| F7 | **P1** | **Workspace "Uday App Secrets", sandbox env vars, internal MCP creds 500 at first use**: `UDAY_DEVELOPERS_SECRETS_SECRET` / `UDAY_MCP_SERVER_CREDENTIALS_SECRET` throwing getters, keys unwired. | `front/types/shared/utils/encryption.ts:15-24` |
| F8 | P2 | Per-use 500s from unwired optional keys (batch-fixable via the D7 populate pattern): email webhook/approval (`EMAIL_*`), invitations (`UDAY_INVITE_TOKEN_SECRET`), cross-region lookup (`UDAY_EU/US_URL`, `REGION_RESOLVER_SECRET`), PDF export/screenshots/OG (`DOCUMENT_RENDERER_URL`, `CONVERTAPI_*`, `IMGPROXY_*`), viz (`VIZ_JWT_SECRET` — and the `VIZ_PUBLIC_URL`=app-origin placeholder makes viz fail *wrong*: renders SPA HTML for 90s), `/poke*` on API origin (`POKE_APP_URL` throwing), all non-DeepSeek LLM keys (~16). | see env-audit P2-1..P2-8 |
| F9 | P2 | **TEMPORAL_ADDRESS is a tfvars-pinned ENI IP** (`10.42.51.6:7233`) — the C5 rotation Lambda force-redeploys temporal ~weekly → new IP → all three worker/client services break until tfvars+apply+roll. Correlates with the observed gRPC "Failed to connect before the deadline" errors. | `terraform.tfvars:149`, `temporal.tf:685-707` |

### 3.3 Security findings

| # | Sev | Finding |
|---|---|---|
| S1 | **P0** | Datadog plaintext key (= L3 above): rotate, then wire via ECS `secrets:` + fluent-bit `${DD_API_KEY}`; deregister :5/:6. |
| S2 | P1 | `error_response` leaks internal error debug chains to HTTP clients (`core/src/utils.rs:141-149`). Log the chain, return generic message. |
| S3 | P2 | `DISABLE_API_KEY_CHECK=true` on core+oauth (documented D2-5 decision, SG-internal) — real keys owed by D7/F. |
| S4 | P2 | OpenSearch client disables TLS verification (`front/lib/api/elasticsearch.ts:130-134`) — wire the Amazon root CA like `REDIS_TLS_CA`. |
| S5 | P2 | `WORKOS_API_HOSTNAME` *defaults* to `uday.prossimatech.com` (currently overridden — latent third-party traffic leak; make prod fail-loud). |
| S6 | P2 | Stray second org trail `prossima-workspace-trail` still logs every org event twice, drift-invisible (TICKET-F1 carried since 2026-08-14). |
| S7 | P2 | Secrets in TF state (documented class: opensearch master pw, redis token, qdrant key, TLS keys) — D7 migration to Secrets Manager. |
| S8 | P3 | `DefaultBodyLimit::disable()` on core-api (relies on ALB bounds); stale uday.prossimatech.com origins in CORS allow-list; default avatar hotlinked from uday.prossimatech.com. |

### 3.4 Operability & hygiene

| # | Sev | Finding |
|---|---|---|
| O1 | P1 | **Rollback trap**: all 5 images pinned to mutable `:latest`; build-aws rolls `latest` on every main push; deploys are manual `update-service --force-new-deployment`; no circuit breakers. An old task-def revision redeploys the *new* image. Pin digests/sha tags at deploy; enable deployment circuit breaker (F2). |
| O2 | P1 | **tf.sh has no apply guard**: the "targeted applies only" temporal-park rule is prose; `./tf.sh apply` runs untargeted → replays the 2026-08-20 crash-loop (L3). Merge #84 *and* add a fail-loud park-list guard. |
| O3 | P2 | `commitHash: "development"` from `/api/healthz/ready` — images build without the real commit (traceability/rollback forensics broken). |
| O4 | P2 | FireLens log group `/ecs/ecs-aws-firelens-sidecar-container` still retention=None; `diag..diag5` task-def families still registered. |
| O5 | P2 | SPA deploy topology split-brain: repo says Cloudflare Workers (`wrangler-app.toml`, deploy workflows), live says Hostinger static on both hosts (hand-built tar at repo root, no script/doc; L1 is the direct fallout). Record the real topology; commit the packaging script; fix DNS. |
| O6 | P2 | front-workers: OTel exporter hardcodes a k8s DNS name (`datadog-agent.default.svc.cluster.local:4317`); StatsD → `localhost:8125`; `dd-trace/init` without `DD_API_KEY`; a worker that fails to start is logged once and **never retried**; `agent_loop/worker.ts:128-135` exits **0** on run error (kills all ~29 co-resident workers, reports success). |
| O7 | P2 | env-check gaps: `REGION`, `TEMPORAL_*`, `WORKOS_SESSION_COOKIE_DOMAIN` not probed; **front-workers runs no env-check at all** (the exact class that produced #92–#99). |
| O8 | P2 | core's ES client (Rust `elasticsearch` 8.15-alpha) never verified against the AWS OpenSearch domain (front was swapped in C3, core wasn't); index-bootstrap tooling lacks an `ap-southeast-2` region settings file (panics on `.expect`). |
| O9 | P3 | OG fallback image 404 (`/static/og/ic.png` served by neither origin); connectors webhooks hard-depend on redis (a redis blip 500s all webhooks); `reqwest` clients without timeouts on OAuth token exchanges; `TableUpsertsBackgroundWorker` dies permanently on first construction failure; `UDAY_PROD_API` defaults to `https://uday.prossimatech.com`; `PREFERRED_LLM_HOST=litellm` is a dormant trap pre-D5. |

### 3.5 Healthy — verified, no action

Core auth/chat/storage/redis-TLS/ES/CORS wiring; ALB (SG-tight, TLS 1.2/1.3, drain contract matches `healthz/ready`); D2 secrets architecture (zero versions in TF, least-privilege execution roles, offline contract test); all TF-managed log groups 30d; stateful layer fail-closed (`prevent_destroy`, deletion protection, PAB, TLS-deny); connectors storage port complete (zero direct GCS imports); Postgres TLS everywhere; Qdrant client TLS+key mandatory; no cutover-window TODO debt; probes verified correct end-to-end; data plane fully healthy; billing-relevant CI solid (OIDC, digest-verified tools).

---

## 4. Implementation plan

Five waves, ordered by user impact → risk retirement → structure. Each item: **[type]** code / iac / ops, scope, acceptance test (red→green).

### Wave 0 — today (ops-heavy, unblocks users)

| Ticket | Type | Scope | Acceptance |
|---|---|---|---|
| **W0-1 Fix apex DNS** | ops | At Hostinger: point `app.prossimatech.com` at the same target that serves `www.app` correctly (or attach the Cloudflare custom domain properly). Document the record (see W3-4). | `curl -I https://app.prossimatech.com` → 200 SPA; cert SANs match; both hosts serve identical app. |
| **W0-2 Rotate Datadog key + retire plaintext** | ops | Rotate at Datadog; re-register temporal task def using ECS `secrets:` (Secrets Manager → env `DD_API_KEY`) + fluent-bit `${DD_API_KEY}` substitution; deregister :5/:6; **merge PR #84** (codifies the role statement). | New task def boots, fluent-bit logs flow, `ecs describe-task-definition` shows no `apikey=` in options; drift plan no longer shows the 2 temporal changes. |
| **W0-3 front-workers memory relief** | iac | `ecs_app.tf`: front-workers → 4096 MB (keep 1024 CPU) + env `NODE_OPTIONS=--max-old-space-size=3072`; optionally disable the k8s OTel exporter (O6). | No exit-137/OOM stops over 48h; TaskPctMemory stays < 80%. |
| **W0-4 Kill the LiteLLM route** | code | Until D5: unregister the 11 LiteLLM endpoints (or set their `region` so they never win the sort, or register Mistral Large's native endpoint as GLOBAL). | Mistral Large chat resolves to a native endpoint; regression test in `sort_endpoints.test.ts` for region-mismatch preference. |
| **W0-5 tf.sh apply guard** | code | Fail-loud refusal of untargeted applies while the temporal park-list is non-empty (removes O2/L3 hazard permanently). | `./tf.sh apply` without `-target` errors with instructions. |

### Wave 1 — this week (P1 flow restorations)

| Ticket | Type | Scope | Acceptance |
|---|---|---|---|
| **W1-1 core redis TLS** | code | `core/Cargo.toml:179` add `"tls-rustls"` (rslock inherits); rebuild core + oauth images; roll. Also wrap `TableUpsertsBackgroundWorker::new()` in backoff retry (O9). | core cache logs show hits; table upsert API returns 200; oauth connection finalize succeeds (lock acquired). |
| **W1-2 connectors-workers service** | iac | Same image, command `["npm","run","start:worker"]`, same env contract, no TG. | `aws ecs describe-services` running=1; a slack/notion sync workflow executes (visible in Temporal UI + logs). Closes #90. |
| **W1-3 Text extraction** | iac+ops | Deploy tika (small ECS service or Fargate task) behind Cloud Map; set `TEXT_EXTRACTION_URL` on front-api/workers + connectors. | Upload a PDF via the API → text extracted + searchable (red: 500 today). |
| **W1-4 Sandbox complex: fail clean, then decide** | code | Catch `getEgressProxyJwtSecret()` throw → `Err` (restores the Result contract); gate code-exec tools off in UI until E-phase (or deploy egress-proxy E6). | A code-exec tool call returns a clean tool error, not a request-path exception. |
| **W1-5 MCP resource-server URL** | code | Advertise the API origin for `/.well-known` + `/mcp` (or add proxy routes to the SPA worker). | MCP Inspector discovery against the advertised URL returns JSON, not HTML. |
| **W1-6 commit hash in builds** | code | build-aws.yml: pass `COMMIT_HASH` build-arg; healthz reports it. | `/api/healthz/ready` shows the deploying SHA. |

### Wave 2 — batch config completion (stop the one-by-one era)

| Ticket | Type | Scope |
|---|---|---|
| **W2-1 Optional-secrets batch** | ops | One populate-script pass + task-def `secrets` entries for every P2-optional key the operator wants (F7/F8: developers-secrets, MCP creds, email, invitations, viz JWT, document renderer, LLM provider keys beyond DeepSeek). Everything not wanted → explicit feature-flag-off in the UI (not a latent 500). |
| **W2-2 env-check total coverage** | code | Add `REGION`, `TEMPORAL_*`, `WORKOS_SESSION_COOKIE_DOMAIN`, `LITELLM_BASE_URL`, `TEXT_EXTRACTION_URL` to env-check; run env-check in `start_worker.ts` too (O7). |
| **W2-3 Worker supervision** | code | Retry failed worker starts with backoff; `agent_loop` run-error → non-zero exit (O6). |
| **W2-4 Security smalls** | code | S2 (error leak), S4 (ES CA), S5 (WorkOS default), O4 (firelens retention via import; deregister diag families), S6 (stray trail). |

### Wave 3 — structural (already-tracked issues, now scheduled)

| Ticket | Ref | Scope |
|---|---|---|
| **W3-1 core S3 storage port** | #88 | Object-store enum backend (`cloud-storage` vs `aws-sdk-s3`) behind `STORAGE_BACKEND`; touch `databases_store/{gcs,gcs_background}.rs`, `csv.rs`, `file_storage_document.rs`, `sqlite_database.rs`, wiring in `core_api.rs`. |
| **W3-2 Cloud Map for Temporal** | D5/#84-follow-up | Replace the ENI-IP pin (F9) with `temporal.prossima.internal:7233`; deploy LiteLLM service (then re-register LiteLLM endpoints properly). |
| **W3-3 Deploy pinning + circuit breakers** | F2/#28 | Digest-pinned task defs at deploy, `deployment_circuit_breaker`, automated ECS deploy step in build-aws (removes O1). |
| **W3-4 SPA topology documented** | #32/F6 | Commit the Hostinger packaging script + DNS record inventory (`app`, `www.app`, `api`, `connectors.app`); delete or clearly mark the unused Cloudflare-Worker path; fix L1's root cause. |
| **W3-5 core ES verification + region files** | — | Run create_index/search DoD against the live OpenSearch domain from core; add `ap-southeast-2` settings files (O8). |
| **W3-6 C7 public S3** | #50 | CloudFront + OAC + `S3_PUBLIC_BASE_URL` (avatars/public assets). |

### Wave 4 — hardening & the F-phase (unchanged tracker)

D3 substantive probes · D4 migration gate · D6 region config (`REGION=us-central1` is a lie on AWS — aligns with W0-4 and O9's egress-host issue) · D7 alarms + Secrets population (S3/S7) · F1 WAF/GuardDuty/Security Hub · F3 backups/alarms · F4 runbooks · F5 DNS cutover + 48h soak. **E-phase (sandbox on S3)** stays gated on premise #20 — W1-4's decision feeds it.

---

## 5. Verification appendix (commands used, reproducible)

- ECS/events/OM: `aws ecs describe-services --cluster prossima-prod-ecs …`; stopped tasks showed exit 137 `OutOfMemoryError` (front-workers, 2026-08-22 16:21–16:56 +03).
- Drift: `terraform plan -lock=false -detailed-exitcode` → exit 2, `Plan: 0 to add, 2 to change, 0 to destroy` (`aws_ecs_service.temporal`, `aws_iam_role_policy.temporal_task_execution`).
- Public: `curl https://api.prossimatech.com/api/healthz` → 200 `ok`; `/ready` → `{"status":"ready","commitHash":"development"}`; `app.` → TLS `internal error` at `92.249.46.170`; `www.app` → 200 + cert `CN=app.prossimatech.com` (SANs both hosts).
- Logs: `aws logs filter-log-events --filter-pattern '{$.level = "error"}'` (24h): only front-workers gRPC `Failed to connect before the deadline` (correlates F9); all other groups clean.
- Full per-agent sweep reports with file:line evidence are preserved in this session's agent outputs; the load-bearing citations are inline above.
