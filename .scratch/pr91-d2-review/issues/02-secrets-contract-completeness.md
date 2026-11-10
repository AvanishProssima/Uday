# T2 — Secrets contract completeness (WorkOS + connectors runtime)

Review findings closed: P1-5 (WorkOS bindings incomplete), P2-3 (connectors
runtime contract). Operator decisions 2026-08-21: bind + REQUIRED for the
WorkOS webhook/action secrets and GITHUB_WEBHOOK_SECRET.

## Changes

### ecs_app.tf — front family (`d2_front_common_env` / `d2_front_common_secrets`)

1. Plain env (public, stable config — not secrets):
   - `WORKOS_SESSION_COOKIE_DOMAIN = ".prossimatech.com"` — getter THROWS in
     prod when absent (config.ts:463-467); used at login callback
     ([action].ts:506) and logout (:699). Leading dot = subdomain-wide cookie
     (share frames read it via frame_session.ts:32).
   - `WORKOS_API_HOSTNAME = "api.workos.com"` — default is Uday's own proxy
     `uday.prossimatech.com` (wrong host for this deployment; WorkOS API calls
     would fail).
2. Secrets block + script REQUIRED (deterministic boot contract — every
   referenced key always populated):
   - `WORKOS_WEBHOOK_SECRET` (self-generated hex, embedded in the webhook URL
     registered in the WorkOS dashboard; path compare [webhookSecret].ts:24)
   - `WORKOS_WEBHOOK_SIGNING_SECRET` (WorkOS dashboard — webhook endpoint
     signing secret; signature verify webhook_helpers.ts:51)
   - `WORKOS_ACTION_SECRET` (self-generated hex; path compare
     [actionSecret].ts:41)
   - `WORKOS_ACTION_SIGNING_SECRET` (WorkOS dashboard; signature verify
     webhook_helpers.ts:70)

### ecs_app.tf — connectors

3. `{ name = "UDAY_APP_URL", value = local.public_urls.app }` — bot response
   paths build conversation links via `getUdayAppUrl()`; without it (and
   without UDAY_CLIENT_FACING_URL) every bot reply 500s
   (connectors/src/lib/api/config.ts:13-17).
4. Secrets block + script REQUIRED: `GITHUB_WEBHOOK_SECRET` — absent env =
   500 "Webhook secret is not defined." on every GitHub webhook POST
   (middleware/auth.ts:134-142). D2 builds the public webhook ingress for
   exactly these routes.

### populate_d2_secrets.sh + example file

5. `REQUIRED_FRONT` += the 4 WorkOS keys; connectors REQUIRED +=
   `GITHUB_WEBHOOK_SECRET` (moves out of optional).
6. REMOVE `WORKOS_API_HOSTNAME` from `OPTIONAL_FRONT` + the example file —
   now TF-managed plain env (populating it into the secret would be inert).
7. `.env.aws-prod-d2.local.example`: add the 5 new REQUIRED keys with
   source comments (2 self-generated `openssl rand -hex 32`, 3 from the
   WorkOS dashboard / GitHub App settings).

### Schema comment sync

8. `locals.d2_secrets` comment blocks updated to match the new key sets
   (front: 4 more required keys; connectors: GITHUB_WEBHOOK_SECRET moves
   from "optional, unreferenced" to required).

## DoD

- check_d2_secret_contract.sh (T4) green: TF secrets blocks == script
  REQUIRED lists per family
- fixture-based dry-run green (all keys present) + red (missing WorkOS key
  fails loudly)
