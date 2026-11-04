# T1 — Network + env correctness in ecs_app.tf

Review findings closed: P1-1 (NEXT_PUBLIC_UDAY_API_URL /api doubling), P1-2
(connectors 3002 unreachable from the ALB), P1-4 (front missing app-level
REGION), P2-4 (public listener forwards every connectors route).

## Changes

1. `locals.public_urls.api` = `https://app.prossimatech.com` (ORIGIN, no
   `/api`) — `getApiBaseUrl()` callers append `/api/...` themselves
   (front/lib/api/config.ts:40-61; signup.ts:25, enterprise_connection.ts:11,
   workos callback). Add the why-comment next to the local.
2. New `ingress` on `aws_security_group.d2_app_task`: 3002/tcp from
   `aws_security_group.alb.id` — the connectors TG health checks AND public
   webhook forwards originate from the ALB SG (keep the self rule for
   front-api→connectors via Cloud Map). ASCII-only description (SG charset
   gotcha).
3. `{ name = "REGION", value = "us-central1" }` in `d2_front_common_env` —
   `getCurrentRegion()` throws without fallback and is hit on the login
   callback + LLM paths; valid values are `us-central1 | europe-west1`
   (GCP-flavored naming until D6; matches the connectors task def).
4. `aws_lb_listener_rule.connectors_webhooks`: add a `path_pattern` condition
   `["/webhooks/*", "/webhooks_router_entries/*"]` — the public surface
   (api_server.ts:136-186). Internal `/connectors/*` routes stop being
   forwarded by the public host rule (fall through to the listener default).

## Edits

- `infra/aws/ecs_app.tf` (locals public_urls, d2_app_task, listener rule,
  d2_front_common_env)

## DoD

- terraform fmt clean + validate Success
- grep: no `/api/api` possible (value is origin-only)
- rule has host AND path conditions
