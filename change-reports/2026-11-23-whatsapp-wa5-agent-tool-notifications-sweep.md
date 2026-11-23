# WA-5 — Agent tool + Task Notifications + reminders (ticket #461)

**Task:** WhatsApp 5/7 — an agent-facing internal WhatsApp tool (send-reminder +
document-request), task-assignment pings, the daily due-soon digest, the due-date
sweep (24h-before + at-due), quiet hours 21:00–08:00 IST hold-and-release, and the
monthly send cap backed by a real send ledger with the in-product Meta billing
pointer.

- **Date:** 2026-11-23
- **Branch:** `ws-4/whatsapp-wa5` (worktree `/home/dust/dust-wa5`)
- **Fixed point:** `origin/main` (`66c7d2ce93`, the WA-4 merge)
- **Commits:** `7a910c952d` (feat), `d607bb5afa` (code-review round)
- **Files touched:** 48 (`+5,612 / −49`)
- **Depends on:** WA-1 (client + boundary), WA-2 (event transport), WA-3
  (connections), WA-4 (bindings/consent) — all merged on main.

## What was asked / what was done

The ticket (#461, under spec #456 + decisions #428/#430 + probe amendments
#432) asked for Phase-1 completion: reminders and task notifications reach
teammates' WhatsApp. Six scopes: (a) the agent tool, (b) task notifications
(assignment ping + daily digest), (c) the due-date sweep, (d) quiet hours,
(e) the live monthly cap + billing pointer, (f) quick-reply buttons or a
recorded follow-up.

The shape: two new tables (`whatsapp_send_ledgers` = one row per ACCEPTED
send — the cap counter + delivery truth; `whatsapp_notifications` = the
Reminder record / hold-and-release queue), a send-service composition layer
every sender rides, a global Temporal schedule (the sweep, sandbox-reaper
pattern) plus per-reminder exact-timing workflows on a new `whatsapp` queue,
an internal MCP server in the pod_tasks mold, and the event-processor
extension that correlates delivery receipts onto the ledger.

## Walkthrough

### New storage

**`front/migrations/pre-deploy/20261122230000_create_whatsapp_send_ledger.sql`**
(new)

```sql
CREATE TABLE "public"."whatsapp_send_ledgers" ( ... "wamid" ... "kind"
  ... "dedupeKey" ... "status" DEFAULT 'accepted' ... "pricingBillable"
  ... "pricingModel" ... "pricingCategory" ... );
CREATE UNIQUE INDEX CONCURRENTLY "whatsapp_send_ledger_workspace_dedupe_key_idx"
  ON "public"."whatsapp_send_ledgers" ("workspaceId", "dedupeKey");
```

- **Code:** one row per send accepted by Meta: wamid (the receipt key), kind
  (origin), template identity, recipient (bare E.164), optional dedupe key,
  status trail + the receipt's pricing fields.
- **Logic:** decision #430's cap counts REAL accepted traffic; the
  workspace-unique dedupe index makes automated sends fire once (multiple
  NULLs allowed, so explicit sends don't collide).
- **Technical:** `workspaceId` FK RESTRICT → workspace hard-delete must
  destroy rows (done, see poke activities); `bindingId` SET NULL so
  attribution survives binding deletion via `recipientPhone`.

**`front/migrations/pre-deploy/20261122231000_create_whatsapp_notifications.sql`**
(new) — the same shape for the queue: `kind`, workspace-unique `dedupeKey`,
`status` (queued→sending→sent|failed|skipped), quiet-shifted `releaseAt`,
JSONB `payload`, `attempts`, `skipReason`. The `(status, releaseAt)` index
serves the release scan.

**`front/lib/resources/storage/models/whatsapp_send_ledger.ts` /
`whatsapp_notification.ts`** (new) — the Sequelize mirrors, registered in
`admin/db.ts` (the test-DB sync path) and `string_ids.ts` (`whsl`, `whnt`).

### Resources

**`front/lib/resources/whatsapp_send_ledger_resource.ts`** (new)

```ts
static async recordAcceptedSendForWorkspaceModelId({ workspaceModelId, wamid, kind, ... })
static async countForWorkspaceSinceIstMonthStart({ workspaceModelId, now })
static async fetchForDedupeKey({ workspaceModelId, dedupeKey })
static async fetchByWamid(wamid)            // WORKSPACE_ISOLATION_BYPASS: wamid correlation
async recordDeliveryStatus({ status, pricing, errorCode })
```

- **Code:** workspace-model-id-addressed insert (the cap gate has no
  Authenticator — the same shape as WA-4's `fetchByPhoneForWorkspaceModelId`);
  the IST-month count backs the cap; wamid lookup backs receipt correlation.
- **Logic:** rows are minted BY the boundary (never a side-door), so no send
  can bypass the cap; `recordDeliveryStatus` consumes the delivery receipt's
  pricing (probe amendment 6).
- **Technical:** `fetchByWamid` is the one bypass read — the receipt carries
  no workspace identity; the wamid is Meta's unique key for OUR send.

**`front/lib/resources/whatsapp_notification_resource.ts`** (new)

```ts
static async enqueue(auth, { kind, dedupeKey, releaseAt, payload })   // -> { notification, created }
static async enqueueForWorkspaceModelId({ ... })                       // the sweep's path
static async claimDue({ now, limit })                                  // atomic UPDATE..RETURNING claim
static async claimByModelId(id)                                        // the reminder workflow's claim
async requeue(releaseAt) / markSent(wamid) / markFailed(err) / markSkipped(reason)
```

- **Code:** `enqueue` pre-checks the dedupe key and treats the unique-index
  violation on race as "already scheduled" (re-read returns the existing row,
  `created: false`); `claimDue` flips due `queued` rows to `sending` under one
  `UPDATE ... RETURNING` (earliest-first sort applied in JS — Postgres has no
  stable UPDATE ORDER BY); `claimByModelId` is the same claim for one row.
- **Logic:** the atomic claim makes the two deliverers (the per-reminder
  workflow AND the sweep's release backstop) mutually safe; terminal
  transitions record what happened (wamid / reason / error) — the ticket's
  "never silently".
- **Technical:** the claim's isolation-bypass flag is typed only on the
  wrapper's read statics, so the update options are widened with an `as`
  (documented runtime contract — GEN4 judgement call); `delete` is a hard
  delete (queue rows are operational state; the ledger is the durable record).

### Time + send service

**`front/lib/whatsapp/whatsapp_time.ts`** (new) — pure IST zone math via
`Intl` (no hand-rolled offsets): `isWithinWhatsAppQuietHours` (21–08),
`shiftForWhatsAppQuietHours`, `nextWhatsAppQuietHoursEnd`, `istMonthStart`
(the cap window), `istDateKey` (the digest day), `istWallClockToday`,
`formatDueDateForTemplate` (en/hi, IST-marked — matches the catalog's
example values). 22 DB-free tests.

**`front/lib/whatsapp/send_ledger.ts`** (new) — `makeWhatsAppMonthlyCapGate`
implements WA-1's `WhatsAppMonthlyCapGate` with `limit` (config override
`WHATSAPP_MONTHLY_SEND_CAP` or default 1000), `currentCount` (IST-month
ledger count) and `recordAcceptedSend(info)` — the gate object carries the
per-send context (kind, binding, dedupeKey) bound by the send service, and
the boundary hands over `{wamid, toField, phoneStored, templateName,
language}`. Also `WHATSAPP_BILLING_POINTER_TEXT` and
`getWhatsAppMonthlyCapState` (the admin card read).

**`front/lib/whatsapp/client.ts`** (modified) — the WA-1 interface tightened:
`recordAcceptedSend()` → `recordAcceptedSend(info: WhatsAppAcceptedSendInfo)`.
Both send paths now pass the send identity through to the gate.

- **Code:** `sendMessagesRequest(payload, sendIdentity)` records the full
  ledger row at the boundary.
- **Logic:** the ledger row is complete (wamid + template identity from the
  boundary; kind/binding/dedupe from the service) without a second
  record-keeping layer that a caller could bypass.
- **Technical:** existing cap stubs in tests are arity-compatible
  (`async () => {}`), so WA-1's suites needed only the catalog-count literals.

**`front/lib/whatsapp/send_service.ts`** (new) — the composition layer:
`resolveWhatsAppSendContext` (flag → connection → token → REAL gates),
`resolveSendableBindingForUser` (the targeting rule),
`sendWhatsAppTemplateToUserNow` (dedupe check → targeting → context →
client), `sendErrorToOutcome` (exhaustive mapping of WA-1's typed errors),
`formatWhatsAppDigestParam` (bounded aggregation).

- **Code:** targeting = consent granted + whatsappEnabled + not STOP-ed +
  not flagged 131026. A never-verified binding PASSES — the first send is
  the verification send.
- **Logic:** requiring `verifiedAt` before any send would dead-lock
  verification (nothing else in the product sends); the ticket's "only
  VERIFIED + consented" is implemented as "no send to a number Meta cannot
  reach", with 131026 as the one hard gate. Documented in the module doc
  and on the ticket.
- **Technical:** flag is checked FIRST (an off-workspace sees
  `feature_disabled`, not a targeting skip — caught by review, test fixed);
  dedupe pre-check skips before any HTTP.

### Task notifications (the event source)

**`front/lib/whatsapp/task_notifications.ts`** (new) —
`maybeNotifyWhatsAppTaskAssigned` (fire-and-forget guard: fires only when
the assignee is non-null and CHANGED) → lazy dynamic import of the temporal
client → `launchWhatsAppTaskAssignmentWorkflow`; the activity
`sendWhatsAppTaskAssignmentActivity` resolves the workspace and sends
`task_assigned` with the dedupe key `task-assigned-<taskModelId>-<userId>`.

**`front/lib/resources/project_task_resource.ts`** (modified) — the hooks:
`makeNew` fires when created WITH an assignee; `updateWithVersion` captures
`previousUserId` BEFORE the update and fires on a change.

- **Logic:** the resource layer is the choke point the ticket names ("the
  event source lives in the task update path") — every caller (pod_tasks
  tool, SPA routes, agent merges) rides it. Dev seeds ride it too but no-op
  on workspaces without flag+connection.
- **Technical:** the launch is `void`+catch — a WhatsApp outage must never
  fail a task write; the workflow sleeps 5s (the conversation-unread
  precedent) for transaction visibility, and the workflow id
  (`whatsapp-task-assigned-<ws>-<task>-<user>`) + the ledger dedupe key give
  exactly-once.

### The sweep

**`front/lib/whatsapp/due_sweep.ts`** (new) — `sweepWhatsAppDueDates`
(iterates live connections; per workspace: flag check → fetch open assigned
tasks with dueAt ≤ now+24h → schedule window rows), `digestReleaseAt`
(today 08:30 IST or now), `releaseDueWhatsAppNotifications` (claim →
deliver), `deliverWhatsAppNotificationRow` (quiet re-check → re-check
targeting → send → terminal transition with bounded retries
MAX_DELIVERY_ATTEMPTS=3, +15 min backoff).

- **Code:** 24h-before window = reminder moment (dueAt−24h) within
  [now−30m, now+30m] and task not past due; at-due = dueAt within
  [now−30m, now+15m]; digest = due-soon tasks grouped per assignee, one
  `task_digest` row per user per IST day. All `releaseAt`s are
  `shiftForWhatsAppQuietHours`-ed at schedule time.
- **Logic:** the windows + the dedupe keys (`task-24h-<taskId>-<dueAtISO>`,
  `task-atdue-...`, `digest-<userId>-<IST day>`) make every reminder fire
  exactly once per task-due-date; including dueAt in the key means
  re-dating re-arms while the same date never double-fires.
- **Technical:** the sweep is a GLOBAL scan (new
  `WhatsAppConnectionResource.listAllLive()` — the bypass documented); a
  `workspaceModelIds` filter param keeps tests scoped. The 30-minute
  tolerance is 2 ticks — a >30-minute temporal outage can miss a 24h-before
  window (at-due still fires; the digest still aggregates). Queued rows
  whose delivery lands in quiet hours RE-QUEUE to the next 08:00 IST.

### Temporal bundle

**`front/temporal/whatsapp/{config,workflows,activities,client,worker}.ts`**
(new) — queue `whatsapp-queue-v1`; three workflows
(`whatsappTaskAssignmentWorkflow` = sleep 5s + send;
`whatsappScheduledReminderWorkflow` = sleep to the quiet-shifted releaseAt
+ claim + deliver; `whatsappDueDateSweepWorkflow` = sweep + release);
`ensureWhatsAppSweepSchedule` arms a Temporal SCHEDULE (15 min, overlap
SKIP) from the worker boot (the sandbox-reaper pattern — deploying arms it,
re-boots idempotent via ScheduleAlreadyRunning); registered in
`worker_registry.ts` (auto-included in the front-workers default set — no
TF/ECS change) and `build-temporal-bundles.ts` (the bundler's path map).

### The agent tool

**`front/lib/whatsapp/agent_tool.ts`** (new) — `scheduleWhatsAppReminder`
(parsePodTaskDueAt contract; past-times refused; targeting at schedule time
so the agent can tell the user NOW; deterministic dedupe key
`reminder-<userId>-<sha256(time|message)[:16]>`; queue row + workflow
launch) and `sendWhatsAppDocumentRequest` (immediate
`document_request` template send); `whatsappTargetingGuidance` maps every
skip reason to actionable text (consent/mute/STOP/131026/cap+billing).

**`front/lib/api/actions/servers/whatsapp/{metadata,index}.ts`** (new) —
the internal MCP server (`whatsapp`, id 1044 — 1043 was taken by
web_session; caught by the unique-ids test), tools `send_reminder` +
`send_document_request`, stake medium with
`tools_arguments_requiring_approval` on the content params (the registry
test requires approval args for medium stake). Descriptions teach the
contract: reachability, cost (cap + Meta billing), timing (scheduled; quiet
hours shift to 08:00; naive datetimes are UTC). Registered in
`constants.ts` (flag-restricted via `isRestricted`) + `servers/index.ts`.

### Catalog + receipts + admin surface

**`front/lib/whatsapp/templates.ts`** — `task_digest` (en+hi) added: ONE
body parameter carrying the formatted list (a template is fixed-shape; a
variable task count must not multiply variables). A NEW name — F8-safe.
**`templates.test.ts`** — the independent-literal expectations extended
(red-first: updated first, failed, then the entries landed).

**`front/lib/whatsapp/event_processor.ts`** — every status receipt now
correlates onto the ledger by wamid FIRST (`correlateLedgerStatus`,
never throws past the processor), then the binding-state application runs
as before. `sent`/`read` receipts still report `unhandled` for the binding
half — but the ledger consumed them. NO webhook changes (this is WA-2's
existing events route seam).

**`front/types/whatsapp.ts` + `connection_service.ts` +
`WhatsAppConnectionCard.tsx`** — `WhatsAppConnectionType.monthlyCap`
({limit, usedThisMonth} | null), filled by `getWhatsAppConnectionState`;
the admin card renders "This month: X of Y messages" + the Meta billing
pointer line.

**Hard delete** (`front/poke/temporal/activities.ts`) — the two new tables'
rows are destroyed before a workspace row goes (the RESTRICT-FK lesson from
WA-3/WA-4).

**`front/lib/api/config.ts`** — `getWhatsAppMonthlySendCap()` (optional
`WHATSAPP_MONTHLY_SEND_CAP`, GEN11 pattern).

## Architecture impact

```mermaid
flowchart LR
  subgraph Task write path
    PT[ProjectTaskResource.makeNew / updateWithVersion] -->|fire-and-forget hook| TN[maybeNotifyWhatsAppTaskAssigned]
  end
  TN -->|launch| TW[whatsappTaskAssignmentWorkflow]
  TW -->|activity| TA[sendWhatsAppTaskAssignmentActivity]
  TA --> SS[sendWhatsAppTemplateToUserNow]

  subgraph Agent tool
    Tool[whatsapp MCP server] --> AG[scheduleWhatsAppReminder / sendWhatsAppDocumentRequest]
    AG -->|enqueue| Q[(whatsapp_notifications)]
    AG -->|launch| RW[whatsappScheduledReminderWorkflow]
    RW -->|claimByModelId| Q
  end

  subgraph The sweep (Temporal schedule, 15m, overlap SKIP)
    SCHED[whatsapp-due-date-sweep-schedule] --> SW[whatsappDueDateSweepWorkflow]
    SW --> SCAN[sweepWhatsAppDueDates] -->|enqueue| Q
    SW --> REL[releaseDueWhatsAppNotifications] -->|claimDue| Q
  end

  Q --> DEL[deliverWhatsAppNotificationRow]
  DEL --> SS
  SS --> FLAG[feature flag check]
  SS --> TARGET[resolveSendableBindingForUser]
  SS --> CLI[WhatsAppGraphClient - WA-1 boundary]
  CLI -->|gates| STOP[STOP list - WA-4]
  CLI -->|gates| CAP[monthly cap - whatsapp_send_ledgers]
  CLI -->|POST /pnid/messages| META[Meta Cloud API]
  META -->|status webhook| ING[WA-2 ingestion] --> EP[event_processor] -->|receipt correlation| LED[(whatsapp_send_ledgers)]
  CLI -->|recordAcceptedSend| LED
```

- **Layers touched:** lib/whatsapp (domain), resources (2 new + 3 extended),
  temporal (new worker), actions/servers (new internal MCP server), front-api
  config, one admin-surface component, poke hard-delete.
- **Deploy order:** the migration is pre-deploy; the new worker rides the
  default worker set (no ECS/TF change); the schedule arms itself on
  worker boot. No webhook or connectors changes.
- **Consumers:** `WhatsAppConnectionType` gained a field (additive; the swr
  type flows it); the WA-1 gate interface gained a parameter (only WhatsApp
  clients construct it; all stubs remain arity-compatible).

## Pros and cons

**Pros**
- One send seam: tool, assignment, digest, sweep and release all go through
  `sendWhatsAppTemplateToUserNow` → the WA-1 boundary — the cap/STOP/flag
  gates cannot be bypassed by any new sender.
- Exactly-once is enforced at two layers (queue-row dedupe + ledger dedupe
  key), so the workflow/backstop duality cannot double-ping.
- The zone rules live in one pure module with 22 DB-free tests; nothing
  hand-rolls +05:30.
- Quiet hours are enforced twice (schedule-time shift AND delivery-time
  re-check) — downtime spanning quiet hours cannot leak a night ping.
- Skip reasons are recorded on rows and logged in sweep results — the
  "never silently" requirement is structural.

**Cons / trade-offs**
- The sweep is a global scan with per-workspace sequential queries
  (GEN14 judgement call): fine at Phase-1 scale (a handful of pilot
  workspaces), needs batching if connected workspaces grow large.
- 30-minute sweep tolerance: a temporal outage longer than that can miss a
  24h-before window entirely (at-due and the digest still fire).
- The IST-month cap window is a COUNT query per gate construction — one
  extra indexed count per send; acceptable, but a cached counter would be
  the optimization if send volume grows.
- The claim bypass flag needs a type widening (`as`) — the wrapper's
  typings only carry the flag on read statics; documented runtime contract.
- Quiet hours hold the digest to 08:30 IST but releaseAt is computed at
  schedule time — a digest scheduled at 14:00 releases immediately (by
  design: "today's digest goes out today"), which some may read as outside
  "the morning window".
- Quick-reply buttons (f) not shipped — the F8 deletion lock makes editing
  locked names impossible, the probe never validated template-button
  creation, and a payload-shape mismatch would break sends on existing
  connections. Recorded as the pilot leg on #461.

## Risks & follow-ups

- **Verification-send interpretation**: the ticket's letter ("only VERIFIED
  + consented") would dead-lock verification; implemented as the lifecycle
  rule with the reasoning recorded on #461 — product may want an explicit
  admin "send verification" action instead.
- The catalog `task_digest` does not exist on connections created before
  WA-5 (the probe account): digest sends to those will fail with
  template_issue → the row marks failed with that reason; reconnecting
  provisions the catalog. Recorded on #461.
- Per-user language preference (hi vs en) is not built — Phase 1 sends `en`
  for everyone (catalog carries hi). Follow-up on #461.
- The `task_assigned` template's {{2}} degrades to "no due date yet…" for
  undated tasks (the F8-locked copy reads slightly awkwardly). Accepted.
- The sweep schedule arms only when the whatsapp worker runs — if the
  worker name is dropped from the front-workers command in TF (it rides the
  default today), the sweep stops silently except for the alarm-less
  absence of scheduling logs.

## Verification

- `vitest --run lib/whatsapp` (DB-backed, front_test_shard_0 @5433):
  **16 files / 222 tests passed** (includes the red-first suites:
  send_ledger 11, notification_queue 6, send_service 9, due_sweep 11,
  task_assignment 4, agent_tool 8, event_processor 18 with the 4 new
  correlation tests).
- `vitest --run --config vitest.whatsapp.config.mjs` (DB-free lane): **133
  passed** (whatsapp_time 22, templates 10 incl. the digest tripwires,
  client 35 incl. the catalog-count updates, embedded_signup, phone, events,
  oauth provider).
- `vitest --run lib/actions/mcp_internal_actions/constants.test.ts
  lib/actions/mcp_internal_actions/mcp_servers_metadata.test.ts`: **15
  passed** after snapshot updates (availability JSON + metadata snap) and
  the id-1044 fix (the unique-id test caught the 1043 collision — red first).
- Route + consumer suites: `vitest --run "whatsapp" "project_tasks"` → **17
  files / 226 passed**; `pod_tasks` + `takeaways` + `merge_into_project` →
  **4 files / 51 passed** (the modified resource's consumers).
- `tsgo --noEmit -p tsconfig.json`: **0 errors** (final; earlier runs caught
  16 errors across the new resources/temporal files, all fixed).
- `biome check --error-on-warnings` over every touched path: **clean**.
- Red-first evidence: catalog expectations and the targeting/ordering suites
  were written and failed before their implementations (catalog 8→10,
  flag-order fix, claim atomicity, quiet requeue); the id-collision and
  GEN4/GEN10 review findings were caught by the registry test and the
  review pass respectively.
