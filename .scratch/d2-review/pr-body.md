# D2 — ECS cluster + task definitions (chat goes live) · Refs #14

## What & why

The five stateless services as Fargate task definitions + services on the
**reused C5 cluster** (`prossima-prod-ecs`), wired to every Phase C store,
behind the live ALB, with stable inter-service names — the milestone where
`https://app.prossimatech.com/api/healthz` turns **503 → 200**.

- **core-api, oauth, connectors, front-api, front-workers** (egress-proxy
  deliberately deferred to E6 — GCS-only policy auth at boot + cargo-run dev
  image + TLS file mounts, code-verified; LiteLLM stays D5). Operator
  decision 2026-08-21.
- **Secrets**: 4 Secrets Manager JSON shells created EMPTY by TF (zero
  secret values in state/plan), populated once by the operator via
  `scripts/populate_d2_secrets.sh` (dry-run proven against the real
  gitignored files; composes the `rediss://` URIs; fails loudly on
  placeholder/localhost/old-DSN sources). Task defs inject keys via
  `valueFrom` with execution-role grants scoped to the exact ARN.
- **Cloud Map private DNS `prossima.internal`** pulled forward from D5
  (front-api's CORE_API/CONNECTORS_API/OAUTH_API are prod-fatal; ENI IPs
  move per redeploy). TEMPORAL_ADDRESS stays a tfvars-pinned task IP — the
  temporal ECS service is parked until #84 merges (refresh runbook in
  README D2).
- **SG wiring**: shared `prossima-prod-app-task` hub (3000 from ALB,
  3000/3001/3002/3006 self) + the five documented Phase C tightenings
  (RDS/OpenSearch/ElastiCache/Temporal sources → task SG; Qdrant client
  rules → task SG, peer self-rules retained).
- **front-api**: registered into the D1 TG `prossima-prod-front-api`,
  `HOSTNAME=0.0.0.0` (server.ts defaults localhost — the ALB health would
  never connect), grace 120s + stop_timeout 120 (≤ the 300s dereg delay),
  and the **SIGTERM → `markShuttingDown()` drain wiring** in
  `front-api/server.ts` (the alb.tf D2 contract; K8s preStop has no ECS
  analog) — `/api/healthz/ready` flips 503 during drain.
- **REDIS_TLS_CA** on all three Node services: node-redis defaults
  rejectUnauthorized=true and ElastiCache certs chain to the Amazon roots
  (not in Node's trust store) — without the CA every `rediss://` command
  fails at handshake (`front/lib/api/redis_tls.ts` documents the exact
  contract). Public material, `certs/amazon-root-cas.pem`.
- **core**: Qdrant internal CA appended to the container trust bundle via a
  base64-env + wrapper command (no image rebuild); DISABLE_API_KEY_CHECK=true
  v1 posture (the API_KEYS file-path contract is unsatisfiable through ECS
  env; VPC+SG internal; current GCP deploys run the same flag).

## Operator decisions recorded (2026-08-21, ecs_app.tf header D2-1…D2-7)

egress-proxy → E6 · X86_64 images · SM shells populated out-of-band · Cloud
Map pulled forward from D5 · DISABLE_API_KEY_CHECK v1 · shared app-task SG ·
oauth provider secrets not wired (static ECS secrets blocks vs dynamic
provider set).

## Follow-up issues filed (known-degraded at D2, by design)

#88 core S3 port (tables/table-updates/documents are GCS-only Rust) ·
#89 core redis crate has no TLS feature · #90 connectors-workers service
missing. None block chat.

## Verification

- `terraform fmt -check` clean · `terraform validate` Success.
- `npx tsgo --noEmit` exit 0 — front-api + front (after building the
  sdks/js + sparkle workspace deps a fresh worktree needs).
- `populate_d2_secrets.sh --dry-run` green against the real gitignored
  files (key NAMES + sources only; values never printed).
- Full `./tf.sh plan -out` (real TF_VAR env, live temporal IP): **39 to
  add / 7 to change / 0 to destroy** — the 7 changes are EXACTLY the 2
  parked temporal drifts (expected, #84) + the 5 intended SG tightenings;
  the 39 adds match the D2 inventory 1:1; zero destroys (an early draft
  wanted to REPLACE the qdrant SG over a description edit — force-new,
  caught and reverted). Secret scan: redis token / qdrant key / ES password
  all absent from plan text. The APPLY stays TARGETED (positive -target
  list in README D2) until #84 merges; saved-plan gate throughout.
- Live DoD (services RUNNING, TG healthy, healthz 200, 301 on :80): the
  operator-gated apply sequence in README Phase D2 "First deploy" — evidence
  to be attached to #14 before close.

## Tickets

`.scratch/d2-review/issues/01–05` (01 secrets/roles ✓, 02 SGs ✓, 03
data-plane ✓, 04 front ✓, 05 docs ✓ + apply/DoD operator-gated).
