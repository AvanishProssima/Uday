# 03 — Data-plane services: core, oauth, connectors task defs + services + Cloud Map + connectors public TG

**What to build:** The three Rust/TS backing services RUNNING on the REUSED C5 cluster
(`aws_ecs_cluster.main` — never a second cluster), addressable by stable private DNS, with
connectors' public webhook ingress per the D1-4 decision recorded on #13.

- **Cloud Map (pulled forward from D5 by operator decision 2026-08-21):**
  `aws_service_discovery_private_dns_namespace` `prossima.internal` + service entries
  `core-api`, `oauth`, `connectors` (front-api's entry lands in 04 with its service).
  Each ECS service gets a `service_registries` block; callers then use
  `http://core-api.prossima.internal:3001`, `http://oauth.prossima.internal:3006`,
  `http://connectors.prossima.internal:3002`. TEMPORAL_ADDRESS is NOT Cloud-Map'd here —
  the temporal ECS service is parked until PR #84 merges, so it stays IP-pinned via a
  `temporal_address` tfvars variable (operator sets it from `describe-tasks`; README
  documents the post-redeploy refresh — the rotation-Lambda hazard is called out).
- **Task definitions** (all: `requires_compatibilities=["FARGATE"]`, `awsvpc`,
  `runtime_platform` LINUX/**X86_64** — the ECR images are linux/amd64-only, unlike C5's
  arm64 temporal; image `<acct>.dkr.ecr.ap-southeast-2.amazonaws.com/uday/<component>:latest`
  — `latest` is mutable-by-design since #85, deploys = force-new-deployment; F2 owns
  pinning):
  - **core** (1024/2048): env from outputs — ELASTICSEARCH_URL/USERNAME, QDRANT_CLUSTER_0_URL;
    DISABLE_API_KEY_CHECK=true (v1 posture — API_KEYS is a file-path contract the ECS env
    can't satisfy; core+oauth are VPC+SG-internal; current GCP deploys run the same flag);
    QDRANT_CA_PEM as PLAIN env (a CA cert is public material — output `qdrant_ca_cert`)
    with a command wrapper `sh -c '<append QDRANT_CA_PEM to /etc/ssl/certs/ca-certificates.crt>
    && exec core-api'` (bookworm-slim ships the bundle + sh; rustls-native-certs reads it).
    Secrets from `prossima-prod-secret-core`. CORE_PORT default 3001, health `GET /`.
  - **oauth** (512/1024): DISABLE_API_KEY_CHECK=true; secrets from the oauth secret
    (OAUTH_ENCRYPTION_KEY, OAUTH_DATABASE_URI, REDIS_URI, provider secrets). Port 3006,
    health `GET /`.
  - **connectors** (1024/2048): NODE_ENV=production, STORAGE_BACKEND=s3, AWS_REGION, the
    2 D0 bucket env vars from `connectors_bucket_env_vars`, UDAY_FRONT_API/OAUTH_API via
    Cloud Map names, CONNECTORS_PUBLIC_URL via the new TG host name, TEMPORAL_ADDRESS
    (tfvars var) + TEMPORAL_MTLS=off + both namespace vars = `default`; task role from 01.
    Port 3002 (hardcoded by the image's npm start), health `GET /` (NOT /healthz —
    verified `connectors/src/api_server.ts:56`).
  - Verify connectors' `REGION` env semantics during implementation — if it feeds
    GCP-flavored paths, coordinate with D6 rather than guessing a value.
- **connectors public ingress (D1-4)**: `aws_lb_target_group.connectors` (port 3002,
  ip targets, health `GET /` matcher 200) + a HOST rule on the existing 443 listener for
  `connectors.app.prossimatech.com` (wildcard SAN covers it; the DNS record itself is a
  Hostinger CNAME operator step, documented like D1's `app` record). connectors' ECS
  service carries the second load-balancer registration.
- **Services**: desired_count 1 each, private subnets, the 02 app-task SG,
  `depends_on` the execution-role policies (the C5 first-boot secret-fetch race), no
  public IP, no ALB for core/oauth.

**Blocked by:** 01 (secrets + roles), 02 (SGs).

**Status:** ready-for-agent

- [ ] `fmt` + `validate` clean; plan adds 3 task defs + 3 services + namespace + 3
      Cloud Map entries + connectors TG + listener rule, and the tfvars var.
- [ ] Zero secret values in plan text; every password-bearing env key comes from the
      01 schema via `valueFrom`.
- [ ] Descriptions ASCII-only; `execution_role_arn` uses `.arn`.
- [ ] A grep over the rendered container definitions (plan JSON) shows no plaintext
      secret-shaped values.
