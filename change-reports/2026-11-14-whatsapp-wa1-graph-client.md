# Change report — WhatsApp WA-1: Graph client + send boundary (#457)

- **Task (ticket):** #457 "WhatsApp 1/7 — Graph client + send boundary (flag-gated, request-shape tested)" — parent spec #456, decisions #426–#430, glossary `CONTEXT.md`, grounding `.scratch/whatsapp/research.md` + `.scratch/whatsapp/repo-context.md`.
- **Date:** 2026-11-14 · **Branch:** `ws-4/whatsapp-wa1` (worktree `/home/dust/dust-wa1`) · **PR:** #466
- **Range:** `23725b44eb` (origin/main at branch point) → `b544c9027b` (code; `8cc8af1eb9` is the empty ci:full re-trigger commit)
- **Files:** 9 changed · **+1748 / −0** (7 new files, 2 one-hunk edits)
- **Scope fences held:** client module ONLY — no OAuth provider, no webhook, no UI, no DB tables, no MCP server. STOP-list and monthly-cap lookups are narrow in-module interfaces for #460 to back.

## What was asked / what was done

**Asked.** The single send boundary every later WhatsApp ticket rides: given a WhatsApp Connection (phone-number id + token), send template and free-form text messages with E.164 normalization; create + query the 4-pair standard catalog (`task_assigned`, `task_due_soon`, `task_reminder`, `document_request` in `en`+`hi`) with category-drift visibility; enforce the two send gates (STOP list, monthly cap with counter increment on accepted send) inside the boundary; surface Meta errors typed (131047, 131026, 132000, rate-class); gate everything on a workspace feature flag default OFF; prove it with a DB-free, red-first, request-shape test suite (the sandbox-STS precedent).

**Done.** A new leaf module `front/lib/whatsapp/` (client + phone + templates), a new `whatsapp_integration` workspace flag registered in front AND `sdks/js` (the parity tripwire caught the missing SDK copy at tsgo time — the razorpay-era gotcha, by design), and a new DB-free vitest lane `front/vitest.whatsapp.config.mjs`. 52 tests, written red-first (all 3 files failing before the implementation existed), all green; tsgo 0 errors on front and front-api; biome clean; flag-sensitive neighbor suites green.

```mermaid
flowchart LR
  Caller["later tickets: #458 tool · #459 sweep · #460 gates/connection · Phase 2 webhook"]
  subgraph WA1["front/lib/whatsapp (WA-1, this PR)"]
    Client["WhatsAppGraphClient<br/>send boundary"]
    Phone["phone.ts<br/>E.164 forms"]
    Cat["templates.ts<br/>standard catalog"]
    Client --> Phone
    Client --> Cat
  end
  Gates["WhatsAppSendGateContext<br/>(injected: flag · STOP-list · monthly cap)"]
  Caller --> Gates --> Client
  Client -->|POST /{phoneNumberId}/messages| Meta["Meta Cloud API"]
  Client -->|POST/GET /{wabaId}/message_templates| Meta
  Gates -.->|#460 backs with Phone Bindings + send ledger| DB[("DB — later")]
  Meta -->|"typed errors: 131047 · 131026<br/>132000 · rate class · 132xxx"| Client
```

## Walkthrough

### `front/lib/whatsapp/client.ts` — the send boundary (new, 607 lines)

**Hunk 1 — module constants + flag predicate**

```ts
export const WHATSAPP_GRAPH_API_BASE_URL = "https://graph.facebook.com";
export const WHATSAPP_GRAPH_API_VERSION = "v23.0";
export const WHATSAPP_INTEGRATION_FEATURE_FLAG =
  "whatsapp_integration" as const satisfies WhitelistableFeature;
export function isWhatsAppIntegrationEnabled(
  featureFlags: readonly WhitelistableFeature[]
): boolean {
  return featureFlags.includes(WHATSAPP_INTEGRATION_FEATURE_FLAG);
}
```

- **Code:** exported constants (tests assert URLs against them, not string copies) + the single predicate for the flag, mirroring `isComputerFeatureEnabled`'s choke-point pattern but living with the module that enforces it.
- **Logic:** default OFF is structural — whitelistable flags are opt-in per workspace (`featureFlags` is a list; absence = off), so no code path can "forget" the default.
- **Technical:** types-only import from `front/types/shared/feature_flags` keeps the module DB-free (importable by the DB-free lane); `as const satisfies` is the GEN4-allowed form.

**Hunk 2 — credentials + gate interfaces (the #460 seam)**

```ts
export interface WhatsAppConnectionCredentials {
  wabaId: string;        // template management: /{wabaId}/message_templates
  phoneNumberId: string; // sends: /{phoneNumberId}/messages
  accessToken: string;
}
export interface WhatsAppMonthlyCapGate {
  limit: number;
  currentCount(): Promise<number>;
  recordAcceptedSend(): Promise<void>;
}
export interface WhatsAppSendGateContext {
  featureEnabled: boolean;
  isStopListed(phone: string): Promise<boolean>;  // receives the BARE stored form
  monthlyCap: WhatsAppMonthlyCapGate;
}
```

- **Code:** three small interfaces, no classes — the client takes them in its constructor and nothing else persistent.
- **Logic:** the ticket's "define narrow in-module interfaces … so ticket #460 can back them later" verbatim: STOP lookups get the bare stored form so #460 never thinks about `+`-forms; the cap is check (`currentCount` vs `limit`) + record (`recordAcceptedSend`).
- **Technical:** promises (not booleans) because #460's backing is a DB; the client awaits them inside the boundary so callers physically cannot skip the gates.

**Hunk 3 — typed error surface**

```ts
export type WhatsAppGraphErrorKind =
  | "window_expired" | "recipient_not_on_whatsapp" | "template_param_mismatch"
  | "rate_limited" | "template_issue" | "unknown_graph_error" | "network_error";
export type WhatsAppSendError =
  | { kind: "feature_disabled" }
  | { kind: "invalid_phone_number"; input: string }
  | { kind: "stop_listed"; phone: string }
  | { kind: "monthly_cap_exhausted"; limit: number }
  | { kind: "template_param_mismatch"; templateName: …; expected: number; got: number }
  | { kind: "graph_api_error"; graphError: WhatsAppGraphApiError };
```

plus `classifyWhatsAppGraphHttpError(httpStatus, body)` mapping 131047→`window_expired`, 131026→`recipient_not_on_whatsapp`, 132000→`template_param_mismatch`, {130429, 131056, 80007, 4}→`rate_limited`, other 132xxx→`template_issue`, everything else→`unknown_graph_error` with `code`/`fbtraceId` preserved.

- **Code:** two discriminated unions (graph-level and send-level) — callers switch on `kind`, never parse raw Meta payloads.
- **Logic:** the acceptance criterion names exactly 131047/131026/132000/rate-class; the extra kinds (`template_issue`, `network_error`, gate refusals) are the ones the spec's own behavior demands (retry posture differs per kind: 131026 never retried, rate class backed off, window expiry triggers the Phase 2 re-opener).
- **Technical:** parsing uses a hand type guard `isRecord` (BACK8, GEN4 — no `as`); `expected`/`got` in the local `template_param_mismatch` mirror the API's 132000 semantics so one caller switch handles both sources.

**Hunk 4 — `enforceSendGates` (the ordered boundary)**

```ts
private async enforceSendGates(to) {
  if (!this.gates.featureEnabled) return new Err({ kind: "feature_disabled" });
  const normalized = normalizeE164PhoneNumber(to);
  if (normalized.isErr()) return new Err({ kind: "invalid_phone_number", input: to });
  if (await this.gates.isStopListed(normalized.value.stored)) return new Err({ kind: "stop_listed", … });
  if ((await monthlyCap.currentCount()) >= monthlyCap.limit) return new Err({ kind: "monthly_cap_exhausted", … });
  return new Ok(normalized.value);
}
```

- **Code:** one private funnel both send methods pass through; order is flag → normalize → STOP → cap → fetch.
- **Logic:** each refusal test also asserts the later gates were NOT consulted (order is load-bearing for the tests and for honest semantics — a STOP-ed number never burns a cap lookup); the counter increments only on ACCEPTED sends (`recordAcceptedSend` after wamid extraction in `sendMessagesRequest`), so Meta-rejected sends (131026 etc.) never consume budget.
- **Technical:** documented residual: check-then-send-then-record is not atomic across concurrent sends (overshoot bounded by in-flight sends); #460's ledger may tighten. Every send error is a returned `Err` (ERR1) — the module never throws for domain conditions.

**Hunk 5 — send methods + `graphRequest`**

```ts
{ messaging_product: "whatsapp", recipient_type: "individual",
  to: gate.value.toField,          // "+919876543210" — the + is mandatory
  type: "template",
  template: { name, language: { code }, components: [{ type: "body", parameters: bodyParams.map(p => ({ type: "text", text: p })) }] } }
```

- **Code:** `sendTemplateMessage` pre-flies the parameter count against the catalog definition (refuse locally, same class as 132000, no HTTP call); `sendTextMessage` passes `preview_url` (default false). `graphRequest` is the single fetch path: Bearer + JSON headers, non-2xx → `classifyWhatsAppGraphHttpError`, fetch throw → `network_error` via `normalizeError` (ERR2), empty/non-JSON body tolerated.
- **Logic:** templates can be sent any time; free-form is only valid in the 24h window — the client sends both and lets Meta's 131047 be the caller's re-opener trigger (documented on `sendTextMessage`), which is exactly the Phase 2 contract.
- **Technical:** bare global `fetch` (vi.stubGlobal-able in tests); `wabaId` vs `phoneNumberId` addressing follows research §3.1 (assets vs messages).

**Hunk 6 — template management + drift**

`createMessageTemplate` (POST with `category: "utility"`, body component + `example.body_text`), `createStandardTemplateCatalog` (8 sequential creates, per-entry `Err` continues the run — the 100/hour creation cap and connection-flow retry gaps documented), `listMessageTemplates` (GET with `fields=id,name,language,status,category,correct_category`), `getStandardCatalogDrift` (per catalog entry: declared vs Meta's `category`/`correct_category`, language matched exactly or by `xx_` prefix like `en_US`; drift = corrected-else-current ≠ declared, case-insensitive).

- **Code:** drift rows carry `remoteStatus` too, so a REJECTED template is visible in the same query.
- **Logic:** the ~7.5x silent utility→marketing reclassification (research §4.2) is the reason this exists; `correct_category` set ⇒ Meta already corrected — the row shows declared, current, and corrected.
- **Technical:** catalog entries with no remote template are absent from drift rows (creation-state tracking belongs on the connection record, #460+) — documented on the method.

### `front/lib/whatsapp/phone.ts` — the E.164 forms (new, 79 lines)

`normalizeE164PhoneNumber` (strips spaces/hyphens/parens/dots, optional single leading `+`, requires 8..15 digits — the E.164 ceiling and the platform's existing relay-phone floor) returning `{ stored, toField }`; `toWhatsAppToField` (`+`-prefixer); `toWaIdForm` (strip to bare digits); `isSameWhatsAppNumber` (compare across the plus boundary).

- **Code:** pure functions, `Result` return on the validator.
- **Logic:** the acceptance criterion "bare `91…` stored, `+91…` sent" plus decision #427's "inbound `wa_id` compared without `+`" — one module so the three surfaces can't diverge; the STOP matcher (later tickets) matches a stored number against an inbound `wa_id` through `isSameWhatsAppNumber`.
- **Technical:** two regex literals (flagless for validation, `/g` for replace) — the stateful-`/g`-under-`.test()` trap, per the sandbox-s3 lesson, with a comment saying so.

### `front/lib/whatsapp/templates.ts` — the standard catalog (new, 124 lines)

8 definitions (4 names × `en`/`hi`), all `category: "utility"`, transactional copy only, one `bodyExample` value per `{{n}}` variable, plus `findCatalogTemplateDefinition`.

- **Code:** data module with typed name/language unions; `WHATSAPP_CATALOG_TEMPLATE_NAMES`/`LANGUAGES` exported for tests' independent-literal comparison.
- **Logic:** bodies deliberately read as follow-ups on user actions (the utility definition), never promotional — the auto-recategorization risk is priced in; `document_request` has Meta's own documented utility precedent (ask-a-user-to-upload-a-document).
- **Technical:** Hindi is `hi`, never `hi_IN` (research §4.3); examples are mandatory at creation (Meta requirement) so they live WITH the body text they must count-match.

### Tests — `client.test.ts` (30) + `phone.test.ts` (14) + `templates.test.ts` (8), new lane `front/vitest.whatsapp.config.mjs`

- **Code:** the fetch boundary is mocked (`vi.stubGlobal`); every send assertion is an exact deep-equal on URL/method/headers/JSON body; gate refusals assert `fetchMock` NOT called and later gates not consulted; catalog tests compare against INDEPENDENT literals (copy-deck variable counts, expected name/language lists) — no assertion recomputes what the implementation computes.
- **Logic:** request-shape, never API behavior (the sandbox-STS rule): what the client SENDS is pinned, how Meta answers is fixture-only.
- **Technical:** the lane mirrors `vitest.sandbox-s3.config.mjs` (node env, no globalSetup/DB); the files ALSO run under the main config (default include) — verified locally under jsdom + DB globalSetup, which is how CI's shards will pick them up.

### Edits — `front/types/shared/feature_flags.ts` (+5) and `sdks/js/src/types.ts` (+1)

The `whatsapp_integration` flag (description citing spec #456 and the gates; `stage: "uday_only"` — the pilot runs on a Prossima-owned test number per #430) added to `WHITELISTABLE_FEATURES_CONFIG` and, one line, to the SDK's `WhitelistableFeaturesSchema` union.

- **Code:** the SDK union is a hand-maintained copy; `feature_flags_sdk_parity.ts` is the type-level tripwire that fails tsgo when the two diverge — it fired exactly as designed on the first local tsgo run.
- **Logic:** flags are runtime-config per workspace; nothing enables itself by the code change alone.
- **Technical:** local-worktree note: the parity check resolves `@uday-tt/client` through `front/node_modules` — with the symlinked shared node_modules it hit the MAIN checkout's stale `sdks/js/dist`; fixed by rebuilding `front/node_modules` as a real thin dir whose `@uday-tt/client` link points at THIS worktree's `sdks/js` (built), sparkle pointed at main's built dist. In CI this is moot (`setup-node-deps` builds sdks/js in-checkout).

## Architecture impact

- Adds a new leaf domain module with zero imports beyond `@app/types/shared/*` (Result, error utils, feature-flag types) — nothing existing imports it yet, so blast radius today is the flag unions (additive) and the test lanes.
- Later WhatsApp tickets compose rather than fork: #458 (agent tool) and #459 (sweeps) call the client; #460 implements `WhatsAppSendGateContext` over Phone Bindings + the send ledger; Phase 2's webhook reuses `phone.ts` for wa_id matching and the typed 131047 as the re-opener trigger.
- The send gates being constructor-injected means the boundary is testable without a DB and deployable before the DB legs exist (though nothing calls it in production until later tickets).

## Pros / cons

**Pros**

- One boundary, all gates inside — callers cannot bypass STOP/cap/flag by construction; refusal errors are typed values, not exceptions.
- Request-shape suite pins the exact Graph payloads (addressing, E.164 `+`-form, template component structure, create/list shapes) — a contract regression now fails CI, not a live Meta 4xx.
- Zero DB/env coupling: the module is pure constructor-injected state, so every later ticket can test against it cheaply.
- Red-first with independent literals; the parity tripwire extended to the new flag on day one.

**Cons / trade-offs**

- The gate interfaces are only as honest as #460's implementations; until then, a caller could construct permissive gates (nothing in this module forces a real STOP list) — accepted: WA-1 ships no callers.
- Sequential catalog creation (8 round-trips) — deliberate (Meta's 100/hour cap, per-entry retry), but slower than parallel would be.
- `getStandardCatalogDrift` does an O(catalog × remote) match (8 × N) — trivial at catalog size, noted per GEN7.
- Hardcoded Graph version `v23.0` — pinned with a comment; versions retire on a ~2-year cadence and the constant is the single bump point.

## Risks

- **Meta doc drift** (payload shapes, `correct_category` semantics, category casing): the request-shape tests pin OUR side; the response parsers are lenient (guards + UNKNOWN fallbacks) but a changed Meta response shape would surface as `unknown_graph_error` — the live probe ticket (spec's pending-validation list) is the backstop before rollout.
- **Non-atomic cap** (check-then-send-then-record): a concurrent burst can overshoot the cap by the in-flight count; documented, bounded, and #460's ledger can make it atomic.
- **Language prefix matching** (`en` matching `en_US`) could over-match if Meta ever returns two region variants of the same name — first match wins; harmless at one-variant-per-language reality but worth revisiting if the catalog grows regionals.

## Verification (actual commands and results)

| Gate | Command | Result |
|---|---|---|
| Red-first | `npx vitest --config vitest.whatsapp.config.mjs --run` (before implementation) | **exit 1 — 3 test files failed** (`Cannot find module './phone'/'./templates'/'./client'`), log kept at `/home/dust/wa1-red-run.log` |
| Lane green | same, after implementation | **exit 0 — 3 files, 52 tests passed** (`templates 8 · phone 14 · client 30`) |
| Main-config run (CI-shard mirror) | `FRONT_DATABASE_URI=…front_test_shard_0 NODE_ENV=test npx vitest --run lib/whatsapp` (jsdom + globalSetup) | **exit 0 — 52 passed** |
| front typecheck | `npx tsgo --noEmit` in `front/` | **exit 0, 0 errors** (after SDK parity fix + `npm run build -w sdks/js`; the run before the SDK copy failed with `TS2344 Type 'false' does not satisfy the constraint 'true'` at `feature_flags_sdk_parity.ts(24,3)` — the tripwire working) |
| front-api typecheck | `npx tsgo --noEmit` in `front-api/` | **exit 0** |
| Lint/format | `npx biome check --error-on-warnings front/lib/whatsapp front/vitest.whatsapp.config.mjs front/types/shared/feature_flags.ts sdks/js/src/types.ts` | **clean, no fixes needed** (after one `--write` pass during development) |
| Flag-sensitive neighbors | vitest on `constants.test.ts`, `mcp_servers_metadata.test.ts`, `model_tiers/access.test.ts`, `llms/utils/matches_where.test.ts` | **4 files, 45 tests passed**; front-api `mcp/available.test.ts` **2 passed** |
| PR CI | PR #466, `ci:full` labelled + re-triggered | see PR (front/front-api/connectors shards, format-check, dangers, tsgo ×4, react-doctor) |

**Two-axis code review (self-run per the implement skill; findings):**

- *Standards:* one judgement-call smell — the unknown-graph-error object literal duplicated 4× — **fixed** via an `unknownGraphApiError(message)` helper. No hard CODING_RULES violations (GEN3/4/5/6/8/11, ERR1/ERR2, BACK8 checked explicitly; `as const satisfies` is the sanctioned GEN4 exception).
- *Spec:* all six #457 acceptance criteria implemented and test-locked; no scope creep found (no provider/webhook/UI/DB; the `template_issue`/`network_error` kinds are within the ticket's "at least" error list; the phone-form helpers are the criterion's own "bare for wa_id comparison" vocabulary).

## Operator next steps

1. Review/merge PR #466 (ticket #457 stays open — evidence: this report + the PR).
2. WA-2+ proceed on this boundary: #458 agent tool, #459 sweeps, #460 gate/ledger backing.
3. Before any live send: the flag is per-workspace OFF by default; the pilot workspace needs it enabled AND a real WhatsApp Connection (later tickets).

## Continued — 2026-11-22 pr-review

- **Task:** independent pr-review pass on PR #466 (WA-1, #457) against the fixed point `origin/main`; second review round (the first had landed one gap: the fetch timeout, 0865974).
- **Date:** 2026-11-22 · **Branch:** `ws-4/whatsapp-wa1` (worktree `/home/dust/dust-wa1`) · **PR:** #466
- **Range:** `086597466e` (prior round's head) → `3f704256a9` (fixes) + the change-report commit
- **Files:** 4 changed · **+347 / −52** (`client.ts`, `client.test.ts`, `templates.ts`, `templates.test.ts`)
- **Spec sources:** ticket #457; spec #456 + its probe-amendments comment (2026-11-22); ticket #432 findings F1/F2/F3/F8; `CONTEXT.md`; the probe harness `.scratch/whatsapp/probe/probe.ts` as the live-validated request-shape reference.

### The ledger (gaps 2–8; gap 1 was the prior round's timeout fix)

| # | Axis | Gap | Verdict |
|---|---|---|---|
| 2 | Spec (F2) | All 8 catalog bodies violate the parameter-to-word-ratio rule (subcode 2388293; 2–3 vars need ≥15 words) — measured 10/12/5/7/4/6/7/9 words | **fixed** c9f24a3 |
| 3 | Spec (F1) | Typed-error model presented 131047 as a synchronous send error; the probe proved the common path is async (200 + wamid, failure via `failed` status webhook; spec amendment 1) | **fixed** 4a8695b (docs) |
| 4 | Spec (F8) | Create-only catalog ops with the name+category deletion-propagation lock (subcode 2388025) and existing-name re-create failure undocumented; "retry just the gaps" over-promised | **fixed** c23f38d (docs) |
| 5 | Standards | `recipient_type: "individual"` in both send payloads — diverges from the live-validated probe shape, information-free (Graph default) | **fixed** fdfc8f1 |
| 6 | Standards | Template CREATION components used lowercase `type: "body"`; probe validated `"BODY"` (creation uppercase, send lowercase — the split is real and now commented at both ends) | **fixed** fdfc8f1 |
| 7 | Spec/correctness | `listMessageTemplates` sent one unpaginated GET (Graph pages ~25 default); the drift detector silently missed off-page catalog entries — the monitor green-lit the ~7.5× repricing it exists to catch | **fixed** 386189a |
| 8 | Standards | `error.error_subcode` dropped from the typed error surface; the F2 (2388293) and F8 (2388025) classes are subcode-keyed and were indistinguishable for callers | **fixed** 3f70425 |

Dropped candidates (defensible): `quality_score` field absent from the list request (probe carries it; no WA-1 model consumes it — fields divergence without consequence); drift's `language.startsWith("en_")` could in principle match two region variants (catalog creates bare `en`, unreachable through this module's own create path); `recordAcceptedSend` await-throw semantics (non-atomicity already documented; #460 owns the ledger).

### Walkthrough

**`front/lib/whatsapp/templates.ts` — the copy rewrite (gap 2)**

```ts
bodyText: `You have been assigned the task "{{1}}" in Uday, and it is due by {{2}}. Please review the task details in the app, and reply here if you want to discuss it with your agent.`,
```

- **Code:** same `WhatsAppCatalogTemplateDefinition` shape; only `bodyText` strings and the module doc changed — variable slots (task→`{{1}}`, due→`{{2}}`; reminder requester→`{{1}}`, content→`{{2}}`; document doc→`{{1}}`, context→`{{2}}`, deadline→`{{3}}`) and all `bodyExample` values are byte-identical to before.
- **Logic:** F2's empirically-fixed ratio (2–3 vars ⇒ ≥15 words) is now met by every entry (35/34/27/29/33/33/38/39); the phrasing stays strictly transactional per F3 (the probe's "friendly reminder" copy is what Meta reclassified MARKETING live), so the rewrite heals creation rejection and reclassification risk with one edit.
- **Technical:** per-entry comments record the current word counts and which finding justifies the rule, so the next copy editor knows the constraint is load-bearing, not stylistic.

**`front/lib/whatsapp/templates.test.ts` — the two tripwires (gap 2)**

- **Code:** two new `it` blocks: whitespace-token count ≥15 whenever `bodyExample.length` is 2–3; a `promotionalPhrases` regex (`friendly|check out|buy now|limited time|exclusive|sign up|subscribe|discount|free trial`) must not match any body.
- **Logic:** both rules came from live rejections (F2 creation 400 with subcode 2388293; F3 silent MARKETING flip) — without gates, the next copy edit re-introduces them with green tests.
- **Technical:** red-first honored: the word-count tripwire failed on the pre-rewrite catalog (`AssertionError: expected 10 to be greater than or equal to 15`); the phrasing gate passed on the old copy (it was sparse, not promotional).

**`front/lib/whatsapp/client.ts` — async-131047 contract + create-only constraints (gaps 3–4, docs)**

- **Code:** four doc hunks: module header "ACCEPTED IS NOT DELIVERED" clause; `window_expired` kind JSDoc (HTTP-layer-only variant, common path async); `sendTextMessage` JSDoc; `wamid` field doc. `createMessageTemplate`/`createStandardTemplateCatalog` JSDoc: create-only, existing-name re-create fails, category change blocked minutes by the 2388025 deletion-propagation lock, mechanics belong to #460+.
- **Logic:** amendment 1 ("WA-1's typed errors must include the async variant") is implementable only as contract documentation inside a client-only module — the webhook is not visible here; what the boundary CAN do is stop promising that `Err(window_expired)` is how window expiry normally presents, and stop implying `Ok` = delivered.
- **Technical:** `createStandardTemplateCatalog`'s "retry just the gaps" claim qualified — true only for entries never created; state inspection points at `getStandardCatalogDrift`.

**`front/lib/whatsapp/client.ts` — probe-parity request shapes (gaps 5–6)**

- **Code:** `recipient_type: "individual"` removed from both send payloads; creation component type `"body"` → `"BODY"` with a two-line casing comment; send components deliberately stay lowercase.
- **Logic:** the probe is the only live-validated reference for this surface; every unvalidated delta is risk with no benefit (`recipient_type` defaults to `individual`; the field carried zero information). The creation/send casing split mirrors Meta's docs and the probe's two legs exactly.
- **Technical:** the exact-payload `toEqual` tests are the enforcement — both updated, so any future field drift fails a named assertion rather than passing silently.

**`front/lib/whatsapp/client.ts` — list pagination (gap 7)**

```ts
const nextCursor = extractNextPageCursor(body);
if (!nextCursor) { break; }
path = `${listPath}&after=${encodeURIComponent(nextCursor)}`;
```

- **Code:** `listMessageTemplates` now sends `?fields=…&limit=50` and loops (≤ `TEMPLATE_LIST_MAX_PAGES` = 20) appending `&after=<cursor>`; `extractNextPageCursor` requires BOTH `paging.next` (string) and `paging.cursors.after` (string) so a last page (cursor-only, no `next`) terminates the loop; accumulated `data` arrays parse through the existing `parseRemoteTemplate`.
- **Logic:** the drift detector must observe every catalog instance — a single-page read made `drifted` silently false for off-page entries, i.e. the monitor lied in the safe direction for exactly the failure (silent utility→marketing repricing) it was built to catch. Page size 50 is the probe's own live-validated value; the page cap bounds a pathological cursor loop.
- **Technical:** URL construction stays string-based (the existing test style pins full URL literals); the `after` value is `encodeURIComponent`-ed even though Graph cursors are URL-safe.

**`front/lib/whatsapp/client.ts` + `client.test.ts` — subcode passthrough (gap 8)**

- **Code:** `WhatsAppGraphApiError` gains `subcode: number | null`; `parseGraphErrorBody` reads `error.error_subcode` (non-numeric → null); both `classifyWhatsAppGraphHttpError` return paths carry it; `network_error`/`unknownGraphApiError` literals carry null.
- **Logic:** F2 (2388293) and F8 (2388025) are subcode-keyed classes arriving under generic 132xxx codes — without the passthrough, #460's catalog-ops retry logic cannot distinguish "fix the copy" from "wait minutes for deletion propagation".
- **Technical:** the existing test mock already carried `error_subcode: 2494065` unused — the exact-shape test now pins it, plus a dedicated classifier test for both live subcodes and the missing-subcode → null case.

### Architecture impact

No new modules or seams; the surface's consumers (WA-2 tool #458, sweeps #459, gates/ledger #460, WA-6 webhook) inherit: an honest accepted≠delivered contract, catalog copy that actually creates, a drift monitor that reads all pages, and error payloads that distinguish the two live subcode classes. Note for the stacked PR: WA-2 (#465) branches off the pre-fix head — rebasing it picks up the dropped `recipient_type` (no code change needed there unless it pinned the field) and the new `subcode` field (additive, non-breaking).

```mermaid
flowchart LR
  subgraph fixes["pr-review round 2 (this section)"]
    Copy["templates.ts<br/>F2/F3-compliant copy + tripwires"]
    Async["131047 async contract<br/>(docs)"]
    F8["create-only constraints<br/>(docs)"]
    Shape["probe-parity payloads<br/>(recipient_type out, BODY in)"]
    Pages["list pagination<br/>limit=50 + after cursor"]
    Sub["subcode passthrough"]
  end
  Copy -->|"creation accepted<br/>(no 2388293)"| Meta["Meta Cloud API"]
  Shape --> Meta
  Pages -->|"all pages"| Drift["getStandardCatalogDrift<br/>(honest drift)"]
  Sub --> Callers["later tickets distinguish<br/>fix-copy vs wait-propagation"]
  Async --> Callers
  F8 --> Callers
```

### Pros and cons

- **Pros:** the PR's primary deliverable (auto-created catalog) now survives contact with Meta (F2); the re-opener/retry logic of three later tickets inherits a truthful contract instead of the probe-disproven sync story (F1); the drift monitor can no longer silently under-report (gap 7); request shapes are byte-comparable to the one live-validated reference; the two subcode classes are caller-visible (gap 8); all five behavioral hunks are pinned by red-first tests plus two copy tripwires.
- **Cons:** the pagination loop adds a sequential-read path (worst case 20 round trips ≈ 20×timeout budget on a pathological account — bounded, and only on list/drift, never on the send path); the copy tripwire hard-codes the empirical 15-word threshold — if Meta changes the ratio rule, the test (correctly) forces a conscious edit; the async-131047 documentation is contract-by-prose — TypeScript cannot enforce "Ok ≠ delivered", so WA-6's implementation must be reviewed against it; dropping `recipient_type` and switching `BODY` casing re-diverges any downstream consumer that copied the old payloads (the stacked WA-2 rebase).

### Risks & follow-ups

- The 15-word threshold and the promotional-phrase list are empirical (one probe session, one account). The pilot leg should re-validate creation on a registered number (amendment 7 already says dev-mode ≠ production).
- `TEMPLATE_LIST_MAX_PAGES = 20` caps listing at ~1000 templates; beyond that the function returns truncated data silently again — acceptable now (a WABA holds tens), worth a log line when #460 wires real accounts.
- The F8 deletion-propagation lock remains undocumented-at-runtime (no typed subcode classification of 2388025 into its own kind) — deliberate: catalog-ops mechanics belong to #460+, and `subcode` now carries the discriminator.
- WA-2 (#465) is stacked on the pre-fix head and needs a rebase; the diffs are additive/test-local, so conflicts should be limited to `client.test.ts` context lines.

### Verification

| Check | Command | Result |
|---|---|---|
| Lane baseline (pre-fix) | `npx vitest --config vitest.whatsapp.config.mjs --run` | 54/54 passed |
| Gap 2 red | same, `templates.test.ts` only | **1 failed** — `expected 10 to be greater than or equal to 15` |
| Gap 2 green | full lane | 56/56 |
| Gap 5 red | `client.test.ts` | **2 failed \| 30 passed** (recipient_type literals) |
| Gap 6 red | `client.test.ts` | **1 failed \| 31 passed** (BODY casing) |
| Gap 7 red | `client.test.ts` | **3 failed \| 31 passed** (no `limit=50`; `called 2 times, but got 1 times`; page-2 drift `expected undefined to be true`) |
| Gap 8 red | `client.test.ts` | **2 failed** (exact-shape `subcode: 2494065`; classifier F2 `expected undefined to be 2388293`) |
| Final lane | full lane at 3f70425 | **59/59 passed** (templates 10 · phone 14 · client 35) |
| front typecheck | `npx tsgo --noEmit` in `front/` (after each fix commit; explicit exit code) | **exit 0** |
| Lint/format | `biome check front/lib/whatsapp/ front/vitest.whatsapp.config.mjs` | clean (one `--write` formatting pass on client.ts after gap 8's ternary wrap) |
| Tool hygiene | `tsgo --version` = 7.0.0-dev.20260609.1, `biome --version` = 2.5.1, vitest 4.0.18; root node_modules symlink version-matched vs main lockfile | verified before trusting gates |
| Word-count recheck | node one-liner over templates.ts | all 8 entries ≥15 words (35/34/27/29/33/33/38/39) |
| PR CI | `gh pr checks 466` on the pushed head | see final summary comment |
