# web-session sidecar

The browser-session sidecar (spec [#203](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/203), as amended): a thin always-on Node
service that gives Uday agents **real-browser access to any website** —
fetching pages through short [Browserless](https://browserless.io) sessions
over the India residential sticky proxy, keeping **persistent per-domain
login sessions** (encrypted cookie jars), and running **per-site login
relays** where a human completes the login (captcha image + SMS OTP shown in
the conversation). When a site leaks its captcha answer into the DOM (IREPS:
hidden `#ver`), the relay AUTO-SOLVES it — `login_start` goes straight to
`awaiting_otp` and the human only supplies the OTP. IREPS is the first
configured site, not the product — any site with a login adapter works the
same way.

Agent surface: the `web_session` internal MCP tools (front) —
`web_session_fetch` (any URL, authenticated where a session exists) and the
site-parameterized login relay (`web_session_login_start` /
`_submit_captcha` / `_submit_otp`, `web_session_status`).

## Status (#205 skeleton)

- `GET /healthz` — process liveness (the ECS container check; checks nothing
  else by design).
- `GET /status` — a REAL Browserless handshake (connect → open page → user
  agent → close): token + plan + proxy proof in one call. 503 `degraded`
  with a redacted error on failure.
- Everything browser-specific lives behind the `BrowserDriver` seam
  (`src/driver.ts`); tests run DB-free and browser-free against a fake driver.

Coming: the generic per-request session machinery + login state machine with
encrypted per-domain cookie jars (#207 — the login flow contract the
`web_session` tools already pin), and the `/fetch` endpoint + site adapters
(#208; IREPS is the first adapter). All of it reuses the per-request session
pattern: connect hydrated from the jar ≤ 105s, close; never a held browser.

## Configuration (env)

| Variable | Default | Notes |
| --- | --- | --- |
| `BROWSERLESS_API_KEY` | — (required) | Task-def secret; same source value as the front family's `DUST_MANAGED_BROWSERLESS_API_KEY` (single rotation point). |
| `BROWSERLESS_BASE_URL` | `https://production-sfo.browserless.io` | |
| `BROWSERLESS_SESSION_TIMEOUT_MS` | `105000` | Must stay ≤ 120000 — the plan's hard session cap (probe evidence 2026-09-14). Boot fails loud above (and on any non-integer value). |
| `BROWSERLESS_PROXY_COUNTRY` | `in` | India residential exit; sites log client IPs. |
| `BROWSERLESS_HANDSHAKE_TIMEOUT_MS` | `30000` | |
| `PORT` | `3010` | |

## Develop

```bash
npm install -w web-session
npm -w web-session run typecheck && npm -w web-session run test && npm -w web-session run build
BROWSERLESS_API_KEY=dummy PORT=4599 node web-session/dist/index.js  # local smoke
```

Deploy: the `web-session` ECS family via the standard gate flow
(`infra/aws/scripts/deploy_gate.sh`, Cloud Map `web-session.prossima.internal:3010`).
