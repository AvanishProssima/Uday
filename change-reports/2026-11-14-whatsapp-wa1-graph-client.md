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
