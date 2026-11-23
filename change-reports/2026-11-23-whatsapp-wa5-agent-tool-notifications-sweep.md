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

---

## Continued — 2026-11-23 pr-review (PR #472)

### 1. Header

| | |
|---|---|
| **Task** | "the subagents died, complete the task" — finish the independent pr-review of PR #472 that a reviewer sub-agent abandoned. It died on a usage limit before posting a single gap comment, so there was no ledger to resume: the review was redone in full, inline. |
| **Date** | 2026-11-23 |
| **Branch** | `ws-4/whatsapp-wa5` |
| **Fixed point** | `02d0084533` (the PR head before the review) → `19b583b282` |
| **Files** | 34: 21 production, 12 test, 1 migration. Production: `lib/whatsapp/{agent_tool,due_sweep,send_ledger,send_service,task_notifications,templates,tool_text,whatsapp_time}.ts`; `lib/resources/{membership_resource,project_task_resource,whatsapp_notification_resource,whatsapp_phone_binding_resource,whatsapp_send_ledger_resource}.ts`; `lib/resources/storage/models/whatsapp_{notification,send_ledger}.ts`; `lib/api/actions/servers/whatsapp/{index,metadata,tools/index}.ts`; `temporal/whatsapp/{client,workflows}.ts`; `components/workspace/settings/WhatsAppConnectionCard.tsx`; `types/whatsapp.ts`; `migrations/pre-deploy/20261122230000_create_whatsapp_send_ledger.sql`. |
| **Counts** | +2714 / −1106 |
| **Tracker** | 25 gap comments on the PR — 22 fix gaps (each with a fix reply) and 3 open questions — plus one final summary. |

### 2. What was asked / what was done

**Asked.** Complete the interrupted review. The standing instruction for this PR was the same as for the previous four: review, fix what the review finds, merge, and keep CI green and cheap.

**Done.** A full two-axis review against the ticket, the spec, the probe findings, both `CODING_RULES.md` files and the PR body's own claims. It found 25 gaps: nine in behaviour (each one a message that would have gone out wrong, late, to the wrong person, or not at all), ten against documented standards, two duplicated-code / naming clean-ups, one coverage gap, and three product questions. All 22 fix gaps are closed in one commit, each locked by a test that failed first.

### 3. Walkthrough

#### 3.1 Behaviour

**`templates.ts` — `sanitizeWhatsAppTemplateParam`, `whatsappTaskTitleParam` (gap 1).**
*Code:* the first collapses every whitespace run to a single space and trims; the second flattens a task title and bounds it to 160 characters with an ellipsis (`Untitled task` when blank). *Logic:* Meta rejects a template parameter that carries a newline, a tab or more than four spaces (error 132000), and caps the rendered body at 1,024 characters; task text is unbounded, often multi-line user content, and three of the four senders passed it straight through. *Technical:* flattening is applied once, in the send service, so no sender can bypass it; the title bound sits at the three call sites that build a parameter from a task.

**`send_service.ts` — membership in the targeting rule (gap 3), flattened parameters (gap 1), typed kinds (gap 17).**
*Code:* `resolveSendableBindingForUser` now also requires an active membership and skips as `no_membership`; the binding-state half of the rule is the pure `whatsappBindingSkipReason(binding)`; `sendWhatsAppTemplateToUserNow` maps every body parameter through the sanitizer. *Logic:* membership was checked when a binding was created but never again — revoking a teammate leaves their binding and their task assignments in place, so the sweep would have kept sending a removed colleague the workspace's task titles. *Technical:* one extra query per send; skip reasons for the binding state are still decided before the membership read, so the common skips cost nothing more.

**`due_sweep.ts` — late-tick tolerance (gap 7), task re-check at release (gap 2), batched reads (gap 15), honest outcomes (gap 21).**
*Code:* the past side of both windows is `LATE_SCAN_TOLERANCE_MS` (2h) instead of 30 minutes; reminder payloads carry `taskModelId` + `dueAtISO`; `dueReminderTaskSkipReason` re-reads the task at release; the workspace list is fetched once and each workspace's bindings and memberships once; the result gains a typed `skippedDigests` list; `workspace_missing` and `corrupt_payload` are real skip reasons. *Logic:* the Temporal schedule does not catch up missed runs, so a tick more than 30 minutes late used to drop reminders with no record; and a reminder can sit in the queue for hours (a quiet-hours hold, a retry, an outage backlog) while its task is completed, reassigned or re-dated. *Technical:* the re-check runs before the quiet-hours re-queue, so a closed task is not held for a release that should not happen; widening the window means rows inside it are re-attempted on every tick, which the unique index turns into a no-op read.

**`whatsapp_notification_resource.ts` — stale-claim reclaim (gap 4).**
*Code:* `claimDue` claims due `queued` rows *or* `sending` rows whose claim is older than `WHATSAPP_CLAIM_STALE_MS` (10 minutes). *Logic:* a process dying between the claim and the terminal update left the row `sending` forever — not retried, not claimable, no reason recorded. *Technical:* a reclaim cannot double-send, because the ledger's dedupe key turns a re-delivery of an already-accepted send into `duplicate_send`. This is the same class the #471 review fixed for the event queue.

**`whatsapp_time.ts` — `parseWhatsAppToolInstant`, `formatDateForTemplate` (gap 5).**
*Code:* a calendar date or a date-time with no zone is converted from the workspace timezone (through the existing `Intl`-derived offset, no hard-coded `+05:30`); an explicit offset or `Z` is honoured; non-ISO input and impossible dates return null. *Logic:* the tool used the pod-task parser, whose zone-less semantics are UTC: `2026-11-24` became 25 Nov 05:29 IST, inside quiet hours, so a "remind me on the 24th" arrived on the 25th at 08:00, and a date-only deadline rendered as "Wed, 25 Nov, 5:29 am IST". *Technical:* wall-clock values are round-tripped through the zone to reject dates that would silently roll over.

**`agent_tool.ts` — zone-less input, and the "in the past" rule.**
*Code:* `when` and `deadline` go through the new parser; the past check compares the moment the user asked for — the time itself, or that morning's release for a date alone. *Logic:* a date alone means "that day": a reminder goes out at 08:00 that morning, a deadline renders as the date. A past time is still refused as past even when the quiet-hours hold would have moved its release forward (the author's rule, kept).

**`tool_text.ts` (new) — agent-facing text (gaps 6, 19).**
*Code:* `describeSendOutcome`, `whatsappTargetingGuidance`, `WHATSAPP_BILLING_POINTER_TEXT`, `okText`, pure and DB-free. *Logic:* a failed immediate send said "Transient failures are retried by the sweep" — nothing retries it, so the agent would have waited for a message that never goes out; the cap guidance called the cap "an admin action", but it is a platform setting. *Technical:* the billing text had three copies and the only test of it asserted on a constant nothing rendered; there is now one, used by the admin card, the guidance and the tests.

**`task_notifications.ts` — launch gate (gap 18), title bound (gap 1), due-date copy (gap 20).**
*Code:* `canNotifyOnWhatsApp` checks flag and live connection before the workflow launches; the ping uses `whatsappTaskTitleParam`; the no-due-date fallback is "a date that has not been set yet — check the app for details". *Logic:* the flag is off by default, yet every assigned-task write on the platform started a Temporal workflow whose only job was to discover that; and the old fallback rendered "…and it is due by no due date yet". *Technical:* the gate runs inside the same fire-and-forget isolation, so a task write still cannot fail on it.

#### 3.2 Structure (documented standards)

- **[BACK13] gap 9** — `whatsapp_send_ledger_binding_idx` on `bindingId`, in the model and the migration (`CREATE INDEX CONCURRENTLY`); the migration is unreleased, so it was amended in place.
- **[BACK3] gap 10** — `ProjectTaskResource.listOpenAssignedDueBy` and `fetchLiveByModelIdForWorkspaceModelId`; the sweep no longer imports a Sequelize model.
- **[GEN4] gap 11** — `isWhatsAppCatalogTemplateName` guards the template name read from JSONB; `isNumber` / `isStringArray` guard the other fields; the queue claim uses Sequelize's typed result. The workspace-isolation bypass flag on the two bulk UPDATEs was inert (a bulk UPDATE does not pass the `beforeFind` hook) and is gone; the by-id `findOne` keeps its bypass and its comment.
- **[MCP1] gap 12** — handlers in `servers/whatsapp/tools/index.ts`; `index.ts` only wires.
- **[BACK10] gap 13** — `workspaceId` / `userId` for the string identifiers.
- **[GEN10] gap 14** — static imports of the temporal client (55 `lib` files already import theirs statically); no cycle appeared.
- **[GEN1]/[GEN3] gap 17** — `WhatsAppNotificationKindType`, `WhatsAppNotificationStatusType`, `WhatsAppSendKindType`; the ledger `status` deliberately stays a string (Meta's vocabulary).
- **gap 19** — `enqueue` delegates to `enqueueForWorkspaceModelId`.
- **[GEN9] gap 22** — `waitMs`; the exported flag constant.

#### 3.3 Tests (gaps 8, 16)

Every fix has a test that failed on the unfixed code. The suites set up and assert through resources — `ProjectTaskResource.makeNew` and its transitions, the queue and ledger resources, and the binding's own transitions — with zero direct model calls; `tests/utils/whatsapp_test_utils.ts` stubs the Graph edge and reads request bodies with guards. New coverage: the single-row claim, the delivery activity, `monthlyCap` on the connection state, and the workspace hard-delete of both new tables.

### 4. Architecture impact

The send boundary is unchanged in shape; what changed is what each layer guarantees.

```mermaid
flowchart LR
  A[Assignment hook<br/>task_notifications] -->|flag + live connection| W[Temporal workflow]
  S[Agent tool<br/>agent_tool] -->|zone-less = Asia/Kolkata| Q[Notification queue]
  SW[Due-date sweep<br/>due_sweep] -->|±2h late tolerance<br/>batched reads| Q
  Q -->|claim: due OR stale-sending| R[Release<br/>deliverWhatsAppNotificationRow]
  R -->|re-check task| T[(ProjectTaskResource)]
  R --> SS[Send service<br/>resolveSendableBindingForUser]
  SS -->|binding state + active membership| B[(Phone Binding / Membership)]
  SS -->|flatten every parameter| C[WA-1 Graph client]
  C --> L[(Send ledger)]
```

- **Callers of the targeting rule** — the agent tool, the assignment ping, the sweep's digest pre-check and the release path — all now require membership. A removed teammate is refused everywhere at once.
- **Queue rows** carry enough identity (`taskModelId`, `dueAtISO`) to be re-validated at release.
- **`MembershipResource` and `ProjectTaskResource`** gain model-id-addressed reads for callers with no member `Authenticator`.
- **No schema change beyond one index**; no env or secret changes; the `whatsapp` worker and its schedule are as before.

### 5. Pros and cons

**Pros**
- Nine message-level failure modes are closed with a test each: rejected parameters, reminders for closed tasks, messages to removed teammates, silently stranded rows, day-late date-only reminders, dropped reminders after a missed tick, untrue agent text, needless workflows, ungrammatical copy.
- The three rules every sender shares — targeting, parameter flattening, the claim — each live in exactly one place now, so a new sender in WA-6 gets them for free.
- The tests no longer write model rows directly, so they exercise the same transitions the product does (e.g. the toggle is a *revoke*, not a raw column flip).

**Cons**
- Two behaviours changed beyond a pure fix and deserve an operator's eye: a time with no zone is now Asia/Kolkata rather than UTC (gap 5), and a reminder can now arrive up to two hours late instead of being dropped (gap 7).
- The release path does one more read per row (the task re-check) and the targeting rule one more per send (membership) — negligible at Phase-1 volume, but real.
- The late-tick window re-attempts rows inside it on every tick; harmless (a unique-index no-op) but visible as `created: false` entries in the sweep log.

### 6. Risks & follow-ups

- **Three product questions are open on the PR** (gaps 23–25): whether immediate sends should respect quiet hours; whether re-assigning a task to a previous assignee should ping again; and whether the digest should be assembled at release time instead of at the midnight tick. None blocks the pilot.
- **Pilot legs that remain:** quick-reply buttons (deferred by the author, unchanged); re-provisioning `task_digest` on the probe account; re-validating the window gate and rate shaping on a registered number.
- **Not touched, deliberately:** `userSId` in `phone_bindings.ts` is WA-4 code merged on main, outside this PR's diff.
- **Next:** merge → tip CI → WA-6.

### 7. Verification

| Check | Command | Result |
|---|---|---|
| Baseline before the review | `vitest --run lib/whatsapp` | 16 files / 222 tests passed |
| | `vitest --run --config vitest.whatsapp.config.mjs` | 7 files / 133 tests passed |
| Red, tests added (only the naming / import / server-split refactor applied) | same | DB-backed 57 failed / 220 passed of 277; DB-free 17 failed / 138 of 155 |
| Red, structure in place, behaviour unfixed | same | DB-backed 40 failed / 237 of 277; DB-free 16 failed / 139 of 155 — every failure a behaviour gap |
| Final, DB-backed | `vitest --run lib/whatsapp poke/temporal/activities.test.ts lib/actions/mcp_internal_actions lib/resources/membership_resource.test.ts lib/project_task/merge_into_project.test.ts` | **29 files / 453 tests passed** |
| Final, DB-free | `vitest --run --config vitest.whatsapp.config.mjs` | **8 files / 155 tests passed** |
| front-api routes | `vitest --run whatsapp project_tasks` (from `front-api/`) | **6 files / 39 tests passed** |
| Typecheck | `tsgo --noEmit -p tsconfig.json` in front, front-api, front-spa | **0 errors × 3** |
| Lint | `biome check --error-on-warnings` over the 32 changed TS/TSX files | clean |
| Hard-delete test bites | the two `destroy` calls removed from `deleteWorkspaceActivity`, poke suite re-run, file restored | fails with `violates RESTRICT setting of foreign key constraint "whatsapp_send_ledgers_workspaceId_fkey"` |
| Pre-commit | lefthook (ggshield, check-main-branch, biome, front-typecheck) | passed |

Two of the new tests were wrong on first write and were corrected, not the code: one pinned the wrong expectation for an unassigned task's creator (a model validation rule), and two depended on the wall clock being daytime IST (they began failing once the box passed 21:00 IST) — daytime is now pinned in the queue suite and the late-tick assertion covers only reminder rows.

Environment notes: the test database is the local Postgres 18 cluster on port 5433 (it was down and was started for this review); this worktree had no `front-api/node_modules`, so the front-api route suites could not load `@hono/mcp` until it was symlinked to the main checkout's (lockfile and `package.json` identical), as root and `front` already were.
