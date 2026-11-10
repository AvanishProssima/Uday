# 04 — front-api + front-workers: task defs, ALB TG registration, SIGTERM drain

**What to build:** The user-facing service and its worker twin: front-api registered into
the D1 target group `prossima-prod-front-api` so `https://app.prossimatech.com/api/healthz`
can return 200, and front-workers running the Temporal workers with no ALB at all.

- **front-api task def** (1024/2048, X86_64, image `uday/front-api:latest`):
  - `HOSTNAME=0.0.0.0` — MANDATORY: `front-api/server.ts:29` defaults to `localhost` and
    Docker would otherwise inject the container-id hostname; the ALB health check would
    never connect. PORT=3000, NODE_ENV=production.
  - Plain env from outputs: the 8 `UDAY_*_BUCKET` vars via the `app_bucket_names` ×
    `app_bucket_env_vars` pair (zipmap — same keys), STORAGE_BACKEND=s3, AWS_REGION
    (S3-backend criticals per the env-check S3 branch), ELASTICSEARCH_URL/USERNAME,
    NEXT_PUBLIC_UDAY_API_URL/APP_URL/STATIC_WEBSITE_URL (app.prossimatech.com forms),
    CORE_API/OAUTH_API/CONNECTORS_API = the 03 Cloud Map URLs,
    TEMPORAL_ADDRESS (tfvars var)/TEMPORAL_MTLS=off + all FOUR namespace vars = `default`
    (missing any throws in prod for that codepath — README C5 wiring handoff).
  - Secrets from `prossima-prod-secret-front` (01 schema).
  - S3_PUBLIC_BASE_URL deliberately UNSET (C7 infra pending; the merged #81 signed-URL
    fallback covers avatars). DB_SSL/CORE_DB_TLS deliberately UNSET (defaults = TLS —
    the local-docker-only `disable` values must never ship).
- **front-api ECS service**: `load_balancer` block against `front_api_target_group_arn`
  (container port 3000), `health_check_grace_period` ≥ 120s (the alb.tf D2 contract:
  shallow `/api/healthz/ready` on the TG, `/api/healthz/startup` asserted at deploy),
  container `stop_timeout` 120 (max allowed; ≤ the TG's 300s deregistration delay),
  Cloud Map entry `front-api` + service_registries, app-task SG, private subnets.
- **Drain wiring (app code, small)**: register SIGTERM → `markShuttingDown()` in the
  front-api boot (the function exists in `front/lib/shutdown_signal.ts`; nothing calls it
  on ECS — the K8s preStop hook has no ECS analog; alb.tf assigns this to D2). This flips
  `/api/healthz/ready` to 503 during drain. `npx tsgo --noEmit` clean for front-api.
- **front-workers task def + service** (1024/2048, image `uday/front-workers:latest` —
  the workers target bakes the start_worker CMD; no command override): same env+secret
  set as front-api (shared front secret), TEMPORAL vars required (worker registration),
  NO load balancer, a trivial container `healthCheck` (`kill -0 1` — liveness proof for
  a worker-only task; tickets-doc D2 says ALB health is wrong for workers). Known-cosmetic:
  the workers' Datadog OTLP endpoint is hardcoded to a k8s DNS name — harmless retry
  noise, D7/F3 territory.
- ECR images exist (B4: sha + latest on every main push; roll-latest idempotent since #85).

**Blocked by:** 01, 02 (03 for end-to-end chat through core, but the ticket itself only
needs 01+02).

**Status:** ready-for-agent

- [ ] `fmt` + `validate` clean; plan adds 2 task defs + 2 services + front-api Cloud Map
      entry; `npx tsgo --noEmit` exit 0 for front-api (and front if touched).
- [ ] Rendered container definitions: HOSTNAME=0.0.0.0 present; no DB_SSL/CORE_DB_TLS
      disable; zero plaintext secrets.
- [ ] front-api service carries grace period + stop_timeout 120 + the TG registration.
- [ ] SIGTERM handler wired in code and referenced in the PR body with the drain contract.
