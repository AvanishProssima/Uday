# Change Report — Prag RMPU PO-to-Project Agentic System: plan, tickets, and the first five tickets

**Task (operator's words):** "create the implementation plan … divide them into tickets
using to-tickets … after tickets are published, do code-review … start implementing each
tickets, review them, open a pr, review the pr using pr-review, merge it and then move
ahead to next ticket and repeat same process."

**Date:** 2026-10-27 · **Branches:** ws-4/prag-t1-skeleton → ws-4/prag-t6-lot-planner
(one per ticket, all squash-merged to main) · **Fixed point:** `bb2b26be` (main before
the first merge) → `6447c3bd` (after the fifth merge) · **PRs:** #358, #360, #362, #363,
#364 · **Tickets:** spec #341 + #342–#356 published (label `ready-for-agent`);
#342, #343, #344, #345, #347 CLOSED · **Files:** 43 changed, **+7,039 / −1**
(43 new files under `prag/` + one line in `biome.json`) · **Untracked artifacts:**
`.scratch/prag-rmpu/PLAN.md` (the plan source), a dedicated `prag-db` Postgres 16
container on 127.0.0.1:5434.

## What was asked / what was done

**Asked:** turn the previously-agreed node-by-node architecture (PO/MA intake →
extraction → proposals → approval gate → governed executor → lots, master data,
documents, templates, dashboard) into a plan, tickets, and working code — every write
to the database gated by an explicit human approval, every ticket through the full
matt-pocock loop (implement → two-axis code-review → PR → pr-review ledger → merge).

**Done:** the plan (`.scratch/prag-rmpu/PLAN.md`) and 16 tracker issues; then five
tickets merged, building the system's transactional core end-to-end:

1. **T1 #342 — walking skeleton**: standalone `prag/` TS app (Fastify /healthz, strict
   NodeNext ESM, vitest, pino, zod env config, uday-idiom shared utils).
2. **T2 #343 — domain schema**: 15-table Postgres schema as ordered plain-SQL
   migrations + checksum-ledger runner + advisory lock + throwaway-DB test harness.
3. **T3 #344 — pending actions + governed Executor**: typed action registry (8 types),
   propose/approve/reject API, the one governed write door, dense per-project change
   serials allocated at apply time.
4. **T4 #345 — master-data matching**: exact/containment/fuzzy tiers over a single
   shared normalization grain, regrained indexes (migration 0003).
5. **T6 #347 — lot planner**: pure module — phased plans with conservation invariant,
   Type 1/2 set↔RMPU normalization, MA re-plan edit scripts (the operator's golden
   100 → 10+90 → 10/10+80 scenario pinned as tests).

The full per-ticket process ran each time: two parallel review sub-agents (Standards =
CODING_RULES.md + Fowler smell baseline; Spec = the ticket issue), findings fixed in
review commits, PR with a `Closes #N` body, pr-review ledger posted as anchored gap
comments with fix replies and a close-out summary, CI watched green, squash-merged,
ticket auto-closed.

## Walkthrough

Forty-three files — the significant hunks per file through the three lenses; purely
mechanical files (lockfile, tsconfigs, .gitignore, .env.example) get one line each.

### T1 — walking skeleton (PR #358, squash `b00658a4`)

**`prag/package.json`** — new. Own `package.json`/lockfile, deliberately NOT a root
npm workspace.
**Code:** scripts (`dev` via tsx with `--env-file-if-exists=.env`, `build`/`start` with
the same flag, `migrate`, `typecheck`, `test`), deps fastify/pino/zod +
zod-validation-error (from T3), devDeps typescript/tsx/vitest/@types/node/pg.
**Logic:** CI-neutrality by construction — build-aws's component resolver maps nothing
to `prag/**`, Danger's monitored paths exclude it; the only repo gate that applies is
biome format-check.
**Technical:** caret ranges + committed prag-local lockfile (documented README
deviation from the repo's exact-pin habit); engines >= 24 matches the monorepo.

**`prag/src/config.ts`** — the single env seam.
```diff
+# const EnvSchema = z.object({ PORT…HOST…LOG_LEVEL…NODE_ENV…DATABASE_URL })
+export function loadConfig(env: NodeJS.ProcessEnv = process.env): PragConfig
```
**Code:** zod-validated env → camelCase `PragConfig` (+ `appVersion` via
`createRequire("../package.json")`, zod-parsed); memoized `getConfig()`.
**Logic:** CODING_RULES GEN11 — `process.env` is read exactly once, here; GEN13 —
validation at the boundary, `fromError` formatting downstream.
**Technical:** defaults match the README's Postgres container (port 5434); an invalid
env fails boot loudly rather than defaulting silently.

**`prag/src/shared/{result,assert_never,errors}.ts`** — local mirrors of the monorepo
idioms (cannot import `@app/...` from a standalone package).
**Code:** `Result<T,E>`/`Ok`/`Err` byte-matched to `front/types/shared/result.ts`;
`assertNever` (the client-side `assertNeverAndIgnore` deliberately NOT mirrored —
server-only app, noted in the file header); `errorToString` (cause-chain walker with
WeakSet cycle guard + depth bound) and identity-preserving `normalizeError` (Errors
returned untouched, non-Errors wrapped).
**Logic:** ERR1/ERR2 compliance without a workspace dependency; GEN1 consistency.
**Technical:** the cycle guard is a hardening the monorepo original lacks (a
self-referencing `cause` terminates); `errorToString` is the text renderer,
`normalizeError` the seam for caught values — the T3 review round separated them
after a flattening regression (see Verification).

**`prag/src/logger.ts`** — lazy pino singleton (`appLogger()`), no import-time env
read; Fastify rides the SAME instance via `loggerInstance` (pinned to
`FastifyBaseLogger` to keep Fastify's Logger generic at its default — the T1 review's
"two log streams" finding).

**`prag/src/http/{app,routes/healthz}.ts` + `src/main.ts`** — buildApp(config, deps)
composition root; healthz consumes the injected config; graceful SIGINT/SIGTERM from
one loop with `normalizeError`-logged close failures. The review removed: a
`getConfig()` bypass in the route, duplicate handler blocks, and a swallowed
rejection.

**`biome.json`** — one line: `"prag/**"` appended to `linter.includes`.
**Logic:** the spec axis flagged clean-by-exclusion (formatter-only); lint rules
(noUnusedImports/Variables, useBlockStatements, useImportType, noImportCycles) now
actively cover the app.
**Technical:** one-line repo change; weekly full-repo biome drift backstop also
covers it.

**Tests** (`test/{shared,config,http}`): Result behavior, normalizeError contract
(identity + cause chains + cycle termination), config defaults/coercion/rejection,
healthz body zod-parsed (the GEN4 `as`-cast fix).

### T2 — domain schema (PR #360, squash `7fe0b28d`)

**`prag/migrations/0001_initial.sql`** — the domain, ~250 lines of SQL.
**Code:** master data (`consignees`, `inspection_agencies`, `machine_categories`
seeded with the 3 fixed RMPU categories, `departments` email-NOT-NULL,
`document_types`) each with a normalized-name unique index; `projects` (PO fields +
user-entered `start_date`, `rmpu_type CHECK (1|2)`, `total_value_paise` per GEN9);
`lots` (`UNIQUE(project_id, seq)`, positive quantities, status CHECK);
`documents` (sha256 dedupe, `doc_kind` CHECK, `needs_ocr`); `pending_actions` (typed
`action_type` CHECK, `status` CHECK pending→applied, `idempotency_key UNIQUE`,
rendering JSONB); `changes` (`UNIQUE(project_id, sr_no)`, `lot_id` +
`ma_document_id` links — added on review); `lot_document_requirements` (state machine
+ named `email_needs_department` CHECK); `category_default_documents`; `templates` +
`template_placeholder_maps`; `events`.
**Logic:** the schema bakes the invariants in — serial uniqueness at the DB level,
approval statuses constrained, email-sourced requirements must name a department.
**Technical:** indexes only where queries need them (the T2 review's three redundant
indexes were dropped — leading columns of the UNIQUEs sufficed); master-name indexes
regained in 0003 (below).

**`prag/src/db/migrate.ts`** — ordered plain-SQL runner.
```diff
+await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
+CREATE TABLE IF NOT EXISTS schema_migrations (name, checksum, applied_at)
+ALTER TABLE … ADD COLUMN IF NOT EXISTS checksum CHAR(64)
```
**Code:** per-file BEGIN/execute/record/COMMIT with ROLLBACK on failure; sha256
per file; applied-file drift fails loudly; pre-checksum rows (older deployments)
backfill from the files.
**Logic:** migrations immutable once applied; concurrent runs serialize cluster-wide.
**Technical:** live-verified forward path — the dev DB provisioned pre-checksum
crashed the first runner version and the ADD-COLUMN/backfill fix shipped with a
regression test that simulates the old-shape table. Per-migration transactions mean
no `CREATE INDEX CONCURRENTLY` (documented escape: out-of-band).

**`prag/src/db/{pool,pgtypes}.ts`** — memoized pg Pool from config; type parsers:
**int8 → number** (ids and paise are far below 2^53; zod schemas assume numeric ids —
found live when every id came back a string and failed its own schema) and
**DATE → string** (the default Date objects leaked midnight timestamps into
renderings and JSONB ledger values). NUMERIC deliberately stays a string.

**`prag/test/support/db.ts`** — throwaway-DB harness: timestamp-encoded
`prag_test_<epoch>_<rand>` names, startup sweep drops databases older than an hour
(crashed-run leaks), migrate-in, drop-out; tested including the sweep itself.

### T3 — governed Executor (PR #362, squash `68bf9f84`)

**`prag/src/actions/types.ts`** — the contracts.
**Code:** 8 `ActionType`s; per-type zod payload schemas (CreateProject with
`PartyRef` discriminated union `{mode:"existing", masterRowId}` |
`{mode:"new", pendingActionId}`; CreateLot/UpdateLot with projectId; CreateMasterValue
with kind + department-requires-email refine; ApplyFieldChanges with per-change
REQUIRED non-empty `quote` (the review's grounding fix) and `.max(50)`; ManualEntry;
AddDocumentType; CreateDepartment); `PROJECT_FIELD_NAMES` whitelist + per-field value
schemas; `Rendering{title, items[{label, oldValue?, newValue, quote?}]}` with a real
`RenderingSchema` (no cast at the DB boundary).
**Logic:** payloads carry only extracted/supplied data — never resolved DB state;
old values are read from the database, first at propose time (rendering) and again at
apply time (ledger truth).
**Technical:** the whitelist is the MA-amendable surface (name, dates,
totalValuePaise, description, gstRate, hsnCode) — everything else needs a new action
type to amend.

**`prag/src/actions/registry.ts`** — schema → renderer → apply per type.
**Code:** `MASTER_KIND_META` (table/label/INSERT per kind, shared with T4's matcher);
`resolveParty` (existing → existence check; new → the referenced pending action must
be `applied` AND its `action_type`/`payload.kind` must match the expected kind — the
review's wrong-kind hole); `applyProjectFieldChanges` (whitelist → column map, old
read from the row, zod per-field value validation); per-type apply functions; shared
`insertMasterValue` with 23505 → `apply_failed "already exists in master data"`.
**Logic:** `create_project` writes NO ledger rows (initial PO state is not an
amendment); standalone `create_lot` DOES (an MA-created lot is an amendment) —
exactly the business asymmetry between initial phases and MA-driven lots.
**Technical:** exhaustiveness via the shared `assertNever`; unique-violation
detection by `"code" in err` narrowing (no casts); department inserts fail loudly on
a missing email rather than writing an empty one.

**`prag/src/actions/service.ts`** — the governed door.
```diff
+const lock = await client.query(
+  "SELECT id FROM projects WHERE id = $1 FOR UPDATE", [row.projectId]);
+const outcome = await def.apply({ tx: client }, payloadParsed.data);
+… INSERT INTO changes (…, sr_no serialBase + index + 1, …)
```
**Code:** `proposeAction` (schema validation → idempotency replay → rendering via the
registry → insert with `projectIdFor(payload)` via `in`-narrowing); `approveAction`
— one transaction: row FOR UPDATE → status=pending guard → payload re-validation →
**project-row lock taken BEFORE apply** (the review's old-value race: apply's reads
now happen under the lock, so ledger old-values are the state as of the last applied
change) → apply → serial allocation (`MAX(sr_no)` under the held lock; dense, and
rejections never reach this code so they never consume a number) → status=applied +
result + decided_by/at. Failure path: ROLLBACK, then a separate write marks
`failed` + `apply_error` (guarded `WHERE status='pending'` so it cannot clobber a
concurrent decision). `rejectAction` mirrors the guard; `listActions`/`getAction`
read-only.
**Logic:** THE invariant — no domain-table write exists outside these apply functions
(routes and propose are read/render-only; verified by both review rounds).
**Technical:** idempotency race resolved at the UNIQUE constraint: the losing
concurrent propose catches 23505 and replays the winner's row instead of 500-ing;
`inTransaction`/`decided` bookkeeping keeps the finally-block rollback correct on
every early return.

**`prag/migrations/0002_action_results_and_po_commerce_fields.sql`** —
`pending_actions.result JSONB` (chaining: create_project reads its dependency's
master row id from here), `projects.gst_rate/hsn_code` (MA-amendable commerce
fields), `changes.quote TEXT` (provenance travels with the ledger, not just the
rendering).

**`prag/src/http/routes/actions.ts` + `src/http/errors.ts`** — POST propose, GET
list/detail, POST approve/reject; Fastify param generics (the GEN4 cast fix); the
one `ActionError → HTTP` map (validation 400 / not_found 404 / conflict 409 /
apply_failed 409 / storage 500) shared with T4's route.

**`prag/test/actions/executor.test.ts`** — end-to-end over the HTTP API against a
throwaway DB: project creation with mixed existing/new parties, the out-of-order
dependency failure (terminal `failed` + apply_error), idempotent replay, reject
touches nothing, dense serials across a rejection (1,2 then 3,4 after a rejected
proposal), old-value provenance (90→10 with lot_id), MA quotes persisted, standalone
lot in the ledger, manual entries, concurrent approvals (both 200, serials {1,2}),
double-decision conflicts, validation rejections, duplicate master creation, and the
wrong-kind dependency rejection.

### T4 — master matching (PR #363, squash `3c521a7b`)

**`prag/migrations/0003_master_name_grain.sql`** — the round's real catch.
**Code:** drops and recreates the five master-name unique indexes on
`lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))` (trim → lowercase → collapse
internal whitespace runs).
**Logic:** the indexes used `lower(btrim(name))` while the matcher ALSO collapsed
internal runs — a row stored with a doubled space passed tier-1 as "new" and the
index accepted the near-duplicate. One grain, enforced in one place.
**Technical:** instant rewrite at this scale; the runner's per-migration transaction
already forbids CONCURRENTLY (documented).

**`prag/src/masterdata/normalize.ts`** — `MASTER_GRAIN_SQL` + `normalizeText` side by
side: the single source both the indexes and the matcher's exact tier use.

**`prag/src/masterdata/match.ts`** — three deterministic tiers: exact on the grain →
candidates (containment both ways via `position()` — no LIKE-escaping hazard — plus
edit-close rows for the typo case, ranked by bounded Levenshtein) → missing
(propose-create via T3's action). GEN7-bounded and commented (500-row scan cap,
early-exiting DP); departments excluded by design (email-required creation flow),
documented in the header.

**`prag/src/http/routes/master.ts`** — `GET /api/master/:kind/match?name=`; shared
`errorBody` mapping (the review's duplicated-mapping fix).

**Tests** — doubled-space exact match (the grain win), typo → ambiguous (fuzzy
tier), containment ranking, missing, endpoint statuses, duplicate-creation AC.

### T6 — lot planner (PR #364, squash `6447c3bd`)

**`prag/src/lots/planner.ts`** — pure module (sole import: zod + the shared Result).
**Code:** `planFromPhases` (seq 1..n, conservation vs the PO quantity → structured
`PlannerError`); `setsToRmpu`/`rmpuToSets` (Type 1 = 2 RMPUs/set — null for
non-dividing quantities); `rePlan(currentLots, targetPhases, amendedTotal)` — pairs
target phase i with **seq i+1 by seq value** through a seq→lot map (the review's
probe-verified corruption bug: positional pairing produced two live lots at one seq
when a cancelled lot left a gap), emits the minimal `update`/`create`/`cancel` edit
script, cancels live lots whose seq has no target phase, checks conservation against
the AMENDED total (quantity-amendment MAs legitimately shrink it).
**Logic:** both functions return the repo's `Result<_, PlannerError>` (the review's
GEN1 finding — the first draft used ad-hoc `{plan}|{error}` unions); the
live-lots-only contract for the T8 caller is in the module header with the exact
filter the executor query will carry.
**Technical:** deterministic ordering (updates in seq order interleaved with
creates, then cancels ascending); no-op MAs produce an empty script; everything
returns data — the executor (T8) turns it into proposals.

**`prag/test/lots/planner.test.ts`** — the golden scenario pinned: 100 → (10, 90) →
update 90→10 + create 80; reduce-to-fewer cancellations; amended-quantity
conservation; no-op detection; the seq-gap regression; unit normalization.

**Mechanical/one-line files:** `prag/package-lock.json` (prag-local lockfile),
`prag/tsconfig{,.build}.json` (strict NodeNext ESM; build variant excludes tests),
`prag/vitest.config.ts`, `prag/.gitignore`, `prag/.env.example` (env documented,
DB URL noted for T2+), `prag/src/scripts/migrate.ts` (CLI over the runner),
`prag/README.md` (setup, commands, conventions, the invariant statement),
`prag/src/actions/format.ts` (INR-paise/ISO-date/RMPU-quantity display formatters,
GEN9-suffixed inputs), `prag/src/masterdata/match.ts` hunk-level details as covered
above.

## Architecture impact

The turn created a new top-level application (`prag/`) inside the monorepo, CI-neutral
by construction, with its own lockfile, migrations, test harness, and Postgres
instance. Five of the architecture's nodes now exist in code:

```mermaid
flowchart TD
  Upload[Operator uploads PO / MA] --> |POST /api/actions| Propose[proposeAction<br/>registry schema + rendering]
  Propose --> PA[(pending_actions<br/>status=pending)]
  PA --> |GET /api/actions?status=pending| Queue[Approval queue — T9 UI]
  Queue --> |POST /api/actions/:id/approve| Executor[approveAction — the ONLY write door]
  Executor --> Lock[SELECT … FOR UPDATE on the project row]
  Lock --> Apply[registry.apply per action type]
  Apply --> Domain[(projects · lots · master tables)]
  Apply --> Ledger[(changes<br/>dense per-project serials + quotes)]
  Match[GET /api/master/:kind/match<br/>T4] --> Propose
  Planner[lot planner — pure, T6] --> Propose
  Executor -.T8 will feed.-> Planner
```

Before/after of the write path (the change the whole system hangs on):

```mermaid
flowchart LR
  subgraph before["Before T3 (schema only)"]
    LLM1[LLM extraction] -.could write.- DB[(domain tables)]
  end
  subgraph after["After T3"]
    LLM2[LLM extraction] -->|proposals only| PA2[(pending_actions)]
    PA2 -->|approved only| EX[Executor]
    EX -->|one transaction| DB2[(domain tables)]
    User[Operator] -->|approve / edit / reject| PA2
  end
```

Consumer/deploy consequences: the dashboard (T13), MA flow (T8), and approval UI
(T9) are direct callers of the action API and the `changes` ledger; migrations 0001–
0003 must apply before any front rolls (the runner is idempotent + advisory-locked);
no monorepo code paths changed except the one biome allowlist line — no uday
workspace behavior shifts.

## Pros and cons

**Pros**
- Approval-before-write is structural (the Executor is the sole write door) — no
  prompt or convention enforces the core business rule; reviews twice verified no
  path around it.
- Dense serials with race safety and rejection-transparency come from ~20 lines
  (row lock + MAX + per-row insert) rather than a counter table.
- The planner is pure and golden-tested — the operator's exact MA scenario is a
  regression test, and the MA flow (T8) will compose it without re-deriving logic.
- Test harness provisions and drops a real database per run: every acceptance
  criterion is verified against actual Postgres behavior, including constraint
  rejections.
- Live verification caught three bugs the gates could not (int8-as-string, the
  pre-checksum `schema_migrations` upgrade, the master-name grain mismatch) — each
  shipped with a regression test.

**Cons**
- The governed path is intentionally verbose: every domain change is a proposal →
  approval → apply cycle; bulk operations (if the operator ever wants them) need a
  batching design on top, not around it.
- MVP auth is deferred to T9 (`PRAG_OPERATOR_TOKEN` + session): the API is currently
  unauthenticated — acceptable only because deployment (T15) has not happened.
- No ORM: raw SQL with typed generics + zod row parsing is explicit but hand-rolled;
  schema evolution is disciplined but manual.
- prag is a second dependency-resolution surface (own lockfile, caret ranges) inside
  a repo that pins sensitive deps exactly — documented, but a real divergence.
- `pending_actions` rows are immutable history: rejected/failed proposals
  accumulate (fine for years-scale volumes; a retention policy is unneeded today).
- Sequential migration transactions forbid `CREATE INDEX CONCURRENTLY` — a future
  large backfill must run such DDL out-of-band.

## Risks & follow-ups

- **Remaining tickets:** T5 (document intake/PDF), T7 (LLM adapter + PO extraction),
  T8 (MA flow composing T6's planner), T9 (approval UI + auth), T10 (document
  checklist/sourcing), T11 (email adapter + poller), T12 (docx autofill), T13
  (dashboard read models), T14 (LLM resilience), T15 (deploy leg). All published
  (`ready-for-agent`), dependency-ordered; the frontier is T5/T6-parallel work → T7.
- **T8 contract to honor:** pass only live lots to `rePlan`; map `cancel` edits to
  update_lot(status='cancelled') proposals (recorded on #347 and #344).
- **Operator decisions still open (on spec #341):** PO quantity units (planner
  defaults to RMPUs via a config constant), department mailbox topology, LiteLLM
  model id/key for extraction, deploy host, scanned-PO OCR/vision strategy.
- **Auth before exposure:** the API must not face any network until T9's session
  auth lands.
- **prag/monorepo util mirrors** can drift from `front/types/shared` — the README
  records the mirror date; a sync check is cheap if divergence ever matters.

## Verification

Per-ticket gates (all five PRs): `tsc --noEmit` strict — 0 errors; `vitest` —
cumulative 11 → 21 → 37 → 45 → **57 passed** (0 failed at every merge); repo-root
`biome ci --error-on-warnings` — clean on all prag files + biome.json; lefthook
pre-commit (ggshield secret scan, biome, root package-lock check) green on every
commit. Live legs: `npm run migrate` applied 0001 → "database is up to date" on
second run, 0002 forward-applied on the pre-checksum dev DB (which caught the
upgrade bug), 0003 regrained the dev indexes; `npm run dev` served
`/healthz` 200 `{"status":"ok","app":"prag","version":"0.1.0"}`; `.env` override
smoke (PORT from .env won). CI: every PR watched to all-green (format-check,
danger-front, danger-connectors, react-doctor skipped-as-designed) before squash
merges; five merges to main, five tickets auto-closed by `Closes #N`.

Review-process evidence (on the PRs): #358 — 3-gap ledger (GEN4 cast, `.env` never
actually loaded, dual loggers, DI seam, swallowed rejection); #360 — 6-gap ledger
(redundant indexes, documents.updated_at, runner lock/checksum, changes.lot_id,
stale-DB sweep, exact-uniqueness test); #362 — 8-gap ledger (DATE rendering casts,
route casts, shared assertNever, idempotency-race 500, unbounded changes array,
old-value race → lock-before-apply, quote enforcement, dependency-kind check) plus a
self-review round that caught the fix's own regression (flattened Errors lost
identity/stack); #363 — 5-gap ledger (grain mismatch, fuzzy tier, shared error
mapping, kind-list sync hazard, duplicate-creation AC test); #364 — 4-gap ledger
(Result pattern, seq-gap corruption, stale comment, live-lots contract). All gaps
closed with anchored fix replies; totals: **26 gaps found, 26 fixed, 0 open**.

## Continued — 2026-10-27 (T5 document intake, T7 PO extraction, T8 MA flow)

**Range:** main after the first report (`3c1acb1c`) → `origin/main` with PRs #369
(T5, ticket #346), #370 (T7, ticket #348), #371 (T8, ticket #349) — 19 files,
**+2,614** (all new prag code/tests; tickets #346, #348, #349 CLOSED). The PO→MA
agentic core is complete: intake → extraction → matching → planning → approval
gate → governed executor → ledger.

**`prag/src/storage/{adapter,local_disk}.ts`** — Storage boundary (T5).
**Code:** `StorageAdapter` (put/get) + `LocalDiskStorage` over a config root;
`safeResolve` refuses keys containing `..` or leading `/` and verifies the
resolved path stays under the root.
**Logic:** keys are content-addressed (`documents/<sha256>.pdf`) and generated by
the intake layer — the adapter only enforces containment.
**Technical:** the S3 implementation slots in behind the same interface; the
interface docs name the key contract an S3 impl must honor.

**`prag/src/documents/{extract,intake}.ts`** — Intake (T5).
**Code:** `extractPdf` via pdf-parse v2 (`PDFParse` instance, destroy in
finally; <20 text chars ⇒ `needs_ocr`, text null); `ingestDocument` — sha256
dedupe (pre-insert check + unique-constraint race backstop replaying the
winner), storage write before insert, zod row schema (`parseDocumentRow`).
**Logic:** identical bytes are one row forever; scanned documents are flagged,
never silently empty.
**Logic (review fixes):** filenames sanitized AT INTAKE (non-printables and
quote/backslash → `_`) because they ride content-disposition on download — an
unsanitized name broke the RFC 6266 quoted-string or threw ERR_INVALID_CHAR
mis-logged as a storage failure; multipart fields are buffered independently
of the file part via `req.parts()` so file-first clients keep their fields.
**Technical:** 10MB cap enforced by the streaming parser (busboy fileSize);
corrupt PDFs are a typed validation error; int8/DATE parser assumptions carry
from T2.

**`prag/src/llm/adapter.ts`** — LLM adapter (T7).
**Code:** `completeStructured` — zod schema → draft-2020-12 JSON schema →
`response_format.json_schema` POST to an OpenAI-compatible endpoint; fence
stripping; `parseStructuredOutput` is THE parse seam (guarded JSON.parse +
zod validation).
**Logic (review fixes):** the first draft inlined an unguarded `JSON.parse` —
prose content threw a raw SyntaxError to routes as a 500; the parse now flows
through the guarded seam. `strict:true` was sent unconditionally — OpenAI
strict mode demands every key in `required`, so schemas with optionals (the
PO schema) would 400 on strict-enforcing backends; `isStrictCapable`
(recursive required-vs-properties walk) computes the flag honestly.
**Technical:** provider-agnostic (LiteLLM prod, any OpenAI-compatible dev);
`not_configured`/`request_failed`/`bad_output` typed errors; timeout via
`AbortSignal.timeout` (GEN9-suffixed config `llm.timeoutMs`); no vendor SDK.

**`prag/src/extraction/{po,propose}.ts`** — PO extraction → proposals (T7).
**Code:** `PoExtractionSchema` — every field `{value, quote}` (grounding
invariant), 3-category enum + OTHER escape hatch, phases sum-anchored by
`totalQuantityRmpu`; `proposeProjectFromPo` — per-party master matching
(matched → existing ref; else a create_master_value proposal FIRST),
planner-validated initial lots, create_project LAST; response ordered
dependencies-first.
**Logic (review fix):** document-derived idempotency keys replayed DECIDED
rows — after a rejection, re-extraction returned dead proposals whose party
references could never apply. Attempts are now suffixed per document
(`po-doc-N`, `po-doc-N-r1`, …): pending proposals replay, any decision pushes
the next run to a fresh keyspace with live references (regression-tested).
**Technical:** `po-doc-12` no longer counts `po-doc-120`'s decisions
(delimiter-aware patterns in both builders); duplicate PO numbers fail late
but governed (registry apply_error) — accepted design, recorded on the PR.

**`prag/src/extraction/{ma,ma_flow}.ts`** — MA flow (T8).
**Code:** `MaExtractionSchema` (maNumber, project-field amendments, optional
amended total, optional revised schedule — stateless, quote-grounded);
`resolveProjectForMa` routes via the MA document's `po_number` key;
`proposeMaAmendment` — apply_field_changes with `maDocumentId` provenance,
then the T6 planner's `rePlan` against LIVE lots mapped to actions:
update→update_lot (dates pass through UNCHANGED — null is the explicit
clear), create→create_lot, cancel→update_lot(status='cancelled') per the
disposition recorded on #347; exhaustive switch + shared `assertNever` (GEN6
review fix).
**Logic:** the briefing's old values render from the DB at propose time; the
executor re-reads at apply time, so ledger `old_value` is the true previous
applied state (test asserts 90→10 with the cancelled-then-reextracted
sequence dense).
**Logic (review fix):** MA-omitted dates could never clear — the flow
collapsed the planner's explicit null to undefined and the executor skipped
the field; regression test pins briefing 2026-12-31→"—", ledger old→null,
column NULL.
**Technical:** the route reuses the shared ActionError→HTTP map; decided-replay
attempts mirrored from T7 with delimiter-aware patterns.

**Routes/tests:** `src/http/routes/{documents,projects}.ts` (multipart intake;
propose-from-po; amend-from-ma), `src/http/app.ts` (storage + LLM config
wiring), `src/config.ts` (STORAGE_ROOT, LLM_* with empty-safe defaults), and
five test suites (adapter request-shape against a real local server; PO/MA
schema parsing; intake fixtures via pdf-lib digital+scanned; full E2E chains
— upload PO → propose → approve → live project → upload MA → amend → approve
→ dense serials across a rejection).

## Continued verification

vitest 84 → **93 passed** (T5: +6 intake tests; T7: +11 adapter/extraction/E2E;
T8: +6 lifecycle tests incl. the date-clear regression), `tsc --noEmit` 0
errors, biome `--error-on-warnings` clean, PRs #369/#370/#371 each watched
to all-green CI before squash merges; tickets #346/#348/#349 auto-closed.
Review ledgers this segment: #369 — 3 gaps (row cast, filename sanitization,
multipart field order); #370 — 4 gaps (adapter JSON.parse, honest strict
flag, rejected-replay freshness, malformed→zero-proposals AC); #371 — 3 gaps
(GEN6 exhaustiveness, date-clear bug, attempt-pattern collision). Segment
totals: **10 gaps found, 10 fixed, 0 open**. A transient misposting of three
ledger comments to the wrong PR (#365, another session's open PR) was deleted
within minutes via the REST API — that PR's own thread untouched.

## Continued risks & follow-ups

- The API remains unauthenticated by design until T9's session auth — still
  the top deployment blocker alongside T15's operator decisions.
- Re-expanding delivery over a cancelled lot's seq fails at apply with a
  unique violation (explicit re-plan required); a seq-reuse policy lands with
  the dashboard ticket if the field workflow needs it.
- Duplicate-PO proposals fail late-but-governed at apply; a propose-time
  pre-check rides T9's queue UX.
- Remaining tickets: T9 (approval UI + auth), T10 (document checklist/
  sourcing), T11 (email adapter + poller), T12 (docx autofill), T13
  (dashboard read models), T14 (LLM resilience), T15 (deploy leg) — all
  published, frontier at T9/T10.

## Continued — 2026-10-27, later (T9 operator UI + session auth)

**Range:** after the second report → PR #377 (ticket #350 CLOSED). ~1,050 new
lines across `src/web/{auth,forms}.ts`, `src/http/routes/web.ts`, the
`revisePendingAction` service function, config `OPERATOR_TOKEN`, and
`test/web/ui.test.ts` (8 tests). Cumulative: 14 test files, **102 tests**.

**`src/web/auth.ts`** — single-operator session auth.
**Code:** login presents `OPERATOR_TOKEN`; the session cookie is
HMAC-SHA256(token, domain label) — stateless across restarts, never the
token itself; timing-safe compares on both the cookie and the token (length
pre-check + `timingSafeEqual`); deny-all when the token is unconfigured
(both `hasValidSession` and `loginMatches`).
**Logic:** the hook is scoped to the UI routes via a Fastify encapsulated
plugin — /healthz and the JSON API keep their own contracts (API hardening
explicitly deferred to T15's exposure work, recorded in the PR).
**Technical:** the cookie is deterministic and non-expiring — documented MVP
trade-off; HttpOnly + SameSite=Lax.

**`src/web/forms.ts` + `revisePendingAction`** — edit-before-approve.
**Code:** per-type editable field specs (create_project fields, lot fields
with nullable-date clears, per-change newValues for MA amendments, master
names/emails, status select); form→payload merge coerces by the old value's
type (numbers stay numbers, empty nullable-dates → null, empty texts →
removed); `revisePendingAction` re-validates the merged payload through the
registry schema, re-renders the briefing, and rewrites payload + rendering
under a FOR UPDATE + status=pending guard.
**Logic:** the corrected value is what approval applies (the ticket's core
AC — asserted against the applied project row); decided rows are
untouchable at every door (edit GET, edit POST, approve, reject all 409 —
crafted-POST regression tested).
**Technical:** registry schema validation is the single validation point for
edits — no parallel form schemas to drift.

**`src/http/routes/web.ts`** — server-rendered pages (no client framework,
no build chain): /login; project list (with pending counts); project detail
(fields, lots table, change log with serials + quotes, per-project pending
actions); approval queue ordered by id ASC — dependencies-first because the
proposal builders insert in dependency order (honest comment; true
dependency-graph ordering deferred to later queue polish). Every DB-sourced
string passes `escapeHtml` (briefings, quotes, descriptions, error pages);
row reads flow through the service's exported zod parser (`parseActionRow`)
— the review's four raw `as` casts (one genuinely unsound on the rendering
jsonb) are gone, and forms.ts uses its own `isRecord` guard.

**Review ledger (#377):** 3 gaps found, 3 fixed (`70b7232b`), 0 open — the
row casts, the queue-order claim made honest, and the two missing
regression tests (crafted decisions on decided actions → 409; hostile
payload markup escaped in the edit form and queue). Segment totals now
**13 gaps found, 13 fixed, 0 open** across #369/#370/#371/#377.

## Continued verification (T9)

vitest 93 → **102 passed**; `tsc --noEmit` 0 errors; biome
`--error-on-warnings` clean; PR #377 CI all-green before the squash merge;
ticket #350 auto-closed. Operational note: the dedicated `prag-db` dev
container vanished mid-session (docker prune side-effect) — recreated with
`--restart unless-stopped` and the README recipe unchanged.

## Continued risks & follow-ups (updated)

- The JSON API remains unauthenticated by contract until T15 — the UI is
  gated, the API is not; do not expose either before T15's hardening.
- Remaining tickets: T10 (document checklist/sourcing — frontier), T11
  (email adapter + poller), T12 (docx autofill), T13 (dashboard read
  models), T14 (LLM resilience), T15 (deploy leg — operator decisions on
  #341 still open: PO units, mailbox topology, LLM endpoint/key, host,
  OCR strategy).

## Continued — 2026-10-27, later still (T10 document requirements)

**Range:** PR #379 (ticket #351 CLOSED) — 3 commits on ws-4/prag-t10-doc-
requirements: migration 0004 + requirements module + routes + project-page
UI (2a9e21d6), vitest serialization (d7da3a6d), review fixes (cc643e06).
Cumulative: 15 test files, **108 tests**.

**`migrations/0004_default_checklists.sql`** — seeds the four operator-made
document types the problem statement names (Packing List, Offer Letter,
Internal Test Report, Warranty Certificate) and attaches them as the default
checklist for EACH machine category via `category_default_documents`. The
INSERT carries an ON CONFLICT guard matching migration 0003's normalization
grain exactly (review fix): a deployment that already created a seeded type
through an approved action skips it instead of aborting the migration.

**`src/requirements/requirements.ts`** — the guarded sourcing state machine.
**Code:** create (department enforcement for email-sourced requirements at
service AND DB-CHECK level; lot/type/department existence validated),
`transitionRequirement` with an `ALLOWED_TRANSITIONS` map — requested →
sourced → attached, forward-only, attached terminal; conflict errors name
the allowed next states; transitions link the sourced/attached document
(COALESCE keeps an existing link when omitted, replaces when explicit).
**Logic:** `requested → attached` is a deliberate legal skip (commented —
a superset of the ticket's linear reading); duplicate lot+type requirements
are a 409 conflict (review fix — was a 500 leaking pg text).
**Technical:** zod row schema; batched `listRequirementsForLots` (one
`ANY($1)` query — the review's GEN14 finding replaced the per-lot loop).

**`src/http/routes/{requirements,web}.ts`** — JSON API
(`/api/lots/:lotId/requirements` GET/POST, `/api/requirements/transition`)
plus the project page's per-lot requirement tables, add-requirement forms
(document type / source / department selects) and state-advance buttons on
session-scoped UI routes; the UI transition route validates toStatus
strictly (400) instead of coercing garbage (review fix). Missing
departments ride the approved `create_department` action and become
selectable immediately after approval (tested end-to-end).

**Test infrastructure:** `vitest.config.ts` sets `fileParallelism: false` —
fifteen DB-bound suites running in parallel exhausted the dev container's
connection limit and flaked collections intermittently; serialized files
gave three consecutive full-suite greens. Fixtures that inserted the now-
seeded document-type names were renamed (the seeds own those names).

**Review ledger (#379):** 5 gaps found, 5 fixed (`cc643e06`), 0 open.
Running totals: **18 gaps found, 18 fixed, 0 open.**

## Continued verification (T10)

vitest **108/108** across consecutive full-suite runs; `tsc --noEmit` 0
errors; biome clean; PR #379 CI all-green before the squash merge; ticket
#351 auto-closed.

## Continued risks & follow-ups (updated)

- Remaining tickets: T11 (email adapter + poller — frontier), T12 (docx
  autofill), T13 (dashboard read models), T14 (LLM resilience), T15
  (deploy leg). Operator decisions on #341 unchanged.
- The JSON API remains unauthenticated by contract until T15.
