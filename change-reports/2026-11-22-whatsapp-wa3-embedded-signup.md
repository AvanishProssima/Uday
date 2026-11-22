# Change report — WhatsApp WA-3: `whatsapp` provider + Embedded Signup v4 connection + catalog auto-create (#459)

- **Task (ticket):** #459 "WhatsApp 3/7 — whatsapp provider + Embedded Signup v4 connection + catalog auto-create" — parent spec #456 (+ the 2026-11-22 probe-amendments comment), decisions #426/#427, glossary `CONTEXT.md`, probe findings #432 (F4/F8 binding), WA-2's secrets contract (#463 comment), grounding `.scratch/whatsapp/research.md` §2.3 + `.scratch/whatsapp/repo-context.md` §4.
- **Date:** 2026-11-22 · **Branch:** `ws-4/whatsapp-wa3` (worktree `/home/dust/dust-wa3`) · **PR:** see ticket #459
- **Range:** `8fa810d86b` (origin/main at branch point) → this PR's head.
- **Scope fences held:** the CONNECT flow only. No webhook handling changes (WA-2 owns the connectors route), no sends, no phone bindings (WA-4), no agent-facing MCP tool server (WA-5). The live Meta Embedded Signup cannot run end-to-end until the Tech Provider approval (#431); everything server-side is request-shape tested against mocked Graph endpoints in the WA-1 DB-free lane, and the live path lights up behind the existing `whatsapp_integration` flag + deployment config with zero further code changes.

## What was asked / what was done

**Asked.** An in-product "Connect WhatsApp" flow: a `whatsapp` OAuth provider whose setup flow IS Embedded Signup v4; server-side the returned code is exchanged for a customer-scoped business token, the number is REGISTERED for the Cloud API (the explicit call — adding a number does not finish registration), the app is SUBSCRIBED to the WhatsApp account's webhooks (probe finding F4 — the dashboard Configuration does not subscribe), the standard 4×2 template catalog is auto-created (reusing WA-1's copy + client, never forked), and a workspace-scoped WhatsApp Connection record persists the whole state, visible/disconnectable in the admin surface. Provider + connection tests at the OAuth-provider seam, red-first.

**Done.** The `whatsapp` OAuth provider end-to-end (front strategy + core storage provider), the Embedded Signup server-side flow as a DB-free module (`exchange → register → subscribe → verify → metadata → catalog`), the composition service (core OAuth connection via migrated credentials + a new `whatsapp_connections` table + audit events), three workspace API routes (ES config, ES complete, connection state/disconnect), the in-product ES launcher page wired into the standard OAuth popup machinery, an admin integrations card, and the red-first request-shape suite (29 new tests in the WA-1 lane; 91/91 lane total).

```mermaid
flowchart TB
  subgraph Admin["workspace admin surface"]
    Card["Integrations > WhatsApp card<br/>(flag-gated)"]
    Launcher["/w/:wId/oauth/whatsapp/embedded-signup<br/>ES v4 launcher (FB.login)"]
  end
  subgraph Routes["front-api"]
    Config["GET /oauth/whatsapp/embedded_signup_config"]
    Complete["POST /oauth/whatsapp/complete (admin)"]
    Conn["GET+DELETE /whatsapp/connection (admin)"]
  end
  subgraph Front["front/lib"]
    Provider["WhatsAppOAuthProvider<br/>setupUri = launcher URL"]
    Service["connection_service.ts<br/>compose + persist + audit"]
    Flow["embedded_signup.ts<br/>exchange/register/subscribe/verify/catalog"]
    WAClient["WA-1 WhatsAppGraphClient<br/>(templates + list/create, inert gates)"]
  end
  subgraph Store["persistence"]
    Core["core OAuth connection<br/>(migrated credentials: sealed token)"]
    Row[("whatsapp_connections<br/>(workspace, waba, phone, catalogState)")]
  end
  Card -->|Connect WhatsApp| Popup["setupOAuthConnection popup"] --> Provider
  Provider --> Config
  Launcher -->|code + waba_id + phone_number_id| Complete --> Service --> Flow
  Flow -->|GET oauth/access_token| Meta["Meta Graph v23.0"]
  Flow -->|POST /register| Meta
  Flow -->|POST+GET /subscribed_apps| Meta
  Flow --> WAClient -->|message_templates| Meta
  Service --> Core
  Service --> Row
  Service --> Audit["whatsapp_connection.created/disconnected"]
  Card -->|"Disconnect"| Conn --> Service
```

## Walkthrough (three lenses per hunk group)

### 1. `front/lib/whatsapp/embedded_signup.ts` (new) — the server-side flow

- **Code:** one class `WhatsAppEmbeddedSignupFlow({appId, appSecret})` + one standalone function `unsubscribeAppFromWaba`. The class holds the four GATING steps (exchange / register / subscribe / verify), two best-effort reads (phone metadata; catalog), and the orchestrator `completeEmbeddedSignup`. One private `graphCall` helper (fetch + JSON parse + timeout-free but normalizeError-wrapped); typed errors reuse WA-1's `classifyWhatsAppGraphHttpError` + `WhatsAppGraphApiError` — no second error vocabulary.
- **Logic:** the order is the documented server-side sequence (research §2.3) with the probe amendments baked in: register is EXPLICIT (`POST /{phone_number_id}/register` with `messaging_product` + pin — adding a number does not finish registration), subscribe is EXPLICIT (`POST /{waba_id}/subscribed_apps` — F4: dashboard Configuration does not route events), and the subscription is then VERIFIED by reading `/subscribed_apps` back and requiring OUR app id in the list — the probe's silent-routing failure mode (a Meta-internal app holding the only subscription) reads as a failed connect. Fail-fast through the four gating steps; phone metadata resolves nulls instead of failing; catalog NEVER fails the connect (per-entry `created | existed | failed` state, so a locked/pending entry is surfaced, re-drivable state, not a dead connection).
- **Technical:** DB-free by construction (no Authenticator, no models — importable by the WA-1 lane); catalog ops ride a `WhatsAppGraphClient` built with inert send gates (WA-1's catalog methods never consult gates — documented at the call site); the register pin is the module constant `WHATSAPP_REGISTER_DEFAULT_PIN` ("000000", Meta docs' default — the number is created through OUR signup, so the pin is ours to set; a pre-pinned number fails registration with a typed Graph error and refuses the connect).
- **Catalog = check-then-create (F8):** `ensureStandardTemplateCatalog` lists the account's templates (WA-1's paged `listMessageTemplates`), skips entries already present (name + language, region-qualified languages matched by prefix — the WA-1 drift matcher's rule), creates only the missing ones sequentially, records per-entry failures WITH code/subcode (the 2388025 deletion-propagation lock lands as a recorded `failed` entry; the run continues). WA-1's template COPY is consumed, never duplicated.

### 2. `front/lib/api/oauth/providers/whatsapp.ts` (new) + registries

- **Code:** `WhatsAppOAuthProvider implements BaseOAuthStrategyProvider`; `whatsapp` added to `OAUTH_PROVIDERS` + `OAUTH_PROVIDER_NAMES` ("WhatsApp") + the credential-inputs null case in `front/types/oauth/lib.ts`; registry arm in `front/lib/api/oauth.ts`; provider parity entry in `sdks/js/src/output_schemas.ts` `OAuthProviderSchema` (the SDK-side hand-maintained union — without it the front-api route response types diverge from the serialized resource types, the same class as the flags-parity tripwire).
- **Logic:** the setup flow has NO external authorize URL — `setupUri` returns the IN-PRODUCT launcher page URL (`/w/{workspaceId}/oauth/whatsapp/embedded-signup?connection_id=…&opener_origin=…`), workspace/user/opener metadata riding the standard pending connection (created by the shared setup route, which also emits the `oauth.initiated` audit event). Only `platform_actions` is valid (the WhatsApp Connection is workspace-scoped, the platform-connection pattern — decision #426); `isExtraConfigValid` refuses every other use case and any extraConfig. `codeFromQuery`/`connectionIdFromQuery` read `code`/`connection_id` for contract completeness; the redirect-finalize path is never taken (see core, below).
- **Technical:** the pending connection acts as the flow's state nonce exactly like an abandoned OAuth popup — core already tolerates those forever; documented on the class.

### 3. `core/src/oauth/providers/whatsapp.rs` (new) + enum/factory arms — the storage-only provider

- **Code:** `WhatsappConnectionProvider` — `finalize`/`refresh` return `ActionNotSupportedError`; `scrubbed_raw_json` returns `{}`; `ConnectionProvider::Whatsapp` variant (serde snake_case → `"whatsapp"`) + factory arm + `lib.rs` module declaration.
- **Logic:** unreachable by design — the connect exchanges the code on the FRONT side (it is one of the request-shape-tested legs) and stores the connection ALREADY-FINALIZED via core's `migrated_credentials` creation path; Embedded Signup business tokens are long-lived so the stored connection carries no expiry and core never schedules a refresh.
- **Technical:** zero changes to finalize/refresh machinery; the variant exists solely so the provider string deserializes on `POST /connections`.

### 4. `front/lib/whatsapp/connection_service.ts` (new) — composition + persistence + audit

- **Code:** three exports: `getWhatsAppEmbeddedSignupRuntimeConfig` (flag ∧ config → the launcher's `{enabled, appId, configId}`; the app SECRET never leaves the server), `completeWhatsAppEmbeddedSignup` (flow → `OAuthAPI.createConnection` with migrated credentials + `WhatsAppConnectionResource.makeNew` in one transaction + `whatsapp_connection.created` audit), `disconnectWhatsAppConnection` (resolve stored token → best-effort Meta unsubscribe → soft-delete row in a transaction → `whatsapp_connection.disconnected` audit; idempotent), plus `getWhatsAppConnectionState` for the admin read.
- **Logic:** the connect requires the workspace flag AND the deployment config (unset = "not configured", the #431 runway state, a distinct typed error — not a generic 500). The disconnect is deliberately NOT gated on flag/config: an admin must always be able to exit, even after the Meta config is gone or the flag was switched off. Reconnect replaces the live row (single connection per workspace).
- **Technical:** the migrated-credentials path needs `redirect_uri` + `access_token` + `raw_json` only (no expiry — business tokens); audit follows AUDIT1-9 (`void` emit after the mutation, workspace-first target, snake_case string metadata).

### 5. Storage: `whatsapp_connections` table + resource + sId prefix

- **Code:** raw-SQL migration `20261122120000_create_whatsapp_connections.sql` (workspace FK, `wabaId`/`phoneNumberId`/`displayPhoneNumber`/`verifiedName`/`oauthConnectionId`, `catalogState` JSONB, soft-delete `deletedAt`); `WhatsAppConnectionModel` (WorkspaceAwareModel) with a UNIQUE partial index on `workspaceId WHERE deletedAt IS NULL` (one live connection per workspace; BACK13 — the FK is this index) + a `phoneNumberId` index for the WA-6 webhook routing lookups; `WhatsAppConnectionResource` (makeNew soft-deletes the previous live row inside the caller's transaction, fetchForWorkspace, disconnectForWorkspace, BaseResource `delete`, defensive JSONB re-parse via the catalog unions — GEN4 type guards, no `as`-casts) with prefix `whatsapp_connection: "whc"` in `string_ids.ts`; serialized type `WhatsAppConnectionType` in `front/types/whatsapp.ts` (client-safe, BACK4).
- **Logic:** the token is NOT in this table — it lives sealed in the core OAuth connection (`oauthConnectionId` references it) and resolves at send time through `OAuthAPI.getAccessToken`, the same path every provider's send-side resolution uses. The row is the workspace-facing state: what is connected, which number, and the connect flow's per-entry catalog report.
- **Technical:** soft-delete keeps the disconnect auditable and the reconnect path trivial; no data ever leaves the row except through the serialized admin type.

### 6. API routes (front-api) + mounts

- **Code:** `routes/w/[wId]/oauth/whatsapp/embedded_signup_config.ts` (GET — launcher config, `@ignoreswagger`), `routes/w/[wId]/oauth/whatsapp/complete.ts` (POST — admin-gated via `ensureIsAdmin`, zod body `{code, wabaId, phoneNumberId}` with numeric-id regexes, `@ignoreswagger`), `routes/w/[wId]/whatsapp/connection/index.ts` (GET state + DELETE disconnect, both admin-gated); mounted in `routes/w/[wId]/index.ts` as literal siblings beside the `:provider` wildcard so resolution is unambiguous. Service errors map to honest HTTP codes: flag off → 403, not configured → 503, signup step failure → 400 naming the STEP, persistence failure → 500 (BACK16/BACK18: envelopes only at the route edge).
- **Logic:** the complete route returns `{connection: OAuthConnectionType, whatsappConnection}` — the same `connection_finalized` postMessage contract the SPA's `setupOAuthConnection` popup machinery already consumes, so the connect dialog needs zero changes.

### 7. SPA: the ES launcher page + admin card

- **Code:** `front/components/pages/oauth/WhatsAppEmbeddedSignupPage.tsx` — loads the Facebook SDK, `FB.init` + `FB.login` with the Tech-Provider `config_id` (`response_type: "code"`, `override_default_response_type`), listens for the `WA_EMBEDDED_SIGNUP` session messages (v4) to capture `wa_waba_id`/`wa_phone_number_id`, posts the completion, reports `connection_finalized` to the opener (window.postMessage → BroadcastChannel fallback → window.close()), retry on error. Route registered in `front-spa/src/app/routes.tsx`. `front/lib/swr/whatsapp.ts` (REACT2) holds every network op. `front/components/workspace/settings/WhatsAppConnectionCard.tsx` — flag-gated card in IntegrationsSection: Connect (rides the standard popup flow) / Disconnect buttons + the connected number + per-entry catalog state line.
- **Logic:** unconfigured deployments render the honest "not available yet (Meta Tech Provider setup pending)" state — the current reality (#431) — rather than attempting the flow.
- **Technical:** the live FB.login call is the one leg that cannot be exercised until the runway delivers app id + config id; the page is structured so those two values are the ONLY missing pieces (env: `WHATSAPP_META_APP_ID` / `WHATSAPP_META_APP_SECRET` / `WHATSAPP_META_CONFIG_ID`, optional getters in `front/lib/api/config.ts` per GEN11 — present ⇒ the flow lights up with no code change).

### 8. Config + audit + lane plumbing

- **Config:** three optional getters (see above). NOT staged into the front task-def secrets deliberately: task-def-referenced keys must be in populate's REQUIRED lists (the D2 contract check), and REQUIRED keys FATAL a populate run on missing values — the Meta keys cannot exist until the runway (#431), so forcing them would break the NEXT populate (e.g. the razorpay window's apply). Staging (front trio + the connectors `WHATSAPP_APP_SECRET`/`WHATSAPP_VERIFY_TOKEN` pair from WA-2's #463 contract, stand-ins + contract-check entries) belongs to the runway window — the razorpay-trio precedent, recorded as the owed leg below.
- **Audit:** `whatsapp_connection.created` + `whatsapp_connection.disconnected` — two schema JSONs, two `AUDIT_ACTIONS` entries, two `schema_versions.json` entries (v1), emit calls at the mutation sites (AUDIT3's three artifacts; the WorkOS registration `register_audit_log_schemas.ts --execute --changed` is the post-merge deploy leg per AUDIT10).
- **Lane:** `front/vitest.whatsapp.config.mjs` include gains `lib/api/oauth/providers/whatsapp.test.ts` — the provider seam suite rides the same DB-free lane as the flow suite.

## Red-first evidence

- `front/lib/whatsapp/embedded_signup.test.ts` (26 tests) + `front/lib/api/oauth/providers/whatsapp.test.ts` (3 tests) written FIRST; with the implementations absent both suites fail at import (RED, verified: `2 failed | 3 passed`, the 59 WA-1 tests untouched-green), after implementations 91/91 GREEN. The suite pins: the exchange request shape (endpoint, client_id/secret/URL-encoded code), the explicit register payload (`messaging_product` + pin), the F4 subscribe call + the verify step that REFUSES when our app id is absent, best-effort metadata nulls, check-then-create catalog semantics (skip existing incl. `en_US` prefix matching, per-entry failure continuation, 2388025 recorded never fatal, list-failure → all-failed with zero creates), the orchestration order + fail-fast (later steps never called), and the disconnect's DELETE + never-fail contract. The provider suite pins the launcher URL shape, opener-origin forwarding, query extraction, and platform_actions-only config validity.

## Architecture effects

- **The provider surface grows a new shape**: a provider whose setup is an in-product page (not an external authorize redirect) and whose finalize happens at creation via migrated credentials. Core gains a storage-only provider; every existing provider path is untouched. Future providers with in-product setup (if any) now have a precedent to copy.
- **Send-side resolution is unblocked**: WA-5's whatsapp tool can resolve the stored token through `oauthConnectionId` → `OAuthAPI.getAccessToken` exactly like gmail/slack do; WA-6's webhook routing can use `whatsapp_connections.phoneNumberId` (indexed).
- **Catalog operations stay single-sourced**: the catalog copy + create/list primitives remain WA-1's; this ticket adds only the orchestration (check-then-create + per-entry state), so a copy rule change (F2/F3 class) lands in exactly one file.
- **Pros:** the connect is one atomic admin action with honest per-step errors; the disconnect is an always-possible exit; catalog state is re-drivable without re-running the flow; the whole server side is DB-free-testable (proven); no migrations of existing tables.
- **Cons / known trade-offs (deliberate):** the abandoned-pending-connection nonce (core already tolerates this class for every abandoned OAuth popup); the business token has no server-side refresh path (long-lived by Meta's design; re-connect is the recovery); catalog entries that failed at connect need a redrive (re-connect) rather than a dedicated retry endpoint (deferred to WA-4/5 surface work); the FB.login leg awaits the #431 runway config.

## Verification evidence (this box)

- `tsgo --noEmit` **0 errors** on `front`, `front-api`, `front-spa` (exit codes verified; the `@uday-tt/client` workspace symlink pointed at this worktree's freshly-built sdks/js for the runs and was restored to `/home/dust/dust/sdks/js` afterwards).
- `biome check` clean on all 30 changed/new files; `npm -w front-api run lint:swagger-annotations` OK; `npm -w front run lint:audit-log-schemas` OK; audit-schema consistency suite 9/9 (every AUDIT_ACTION has schema + version, no orphans).
- WhatsApp lane `vitest --config vitest.whatsapp.config.mjs`: **91/91** (29 new + 59 WA-1 + 3 provider-seam) — red-first per above.
- `cargo check` (core) exit 0 (one pre-existing vendor dead-code warning); `cargo fmt` applied.
- front-api tsgo needed the sdks/js `OAuthProviderSchema` parity entry — without it `GetMCPServerViewsResponseType` diverged from the serialized view types (the tripwire class working as designed, caught locally).
- Neighbor DB-backed provider suites (mcp/zendesk) fail identically with and without this branch (verified via stash-baseline: 6 failed | 5 passed both ways) — the shared local `front_test_shard_0` DB predates the base schema (`trialPeriodDays` missing, migration_0-era staleness); CI's fresh DBs are unaffected. Not touched by this PR.
- Migration SQL is hand-written per the repo's create-table precedent (lock timeouts, CONCURRENTLY index builds); not applied anywhere (deploy leg belongs to the operator merge).

## Owed legs (explicitly out of scope here)

1. **Secrets staging at the runway window** (razorpay-trio precedent): front trio (`WHATSAPP_META_APP_ID/SECRET/CONFIG_ID`) + the connectors pair from WA-2's #463 contract (`WHATSAPP_APP_SECRET`/`WHATSAPP_VERIFY_TOKEN`) into the task-def secrets + populate REQUIRED lists + contract-check entries + documented stand-ins — one operator window when the Tech Provider app exists (#431), together with the first real ES test.
2. **WorkOS audit schema registration** post-merge: `npx tsx front/admin/register_audit_log_schemas.ts --execute --changed` (AUDIT10), before deploy.
3. **Live Embedded Signup validation** on the pilot number once the runway lands (the FB.login leg + the four server-side calls against real Meta) — feeding evidence to #459 (ticket stays open; the operator merges).
4. WA-4/WA-5 surface work: richer connection panel (drift refresh, redrive button), phone bindings UI.

## Gotchas hit (for the next session)

- Adding an OAuth provider means touching FIVE lists: `OAUTH_PROVIDERS` + `OAUTH_PROVIDER_NAMES` + credential-inputs case (front/types), the strategy registry (front/lib/api/oauth.ts), the core `ConnectionProvider` enum + factory, AND `sdks/js/src/output_schemas.ts`'s `OAuthProviderSchema` — the last one only surfaces as a front-api tsgo error through `GetMCPServerViewsResponseType` (the parity-tripwire class; no dedicated tripwire exists for it).
- The shared `node_modules/@uday-tt/client` symlink resolves into the MAIN checkout's sdks/js working tree, which can be a STALE branch: a fresh worktree's tsgo then fails the flags-parity tripwire even when the SDK source is correct on origin/main. Fix: build `dist` in the worktree's sdks/js and swap the symlink for the gate runs, then restore (`ln -sfn` both ways, verified by readlink).
- `Result<T, never>` leaks `Err<never>` into every `.value` access — never-failing ops should either return plain values or narrow with an explicit unreachable-throw (both patterns used where clearest).
- The D2 secrets contract check makes "add the key later" impossible for keys that don't exist yet: REQUIRED + task-def-referenced FATALs the next populate. Optional-at-boot env (GEN11 optional getters) is the only safe staging shape pre-runway.

## Review round (post-implementation two-axis pass, this session)

Both axes run on `origin/main...HEAD`; findings and dispositions:

- **[Standards — Duplicated Code, fixed]** the service read flag+config twice (`getWhatsAppEmbeddedSignupRuntimeConfig` and `assertConnectAllowed` each re-read all four values). One read now: the availability type carries a `reason` (`"flag_disabled" | "not_configured"`) and `assertConnectAllowed` maps the reason to the typed error. The launcher route keeps consuming only `enabled`.
- **[Standards — dead branches, fixed]** the connection route's HTTP mapper carried `feature_disabled`/`not_configured`/`signup_failed` branches the two verbs can never produce (the disconnect is ungated by design and the state read never fails). Mapper deleted; the DELETE handler now narrows the service's (equally narrowed) error type — `disconnectWhatsAppConnection` returns only `connection_creation_failed` via an `Extract<...>` on the service union, so the route's 500 has no unreachable siblings.
- **[Standards — doc drift, fixed]** the service module comment still claimed "every entry point refuses while the flag is OFF" after the disconnect/state paths went deliberately ungated; rewritten to state the actual policy (connect gated, disconnect + visibility always possible).
- **[Spec — verified PASS]** acceptance criteria walk-through: (1) ES completion creates the core connection (migrated credentials) + the workspace row with `oauthConnectionId` (token resolvable at send time via `getAccessToken`); (2) register is the explicit call and the subscription is verified by reading `/subscribed_apps` back (probe F4); (3) catalog ensure produces the per-entry `created|existed|failed` state, surfaced in the admin card (F2/F3 copy untouched — WA-1's `templates.ts` is consumed, not forked); (4) visible/disconnectable via the flag-gated card + admin routes; (5) 29 new red-first tests at the Graph + provider seams. Fences held: no webhook changes (connectors untouched), no sends, no phone bindings.
- **[Noted, accepted]** the FB.login leg cannot be exercised until the #431 runway delivers app id + config id; the launcher is structured so those env values are the only missing pieces. The catalog per-entry failure redrive is a re-connect for now (WA-4/5 surface work).
- Gates after fixes: front/front-api/front-spa tsgo 0, biome clean, lane 91/91, swagger lint OK (shared `@uday-tt/client` symlink swapped to this worktree's freshly built sdks/js for the typecheck runs and restored after — see gotchas).
