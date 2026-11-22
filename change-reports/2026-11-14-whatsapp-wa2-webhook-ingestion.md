# WA-2: WhatsApp webhook ingestion foundation (ticket #458, PR #465)

**Task:** "WhatsApp 2/7 — Webhook ingestion foundation (handshake, HMAC, dedup, events)" — a secret-scoped WhatsApp route on the connectors ingress that answers Meta's GET verification handshake, verifies `X-Hub-Signature-256` timing-safe, responds 200 fast, dedupes by event id (7-day retries), and emits normalized internal events on an observable surface. Ingestion ONLY.

- **Date:** 2026-11-14
- **Branch / worktree:** `ws-4/whatsapp-wa2` at `/home/dust/dust-wa2`
- **Range:** `origin/main` (`23725b44eb`) → `98af927f51` (1 commit)
- **Files:** 9 (5 new, 3 modified, 1 new config) — all under `connectors/`
- **Diff:** `+1046 / −1`
- **Spec sources:** ticket #458, spec #456, decisions #426/#429, `.scratch/whatsapp/research.md` §6, `.scratch/whatsapp/repo-context.md` §5, `.scratch/whatsapp/probe/probe.ts` (the working standalone reference), `CONTEXT.md` glossary.

## What was asked / what was done

**Asked:** productize the probe's webhook receiver behind the shared webhook secret: handshake (verify token), HMAC verification over the raw body, fast-200, event-id dedupe, and normalized events (message: wa_id/type/content ref; status: wamid + sent/delivered/read/failed + error code; metadata: phone_number_id) landing on an observable internal surface. Verify token + app secret via environment configuration following the connectors server's existing secret pattern. Red-first signed-fixture handler tests at the connectors-webhook seam. No routing, no workspace resolution, no replies.

**Done:** a `whatsapp_bot` module family under `connectors/src/api/webhooks/` — a handler factory (`makeWebhookWhatsAppBotAPIHandler`) mounted at `GET|POST /webhooks/:webhook_secret/whatsapp_bot` in `api_server.ts`, riding the existing webhook-secret authMiddleware branch, the `/webhooks` rate limiter, and the raw-body-capturing bodyParser. Pure modules carry the load-bearing logic: timing-safe signature verification, a total (never-throwing) payload normalizer emitting the typed event contract, and a Redis `SET NX EX` dedupe store (8-day TTL, fail-open). Secrets arrive through `apiConfig` getters (`WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, optional; 503 when a request arrives unconfigured). 14 signed-fixture handler tests, red-first in two tranches; a DB-free vitest lane for local runs; tsgo + biome + full connectors suite green.

## Walkthrough

> **`connectors/src/api_server.ts` — hunk 1 (import) + hunk 2 (route mount)**
>
> ```diff
> +import { webhookWhatsAppBotAPIHandler } from "@connectors/api/webhooks/webhook_whatsapp_bot";
> ```
> ```diff
> +  // WhatsApp Cloud API inbound webhook (ticket #458): GET is Meta's
> +  // subscription verification handshake (verify token), POST is signed event
> +  // ingestion (X-Hub-Signature-256 over the raw body, fast-200, deduped by
> +  // event id). Ingestion only — later tickets consume the normalized events.
> +  app.get("/webhooks/:webhook_secret/whatsapp_bot", webhookWhatsAppBotAPIHandler);
> +  app.post("/webhooks/:webhook_secret/whatsapp_bot", webhookWhatsAppBotAPIHandler);
> ```
>
> **Code:** registers the same handler for both methods on the secret-scoped path, placed with the other webhook mounts (after `microsoft_teams_bot`, before `webhooks_router_entries`).
> **Logic:** this is the exact mount `.scratch/whatsapp/repo-context.md` §5 prescribed ("where a `/webhooks/:webhook_secret/whatsapp_bot` ... would mount"). One handler for GET+POST mirrors how the request genuinely arrives (handshake = GET, events = POST) instead of two thin routes.
> **Technical:** the request passes through three pre-existing middlewares before the handler: the `/webhooks` rate limiter (1000/min/IP), the generic webhook-secret branch of `authMiddleware` (path must contain `UDAY_CONNECTORS_WEBHOOKS_SECRET` — this is why the handler itself never re-checks the path secret), and the global `bodyParser.json` whose `verify` callback stashes `req.rawBody` (the exact bytes the HMAC needs). No new middleware, no changes to existing paths.

> **`connectors/src/api/webhooks/whatsapp_bot/signature.ts` (new, 32 lines)**
>
> ```ts
> export function isHubSignatureValid(
>   appSecret: string,
>   signatureHeader: string,
>   rawBody: Buffer
> ): boolean {
>   if (!signatureHeader.startsWith("sha256=")) return false;
>   const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex");
>   const received = signatureHeader.slice("sha256=".length);
>   if (received.length !== expected.length) return false;
>   return timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(received, "utf8"));
> }
> ```
>
> **Code:** pure function — prefix check, hex HMAC digest of the raw body, length-guarded constant-time comparison of the two hex strings as bytes.
> **Logic:** productizes the probe's `sigOk` byte-for-byte (same prefix, same digest, same comparison shape) — the contract was validated live against Meta on the test number, so nothing was reinvented. Unlike the GitHub branch in `middleware/auth.ts`, the computed signature is never logged on mismatch (GitHub's logs its `computedSignature`; mine logs only that verification failed).
> **Technical:** `timingSafeEqual` throws on unequal byte lengths, hence the explicit length check first — an attacker-controlled header of different length would otherwise produce a 500, not a 401. Uppercase-hex or non-hex inputs fail the byte comparison exactly as the probe did (Meta sends lowercase). Called once per POST before any parsing of the body.

> **`connectors/src/api/webhooks/whatsapp_bot/events.ts` (new, 246 lines) — the contract**
>
> **Code:** two event types + a media ref, and `normalizeWhatsAppWebhookPayload(payload: unknown): WhatsAppNormalizedEvent[]` — a total function that walks `object === "whatsapp_business_account"` → `entry[].changes[]` (only `field === "messages"`) → `value.{metadata, contacts, messages, statuses}` using local type guards (`isRecord`, `asString`, `isNumber`); messages require `id`/`from`/`type` (skipped otherwise), text bodies extracted for `type: "text"`, media refs for any `message[type].id`; statuses require `id`/`status`, carry `recipient_id` and the first error's `code`/`title`. Event ids: wamid for messages, `wamid:status:timestamp` for statuses.
> **Logic:** this file IS the ticket's deliverable — the normalized internal events every later WhatsApp ticket consumes. The routing keys (phoneNumberId, waId, wamid) are exactly what spec #456's routing decisions need (`phone_number_id` → workspace; `from`/wa_id → Phone Binding). The status dedupe key is composite because the same wamid legitimately transitions sent → delivered → read — only a byte-identical retry shares all three components, so legitimate transitions never suppress each other. `status`/`type` are deliberately `string` (not exhaustive unions): Meta ships new values without notice (BSUID-era webhooks already vary), and a dropped unknown status would be silent data loss.
> **Technical:** total (never throws) — a malformed entry/change/message yields no event but never breaks ingestion of its siblings; arrays are walked linearly (payload ≤ 3 MB, ≤ 1000 updates per the Graph batching note); no `as` casts (GEN4) — every descent is a type guard; nothing mutates its input (GEN5). Out-of-scope subscription fields (`message_template_status_update`, account updates) normalize to nothing — the handler still 200s them so Meta doesn't retry for 7 days.

> **`connectors/src/api/webhooks/whatsapp_bot/dedupe.ts` (new, 39 lines)**
>
> **Code:** `WhatsAppEventDedupeStore` interface (`markSeen(eventId): Promise<boolean>` — true = first sighting) and the Redis implementation: `SET whatsapp_webhook_dedupe:<eventId> 1 NX EX 691200`.
> **Logic:** the interface is the seam the tests inject an in-memory double through; the Redis impl is what production gets. `SET NX EX` is the atomic first-sighting claim — no check-then-set race window.
> **Technical:** TTL 8 days covers Meta's documented 7-day retry window (research.md §6.3) with margin; key prefix follows the `rate_limiter:`/`lock:` convention. The handler wraps calls in `markSeenFailingOpen` — a Redis outage processes anyway (after the 200-ack a lost event is permanent; a duplicate downstream is recoverable), matching `rateLimiter`'s "on error, allow" philosophy.

> **`connectors/src/api/webhooks/webhook_whatsapp_bot.ts` (new, 165 lines) — the handler**
>
> **Code:** `makeWebhookWhatsAppBotAPIHandler(deps?)` returns the async express handler. GET branch: `verifyToken` from deps or env; missing → 503; else `handleVerificationHandshake` — `hub.mode=subscribe` + token match + challenge present → 200 echo, anything else → 403. POST branch: `appSecret` missing → 503; header not a string, `rawBody` missing, or `isHubSignatureValid` false → 401; then normalize → per-event `markSeenFailingOpen` → `emit` (default: structured log) → counts logged → `200 "EVENT_RECEIVED"`. Exports `webhookWhatsAppBotAPIHandler = withLogging(makeHandler())` for mounting.
> **Logic:** secrets are resolved per-request through `apiConfig` (deps override for tests — no env mutation). The dependency-injection factory exists because the ticket demands handler-seam tests: injected secrets, a counting dedupe double, and an emit spy are how "invalid signature → nothing emitted" and "duplicate → exactly once downstream" are observed without Redis or a DB. The GET handshake reads query keys literally (`req.query["hub.mode"]`) — express 4 + qs does not nest on dots, and the test proves the handler works with Meta's literal `hub.mode` spelling.
> **Technical:** HMAC over `req.rawBody` — the bodyParser-verify bytes, never a re-serialization (key order/whitespace would change the digest); the rawBody access is one intersection cast (`Request & { rawBody?: Buffer }`), the type-safe widening precedent of `auth.ts`'s `@ts-expect-error` pattern. Fast-200 discipline: the request path does HMAC + parse + N Redis SETs + log lines only; the in-code comment names WA-6's obligation (media fetch, agent runs move off-path). `withLogging` gives the 500 backstop + request logging like every other webhook handler.

> **`connectors/src/lib/api/config.ts` — hunk (two getters)**
>
> ```diff
> +  getWhatsAppAppSecret: (): string | undefined =>
> +    EnvironmentConfig.getOptionalEnvVariable("WHATSAPP_APP_SECRET"),
> +  getWhatsAppVerifyToken: (): string | undefined =>
> +    EnvironmentConfig.getOptionalEnvVariable("WHATSAPP_VERIFY_TOKEN"),
> ```
>
> **Code:** two optional getters on the existing `apiConfig` object, placed with the Discord/Microsoft optional-channel getters.
> **Logic:** GEN11's connectors-side answer — env access goes through the config module like every other secret here. Optional (not `getEnvVariable`-throwing) because WhatsApp is a new, flag-era channel: every existing environment (dev boxes, staging) must keep booting before #463 stages the secrets; the handler's 503-on-request is the loud signal that staging is missing.
> **Technical:** names `WHATSAPP_APP_SECRET`/`WHATSAPP_VERIFY_TOKEN` are now the contract #463's populate/contract-check must stage (noted on the ticket). `getOptionalEnvVariable` reads per-call until set, so a late-staged secret is picked up without restart only until first cached — deployment should still restart.

> **`connectors/src/types/shared/redis_client.ts` — hunk (union tag)**
>
> ```diff
> -  | "slack_auth";
> +  | "slack_auth"
> +  | "whatsapp_webhook";
> ```
>
> **Code:** one new member of `RedisUsageTagsType`.
> **Logic:** the client tags every connection with its usage origin for log attribution; the WhatsApp dedupe store needs its own tag.
> **Technical:** additive union member — no behavioral change to existing clients.

> **`connectors/vitest.whatsapp.config.mjs` (new, 21 lines)**
>
> **Code:** a DB-free vitest config (no `globalSetup`/`setupFiles`, `@connectors` alias kept) including only `webhook_whatsapp_bot.test.ts`.
> **Logic:** mirrors `vitest.storage.config.mjs`/`vitest.text-extraction.config.mjs` — the established lane for tests that need no postgres. In CI the file also runs under the main DB-backed config (default include picks up all `*.test.ts`), where the per-test sequelize transaction wraps harmlessly — same as the other DB-free suites.
> **Technical:** local `npm run tsgo`-class iteration without a database; `passWithNoTests: false` keeps the lane honest.

> **`connectors/src/api/webhooks/webhook_whatsapp_bot.test.ts` (new, 468 lines) — the seam tests**
>
> **Code:** 14 tests over the factory handler with express doubles (closure-state `res`, literal `req`), fixtures shaped on research.md §6.3 / probe observations (`TEXT_MESSAGE_VALUE`, `STATUS_VALUE` with error 131026, `AUDIO_MESSAGE_VALUE` ogg/opus, `TEMPLATE_STATUS_PAYLOAD`), a `sign()` helper computing real HMACs as Meta would, an in-memory dedupe double, an emit spy. Three describes: handshake (3), signed ingestion (5), normalization coverage (6).
> **Logic:** the seam is the handler — assertions read status codes and the emitted normalized-event literals (expected values from the fixtures, never recomputed), which is exactly the spec's testing decision ("signed-payload fixtures ... through the connectors handler seam").
> **Technical:** expected events use `toEqual` with conditional-spread-free literals (fields absent when the fixture lacks them); the 503 test deletes `process.env.WHATSAPP_APP_SECRET` defensively with save/restore; fixture `value` objects are hoisted consts so no test deep-indexes arrays (tsgo's `noUncheckedIndexedAccess`).

## Architecture impact

The change adds one new ingress channel to the connectors Express server, exactly parallel to the Slack bot precedent, without touching any existing route, middleware branch, or model:

```mermaid
flowchart LR
  Meta["Meta Cloud API"] -->|"GET /webhooks/:secret/whatsapp_bot<br/>hub.mode / hub.verify_token / hub.challenge"| rl[rate limiter 1000/min/IP]
  Meta -->|"POST + X-Hub-Signature-256"| rl
  rl --> am[authMiddleware generic branch<br/>webhook-secret in path]
  am --> bp[bodyParser.json<br/>verify → req.rawBody]
  bp --> h[webhook_whatsapp_bot handler]
  h -->|"GET"| hs[handshake: echo challenge / 403]
  h -->|"POST"| sig[signature.ts timing-safe HMAC]
  sig -->|"invalid → 401"| Meta
  sig -->|"valid"| norm[events.ts normalize]
  norm --> dd[dedupe.ts SET NX EX 8d]
  dd -->|"first sighting"| sink[emit: structured log<br/>connectorType: whatsapp_bot]
  dd -->|"duplicate → skip"| Meta
  sink -.->|"consumed by later tickets<br/>(WA-4 STOP, WA-6 routing/chat)"| future[/"future consumers"/]
```

- **Direct consumers:** none yet, by the ticket's scope fence. The emit sink is the deliberate extension point (WA-6 swaps it for routing/queueing); the event types are the contract they build against.
- **Env vars → deployments:** two new optional envs (`WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`) — #463's secrets contract must stage both (razorpay-pattern REQUIRED keys) or every inbound request 503s. No boot-blocking (optional getters), so no #278-class risk.
- **Redis:** new key family `whatsapp_webhook_dedupe:*` on the main `REDIS_URI` client; 8-day TTL keys, one SET per event.
- **Siblings:** zero overlap with WA-1 (`dust-wa1`, front/ Graph client) — this PR touches only `connectors/` and the two shared files (`api_server.ts` mount list, `apiConfig` additions are append-only in different regions than any front/ change).

## Pros and cons

**Pros**
- Productizes live-validated logic (probe receiver) instead of a fresh reimplementation — the HMAC byte contract, handshake semantics, and status codes match what Meta actually sent.
- Every load-bearing piece is pure and injected: signature verify, normalizer, dedupe interface — the handler is thin composition; the tests exercise real HMACs at the true seam.
- Zero new middleware/security surface: rides the existing webhook-secret branch, rate limiter, and raw-body bodyParser — the same defense-in-depth the Slack/GitHub handlers get.
- Total normalizer: unknown Meta shapes degrade to fewer events, never to a 500 (which would trigger Meta's 7-day retry loop).
- Fail-open dedupe matches the physics of webhook acks (post-200 loss is permanent).
- Environments without WhatsApp secrets boot unchanged; the 503 is loud and immediate when traffic arrives ahead of staging.

**Cons**
- Per-request `makeRedisWhatsAppEventDedupeStore()` closure construction (trivial garbage, but a cached singleton would be marginally cleaner) — kept for simplicity since `redisClient()` itself is the lazy singleton.
- The 503-unconfigured behavior is beyond the ticket's letter — a small deliberate extension, disclosed. (No other webhook handler in `connectors/src/api/webhooks/` answers 503-unconfigured; the handler resolves its secrets per-request instead of at module load like `webhook_teams.ts`, which is what makes the loud 503 possible.)
- Two of the 14 tests (non-messages field, 503) were behavior locks, not red-first — disclosed in the PR; the other 12 were genuinely red before their implementations.
- Log-only sink means duplicates are possible downstream if WA-6's future queue replays — the dedupe key design (composite for statuses) is documented for that ticket rather than solved here.
- `markSeenFailingOpen` returns true on store errors, so a Redis outage mid-burst can double-emit — accepted trade-off (duplicate > loss), loud error log either way.

## Risks & follow-ups

- **`#463 must stage the secrets** — otherwise the merged route 503s every inbound (and Meta's dashboard handshake fails). Names pinned: `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`.
- **Dedupe TTL vs retention:** 8-day keys accumulate one Redis key per event; at pilot scale irrelevant, worth revisiting if the pilot's volume grows (or moving to a bounded structure).
- **Status `waId` may be empty** when Meta omits `recipient_id` (BSUID-era payloads may omit `wa_id` entirely, research.md §7.4) — the event still carries wamid + phoneNumberId; consumers must tolerate the empty string (documented in the type).
- **Slow work is explicitly NOT handled here:** media fetch within the 5-minute URL expiry is WA-6's obligation; the handler's comment names it. If WA-6 misses it, voice-note/document URLs will expire before download.
- **The handshake GET passes the webhook-secret check** — if an operator configures Meta with a URL missing the secret, the handshake 401s at the middleware, not 403; diagnostic note for onboarding runbooks.

## Verification

Commands run in `/home/dust/dust-wa2/connectors` (node 24.16.0, toolchain symlinked from the main checkout after lockfile `cmp`):

| Command | Result |
|---|---|
| `npx vitest --config vitest.whatsapp.config.mjs --run` | `Tests 14 passed (14)`, `VITEST_EXIT=0` (also the mid-loop red states: module-not-found for tranche 1; `4 failed \| 10 passed (14)` before the normalization extension) |
| `NODE_ENV=test DB_SSL=disable CONNECTORS_DATABASE_URI=postgres://test:test@localhost:5433/connectors_test npx tsx src/admin/db.ts` | `DBSETUP_EXIT=0` (test DB created on 5433 for the DB-backed lane) |
| same env, `npx vitest --run src/api/webhooks/webhook_whatsapp_bot.test.ts` (main CI config) | `Tests 14 passed (14)`, exit 0 |
| same env, `npx vitest --run` (FULL connectors suite) | `Test Files 37 passed (37)`, `Tests 272 passed (272)`, `FULLSUITE_EXIT=0` |
| `npm run tsgo` | `TSGO_EXIT=0` (exit code captured through a log file — the known masked-exit gotcha); one intermediate red round fixed (test doubles + `noUncheckedIndexedAccess` deep-index errors) |
| `npx biome check <changed files>` | clean after one `--write` format pass (5 formatter fixes, no lint errors) |
| `git commit` (lefthook pre-commit) | all green: ggshield-scan, check-main-branch, biome, connectors-typecheck |
| PR CI (#465) | tsgo/format-check green; `tests` job skipped on the PR (the `ci:full` label gate — merged-tree backstop runs the full suite on merge) |

Two-axis review (Standards: CODING_RULES.md + smell baseline; Spec: ticket #458): both axes pass; disclosed notes = the two behavior-lock tests and the 503 extension. No findings required code changes.

**Artifacts:** PR #465 (`ws-4/whatsapp-wa2`, commit `98af927f51`); ticket #458 evidence comment: https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/458#issuecomment-6885195530 (ticket left OPEN for the operator's merge).

## Continued — 2026-11-22 pr-review

**Independent two-axis re-review** (fixed point `origin/main` `23725b44eb`; Standards: `CODING_RULES.md` GEN1–GEN14 + smell baseline; Spec: ticket #458, spec #456 + its 2026-11-22 probe-amendments comment, decisions #426/#429, ticket #432 findings, `CONTEXT.md` glossary, live probe evidence `.scratch/whatsapp/probe/evidence/webhook-events.jsonl`). The build-time self-review had passed both axes with no code findings; the independent pass dug into the live-probe amendments (which post-date the PR's spec snapshot) and the PR-surface claims.

### Ledger (4 gaps — all closed)

| # | Axis | Finding | State |
|---|---|---|---|
| 1 | Standards | lane include was a single literal file (prior run) | fixed `017151ccaa`, fix reply re-posted this session (the prior reply had posted the literal string `@/tmp/fix-1-465.md` — `gh -f` does not expand `@file`) |
| 2 | Spec | normalized events dropped the live-validated BSUID identifiers + delivery pricing (probe-amendments 5–6, ticket #432 F6) | fixed `205d268f41` |
| 3 | Standards | change report cited a nonexistent "teams-handler 503 precedent" | fixed `5e32246294` |
| 4 | Spec | the #463 secrets obligation (key names) recorded nowhere durable off this branch | fixed on the ticket: comment naming `WHATSAPP_APP_SECRET` / `WHATSAPP_VERIFY_TOKEN` + the optional-with-503 contract ([#463 comment](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/463#issuecomment-7077929927)) |

### Gap 2 walkthrough (the code change)

> **`connectors/src/api/webhooks/whatsapp_bot/events.ts`**
>
> **Code:** three additive optional fields on the event contract — `WhatsAppInboundMessageEvent.fromUserId` (parses `messages[].from_user_id`), `WhatsAppInboundStatusEvent.recipientUserId` (parses `statuses[].recipient_user_id`), `WhatsAppInboundStatusEvent.pricing: {billable?, pricingModel?, category?}` (parses `statuses[].pricing`, `pricing_model` → `pricingModel`) via a new `pickStatusPricing` guard helper + `isBoolean`; conditional spreads, no `as`, no input mutation. Header doc now records the BSUID + pricing amendments instead of "nothing more".
> **Logic:** the probe evidence is decisive — `from_user_id` on 6/6 real messages, `recipient_user_id` + `pricing` on 18/19 real statuses; spec amendment 5 says "store both identifiers from day one", amendment 6 says the send ledger consumes pricing "directly". WA-2's log-record surface is the only place these fields land, so a dropped field is lost forever. `recipient_logical_id` (the amendment's Meta-docs naming) was never observed on the wire (0/25 posts) and is deliberately not added speculatively.
> **Technical:** an unrecognizable pricing object (none of the three keys present) yields no `pricing` field rather than an empty object; unknown extra keys (`type`, `subtype` in the captured payloads) are dropped by the typed contract — extend the type deliberately if a consumer needs them.

> **`connectors/src/api/webhooks/webhook_whatsapp_bot.test.ts`**
>
> **Code:** fixtures updated to the real wire shapes (`from_user_id` on the text message; `recipient_user_id` + `pricing` on the failed status — values from the probe capture); the two normalization expectations assert the new fields. The delivered-status and voice-note fixtures stay BSUID-less, locking the fields' optionality.
> **Logic:** red-first preserved — assertions updated before the parser, so the lane failed exactly on the two affected tests.
> **Technical:** expected values are literals from the fixtures (never recomputed), per the repo's testing decision.

### Gap 3 walkthrough

One sentence in this report's Cons list — the false "mirrors the teams-handler precedent" citation replaced with the honest version (deliberate disclosed extension; no 503 precedent exists in `connectors/src/api/webhooks/` — teams resolves Microsoft credentials at module load, WhatsApp resolves per-request, which is what makes the loud 503 possible). Check run instead of a test: `grep -rn "status(503)" connectors/src/api/webhooks/` matches only `webhook_whatsapp_bot.ts:82,93`.

### Architecture effects

- The normalized event contract grows three optional fields — purely additive, no consumer exists yet (scope fence), and later tickets (WA-6 routing, send ledger) get the identifiers/pricing the spec says they consume, from day one.
- Redis/dedupe/handler/secrets surfaces unchanged; no new middleware, routes, or env keys.

### Pros and cons of the review round

**Pros:** the F6 class (stale-spec divergence — the PR was cut 2026-11-14, the amendments landed 2026-11-22) is exactly what an independent pass against the CURRENT spec catches and a self-review against the spec-as-read cannot; the #463 durability fix moves the secrets contract off the unmerged branch (the #278 lesson); the false-precedent fix keeps the report trustworthy.

**Cons:** three extra commits on the PR branch post-self-review (noise for the operator's diff read); the pricing type carries only the three amended keys — if the pilot shows the send ledger needs `type`/`subtype`, the contract extends then (deliberate non-speculation).

### Verification (this round)

| Command | Result |
|---|---|
| `npx vitest --config vitest.whatsapp.config.mjs --run` (after test edits, before parser change) | `2 failed \| 12 passed (14)` — the gap pinned red |
| same, after `205d268f41` | `Tests 14 passed (14)`, exit 0 |
| `npm run tsgo` | exit 0 (captured) |
| `npx biome check` (both touched files) | clean after one formatter wrap |
| lefthook pre-commit (2 commits) | green (check-main-branch, connectors-typecheck, biome) |
| FULL connectors suite (final, DB-backed) | see final row below |
| PR CI | green on the final push (tsgo, format-check, danger-connectors, react-doctor) |

