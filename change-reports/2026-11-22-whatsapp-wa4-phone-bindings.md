# Change report — WhatsApp 4/7: Phone Bindings, Consent, Verified Numbers + STOP

**Ticket**: #460 (spec #456, decision #427, probe amendments on #456/#432). **Branch**: `ws-4/whatsapp-wa4` (worktree `/home/dust/dust-wa4`). **Fixed point**: `origin/main` @ `53a9f0b658` (WA-3 merged). **Status**: uncommitted→committed in this session; every suite run red-first.

**Files touched** (38): front — `types/whatsapp.ts`, `migrations/pre-deploy/20261122130000_create_whatsapp_phone_bindings.sql`, `lib/resources/storage/models/whatsapp_phone_binding.ts` (new), `lib/resources/whatsapp_phone_binding_resource.ts` (new), `lib/resources/string_ids.ts` (`whpb`), `lib/resources/whatsapp_connection_resource.ts` (additive `fetchByPhoneNumberId`), `lib/whatsapp/phone_bindings.ts` (new service), `lib/whatsapp/stop.ts` (new pure matcher), `lib/whatsapp/event_processor.ts` (new), `lib/whatsapp/event_schemas.ts` (new zod), 4 DB-backed test files + `events.test.ts`, `lib/swr/whatsapp.ts` (+190), `components/workspace/settings/WhatsAppBindingsCard.tsx` (new), `components/me/WhatsAppNotificationToggle.tsx` (new), `components/workspace/settings/IntegrationsSection.tsx` + `components/UserSettingsPopover.tsx` (mounts), `admin/db.ts` (model registration), 5 audit schema JSONs + `lib/api/audit/workos_audit.ts` + `lib/api/audit/schema_versions.json` (registered with WorkOS, v1 each), `vitest.whatsapp.config.mjs` (exclude `*.db.test.ts`). front-api — `routes/whatsapp/events/index.ts` (new) + `app.ts` mount, `routes/w/[wId]/whatsapp/phone_bindings/index.ts` + `[bindingId]/index.ts` (new) + `[wId]/index.ts` mounts, `routes/w/[wId]/me/whatsapp/index.ts` (new) + `me/index.ts` mount, `phone_bindings.test.ts` (route suite). connectors — `migrations/pre-deploy/20261122131000_create_whatsapp_bot_events.sql` (new), `src/lib/models/whatsapp_bot.ts` (new) + `admin/db.ts` registration, `src/api/webhooks/whatsapp_bot/durable_sink.ts` (new, DB-free logic), `durable_sink_db.ts` (new Sequelize adapter), `forwarder.ts` (new), `webhook_whatsapp_bot.ts` (durable capture + post-200 drain wiring), `api_server.ts` (boot drain), `webhook_whatsapp_bot.test.ts` (+1 test, memory store), `durable_sink.test.ts` (new), `vitest.whatsapp.config.mjs` (globs).

## What was asked / what was done

Ticket #460: identity and consent end to end — the admin surface for teammates' numbers (Phone Bindings, E.164-normalized, duplicates + malformed rejected with guidance), consent per user with its SOURCE recorded and shown (checkbox preferred, admin attestation accepted), the per-user WhatsApp toggle in notification preferences, verification riding delivery (DELIVERED status → Verified Number; failed delivery 131026/131047 → flagged with actionable messaging), and inbound STOP (standalone "stop", any case) revoking consent, syncing the toggle, and landing the number on the STOP list the WA-1 send boundary refuses — the refusal proven through that boundary, not just the record. NO sends (WA-5), NO agent chat routing (WA-6), NO Embedded Signup changes.

The build: a `whatsapp_phone_bindings` table (front DB) carrying the whole state machine (consent state + source + updatedAt, toggle, stoppedAt = STOP-list membership, verifiedAt = Verified Number, last-delivery-error flag, observed BSUID), a service layer (`lib/whatsapp/phone_bindings.ts`) owning admin ops + consent transitions + the STOP-list gate that backs WA-1's injected `isStopListed`, an event processor that consumes WA-2's normalized events (delivered/failed/STOP), a connectors-side durable capture (`whatsapp_bot_events`) with a post-response drain forwarding events to a new bearer-secret front ingest route, admin + me routes, the admin card UI + the notification-preferences toggle, and five registered audit actions.

## Walkthrough (three lenses: code / logic / technical)

### front — the Phone Binding store

**`migrations/pre-deploy/20261122130000_create_whatsapp_phone_bindings.sql`** — new table `whatsapp_phone_bindings`: workspaceId FK (RESTRICT), userId FK (RESTRICT), `phone` VARCHAR(15) bare digits, consent triple (`consentState`/`consentSource`/`consentUpdatedAt`), `whatsappEnabled` bool, `verifiedAt`, `stoppedAt`, the three last-delivery-error columns, `waBsuid`, soft `deletedAt`. Code: raw pre-deploy SQL matching the model init. Logic: two partial UNIQUE indexes enforce the domain rules the admin surface pre-checks (a number binds once per workspace; a user has one binding) — BACK13 satisfied because these indexes ARE the FK lookups' indexes; plus a plain `phone` index for the inbound waId lookup. Technical: `CONCURRENTLY` with lock/statement timeouts, WA-3's migration shape; `lastDeliveryErrorMessage` VARCHAR(512) because the storage layer removes `DataTypes.TEXT` on purpose.

**`lib/resources/storage/models/whatsapp_phone_binding.ts`** — the Sequelize model mirroring the migration. Code: `WorkspaceAwareModel` subclass; `userId` declared as an INIT attribute with `references: UserModel.tableName` — the first attempt omitted it from init and `sync({alter:true})` in `admin/db.ts` created a table without the column, breaking index creation (caught by the test run, fixed). Logic: defaults match the domain (consent `pending`, toggle off, no stop, no verification). Technical: indexes duplicated from the SQL migration so test-DB sync and prod migrations agree.

**`lib/resources/whatsapp_phone_binding_resource.ts`** — the Resource (BACK3/BACK4/BACK5 compliant). Code: `makeNew` (returns `Result`), fetchers (`listForWorkspace`, `fetchForWorkspace` by sId scan — SEC2: no cross-workspace sqid decoding; `fetchForUser`, `fetchForUserModelId`, `fetchByPhone`, `fetchByPhoneForWorkspaceModelId` — the webhook path's lookup, no Authenticator there), and the state-machine mutations as PUBLIC methods over the protected `this.update`: `updatePhone`, `setConsentState`, `recordStop` (idempotent — first stoppedAt wins, returns whether it applied), `recordDelivered` (idempotent — first verifiedAt wins), `recordDeliveryFailure`. Logic: mutations live on the resource (the space_resource `updateName` pattern) because `BaseResource.update` is protected — the first draft called `binding.update(...)` from services and tsgo refused it; the refactor is also the better design (the stored transitions have exactly one definition). Technical: `delete` returns `Result<number, Error>` per the BaseResource contract (first draft returned a bare number — type error, fixed).

**`lib/resources/string_ids.ts`** — `whatsapp_phone_binding: "whpb"` prefix. Mechanical one-liner.

**`front/admin/db.ts`** — model added to `loadAllModels` so test/dev sync creates the table. Mechanical.

**`lib/resources/whatsapp_connection_resource.ts`** — additive `fetchByPhoneNumberId(phoneNumberId)`: the event routing lookup (phone_number_id → connection → workspace). Code: one `findOne` on the live row by `phoneNumberId` with `dangerouslyBypassWorkspaceIsolationSecurity: true` + the `WORKSPACE_ISOLATION_BYPASS:` comment + `biome-ignore lint/plugin/noUnverifiedWorkspaceBypass` (the plugin enforces the exact comment format; the first draft's comment sat too far from the flag — warning, fixed). Logic: this IS the workspace-resolving lookup — the Meta webhook carries no workspace identity; every downstream mutation re-scopes by the resolved workspace, and rows are one-live-per-workspace (WA-3's partial unique index), so the bypass is the sanctioned cross-workspace read shape. Technical: uses the `whatsapp_connections_phone_number_id_idx` WA-3 left for exactly this consumer.

### front — the domain service + STOP

**`lib/whatsapp/stop.ts`** — `isStopWhatsAppText(text)`: `/^stop$/i` on the trimmed text (CONTEXT.md: solely "stop", any case; the probe's capitalized "Stop" covered). Code: dependency-free on purpose. Logic/technical: the consent suite initially imported the matcher from `phone_bindings.ts`, whose import graph pulls Sequelize (which demands FRONT_DATABASE_URI at module load) — the DB-free WhatsApp lane broke. Extraction keeps the pure half pure; `phone_bindings.ts` re-exports it so there is one import surface for DB-backed consumers.

**`lib/whatsapp/phone_bindings.ts`** — the service (~540 lines). Code:
- `WhatsAppPhoneBindingError` — typed union with per-code guidance messages (`invalid_phone_number` carries the E.164 guidance; `duplicate_phone` names the holder's email; `duplicate_user` names the existing binding's number; `stopped_binding` explains the lock).
- `addWhatsAppPhoneBinding(auth, {userId, phoneNumber, consentSource})`: admin-gated; `consentSource` restricted to `null | "admin_attestation"` (a checkbox grant is the TEAMMATE's toggle path, not an admin payload); E.164 normalization through WA-1's `normalizeE164PhoneNumber` (stored bare — never forked); membership check (`getActiveMembershipOfUserInWorkspace` — decision #427: bindings bind teammates); duplicate pre-checks with holder-naming guidance; `makeNew`; unique-violation race mapped back to the same guidance by index name; audit emit after success.
- `updateWhatsAppPhoneBindingNumber`: STOP-ed bindings refuse (the STOP decision is the teammate's); same normalization + clash checks (self-clash allowed = no-op); `updatePhone`; audited (`updated_number` with old/new).
- `removeWhatsAppPhoneBinding`: soft delete, audited, idempotent.
- `listWhatsAppPhoneBindings`: batched user read (GEN14), serialized with owner sIds.
- `setWhatsAppToggleForCurrentUser(auth, {enabled})`: the CONSENT control (glossary: consent revoked by the toggle). ON → `granted`/`checkbox`/enabled; OFF → `revoked`/`user_toggle`/disabled; a STOP-ed binding refuses re-enable (`stopped_binding`); audited as consent_granted/consent_revoked with the source.
- `getWhatsAppBindingForCurrentUser`: the toggle's read.
- `applyWhatsAppStop({workspace, waId, source, waBsuid})`: THE F5 SEAM — channel-agnostic. Resolves the binding bare-form; unbound numbers are ignored + logged (spec: unknown inbound never replied); `recordStop`; on the applied transition an `emitAuditLogEventDirect` with the system actor `whatsapp_bot` (AUDIT2's real-actor preference is impossible on the webhook path; the source metadata records the channel: `stop_inbound` text now, `transcribed_stop` when WA-6's transcription ships — probe finding F5 / spec amendment 4). The design seam is this public signature; WA-6 calls it directly with transcribed intent.
- `makeWhatsAppStopListGate(workspace)`: the closure backing WA-1's `WhatsAppSendGateContext.isStopListed` — bare-form compare, `stoppedAt !== null` = stop-listed, one indexed query per send.
- `serializeBinding(binding, userSId)` — the `WhatsAppPhoneBindingType` shape (BACK15).

Logic: the whole consent machine is exactly four transitions — admin attestation grants, own toggle grants/mutes, STOP revokes-and-locks — each recorded with its source, each audited. Technical: audit emits are `void` (non-blocking, AUDIT skill); every error path returns typed guidance, never HTTP envelopes (BACK18 — routes map codes to statuses).

### front — the event consumer

**`lib/whatsapp/event_schemas.ts`** — zod mirror of WA-2's normalized events (front cannot import the connectors package; this schema re-states the ingest contract): message + status discrimininated union, `waId` must be bare digits, batch bounded 1..100. Logic: validate-before-apply — the processor only ever sees parsed, typed events.

**`lib/whatsapp/event_processor.ts`** — `applyWhatsAppNormalizedEvent({event})`: resolves the workspace via the connection (`fetchByPhoneNumberId` → `WorkspaceResource`), then:
- status `delivered` → `recordDelivered` (Verified Number, idempotent, BSUID recorded — probe amendment 5);
- status `failed` → `recordDeliveryFailure` with per-class guidance: 131026 ("not on WhatsApp — check the number or remove the binding"), 131047 ("the 24-hour window expired — the number is fine, outside-window sends need a template; the Re-opener's trigger" — probe finding F1's async path), else Meta's title verbatim;
- status `sent`/`read`/other → unhandled, no state change (the per-wamid send ledger is WA-5's);
- message text STOP → `applyWhatsAppStop(source: "stop_inbound")`; audio messages are deliberately NOT matched (the F5 note lives in the code: a text-match on an audio message would be a false consent boundary — WA-6 transcribes and calls the seam);
- outcomes are honest (`applied` / `no_connection` / `no_binding` / `unhandled`) and logged.

Technical: every application is idempotent (Meta retries up to 7 days; WA-2 dedupes but this tolerates duplicates anyway).

### connectors — durable capture + forward

**`src/lib/models/whatsapp_bot.ts`** — `WhatsAppBotEventModel` (`whatsapp_bot_events`): eventId UNIQUE, kind, payload JSONB (the normalized event verbatim), claimedAt, forwardedAt, forwardAttempts, lastForwardError; partial index on pending rows. Technical: plain `BaseModel` (not connector-scoped — ingestion events have no Connector row); `claimedAt` was ADDED after the first draft tried `UPDATE ... LIMIT` (postgres has no UPDATE LIMIT — the claim is now a transactional `findAll {lock: UPDATE, skipLocked: true}` + flag flip).

**`migrations/pre-deploy/20261122131000_create_whatsapp_bot_events.sql`** — matching raw migration + unique eventId + partial pending index.

**`src/api/webhooks/whatsapp_bot/durable_sink.ts`** — DB-FREE by construction: the `WhatsAppEventDurableStore` interface (record/claimPending/markForwarded/recordForwardError/sweepForwarded) + `drainPendingWhatsAppEvents` (claim batch ≤100 → POST to front → mark forwarded; failure releases the claim, increments attempts, stays pending; rows past 50 attempts are skipped, visible in `lastForwardError`; forwarded rows swept after 8 days — matching the dedupe TTL's 7-day retry rationale). Logic: at-least-once forwarding; front applies idempotently so duplicates are harmless; claims are disjoint across concurrent drains.

**`durable_sink_db.ts`** — the Sequelize adapter in its OWN module: the model demands CONNECTORS_DATABASE_URI at module load, and the webhook handler's suite runs in the DB-free lane — a static import would poison the lane's import graph. The handler resolves it through a dynamic import (GEN10: literal specifier + the necessity comment).

**`forwarder.ts`** — POSTs `{events}` to `${UDAY_FRONT_API}/api/whatsapp/events` with `Authorization: Bearer UDAY_CONNECTORS_WEBHOOKS_SECRET`. Logic: the shared deployment secret BOTH services already hold (front uses it to call connectors' webhooks); reused in the other direction = zero new env. `makeWhatsAppEventForwarderConfig()` returns null when the env is absent (rows stay pending, no crash).

**`webhook_whatsapp_bot.ts`** (wiring) — the production path (no injected emit/store) awaits ONE local `record` INSERT per event (the request-path addition, same cost class as the existing Redis dedupe SET; the fast-200 contract holds — this was the WA-2 review's locked obligation, honored: nothing slower happens before the 200) + retains the structured log line; after `res.status(200)`, a `setImmediate` drain forwards pending rows (OFF the request path); injected emit/store (tests) bypass the drain. The now-dead WA-2 `defaultEmit` was removed.

**`api_server.ts`** — boot drain: events captured but not forwarded (a crash between INSERT and drain) forward on boot. Fire-and-forget.

### front-api — routes

**`routes/whatsapp/events/index.ts`** (`POST/GET /api/whatsapp/events`) — bearer-secret auth (timing-safe compare, length-gated; a MISSING header is a 401 — the first draft put a header zod-validator in front of the handler and a missing header became a 400, caught by the route test, fixed by moving auth into the handler); zod-validated batch; sequential application (STOP-before-ping ordering is observable state; batches ≤100); honest `{applied, ignored}` accounting. Mounted in `app.ts` at `/whatsapp/events` — the first draft mounted at `/whatsapp` and the route 404'd (API1's 1:1 file-path rule; the route test caught it).

**`routes/w/[wId]/whatsapp/phone_bindings/index.ts` + `[bindingId]/index.ts`** — admin-gated GET/POST/PATCH/DELETE with zod bodies; error-code→status mapping (not_admin→403, else 400). Mounted in `[wId]/index.ts` (literal `phone_bindings` before the `:bindingId` sub-app — no overlap, but ordering is explicit).

**`routes/w/[wId]/me/whatsapp/index.ts`** — the caller's own binding GET + the toggle PUT (`ensureIsUser`); 404 when no binding, 400 on stopped-refusal. Mounted in `me/index.ts`.

**`phone_bindings.test.ts`** — DB-backed route suite through `honoApp.request` with a per-user session mock (the shared harness's `createPrivateApiMockRequest` couples session mock + user creation, so two users in one test can't both drive sessions — the test carries its own `vi.mock` of `getWorkOSSessionWithSetCookies` + UserFactory/MembershipFactory fixtures; the harness's own mock registration conflicted with it, 403-ing every admin request — root-caused to mock-instance identity, fixed by dropping the harness from this suite).

### front — UI

**`WhatsAppBindingsCard.tsx`** — flag-gated (`whatsapp_integration`); member picker (`useMembers`, unbound only) + E.164 input + the admin-attestation checkbox; per-binding rows: owner, phone, Edit/Remove, consent state + source, Verified Number state, the STOPPED badge ("sends refused"), and the failed-delivery `ContentMessage` (the actionable 131026/131047 messaging straight from the stored flag). Mounted in `IntegrationsSection` after WA-3's connection card.

**`WhatsAppNotificationToggle.tsx`** — flag-gated + binding-gated; a `SettingsList` row with `SliderToggle`, saving immediately (not through the section's form), STOP-ed bindings disabled with the explanation, and the consent notice ("turning it on is your consent…"). Mounted in `UserSettingsPopover`'s NotificationsSection.

**`lib/swr/whatsapp.ts`** (+190) — REACT2: `useWhatsAppPhoneBindings`, `useMyWhatsAppBinding`, `add/update/removeWhatsAppPhoneBinding`, `setMyWhatsAppToggle` — all Result-returning client calls.

### audit

5 schema JSONs (`whatsapp_phone_binding.created/.removed/.updated_number/.consent_granted/.consent_revoked`), the AuditAction union entries (alphabetized in the WhatsApp section), emits at all five mutation sites (four user-driven via `emitAuditLogEvent`, STOP via `emitAuditLogEventDirect` + system actor), and `schema_versions.json` entries — REGISTERED with WorkOS for real (v1 each; see Verification for how), not stubbed. The register script's `--changed` mode missed untracked files and its `--execute` path crashed inside the SDK ("Cannot read properties of null") even with the prod key; the schemas were registered by POSTing the SDK-serialized shape directly to `/audit_logs/actions/<action>/schemas` and the version map committed by hand to match (v1 each — verified by the same API's responses).

## Architecture impact

```
Meta webhook ──HTTP──▶ connectors webhook handler (fast-200)
                        ├─ Redis dedupe SET          (WA-2, unchanged)
                        ├─ whatsapp_bot_events INSERT (NEW, the only on-path write)
                        └─ 200 ──▶ setImmediate drain ──POST /api/whatsapp/events──▶ front
                                     (bearer UDAY_CONNECTORS_WEBHOOKS_SECRET)   │
 boot drain ↩ (crash window)                                                   ▼
                                                      event_processor (front DB)
                                                        ├─ delivered → verifiedAt (Verified Number)
                                                        ├─ failed → lastDeliveryError flag
                                                        └─ STOP text → applyWhatsAppStop
                                                                        │ (F5 seam; WA-6 calls with
                                                                        │  transcribed_stop)
                                                                        ▼
                                              whatsapp_phone_bindings (consent/toggle/STOP-list)
                                                                        │
        WA-1 WhatsAppGraphClient ◀── isStopListed ──── makeWhatsAppStopListGate
        (WA-5 sends compose consent+toggle checks on top)
```

- **Deploy order**: front migrations (pre-deploy SQL) → front-api + front-workers roll; connectors migration + connectors roll. The new front route needs no env; the connectors drain reads only EXISTING env (`UDAY_FRONT_API`, `UDAY_CONNECTORS_WEBHOOKS_SECRET`). No infra changes.
- **Cross-service contract**: `whatsapp_bot_events.payload` IS the WA-2 normalized-event shape, mirrored by front's zod schema; WA-6 (two-way chat) consumes the same table for inbound messages — its routing replaces/augments the drain's consumer, not the capture.
- **WA-1 untouched**: the client's injected gates are now BACKABLE by the real store (`makeWhatsAppStopListGate`); the monthly-cap gate remains caller-supplied — the send ledger rides WA-5 (the ticket's own scope fence; WA-1's docstring anticipated #460 for both gates, the STOP-list half is delivered here).
- **Consumers of the binding row**: WA-5's send composition (consent + toggle checks), WA-6's inbound auto-binding decision #427 (unknown-number match → auto-bind), the admin card, the toggle.

## Pros and cons

**Pros**
- One stored state machine per binding (consent+source+toggle+STOP+verification+BSUID in one row): every product question ("is this number messageable/verified/stopped?") is one indexed read; the tests exercise the STORED machines, not call graphs.
- The STOP refusal is enforced at WA-1's boundary with the REAL store — the compliance guarantee cannot drift from the record (the acceptance criterion's "through the boundary, not just the record").
- The connectors capture is one INSERT on the fast path — the fast-200 contract survives; the durable table + boot drain + at-least-once forward + idempotent application give exactly-once EFFECTS with at-least-once transport.
- The F5 seam (`applyWhatsAppStop(source)`) makes voice-note STOP a WA-6 call away — no consent-boundary redesign later.
- Zero new env, zero infra: the shared deployment secret and existing indexes carry the whole bridge.

**Cons**
- The drain is post-response fire-and-forget per webhook POST: a STOP's consent revocation lands only as fast as the next webhook/drain (sub-second in live messaging, but not synchronous with the inbound POST). A dedicated worker (temporal/queue) would bound it harder — rejected for this ticket because it needs infra (new ECS worker/task) that no WA-4 fence permits.
- `fetchForWorkspace` resolves sIds by scanning the workspace's live bindings (SEC2-safe, O(n) over teammates — fine at workspace scale, wrong at platform scale; a sqid-decode-with-workspace-check would be O(1)).
- The events route trusts the batch order for STOP-before-status semantics — concurrent POSTs (multiple drain replicas) could interleave two batches; harmless today because each application is idempotent, but true ordering is not guaranteed.
- The admin card's member picker reads the first `useMembers` page — very large workspaces need the paginated/lookup variant (post-v1 UI polish).
- A swallowed durable-capture failure leaves only the log line as the event's record (documented in the handler comment); the alternative — failing the webhook to force a Meta retry — would risk the 200 contract.
- `waBsuid` stores the LATEST observed BSUID per binding, not a history — enough for correlation (probe amendment 5), not an identity ledger.

## Risks & follow-ups

- **WA-1's client docstring** says BOTH gates (STOP list + monthly cap) get backed in #460; only the STOP list is. The cap ledger is the send ticket's (WA-5 owns sends). Recorded on the ticket so WA-1's comment doesn't read as a broken promise.
- The probe's STOP list (`.scratch/whatsapp/probe/evidence/stopped.json`, test number) is probe-side only — prod STOP state starts empty when this ships.
- Dev-mode vs production delivery receipts (probe F7): the delivered→verified path is live-validated only at the probe; pilot re-validation owed.
- `schema_versions.json` entries were hand-written to match the WorkOS API responses (all v1) — if a future schema edit bumps versions, the register script must be used with a working SDK path (the `--execute` crash is an operator-leg curiosity: the SDK 7.82 `createSchema` failed from this box even though the identical serialized body POSTed cleanly via curl).
- Unknown-inbound auto-bind (story 27, decision #427) is NOT in this ticket — bindings are admin-entered only; the event processor ignores unbound numbers by design.

## Verification (all run in this session, actual results)

- RED-first evidence: each DB-backed suite was written and run RED before its implementation — `phone_bindings.db.test.ts` failed on the missing module (transform error), the consent suite failed on missing `setWhatsAppToggleForCurrentUser`/`applyWhatsAppStop`, `stop_boundary.db.test.ts` failed on `makeWhatsAppStopListGate is not a function`, `event_processor.db.test.ts` failed 12/12 pre-processor. Two live bugs caught by the red runs: the model's `userId` missing from init (test-DB sync created no column → index creation failed), and `DataTypes.TEXT` being removed by the storage layer (migration + model switched to STRING(512)).
- `front` tsgo `--noEmit`: 0 errors (after: resource mutation refactor, `renderLightWorkspaceType` for the direct emit, param guards). `front-api` tsgo: 0 errors. `connectors` tsgo: 0 errors.
- biome check over all 39 changed files: 0 errors, 0 warnings (fixed along the way: formatting, dead `defaultEmit`, the bypass-comment format, duplicate type imports, a dead ternary in the toggle).
- DB-backed suites (test DB `front_test_shard_0` on 5433): `phone_bindings.db.test.ts` 5/5, `phone_bindings_consent.db.test.ts` 9/9, `stop_boundary.db.test.ts` 5/5 (includes the boundary proof: STOP-ed → `stop_listed` typed error with ZERO HTTP calls; live number → fetch called with `to: "+919876543210"`), `event_processor.db.test.ts` 12/12, `audit_log_schemas.test.ts` 9/9 — 40/40.
- front DB-free WhatsApp lane: 6 files, 111/111 (`stop.ts` extraction was required — the lane had failed on the transitive Sequelize import).
- front-api route suites: `phone_bindings.test.ts` 6/6 (add normalized+attested, malformed 400 w/ E.164 guidance, duplicate 400 w/ holder named, non-admin 403, list/edit/remove lifecycle, me-toggle off→revoked/user_toggle → on→granted/checkbox), `events.test.ts` 5/5 (GET 200, missing/wrong bearer 401, malformed batch 400, STOP applied 1/0 with the stored effects verified, unbindable event ignored 0/1) — 11/11.
- connectors DB-free lane: 2 files, 19/19 (the 13 pre-existing webhook tests kept green with the memory durable store injected + 1 new production-sink test; `durable_sink.test.ts` 4/4: bearer/URL/batch contract, consume-on-success, claim-release on failure + retry, retention sweep).
- Neighbors: `auth.fromjson.test.ts` + `api/user.test.ts` 19/19.
- WorkOS registration: 5/5 schemas created, all `version: 1` (direct API POSTs after the SDK path failed; version map committed to match; the audit CI test enforces the map — 9/9).
- sdks/js rebuilt and dist synced to the main checkout (gitignored path): the flag-parity tripwire (`feature_flags_sdk_parity.ts`) failed on the stale dist before the rebuild — 0 after.
- NOT run: the full front main lane (2h+ locally on this box per AGENTS.md — the touched suites + neighbors cover the changed surfaces); connectors production migration against a live DB (raw SQL reviewed against the model; the test DB syncs from models).

## Continued — 2026-11-22 pr-review

Independent pr-review round (two-axis: Spec vs #460/#456+#427/#432-amendments + Standards) over the full PR diff. Ledger: 9 gaps (8 fix, 1 question) posted as one anchored comment each, every fix gap implemented on the branch, red-first where a test could express it, replied per gap, ledger empty. Fix commits: `75374e95` (gaps 1-3, front), `3d91be22` (gaps 4-7, connectors), `0aebf24b` (gap 8, front). Nothing merged/closed; labels, body, base untouched.

### The gaps (and what each fix changed)

1. **STOP re-bind bypass (Spec)** — a removed STOP-ed number could be re-bound with granted consent: the STOP list keyed on LIVE rows only, so Remove → Re-add resurrected it off the boundary. Fix: `fetchStoppedForPhone` (live AND soft-deleted) refuses both the add path and the edit-onto path. **The review's deeper catch:** the resource's `delete()` used Sequelize `destroy()` on a non-`paranoid` model — a HARD delete — so the `deletedAt` "soft delete keeps the trail" the model doc promised never happened at all; `delete()` is now a manual `update({ deletedAt })` (the WA-3 disconnect pattern), making the trail — and therefore the lock — real.
2. **Stale delivery flag (Spec)** — `recordDelivered` and `updatePhone` now clear `lastDeliveryError*`: a delivered status (the newest truth about a number) or a corrected number no longer wears the old "not on WhatsApp / remove the binding" guidance — both transition and already-verified replay paths.
3. **STOP-provenance overwrite (Spec/FSM)** — a mute (`enabled:false`) on a STOP-ed binding overwrote `consentSource: stop_inbound` → `user_toggle`; now a no-op returning the current state (no mutation, no audit emit).
4. **Stale-claim leak (Standards/transport)** — a crash between `claimPending` and the post-forward bookkeeping stranded rows behind a dead `claimedAt` forever; the claim query now reclaims claims older than `WHATSAPP_CLAIM_STALE_MS` (10 min) inside the same SKIP LOCKED transaction.
5. **Forwarder-config contract (Standards)** — `getEnvVariable` THROWS on a missing env, so the documented "returns null" was false for the secret leg (dead `if (!secret)`) — the boot drain's `?? { frontApiUrl: "", secret: "" }` placeholder would claim-and-fail (and a missing secret could throw synchronously inside `startServer`). Both env legs now guarded; boot/periodic drains run only on a non-null config.
6. **No drain driver (Standards)** — the only drains were per-webhook and boot, and the "Meta's retries keep drains flowing" justification was factually wrong (the handler always 200s once the local INSERT lands, so Meta never retries). Fix: a 60s `unref()`'d periodic drain in `api_server` + corrected comments. Pending STOPs now wait ≤~60s past front recovery instead of "until an unrelated webhook arrives".
7. **Attempts-cap taxonomy (Standards)** — every failed drain burned `forwardAttempts` on the whole batch: a front outage (>50 drains) permanently skipped every pending event including STOPs, and one zod-failing event 400'd its whole 100-row batch head-of-line. Fix: typed `WhatsAppForwardError` carries the status; 4xx → per-event isolation (good rows forward, only rejects count attempts, a poison row caps out alone); network/5xx → claim released with NO attempt counted (infra can never permanently skip rows).
8. **PII in audit payloads (Standards)** — all six `whatsapp_phone_binding.*` emit sites carried the raw teammate phone into the WorkOS trail (WA-3's precedent carries Meta IDs only). Fix: `maskWhatsAppPhoneForAudit` (first 2 + bullets + last 4) at every site; schema JSONs unchanged (values are opaque strings — the registered v1 schemas and the committed version map stand). Follow-up recorded: a `user` target would make the trail self-contained without PII — schema-shape change, needs a WorkOS v2, deliberately out of this fix.
9. **Question (no code change)** — the shipped boundary expresses only the STOP gate; consent/enablement has no slot in `WhatsAppSendGateContext`. Recorded answer for WA-5: option (a) — WA-5 adds the consent-backed gate (`isMessageable` sibling of the STOP gate); noted in the reply so the fence is explicit.

### Verification (this round, all green)

- RED-first evidence: gap 1's three STOP-lock tests failed pre-fix (3 failed | 5 passed); gap 2's three flag-clearing tests failed pre-fix; gap 3's provenance test failed pre-fix; gap 8's two masking tests failed pre-fix; gap 7's isolation test failed on the stashed fix (1 failed | 5 passed). The gap-1 red run also surfaced the hard-delete bug (the lock test failed even with the fetchStoppedForPhone check in place — there were no soft-deleted rows to find).
- Suites (final state): front whatsapp DB-backed 9 files 146/146 (test DB `front_test_shard_0` @5433, redis 6379 local); front whatsapp DB-free lane 6 files 111/111; front-api route suites 11/11; connectors whatsapp DB-free lane 21/21 (6 durable-sink tests incl. the taxonomy/isolation cases); `audit_log_schemas.test.ts` 9/9.
- Gates: `tsgo --noEmit` 0 errors ×3 (front, front-api, connectors — exit codes checked explicitly, not piped); `biome check` clean over front/, front-api/, connectors/ (7199 files).
- CI on the final push: all real gates pass (5× tsgo, format-check, react-doctor, Danger ×3); the `skipping` shards are the ci:full label gate, as designed.
- Fixes self-reviewed (fixed point 75374e95^ → 0aebf24b): concurrency of the periodic drain with webhook drains (disjoint claims + idempotent front), `unref()` semantics, deploy-order 404 window bounded by the attempts semantics, mask format vs the registered schemas.

### Gotchas (new)

- Sequelize `destroy()` on a model without `paranoid: true` is a HARD delete — WA-3's manual `update({ deletedAt })` soft-delete pattern is the house convention precisely because of this; the PR's first draft (and its model doc) assumed otherwise.
- `EnvironmentConfig.getEnvVariable` throws (it never returns empty) — a `getEnvVariable()` result is ALWAYS truthy-or-throw; `if (!value)` guards on it are dead code, and any unguarded read inside a "fail-open" helper converts the helper's null contract into a throw.
- The pr-review skill's `addComment(inReplyTo)` GraphQL example no longer works for issue comments (`undefinedField` / "variable not used") — post fix replies as anchored top-level comments (`gh pr comment`) with the `pr-review:fix:N` anchor; the resume ledger greps anchors, not threading.
- Front main-lane DB tests on this box need the full recipe in ONE command: `NODE_ENV=test DB_SSL=disable FRONT_DATABASE_URI=postgres://test:test@localhost:5433/front_test_shard_0 REDIS_URI=redis://localhost:6379 REDIS_CACHE_URI=redis://localhost:6379 npx vitest --run <paths>` — a locally-started `redis-server --daemonize yes` suffices (none was running; the CI containers hold 6379 on other lanes).
