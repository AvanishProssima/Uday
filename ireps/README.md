# ireps sidecar

The IREPS session sidecar (spec [#203](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/203)): a thin always-on Node service that
drives short [Browserless](https://browserless.io) browser sessions for the
IREPS guest-login tender search, so Uday agents can search railway tenders
through the `ireps` internal MCP tools.

## Status (#205 skeleton)

- `GET /healthz` — process liveness (the ECS container check; checks nothing
  else by design).
- `GET /status` — a REAL Browserless handshake (connect → open page → user
  agent → close) through the India residential sticky proxy: token + plan +
  proxy proof in one call. 503 `degraded` with a redacted error on failure.
- Everything browser-specific lives behind the `BrowserDriver` seam
  (`src/driver.ts`); tests run DB-free and browser-free against a fake driver.

Coming: the login state machine with the encrypted cookie jar (#207) and the
search / tender-detail endpoints (#208) — both reuse the per-request session
pattern (connect hydrated from the jar ≤ 105s, close; never a held browser).

## Configuration (env)

| Variable | Default | Notes |
| --- | --- | --- |
| `BROWSERLESS_API_KEY` | — (required) | Task-def secret; same source value as the front family's `DUST_MANAGED_BROWSERLESS_API_KEY` (single rotation point). |
| `BROWSERLESS_BASE_URL` | `https://production-sfo.browserless.io` | |
| `BROWSERLESS_SESSION_TIMEOUT_MS` | `105000` | Must stay ≤ 120000 — the plan's hard session cap (probe evidence 2026-09-14). Boot fails louder above. |
| `BROWSERLESS_PROXY_COUNTRY` | `in` | India residential exit; IREPS logs client IPs. |
| `BROWSERLESS_HANDSHAKE_TIMEOUT_MS` | `30000` | |
| `PORT` | `3010` | |

## Develop

```bash
npm install -w ireps
npm -w ireps run typecheck && npm -w ireps run test && npm -w ireps run build
BROWSERLESS_API_KEY=dummy PORT=4599 node ireps/dist/index.js  # local smoke
```

Deploy: the `ireps` ECS family via the standard gate flow
(`infra/aws/scripts/deploy_gate.sh`, Cloud Map `ireps.prossima.internal:3010`).
