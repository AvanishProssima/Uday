# 01 — Secrets foundation: Secrets Manager shells + populate script + execution/task roles + log groups

**What to build:** The secret-and-permission substrate every D2 task definition consumes.
After this ticket, `terraform plan` offers 4 EMPTY Secrets Manager secrets (one per service
family, JSON keys = env var names, NO `secret_version` resources — zero secret values ever
enter TF state), a committed operator script that populates all 4 from the gitignored
`.env*` files + `terraform output`, per-service ECS execution roles (ECR pull scoped to the
exact repo + write to own CloudWatch log group + `secretsmanager:GetSecretValue` scoped to
the exact secret ARN — the C5 scoping lesson), front/connectors task roles carrying the C6/D0
S3 policies, and the 5 service log groups.

**Secret JSON schema (decision record — keys are env var names, wired verbatim in 03/04):**

- `prossima-prod-secret-front` (shared by front-api + front-workers):
  FRONT_DATABASE_URI, FRONT_DATABASE_READ_REPLICA_URI,
  CONNECTORS_DATABASE_URI, CONNECTORS_DATABASE_READ_REPLICA_URI,
  CORE_DATABASE_URI, CORE_DATABASE_READ_REPLICA_URI,
  REDIS_URI, REDIS_CACHE_URI (full `rediss://default:<token>@…` URIs — no app composes
  URIs from parts, so the URI itself is the secret),
  ELASTICSEARCH_PASSWORD, WORKOS_API_KEY, WORKOS_COOKIE_PASSWORD,
  UDAY_CONNECTORS_SECRET, UDAY_CONNECTORS_WEBHOOKS_SECRET, E2B_API_KEY,
  UDAY_MANAGED_DEEPSEEK_API_KEY, UDAY_MANAGED_LITELLM_API_KEY,
  VIZ_JWT_SECRET, UDAY_SANDBOX_JWT_SECRET, UDAY_DEVELOPERS_SECRETS_SECRET,
  UDAY_MCP_SERVER_CREDENTIALS_SECRET, UDAY_INVITE_TOKEN_SECRET.
  Include-if-present (optional keys, never fatal): SENDGRID_API_KEY, STRIPE_SECRET_KEY,
  NOVU_SECRET_KEY.
- `prossima-prod-secret-core`: CORE_DATABASE_URI, ELASTICSEARCH_PASSWORD,
  QDRANT_CLUSTER_0_API_KEY, REDIS_URI.
- `prossima-prod-secret-oauth`: OAUTH_DATABASE_URI, OAUTH_ENCRYPTION_KEY, REDIS_URI,
  plus every `OAUTH_*_SECRET` key found in `.env` (provider client secrets; lazy-unwrapped
  per provider — wiring them costs nothing and avoids a later panic).
- `prossima-prod-secret-connectors`: CONNECTORS_DATABASE_URI, REDIS_URI, REDIS_CACHE_URI,
  UDAY_CONNECTORS_SECRET, UDAY_CONNECTORS_WEBHOOKS_SECRET, FIRECRAWL_API_KEY.

DSNs connect as `prossima_app` (password from `.env.aws-prod-rds.local`). Do NOT use the
RDS-managed master secret anywhere in D2: it rotates every 7 days while ECS resolves
secrets only at container start, and it holds the `postgres` master password, not
`prossima_app` (decided 2026-08-21 with the operator; supersedes the mission brief's
"C5 precedent" phrasing — the C5 lessons that DO carry over: never plaintext in task defs,
scope every grant to the exact ARN).

The populate script (next to `qdrant-smoke.sh`, bash+python3 like it, no jq) reads:
`.env`, `.env.aws-prod-rds.local`, `.env.aws-prod-redis.local`,
`.env.aws-prod-opensearch.local`, `.env.aws-prod-qdrant.local`, and `./tf.sh output -json`
(endpoints, bucket names). It fails loudly on a missing critical source value, supports
`--dry-run` (prints key NAMES + source file only — NEVER values), and issues one
`aws secretsmanager put-secret-value` per secret. Values never appear in TF, in plan text,
or in terminal output.

Roles follow the C5 shape (assume-role doc + inline policy; `execution_role_arn` uses
`.arn` — never `.id`):
- `*-front-task-execution`: ECR auth + pull on `uday/front-api` + `uday/front-workers`
  only; logs on the 2 front log groups; GetSecretValue on the front secret only.
- `*-core-task-execution` / `*-oauth-task-execution` / `*-connectors-task-execution`:
  same shape scoped to their one repo/log-group/secret.
- Task roles: `*-front-task-role` attaches the C6 `front_task_s3` policy (output
  `front_task_s3_policy_arn`); `*-connectors-task-role` attaches the D0
  `connectors_task_s3_policy_arn`; core/oauth have no task role (no AWS API use in v1).

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] `terraform fmt` + `validate` clean; plan adds exactly: 4 secrets, 5 log groups
      (`/aws/ecs/prossima-prod-{core,oauth,connectors,front-api,front-workers}`, 30d
      retention, `Phase=D` tags), 4 execution roles + inline policies, 2 task roles.
- [ ] Zero secret values in plan text; secrets have no version resources.
- [ ] `populate_d2_secrets.sh --dry-run` lists every schema key with its source file and
      errors on a missing critical value (tested against the real gitignored files).
- [ ] Role policies reference log-group/secret/repo ARNs exactly (no wildcards beyond
      `ecr:GetAuthorizationToken`, which is `*`-scoped by nature).
- [ ] All AWS resource descriptions ASCII-only (em-dash gotcha).
