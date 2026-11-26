# WA-6 — Two-way agent chat on WhatsApp (Phase 2)

| | |
|---|---|
| **Task** | "Phase 2 = two-way (chat with Uday agents on WhatsApp + notifications when tagged in tasks)" — ticket #462, spec #456, decisions #427/#429 |
| **Date** | 2026-11-24 |
| **Branch** | `ws-4/whatsapp-wa6` (worktree `/home/dust/dust-wa6`) |
| **Range** | `ab1857450d` (origin/main, the #472 merge) `..` `a5979e08e5` — two commits: `6f2df7fa2f` (foundations) and `a5979e08e5` (runtime + review fixes) |
| **Files** | 67 — 49 non-test (+4 703 / −46), 18 test (+4 449 / −14) |
| **Size** | +9 152 / −60 |
| **Status** | Implementation complete and verified locally. **Not yet reviewed by a second pass, not merged, not deployed, never run live.** |

This report covers the whole ticket in one document, including work done in an earlier session that was lost mid-task; the ranges of the two sessions are called out where it matters (see "Verification" for what is and is not evidenced).

## What was asked / what was done

**Asked.** A teammate messages the workspace's WhatsApp number; the workspace's designated **WhatsApp Agent** answers, in the same conversation across messages, inside Meta's rules (templates for business-initiated traffic, free-form only inside 24 hours of the teammate's last message). Voice notes, photos and documents must arrive as conversation content. Outside the window a **Re-opener** template goes out instead, capped. Unknown numbers are never answered.

**Done.** One Temporal workflow per inbound message: it reads the teammate's message into a cached conversation, starts the agent, waits, and delivers the answer as WhatsApp text. Around it: the thread store that caches sender → conversation, the 24-hour window and Re-opener rules as pure predicates, the admin's choice of WhatsApp Agent, inbound media storage, and a fire-once send ledger key for every delivered message.

**How it is split.** Everything the teammate can see is decided in `lib/whatsapp/*` (unit- and DB-tested); the Temporal files only sequence those functions. Nothing runs the agent on the webhook path — the ingest route keeps answering fast (the WA-2 review's lock).

**What the second session changed.** The first session committed the foundations and left the runtime uncommitted. The second session finished it and, on reviewing the whole diff, fixed six real problems (the typing indicator could fail a turn; an untranscribed voice note was forwarded unchecked; agent mentions reached WhatsApp as raw syntax; a retried delivery could send twice; a first-message race left an empty conversation; comments overstated the duplicate and retry guarantees). Each fix is marked **[review fix]** below.

## Architecture impact

### Where it sits

```mermaid
flowchart LR
  Phone[Teammate's WhatsApp]
  Meta[Meta Cloud API]
  Conn[connectors<br/>whatsapp_bot webhook + durable sink]
  Route[front-api<br/>POST /api/whatsapp/events]
  Proc[event_processor.ts]
  Router[inbound_router.ts]
  Temporal[(Temporal<br/>whatsapp-queue-v1)]
  WF[chat_workflows.ts<br/>whatsappAgentChatTurnWorkflow]
  Acts[chat_activities.ts]
  Turn[chat_turn.ts]
  Agent[agent loop workflow]
  Store[(whatsapp_chat_threads<br/>whatsapp_send_ledgers)]

  Phone -->|message| Meta
  Meta -->|webhook| Conn
  Conn -->|normalized event, at-least-once| Route
  Route --> Proc
  Proc -->|typed STOP| Store
  Proc -->|every other inbound| Router
  Router -->|upsert thread| Store
  Router -->|start, id = wamid| Temporal
  Temporal --> WF
  WF --> Acts
  Acts --> Turn
  Turn -->|post user message| Agent
  Turn -->|read receipt, replies| Meta
  Meta --> Phone
  Turn -->|ledger row per accepted send| Store
```

### One inbound message, end to end

```mermaid
sequenceDiagram
  autonumber
  participant M as Meta
  participant C as connectors forwarder
  participant R as ingest route (front-api)
  participant P as event_processor
  participant I as inbound_router
  participant W as chat-turn workflow
  participant A as agent loop
  participant G as WhatsApp Graph API
  M->>C: messages webhook
  C->>R: POST /api/whatsapp/events (batch)
  R->>P: applyWhatsAppNormalizedEvent
  P->>P: typed STOP? revoke consent, stop here
  P->>I: classify + routeInboundWhatsAppMessage
  I->>I: binding, targeting rule, membership, flag
  I->>I: resolve WhatsApp Agent, upsert thread
  I-->>P: routed / silent(reason) / launch_failed
  P-->>R: outcome
  R-->>C: 200 (503 if a turn could not start)
  R->>W: start (workflow id = wamid, duplicate rejected)
  W->>G: mark read + typing indicator (best effort, in the background)
  W->>W: media? fetch + store inside the 5-minute URL lifetime
  W->>W: wait for the sender's previous turn
  W->>A: post the inbound, mention the agent
  A-->>W: terminal status (polled)
  W->>G: deliver answer / system reply / Re-opener
```

### The turn's decision order (`decideTurn`)

```mermaid
flowchart TD
  S[Inbound] --> T{typing indicator<br/>runs beside the turn}
  S --> M{media?}
  M -->|yes| MS[store WhatsApp inbound media]
  MS -->|failed| R1[system reply: couldn't open the attachment]
  MS -->|untranscribed voice note| R2[system reply: couldn't transcribe, please type]
  MS -->|unsupported type| R3[system reply naming the type]
  MS -->|stored, transcript is a STOP| RV[revoke consent, no reply]
  MS -->|stored| AG
  M -->|no| AG{agent and thread resolved?}
  AG -->|no| R4[system reply: no agent set up]
  AG -->|yes| UT{type chat cannot read?}
  UT -->|yes| R5[system reply naming the type]
  UT -->|no| IDLE{sender idle?}
  IDLE -->|gone| NONE[no reply]
  IDLE -->|busy| R6[system reply: previous request in progress]
  IDLE -->|idle| POST[post inbound, start agent]
  POST -->|window closed| RE[Re-opener template]
  POST -->|agent unavailable| R4
  POST -->|busy| R6
  POST -->|failed| R7[system reply: could not start the agent]
  POST -->|posted| WAIT[poll the agent message]
  WAIT -->|timed out| R8[system reply: still working]
  WAIT -->|finished with text| DEL[agent reply, chunked]
  WAIT -->|finished, no text| R9[system reply per terminal status]
```

### What callers and consumers shift

| Surface | Change | Who is affected |
|---|---|---|
| Connectors → front ingest | button taps now carry the tapped label as `text` | any consumer of `WhatsAppInboundMessageEventType` (only the event processor) |
| `POST /api/whatsapp/events` | new `503` when a chat turn cannot start; `enqueued`/`silent` outcomes counted | the connectors forwarder (reads 5xx as "retry") |
| `POST /api/w/:wId/whatsapp/connection/agent` | new admin route | the settings UI only |
| `UserMessageOrigin` | new value `"whatsapp"` | every `switch` over the origin: analytics labels, usage classification, unread notifications, observability constants, the JS SDK's list — all updated here, all exhaustive (`assertNever` would not compile otherwise) |
| Database | new table `whatsapp_chat_threads`; nullable column `whatsapp_connections.whatsappAgentConfigurationId` | deploy order (below); conversation deletion; workspace hard-delete |
| Temporal | two workflows and eight activities on the existing `whatsapp-queue-v1` | the `whatsapp` worker (rides front-workers) must know them before front-api starts launching |
| Send ledger | new kinds `chat_reply`, `chat_reopener`; chat sends carry a dedupe key | the monthly-cap counter (chat replies count against it), the admin ledger view |
| Template catalog | new `chat_reopener` (en + hi) | **existing connections lack it** until their catalog is re-provisioned |

### Deploy order

1. Pre-deploy migrations run with the front-migrate leg (both additive; the new table is empty when its concurrent indexes are built).
2. **Roll `front-workers` first**, then `front-api`: the event processor in front-api starts `whatsappAgentChatTurnWorkflow`; an older worker does not know that workflow type.
3. Roll `connectors` at any point (its change only adds text to button-tap events).
4. Operator: re-provision the catalog on the live number so `chat_reopener` exists; keep `whatsapp_integration` on for the pilot workspace.

## Walkthrough

Quoted hunks are condensed to their decisive lines (`…` marks code left out); every file of the range appears.

### Ingest: connectors and the ingest route

**`connectors/src/api/webhooks/whatsapp_bot/events.ts` — button taps carry their label** (3 hunks, +26 / −1)

```diff
   /** Text body, for `type: "text"` messages. */
+  /** … and, for `type: "interactive"` messages, the label of the quick-reply
+   *  button the sender tapped (ticket #462): a tap reads exactly as if the
+   *  sender had typed the label. */
   text?: string;
 …
+        ...(type === "interactive"
+          ? pickButtonReplyTitle(message.interactive)
+          : {}),
 …
+function pickButtonReplyTitle(
+  interactive: unknown
+): Pick<WhatsAppInboundMessageEvent, "text"> {
+  if (
+    !isRecord(interactive) ||
+    interactive.type !== "button_reply" ||
+    !isRecord(interactive.button_reply)
+  ) {
+    return {};
+  }
+  const title = asString(interactive.button_reply.title);
+  return title !== undefined ? { text: title } : {};
+}
```

**Code:** when Meta's change value has `type: "interactive"`, the normalizer reads `interactive.button_reply.title` and puts it on the event's `text`. Any other interactive shape (a list reply, a missing title) contributes nothing.
**Logic:** the answer's quick-reply row ("Thanks", "Tell me more", "Next steps") is only useful if a tap comes back as something the agent can read. Without this hunk a tap was an `interactive` message with no text — classified as unreadable, answered with the "can't read `interactive` messages" notice. **[review fix]** — found by reading the classifier against the connectors normalizer; neither was wrong alone.
**Technical:** `button_reply.text` is deliberately not used: it is the text of the message the button was attached to (our answer), not what the teammate said. The event type's `text` comment now documents both sources. No schema change on the durable event table (`text` already exists).

**`connectors/src/api/webhooks/webhook_whatsapp_bot.test.ts`** (+57) — one case, red first: "surfaces a quick-reply button tap as the tapped label's text (ticket #462)", asserting the title lands on `text` and `button_reply.text` does not.

**`front-api/routes/whatsapp/events/index.ts` — the ingest route counts outcomes and asks for a retry** (+49 / −8)

```diff
   for (const event of events) {
     const outcome = await applyWhatsAppNormalizedEvent({ event });
-    if (outcome.outcome === "applied") {
-      applied++;
-    } else {
-      ignored++;
-      logger.info(
-        { eventId: event.eventId, outcome: outcome.outcome },
-        "WhatsApp event not applied"
-      );
+    switch (outcome.outcome) {
+      case "applied":
+      case "enqueued":
+        // A routed chat turn is handled: the workflow does the rest.
+        applied++;
+        break;
+      case "launch_failed":
+        // Counted, not thrown: the rest of the batch is still applied (every
+        // application is idempotent) before the 5xx below asks for a retry.
+        chatTurnNotStarted++;
+        ignored++;
+        logger.error(/* … */, "WhatsApp chat turn could not be started — the batch will be redelivered");
+        break;
+      case "silent":
+        ignored++;
+        logger.info({ eventId: event.eventId, reason: outcome.reason }, "WhatsApp inbound not answered (silent)");
+        break;
+      case "no_connection":
+      case "no_binding":
+      case "unhandled":
+        ignored++;
+        logger.info(/* … */, "WhatsApp event not applied");
+        break;
+      default:
+        assertNever(outcome);
+    }
   }
+  if (chatTurnNotStarted > 0) {
+    return apiError(ctx, {
+      status_code: 503,
+      api_error: {
+        type: "service_unavailable",
+        message: `${chatTurnNotStarted} WhatsApp chat turn(s) could not be started; retry.`,
+      },
+    });
+  }
```

**Code:** the route switches on the processor's outcome instead of a two-way if. `enqueued` counts as applied; `launch_failed` is counted and answered, after the whole batch is processed, with a 503.
**Logic:** a turn that never started is a teammate left unanswered, and the only party who can retry is the forwarder. The forwarder's contract (WA-2) is "5xx = infrastructure, keep the rows pending; 4xx = bad data, drop" — so the refusal must be 5xx and must come after the other events of the batch were applied, or a retry would re-apply them for nothing (harmless, but noisy). Every application being idempotent is what makes "finish the batch, then fail" safe.
**Technical:** a 503 here redelivers the **whole batch**, including events already enqueued; their re-run finds the turn already open and starts nothing (see the Temporal client hunk for exactly what that guarantees). The `applied` field of the response body now includes enqueued turns — the type is unchanged, the number means "handled".

### Ingest: the processor and the router

**`front/lib/whatsapp/event_processor.ts` — every non-STOP inbound is routed** (+156 / −20)

```diff
 export type WhatsAppEventOutcome =
   | { outcome: "applied" }
+  /** An inbound was routed to a chat turn that is now running. */
+  | { outcome: "enqueued" }
+  /** The chat turn could not be started (Temporal unreachable). … */
+  | { outcome: "launch_failed" }
+  /** An inbound from a sender two-way chat must not answer; nothing was sent. */
+  | { outcome: "silent"; reason: WhatsAppInboundSilentReason }
   | { outcome: "no_connection" }
 …
+export interface WhatsAppEventProcessorDependencies {
+  now?: () => Date;
+  launchChatTurn?: WhatsAppChatTurnLauncher;
+  launchReopener?: WhatsAppReopenerLauncher;
+  isAgentUsable?: WhatsAppAgentUsabilityLookup;
+}
 …
+    if (event.errorCode === WINDOW_EXPIRED_ERROR_CODE) {
+      await triggerReopenerForExpiredChatReply({ event, workspaceRef, launchReopener: /* … */ });
+    }
 …
+  if (event.type === "text" && isString(event.text)) {
+    if (isStopWhatsAppText(event.text)) {
+      const applied = await applyWhatsAppStop({ workspace: workspaceRef, waId: event.waId, source: "stop_inbound", waBsuid: event.fromUserId });
+      return applied ? { outcome: "applied" } : { outcome: "no_binding" };
+    }
+  }
+  const inbound = classifyInboundWhatsAppMessage(event);
+  if (inbound === null) {
+    return { outcome: "unhandled", detail: `message:${event.type}:no-content` };
+  }
+  const routed = await routeInboundWhatsAppMessage({ inbound, workspaceRef, dependencies: { /* … */ } });
+  switch (routed.outcome) {
+    case "routed": return { outcome: "enqueued" };
+    case "launch_failed": return { outcome: "launch_failed" };
+    case "silent": return { outcome: "silent", reason: routed.reason };
+    default: return assertNever(routed);
+  }
```

plus `triggerReopenerForExpiredChatReply` (+30): `WhatsAppSendLedgerResource.fetchByWamid(event.wamid)` → only a `chat_reply` row with a binding → the sender's thread → `launchReopener({ workspaceId, userId, threadModelId, eventId: event.eventId })`.

**Code:** the message path used to handle exactly one thing — a typed STOP — and answer everything else `unhandled`. Now STOP still comes first; anything else is classified and handed to the router. The status path gains one branch: a `failed` receipt carrying 131047 on a chat reply starts the Re-opener workflow. A `dependencies` object exposes the clock, both Temporal launchers and the agent lookup as seams.
**Logic:** the consent boundary keeps its place ahead of everything — a STOP is never answered, by an agent or by a system message. The 131047 branch exists because Meta accepts an out-of-window free-form send and reports the expiry later (probe finding F1): without it, the HTTP-layer check in `deliverWhatsAppAgentReply` would be the only trigger and most expiries would go unnoticed. Only `chat_reply` rows qualify because every Phase-1 send is a template, which Meta delivers at any time.
**Technical:** `launchReopener` is awaited; if Temporal is unreachable it throws out of the processor, the route answers 5xx and the forwarder redelivers — the receipt correlation that ran just before is idempotent, so the retry is safe. The header comment's claim about redelivery was narrowed **[review fix]** to what the mechanism guarantees: the wamid key protects a *running* turn; a finished one is protected by WA-2's event dedupe, and its reply by the ledger key.

**`front/lib/whatsapp/chat_inbound.ts` — what two-way chat understands of a message** (new, 143)

```diff
+export interface WhatsAppChatInbound {
+  wamid: string;
+  waId: string;
+  waBsuid: string | null;
+  inboundAtISO: string | null;
+  kind: "text" | "media" | "unsupported";
+  text: string | null;
+  media: { id: string; mimeType: string | null; sha256: string | null } | null;
+  mediaKind: WhatsAppChatMediaKind | null;
+  unsupportedType: string | null;
+}
+const MEDIA_KIND_BY_TYPE: ReadonlyMap<string, WhatsAppChatMediaKind> = new Map([
+  ["audio", "voice_note"], ["image", "image"], ["document", "document"],
+]);
+export function classifyInboundWhatsAppMessage(event): WhatsAppChatInbound | null {
+  const text = isString(event.text) ? event.text : null;
+  if (event.type === "text" || event.type === "interactive") {
+    return text === null ? null : { …, kind: "text", text, … };
+  }
+  const mediaKind = MEDIA_KIND_BY_TYPE.get(event.type);
+  if (mediaKind !== undefined && event.media !== undefined) {
+    return { …, kind: "media", text: isString(event.media.caption) ? event.media.caption : null, media: { … }, mediaKind, unsupportedType: null };
+  }
+  return {
+    …, kind: "unsupported", text, media: null, mediaKind: null,
+    // A supported media type WITHOUT its media reference (a malformed
+    // event) names no unsupported type: the type itself is supported, and
+    // only the attachment could not be opened.
+    unsupportedType: mediaKind === undefined ? event.type : null,
+  };
+}
```

**Code:** a pure classifier from the normalized event to the payload the workflow receives. Text and button taps are `text`; audio, image and document with a media reference are `media`; everything else is `unsupported`, carrying the Meta type when the type is the problem. Only a text message with no text returns `null`.
**Logic:** the rule the whole ticket leans on is "a bound teammate is never met with silence inside the window". So an unreadable message must still produce a turn — one that answers honestly — rather than be dropped. `unsupportedType` distinguishes "we can't read this kind of message" (name the type) from "the attachment couldn't be opened" (supported type, no reference). **[review fix]** an earlier draft of this file classified the second case as `null` (silence); corrected to stay actionable.
**Technical:** the payload is what crosses the Temporal boundary, so it is plain data and the one time value (`inboundAtISO`) comes from Meta's own timestamp — a delayed event cannot lie about when the message arrived, which the 24-hour window depends on. The module imports nothing but two type utilities, so it is safe inside the workflow bundle.

**`front/lib/whatsapp/chat_window.ts` — the time rules** (new, 140)

```diff
+export const WHATSAPP_FREE_FORM_WINDOW_MS = 24 * HOUR_MS;
+export const WHATSAPP_TYPING_INDICATOR_REISSUE_MS = 25 * 1000;
+export const WHATSAPP_REOPENER_MAX_ATTEMPTS = 2;
+export const WHATSAPP_REOPENER_MIN_INTERVAL_MS = 24 * HOUR_MS;
+export const WHATSAPP_CONVERSATION_IDLE_MS = 7 * 24 * HOUR_MS;
+export const WHATSAPP_TURN_MAX_WAIT_MS = 10 * MINUTE_MS;
+export const WHATSAPP_TURN_POLL_INTERVAL_MS = 2 * 1000;
+export const WHATSAPP_BUSY_MAX_WAIT_MS = 5 * MINUTE_MS;
+export const WHATSAPP_BUSY_POLL_INTERVAL_MS = 3 * 1000;
+export function isWhatsAppWindowOpen({ lastInboundAtMs, nowMs }): boolean {
+  if (lastInboundAtMs === null) { return false; }
+  return nowMs - lastInboundAtMs < WHATSAPP_FREE_FORM_WINDOW_MS;
+}
+export function decideWhatsAppReopener({ reopenerCount, lastReopenerAtMs, nowMs }): WhatsAppReopenerDecision {
+  if (reopenerCount >= WHATSAPP_REOPENER_MAX_ATTEMPTS) { return { send: false, reason: "max_attempts" }; }
+  if (lastReopenerAtMs !== null && nowMs - lastReopenerAtMs < WHATSAPP_REOPENER_MIN_INTERVAL_MS) { return { send: false, reason: "too_soon" }; }
+  return { send: true };
+}
+export function shouldStartNewWhatsAppConversation({ thread, inboundAtMs, resolvedAgentConfigurationId }): boolean {
+  if (thread === null) { return true; }
+  if (!thread.conversationExists) { return true; }
+  if (thread.agentConfigurationId !== resolvedAgentConfigurationId) { return true; }
+  return inboundAtMs - thread.lastInboundAtMs > WHATSAPP_CONVERSATION_IDLE_MS;
+}
```

**Code:** three predicates and the constants they use. The window is strictly under 24 hours from the last inbound. A Re-opener may go out while fewer than 2 were claimed since the last inbound and the last one is at least 24 hours old. A new conversation starts when there is no thread, the cached conversation is gone, the agent changed, or the sender was idle for more than 7 days.
**Logic:** every "when" in the ticket lives here once, as a function of instants passed in. `decideWhatsAppReopener` is the readable twin of the SQL predicate in `claimReopener` (below): the same thresholds, the same order of checks, so the reason reported for a refused claim is the reason the claim failed. The idle horizon is the one rule the Slack thread cache does not have; it stops one conversation growing forever while keeping a Re-opener round trip (24 h of silence, then a reply) in context.
**Technical:** no clock and no database — the 23 tests of `chat_window.test.ts` pin every boundary (one second before the mark, exactly at it, a timestamp slightly ahead of "now" for clock skew). A last inbound *ahead* of now reads as open: refusing to answer because Meta's clock runs a little fast would be the worse failure.

**`front/lib/whatsapp/agent_resolution.ts` — which agent answers** (new, 123)

```diff
+export async function isUsableWhatsAppAgent(auth, agentConfigurationId): Promise<boolean> {
+  const agent = await getAgentConfiguration(auth, { agentId: agentConfigurationId, variant: "extra_light" });
+  return (agent !== null && agent.status === "active" && !isRetiredGlobalAgent(agent.sId));
+}
+export async function resolveWhatsAppAgent(auth, { isAgentUsable = isUsableWhatsAppAgent } = {}): Promise<WhatsAppAgentResolution> {
+  const connection = await WhatsAppConnectionResource.fetchForWorkspace(auth);
+  const designatedId = connection?.whatsappAgentConfigurationId ?? null;
+  const featureFlags = await getFeatureFlags(auth);
+  const workspaceDefaultId = resolveDefaultAgentId({ owner: auth.getNonNullableWorkspace(), podDefaultAgentId: null, hasWorkspaceDefaultAgentFeature: featureFlags.includes("workspace_default_agent"), hasPodDefaultAgentFeature: false });
+  const candidates = [ /* designated, then workspace default, then the global default — no duplicates */ ];
+  for (const candidate of candidates) {
+    if (await isAgentUsable(auth, candidate.agentConfigurationId)) {
+      return { kind: "agent", agentConfigurationId: candidate.agentConfigurationId, source: candidate.source };
+    }
+  }
+  return { kind: "none" };
+}
```

**Code:** candidates are collected in a fixed order — the admin's designation, the workspace default agent, the global default — and the first one that is active and not retired wins.
**Logic:** the order is the Slack bot's. An archived designation, or one in a space the *sender* cannot read, falls through to the next tier instead of failing that teammate's message; `none` means the turn owes an honest reply. The lookup is made with the sender's own `Authenticator`, and `getAgentConfiguration` applies the space permission filter unless told not to — that is what makes "an agent in a space the sender cannot access" true rather than a comment (verified against `filterAgentsByRequestedSpaces`).
**Technical:** at most three lookups over a list that does not grow with data. It runs on the ingest path (the router needs the agent to pick the conversation), which is why the candidate list is fixed.

**`front/lib/whatsapp/inbound_router.ts` — from a classified message to a started turn** (new, 304)

```diff
+export type WhatsAppInboundSilentReason = WhatsAppSkipReason | "no_user";
+export type WhatsAppInboundRouteOutcome =
+  | { outcome: "silent"; reason: WhatsAppInboundSilentReason }
+  | { outcome: "routed"; args: WhatsAppChatTurnArgs }
+  | { outcome: "launch_failed"; args: WhatsAppChatTurnArgs };
+export interface WhatsAppChatTurnArgs {
+  workspaceId: string; userId: string;
+  threadModelId: number | null; agentConfigurationId: string | null;
+  inbound: WhatsAppChatInbound;
+}
+export async function routeInboundWhatsAppMessage({ inbound, workspaceRef, dependencies }): Promise<WhatsAppInboundRouteOutcome> {
+  // 1. An unknown number is never answered.
+  const binding = await WhatsAppPhoneBindingResource.fetchByPhoneForWorkspaceModelId(workspaceRef.id, toWaIdForm(inbound.waId));
+  if (binding === null) { return silent("no_binding"); }
+  // 2. THE targeting rule.
+  const targeting = await resolveSendableBindingForUser(workspaceRef.id, binding.userId);
+  if (targeting.isErr()) { return silent(targeting.error.skipReason); }
+  const [user] = await UserResource.fetchByModelIds([binding.userId]);
+  if (!user) { return silent("no_user"); }
+  const auth = await Authenticator.fromUserIdAndWorkspaceId(user.sId, workspaceRef.sId);
+  if (!auth.workspace() || !auth.user() || !auth.isUser()) { return silent("no_membership"); }
+  // 3. The workspace flag.
+  if (!(await hasFeatureFlag(auth, WHATSAPP_INTEGRATION_FLAG))) { return silent("feature_disabled"); }
+  const inboundAt = inbound.inboundAtISO === null ? (dependencies.now ?? (() => new Date()))() : new Date(inbound.inboundAtISO);
+  const resolution = await resolveWhatsAppAgent(auth, { isAgentUsable: dependencies.isAgentUsable });
+  const agentConfigurationId = resolution.kind === "agent" ? resolution.agentConfigurationId : null;
+  let threadModelId: number | null = null;
+  if (agentConfigurationId !== null) {
+    threadModelId = await upsertSenderThread({ auth, bindingModelId: binding.id, bindingUserId: binding.userId, agentConfigurationId, inbound, inboundAt });
+  }
+  const args: WhatsAppChatTurnArgs = { workspaceId: workspaceRef.sId, userId: user.sId, threadModelId, agentConfigurationId, inbound: { ...inbound, inboundAtISO: inboundAt.toISOString() } };
+  if (!(await dependencies.launchChatTurn(args))) {
+    logger.error({ workspaceId: workspaceRef.sId, wamid: inbound.wamid }, "WhatsApp chat turn could not be started — asking the forwarder to retry");
+    return { outcome: "launch_failed", args };
+  }
+  return { outcome: "routed", args };
+}
```

and `upsertSenderThread` + `removeUnreferencedConversation`:

```diff
+  const existing = await WhatsAppChatThreadResource.fetchByBindingModelId(auth, bindingModelId);
+  let threadState: WhatsAppConversationThreadState | null = null;
+  if (existing) {
+    const [conversation] = await ConversationResource.fetchByModelIds(auth, [existing.conversationId]);
+    threadState = {
+      // A conversation the teammate deleted in the app no longer exists for
+      // chat purposes, even though its row survives until it is destroyed.
+      conversationExists: conversation !== undefined && conversation.visibility !== "deleted",
+      agentConfigurationId: existing.agentConfigurationId,
+      lastInboundAtMs: existing.lastInboundAt.getTime(),
+    };
+  }
+  const startNew = shouldStartNewWhatsAppConversation({ thread: threadState, inboundAtMs: inboundAt.getTime(), resolvedAgentConfigurationId: agentConfigurationId });
+  let thread = existing ?? null;
+  if (startNew) {
+    const conversation = await createConversation(auth, { title: null, visibility: "unlisted", spaceId: null });
+    if (thread) {
+      await thread.startConversation({ conversationModelId: conversation.id, agentConfigurationId });
+    } else {
+      const created = await WhatsAppChatThreadResource.makeNew(auth, { bindingModelId, userModelId: bindingUserId, conversationModelId: conversation.id, agentConfigurationId, lastInboundAt: inboundAt, lastInboundWamid: inbound.wamid });
+      const threadCreated = created.isOk() && created.value.conversationId === conversation.id;
+      if (!threadCreated) {
+        await removeUnreferencedConversation(auth, conversation);
+      }
+      if (created.isErr()) { throw created.error; }
+      thread = created.value;
+    }
+  }
+  if (thread === null) { throw new Error("WhatsApp chat thread could not be resolved"); }
+  await thread.recordInbound({ lastInboundAt: inboundAt, lastInboundWamid: inbound.wamid });
+  return thread.id;
```

**Code:** five gates in order, each refusal returning `silent` with a reason and one log line; then the agent resolution, the thread upsert, and the Temporal launch. `upsertSenderThread` finds the sender's thread, decides whether to start a new conversation, creates it when needed, and moves the window anchor to this inbound.
**Logic:** the gates reuse the exact targeting rule every outbound send obeys (`resolveSendableBindingForUser`: consented, unmuted, not STOP-ed, not flagged not-on-WhatsApp, still a member) — chat cannot be a way around a refusal that notifications respect. The flag is third so a disabled workspace is `feature_disabled`, not a misleading targeting skip. No agent resolved still launches a turn, with `threadModelId: null`, so the teammate is told why rather than ignored. A conversation the teammate deleted in the app counts as gone even though its row survives until destroyed.
**Technical:** **[review fix]** the lost-race branch. Two quick first messages from one new sender can both reach the thread insert; the unique index lets one through, and `makeNew` then answers with the winner's thread, which this inbound correctly continues — but the conversation created just above by the loser was referenced by no thread and stayed behind as an empty, untitled conversation. It is now removed through `destroyConversation` (the same call the run-agent tool uses to clean up a throwaway conversation), best-effort and never thrown past the router: a leftover conversation is a blemish, a failed inbound is a lost message. On the ingest path this is cheap indexed reads and two writes; the agent never runs here.

**`front/lib/resources/whatsapp_chat_thread_resource.ts` — the conversation cache** (new, 282)

```diff
+  static async makeNew(auth, { bindingModelId, userModelId, conversationModelId, agentConfigurationId, lastInboundAt, lastInboundWamid }): Promise<Result<WhatsAppChatThreadResource, Error>> {
+    const where = { workspaceId: auth.getNonNullableWorkspace().id, bindingId: bindingModelId };
+    try {
+      const row = await WhatsAppChatThreadModel.create({ ...where, bindingId: bindingModelId, userId: userModelId, conversationModelId, agentConfigurationId, lastInboundAt, lastInboundWamid, reopenerCount: 0, lastReopenerAt: null });
+      return new Ok(new this(this.model, row.get()));
+    } catch (err) {
+      const read = await WhatsAppChatThreadModel.findOne({ where });
+      if (read) { return new Ok(new this(this.model, read.get())); }
+      return new Err(normalizeError(err));
+    }
+  }
 …
+  async recordInbound({ lastInboundAt, lastInboundWamid }): Promise<void> {
+    const isNewer = lastInboundAt.getTime() > this.lastInboundAt.getTime();
+    if (!isNewer && lastInboundAt.getTime() < this.lastInboundAt.getTime()) { return; }
+    await this.update(isNewer ? { lastInboundAt, lastInboundWamid, reopenerCount: 0, lastReopenerAt: null } : { lastInboundAt, lastInboundWamid });
+  }
 …
+  static async deleteForConversation(auth, conversation: { id: number }): Promise<void> {
+    await WhatsAppChatThreadModel.destroy({ where: { workspaceId: auth.getNonNullableWorkspace().id, conversationId: conversation.id } });
+  }
 …
+  static async claimReopener(auth, { threadModelId, now }): Promise<boolean> {
+    const [affectedCount] = await WhatsAppChatThreadModel.update(
+      { reopenerCount: reopenerCountIncrement(), lastReopenerAt: now },
+      { where: { id: threadModelId, workspaceId: auth.getNonNullableWorkspace().id, reopenerCount: { [Op.lt]: WHATSAPP_REOPENER_MAX_ATTEMPTS },
+          [Op.or]: [{ lastReopenerAt: { [Op.is]: null } }, { lastReopenerAt: { [Op.lte]: new Date(now.getTime() - WHATSAPP_REOPENER_MIN_INTERVAL_MS) } }] } }
+    );
+    return affectedCount === 1;
+  }
```

**Code:** one row per binding. `makeNew` turns a lost insert race into the existing row. `recordInbound` moves the anchor only for a message that is not older than the anchor, and resets the Re-opener streak only for a strictly newer one. `claimReopener` is a single conditional `UPDATE` that consumes an attempt only if both caps allow it.
**Logic:** the thread is pure cache — no soft delete, the next message starts a new one. Claim-before-send is what keeps the caps true when two triggers fire for one reply (the HTTP-layer `window_expired` and the async 131047 status): whichever claims first sends, the other is skipped. A claimed attempt whose send then fails is not refunded, so "at most one per 24 hours" holds unconditionally at the cost of a rarely burned attempt.
**Technical:** `reopenerCount + 1` is written as a SQL literal because the column is camelCase (unquoted, Postgres would fold it to lowercase and find no column). `fetchByBindingModelIdForWorkspaceModelId` exists because the webhook status path has no `Authenticator`; it is scoped by a numeric workspace id like the ledger's reads. The recovery branch of `makeNew` had no test from the first session; one was added this session (a refused insert injected on the resource's model handle — a real unique violation would abort the test transaction before the recovery's read).

**`front/lib/resources/storage/models/whatsapp_chat_thread.ts`** (new, 135), **`front/migrations/pre-deploy/20261123180000_create_whatsapp_chat_threads.sql`** (new, 62), **`front/lib/resources/string_ids.ts`** (+3, prefix `whct`), **`front/admin/db.ts`** (+3)

```diff
 CREATE TABLE "public"."whatsapp_chat_threads"
 (
+  "workspaceId"        BIGINT NOT NULL REFERENCES "public"."workspaces" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
+  "bindingId"          BIGINT NOT NULL REFERENCES "public"."whatsapp_phone_bindings" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
+  "userId"             BIGINT NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
+  "conversationId"     BIGINT NOT NULL REFERENCES "public"."conversations" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
+  "agentConfigurationId" CHARACTER VARYING(255) NOT NULL,
+  "lastInboundAt"      TIMESTAMP WITH TIME ZONE NOT NULL,
+  "lastInboundWamid"   CHARACTER VARYING(128)   NOT NULL,
+  "reopenerCount"      INTEGER                  NOT NULL DEFAULT 0,
+  "lastReopenerAt"     TIMESTAMP WITH TIME ZONE,
+  "id"                 BIGSERIAL,
+  PRIMARY KEY ("id")
+);
+CREATE UNIQUE INDEX CONCURRENTLY "whatsapp_chat_threads_workspace_binding_idx" ON "public"."whatsapp_chat_threads" ("workspaceId", "bindingId");
+CREATE INDEX CONCURRENTLY "whatsapp_chat_threads_conversation_idx" ON "public"."whatsapp_chat_threads" ("conversationId");
+CREATE INDEX CONCURRENTLY "whatsapp_chat_threads_user_idx" ON "public"."whatsapp_chat_threads" ("userId");
```

**Code:** the table, its three foreign keys (all `RESTRICT`, each with an index), and the unique key one-thread-per-binding. The model declares matching indexes; `loadAllModels` registers it last, after the models it references.
**Logic:** three `RESTRICT` foreign keys mean three delete paths must cope. Conversations: `destroyConversation` now calls `deleteForConversation` first. Bindings and connections are soft-deleted, so they never block. Users are never hard-deleted in this product (no `UserModel.destroy` anywhere), so that one can never block either.
**Technical:** the workspace hard-delete removes conversations first (`deleteConversationsActivity` → `destroyConversation` for every conversation, deleted ones included), then bindings — the order the `poke` comment records. The conversation index is required: without it every conversation deletion would scan this table. The migration file was amended after the first commit (the `userId` column and its index were added); it has never run anywhere but local test databases.

### The WhatsApp Agent: the admin's choice

**`front/lib/resources/storage/models/whatsapp_connection.ts`** (+14 / −1) and **`front/migrations/pre-deploy/20261123180100_add_whatsapp_agent_to_connections.sql`** (new, 14)

```diff
+  declare whatsappAgentConfigurationId: CreationOptional<string | null>;
 …
+    whatsappAgentConfigurationId: { type: DataTypes.STRING(255), allowNull: true, defaultValue: null },
```
```diff
+ALTER TABLE "public"."whatsapp_connections"
+  ADD COLUMN "whatsappAgentConfigurationId" CHARACTER VARYING(255);
```

**Code:** one nullable column on the connection row holding the designated agent's sId.
**Logic:** an sId and not a foreign key, on purpose: it survives the agent's new versions, and a designation whose agent was since deleted must fall through at resolution time rather than block that delete.
**Technical:** additive, nullable, no default rewrite — a metadata-only change on a table with one live row per workspace.

**`front/lib/resources/whatsapp_connection_resource.ts`** (+40 / −4)

```diff
+      // A reconnect retires the live row: the WhatsApp Agent is the
+      // WORKSPACE's designation, not a property of one number, so it carries
+      // over to the new row.
+      const previous = await WhatsAppConnectionModel.findOne({ where: previousWhere, attributes: ["whatsappAgentConfigurationId"], transaction });
       await WhatsAppConnectionModel.update({ deletedAt: new Date() }, { where: previousWhere, transaction });
       const row = await WhatsAppConnectionModel.create({ …, whatsappAgentConfigurationId: previous?.whatsappAgentConfigurationId ?? null, deletedAt: null }, { transaction });
 …
+  async setWhatsAppAgent({ agentConfigurationId }: { agentConfigurationId: string | null }): Promise<Result<void, Error>> {
+    await WhatsAppConnectionModel.update({ whatsappAgentConfigurationId: agentConfigurationId }, { where: { workspaceId: this.workspaceId, id: this.id, deletedAt: null } });
+    return new Ok(undefined);
+  }
 …
+      whatsappAgent: null,   // in the bare serialization; getWhatsAppConnectionState fills it
```

**Code:** a reconnect reads the outgoing live row's designation inside its transaction and writes it onto the new row. `setWhatsAppAgent` updates the live row only.
**Logic:** the designation belongs to the workspace. An admin who reconnects the number (which the catalog re-provisioning requires) must not silently lose it.
**Technical:** the read and the two writes share one transaction, so a concurrent designation cannot be lost between them.

**`front/lib/whatsapp/connection_service.ts`** (+124 / −1)

```diff
+export async function setWhatsAppAgentDesignation(auth, { agentConfigurationId }: { agentConfigurationId: string | null }): Promise<Result<WhatsAppConnectionType, WhatsAppAgentDesignationError>> {
+  if (!auth.isAdmin()) { return new Err({ code: "not_admin", message: "Only workspace admins can choose the WhatsApp Agent." }); }
+  const connection = await WhatsAppConnectionResource.fetchForWorkspace(auth);
+  if (!connection) { return new Err({ code: "no_connection", message: "Connect the workspace's WhatsApp number first." }); }
+  if (agentConfigurationId !== null) {
+    const agent = await getAgentConfiguration(auth, { agentId: agentConfigurationId, variant: "extra_light" });
+    if (!agent) { return new Err({ code: "agent_not_found", message: "No such agent in this workspace." }); }
+    if (agent.status !== "active" || isRetiredGlobalAgent(agent.sId)) { return new Err({ code: "agent_not_active", message: "Choose an agent that is active; it must be able to answer." }); }
+  }
+  const updated = await connection.setWhatsAppAgent({ agentConfigurationId });
+  if (updated.isErr()) { logger.error(/* … */, "WhatsApp Agent designation failed"); return new Err({ code: "connection_update_failed", message: "Failed to save the WhatsApp Agent." }); }
+  // AUD4: after the mutation succeeded.
+  void emitAuditLogEvent({ auth, action: "whatsapp_connection.agent_designated", targets: [buildAuditLogTarget("workspace", auth.getNonNullableWorkspace())], metadata: { agent_id: agentConfigurationId ?? "none" } });
+  const state = await getWhatsAppConnectionState(auth);
+  …
+}
+async function designatedAgentSummary(auth, agentConfigurationId): Promise<WhatsAppDesignatedAgentType | null> { … agent ? { agentConfigurationId, agentName: agent.name } : null }
```

**Code:** the admin control's whole rule set in one function: admin only, a connection must exist, the agent must exist and be active, then the write, then the audit event, then the refreshed state is returned.
**Logic:** a designation can never point at an agent that would fail every turn. The audit event fires only after the mutation succeeded.
**Technical:** the lookup uses the *admin's* `Authenticator`, so an agent in a restricted space the admin cannot read is reported as not found. The audit action is declared in `workos_audit.ts` and has a JSON schema (`whatsapp_connection.agent_designated.json`, metadata `agent_id`).

**`front-api/routes/w/[wId]/whatsapp/connection/agent/index.ts`** (new, 55), **`front-api/routes/w/[wId]/index.ts`** (+4)

```diff
+const PostRequestBodySchema = z.object({ agentConfigurationId: z.string().min(1).nullable() });
+app.post("/", ensureIsAdmin(), validate("json", PostRequestBodySchema), async (ctx): HandlerResult<PostWhatsAppConnectionAgentResponseBody> => {
+    const result = await setWhatsAppAgentDesignation(auth, { agentConfigurationId });
+    if (result.isErr()) {
+      return apiError(ctx, { status_code: result.error.code === "not_admin" ? 403 : 400, api_error: { type: "invalid_request_error", message: result.error.message } });
+    }
+    return ctx.json({ connection: result.value });
+  }
```
```diff
+// The more specific mount first, above the connection surface it lives under.
+app.route("/whatsapp/connection/agent", whatsappConnectionAgent);
 app.route("/whatsapp/connection", whatsappConnection);
```

**Code:** `POST /api/w/:wId/whatsapp/connection/agent` with a nullable agent sId; admin-gated by middleware; every refusal but the role one is a 400 the admin can act on.
**Logic:** the handler repeats the admin check so it stays honest if ever reused without the middleware.
**Technical:** mounted before `/whatsapp/connection` — Hono matches in registration order and the more specific path must come first.

**`front/lib/swr/whatsapp.ts`** (+39) — `setWhatsAppConnectionAgent` posts to the route and returns the refreshed connection.

**`front/components/workspace/settings/WhatsAppAgentPicker.tsx`** (new, 107), **`WhatsAppConnectionCard.tsx`** (+23 / −2)

```diff
+  const { agentConfigurations, isAgentConfigurationsLoading } = useAgentConfigurations({ workspaceId, agentsGetView: "list", sort: "alphabetical", disabled: !isOpen });
 …
+  const designate = async (agentConfigurationId: string | null) => { … setWhatsAppConnectionAgent({ workspaceId, agentConfigurationId }) … onDesignated(res.value) … };
 …
+        <DropdownMenuItem label={WHATSAPP_AGENT_DEFAULT_OPTION_LABEL} onClick={() => void designate(null)} />
+        {agentConfigurations.filter((agent) => agent.status === "active").map((agent) => (<DropdownMenuItem key={agent.sId} label={agent.name} onClick={() => void designate(agent.sId)} />))}
```
```diff
+                WhatsApp Agent (answers teammates' chats):{" "}
+                {connection.whatsappAgent ? connection.whatsappAgent.agentName : "not set — the workspace default agent answers"}
+              <WhatsAppAgentPicker workspaceId={owner.sId} onDesignated={(body) => { void mutateWhatsAppConnection({ connection: body.connection }); }} />
```

**Code:** a dropdown on the connection card listing active agents plus "Use the default agent"; a successful change puts the returned connection straight into the card's cache.
**Logic:** the card says who answers right now, including the "not set" case, so an admin can see the fall-back without opening anything.
**Technical:** the agents list is fetched only while the dropdown is open. Archived agents are filtered out client-side; the server check is the one that counts.

### The turn: logic

**`front/lib/whatsapp/chat_turn.ts`** (new, 850) — the logic behind every activity. In execution order:

*(1) the send context* `loadChatSendContext` → `resolveSendableBindingForUser` (the targeting rule) → `resolveWhatsAppSendContext` with `capOptions: { kind: "chat_reply", bindingIdModelId, dedupeKey }`. One context per delivered message. **[review fix]** `dedupeKey` is bound into the gate, so the ledger row of an accepted send carries it.

*(2) read receipt + typing* `markWhatsAppInboundReadWithTyping` → `"marked" | "unavailable"`; an unusable state answers "unavailable" and the turn goes on.

*(3) is the sender busy* `readWhatsAppConversationTurnState` → `"idle" | "busy" | "gone"`, read from the product's own in-flight state (`getInFlightMessages`).

*(4) post the inbound* `postInboundToWhatsAppAgent`:

```diff
+  if (!isWhatsAppWindowOpen({ lastInboundAtMs: thread.lastInboundAt.getTime(), nowMs: now.getTime() })) { return { kind: "window_closed" }; }
+  const agent = await getAgentConfiguration(auth, { agentId: agentConfigurationId, variant: "extra_light" });
+  if (!agent || agent.status !== "active" || isRetiredGlobalAgent(agent.sId)) { return { kind: "agent_unavailable" }; }
+  for (const contentFragment of contentFragments) {
+    const fragment = await postNewContentFragment(auth, conversation.toJSON(), contentFragment, null);
+    if (fragment.isErr()) { return { kind: "failed", error: `content fragment: ${fragment.error.message}` }; }
+  }
+  const message = await postUserMessage(auth, {
+    conversationResource: conversation,
+    content: `${serializeMention({ name: agent.name, sId: agent.sId })} ${whatsappInboundMessageText(inbound)}`,
+    mentions: [{ configurationId: agent.sId }],
+    context: { timezone: WHATSAPP_WORKSPACE_TIMEZONE, username: user.username, fullName: user.fullName(), email: user.email, profilePictureUrl: null, origin: "whatsapp" },
+    skipToolsValidation: false,
+  });
+  const { agentMessages } = message.value;
+  if (agentMessages.length === 0) { return { kind: "busy" }; }   // posted as a pending (steering) message
+  return { kind: "posted", messageModelIds: agentMessages.map((agentMessage) => agentMessage.id) };
```

*(5) wait* `readWhatsAppTurnOutcome` — a cheap status read while running; once terminal, the answer is rendered with `renderConversationMessagesByModelIds`, the same renderer a page reload uses.

*(6) deliver* — see the three hunks below.

*(7) media* `prepareInboundWhatsAppMedia` — and *(8)* `revokeWhatsAppConsentForTranscribedStop` → `applyWhatsAppStop({ source: "transcribed_stop" })`.

```diff
+export function whatsappReplyChunkDedupeKey(inboundWamid: string, chunkIndex: number): string {
+  return `chat-reply-${inboundWamid}-${chunkIndex}`;
+}
+export function whatsappSystemReplyDedupeKey(inboundWamid: string): string {
+  return `chat-system-${inboundWamid}`;
+}
+export async function deliverWhatsAppAgentReply({ auth, threadModelId, inboundWamid, text, now, quickReplies = WHATSAPP_AGENT_QUICK_REPLIES, pauseBetweenChunksMs = 1_000 }) {
+  …
+  if (!isWhatsAppWindowOpen({ lastInboundAtMs: thread.lastInboundAt.getTime(), nowMs: now.getTime() })) {
+    return toReplyDelivery(await sendWhatsAppReopener({ auth, threadModelId, now }));
+  }
+  // An agent's mention of another agent is app syntax (`:mention[Name]{…}`);
+  // a teammate on WhatsApp should read the name, not the identifier.
+  const { chunks, truncated } = chunkWhatsAppText(toWhatsAppText(replaceMentionsWithAt(text)));
+  if (chunks.length === 0) { return { kind: "skipped", reason: "no_reply" }; }
+  const wamids: string[] = [];
+  for (const [index, body] of chunks.entries()) {
+    const dedupeKey = whatsappReplyChunkDedupeKey(inboundWamid, index);
+    const alreadySent = await WhatsAppSendLedgerResource.fetchForDedupeKey({ workspaceModelId: workspace.id, dedupeKey });
+    if (alreadySent) { wamids.push(alreadySent.wamid); continue; }
+    // One context per chunk: the key rides the gate, and the gate is built with the client.
+    const context = await loadChatSendContext({ auth, dedupeKey });
+    if (context.isErr()) { return { kind: "skipped", reason: context.error.skipReason }; }
+    const { client, binding } = context.value;
+    const isLast = index === chunks.length - 1;
+    let result = isLast && quickReplies ? await sendChunkWithQuickReplies(client, binding.phone, body, quickReplies) : await client.sendTextMessage({ to: binding.phone, body });
+    if (result.isErr() && isLast && quickReplies && isButtonRejection(result.error)) {
+      result = await client.sendTextMessage({ to: binding.phone, body });   // an answer is never lost to a button
+    }
+    if (result.isErr()) { return await sendFailureToDelivery(result.error, auth, threadModelId, now); }
+    wamids.push(result.value.wamid);
+    if (!isLast && pauseBetweenChunksMs > 0) { await new Promise((resolve) => setTimeout(resolve, pauseBetweenChunksMs)); }
+  }
+  return { kind: "delivered", wamids, truncated };
+}
```

```diff
+  const dedupeKey = whatsappSystemReplyDedupeKey(inboundWamid);
+  const alreadySent = await WhatsAppSendLedgerResource.fetchForDedupeKey({ workspaceModelId: workspace.id, dedupeKey });
+  if (alreadySent) { return { kind: "sent", wamid: alreadySent.wamid }; }
+  const context = await loadChatSendContext({ auth, dedupeKey });
```

```diff
+  | { kind: "untranscribed"; detail: string }      // on WhatsAppInboundMediaPreparation
 …
+      const stored = await storeInboundWhatsAppMedia({ auth, conversation, fetched, mediaKind: inbound.mediaKind });
+      if (stored.isErr()) {
+        // A voice note's storage runs its transcription: a failure there is
+        // the note not being transcribed, which is what the teammate is told.
+        return isVoiceNote ? { kind: "untranscribed", detail: `media store: ${stored.error.message}` } : { kind: "failed", error: `media store: ${stored.error.message}` };
+      }
+      if (isVoiceNote && stored.value.transcript === null) { return { kind: "untranscribed", detail: "no_transcript" }; }
+      return { kind: "stored", ...stored.value };
```

**Code:** the delivery takes the inbound's wamid as its key. Per chunk: look the key up on the ledger, skip it if a row exists, else build a send context carrying that key and send. The last chunk carries the quick-reply buttons; a button message Meta rejects is re-sent as plain text. Outside the window nothing free-form is attempted — the Re-opener goes instead. Before chunking, agent mentions are turned into `@Name`. A voice note is handed to the agent only with a transcript.
**Logic:** **[review fix — fire once].** Activities are at-least-once: Temporal retries one after a lost worker or a timeout, so a delivery re-run could repeat an answer the teammate already received. Keying every message by the inbound it answers and its rank makes a re-run skip what went out and send only the rest. **[review fix — mentions].** The agent's content is app markdown; `:mention[Pricing Analyst]{sId=…}` would reach the phone as raw syntax. `replaceMentionsWithAt` (already in the repo for notifications) turns it into `@Pricing Analyst`. **[review fix — voice notes].** Transcription is the upload pipeline's, and it is skipped by design for BYOK workspaces, for workspaces that turned it off, and on deployments without a managed transcription key. The first session's code forwarded such a note to the agent with a null transcript — audio the agent cannot read, and a spoken STOP nobody evaluated. It is now refused with an honest reply.
**Technical:** one context per chunk costs a feature-flag read, a connection read, a binding read, a token fetch and two gate constructions — bounded by the chunk cap of 4, and exactly the same work as before for the common one-chunk answer plus one indexed ledger lookup. `isButtonRejection` deliberately excludes `window_expired`, `rate_limited` and `network_error` from the plain-text retry: none of those is about the button. A refused voice note leaves its stored file behind as an unattached conversation file (conversation-file deletion on destroy is a pre-existing gap in the codebase).

**`front/lib/whatsapp/chat_text.ts`** (new, 251)

```diff
+export const WHATSAPP_TEXT_MAX_LENGTH = 4_096;
+export const WHATSAPP_AGENT_QUICK_REPLIES = [ { id: "thanks", title: "Thanks" }, { id: "tell_me_more", title: "Tell me more" }, { id: "next_steps", title: "Next steps" } ];
+export const WHATSAPP_REPLY_MAX_CHUNKS = 4;
+export function chunkWhatsAppText(text, { maxLength = WHATSAPP_TEXT_MAX_LENGTH, maxChunks = WHATSAPP_REPLY_MAX_CHUNKS } = {}): ChunkedWhatsAppText { … }
+export function toWhatsAppText(markdown: string): string { … }
+export function isStopWhatsAppTranscript(transcript: string): boolean {
+  return transcript.replace(/[^A-Za-z]/g, "").toLowerCase() === "stop";
+}
+export const WHATSAPP_AGENT_CHAT_REPLIES = { noAgent, agentError, agentStopped, stillWorking, conversationBusy, postFailed, agentNoReply, mediaUnavailable,
+  voiceNoteUntranscribed: "Uday couldn't transcribe your voice note, so it can't answer it. Please type your message instead." } as const;
+export function whatsappUnsupportedMediaNotice(mimeType: string): string { … }
+export function whatsappUnsupportedTypeNotice(messageType: string): string { … }
+export function whatsappMediaMessageText({ kind, caption, filename }): string { … }
```

**Code:** chunking under WhatsApp's 4,096-character limit (paragraph breaks, then line breaks, then a hard cut; more than 4 messages are cut with a closing line), a light markdown → WhatsApp formatting map (headings → bold lines, `**` → `*`, `*` → `_`, links → `label (url)`, fences kept), the spoken-STOP rule, the quick-reply row and every system-authored reply.
**Logic:** WhatsApp messages cannot be edited, so nothing is sent before the answer is final. `isStopWhatsAppTranscript` is as strict as the typed rule: the speech must be the keyword alone, so "stop the build" never revokes consent. Each reply says what happened and what the teammate can do; the no-agent reply names the real location (`Settings, Integrations` — checked against `IntegrationsSection`).
**Technical:** pure and importable from the workflow bundle (it only imports a type). Lengths are UTF-16 code units, which over-counts emoji — conservative against Meta's limit. `voiceNoteUntranscribed` was added with the voice-note fix and is covered by the existing "each reply fits in ONE message" test, which iterates the object.

**`front/lib/whatsapp/chat_media.ts`** (new, 208), **`front/lib/whatsapp/chat_media_store.ts`** (new, 124)

```diff
+export function resolveInboundWhatsAppMedia({ mediaKind, mimeType, filename }): WhatsAppInboundMediaResolution { … per kind: voice note (audio, OGG assumed), image, document; unreadable → { kind: "unsupported", reason: "unsupported_type", detail } }
+export async function fetchInboundWhatsAppMedia({ client, media, mediaKind }): Promise<WhatsAppInboundMediaFetch> {
+  for (let pass = 0; pass < 2; pass++) {
+    const resolved = await client.getMediaUrl({ mediaId: media.id });
+    if (resolved.isErr()) { return { kind: "failed", error: resolved.error }; }
+    if (plan === null) {
+      const resolution = resolveInboundWhatsAppMedia({ mediaKind, mimeType: metadata.mimeType ?? media.mimeType, filename: metadata.filename });
+      if (resolution.kind === "unsupported") { return resolution; }
+      if (metadata.fileSize !== null && metadata.fileSize > maxBytes) { return { kind: "unsupported", reason: "too_large", detail: resolution.contentType }; }
+      plan = { ...resolution, maxBytes };
+    }
+    const download = await client.downloadMedia({ url: metadata.url, maxBytes: plan.maxBytes });
+    if (download.isOk()) { return { kind: "fetched", … }; }
+    if (download.error.kind === "media_too_large") { return { kind: "unsupported", reason: "too_large", … }; }
+    lastError = download.error;
+  }
+  return { kind: "failed", error: lastError };
+}
```
```diff
+  const file = await FileResource.makeNew({ contentType: fetched.contentType, fileName: fetched.fileName, fileSize: fetched.bytes.byteLength, userId: auth.user()?.id, workspaceId: workspace.id, useCase: "conversation", useCaseMetadata: { conversationId: conversation.sId } });
+  const stored = await processAndStoreFile(auth, { file, content: { type: "readable", value: Readable.from(fetched.bytes) } });
+  const transcript = isSupportedAudioContentType(fetched.contentType) ? await readTranscript(auth, stored.value) : null;
+  return new Ok({ contentFragment: { title: mediaKind === "voice_note" ? "Voice note" : mediaKind === "image" ? "Photo" : fetched.fileName, url: stored.value.getPrivateUrl(auth), fileId: stored.value.sId }, transcript });
 …
+    const text = Buffer.concat(chunks).toString("utf8").trim();
+    // Not text (audio bytes decode with replacement characters): no transcript.
+    const isText = text.length > 0 && !text.includes("\uFFFD");
+    return isText ? text : null;
+  } catch (err) {
+    logger.warn({ … }, "WhatsApp voice note: no transcript — STOP intent not evaluated");
+    return null;
+  }
```

**Code:** the DB-free half resolves the download URL, classifies the object against what the platform can read, checks the declared size, downloads with a byte cap, and re-resolves the URL once if the download fails. The DB-backed half stores the bytes as a conversation file through the ordinary upload pipeline and, for audio, reads the processed version back as the transcript.
**Logic:** the download URL lives five minutes, so the fetch happens first in the turn, before any waiting. Type and declared size are checked before anything is downloaded. An unreadable type is refused rather than stored as a blob the agent could not open. **[review fix]** a missing transcript used to be logged as an error; it is now a warning with a precise message, because it is an expected condition (transcription off) that the turn handles, not a failure.
**Technical:** `readTranscript`'s replacement-character guard stops binary audio being mistaken for text if a storage backend ever serves the original where the processed version is expected. The URL comes from Meta's own API response, not from user input, which is what makes fetching it with the access token acceptable.

**`front/lib/whatsapp/reopener.ts`** (new, 124)

```diff
+  const claimed = await WhatsAppChatThreadResource.claimReopener(auth, { threadModelId, now });
+  if (!claimed) { … return { kind: "skipped", reason: decision.reason }; /* or too_soon / claimed_concurrently */ }
+  const agent = await getAgentConfiguration(auth, { agentId: thread.agentConfigurationId, variant: "extra_light" });
+  const outcome = await sendWhatsAppTemplateToUserNow({ auth, userIdModelId: thread.userId, kind: "chat_reopener", templateName: WHATSAPP_REOPENER_TEMPLATE, language: WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT, bodyParams: [whatsappReopenerAgentParam(agent?.name ?? "")], dedupeKey: `chat-reopener-${thread.id}-${attempt}` });
```

**Code:** claim an attempt, then send the `chat_reopener` template through the Phase-1 immediate path with the attempt number as the ledger's dedupe key. The template's one parameter is the replying agent's name, "Your agent" when blank.
**Logic:** the claim is the cap; the ledger key is a second layer for a redelivered trigger. A since-deleted agent must not block the Re-opener.
**Technical:** rides every gate a notification rides (flag, targeting, STOP, monthly cap).

### The turn: orchestration (Temporal)

**`front/temporal/whatsapp/chat_workflows.ts`** (new, 338)

```diff
+const { markWhatsAppInboundReadActivity, storeWhatsAppInboundMediaActivity, revokeWhatsAppConsentForTranscribedStopActivity, readWhatsAppConversationTurnStateActivity, postWhatsAppInboundActivity, readWhatsAppTurnOutcomeActivity, deliverWhatsAppTurnActivity, sendWhatsAppReopenerActivity } = proxyActivities<typeof activities>({ startToCloseTimeout: "5 minutes", retry: { nonRetryableErrorTypes: ["WhatsAppChatTurnNonRetryableError"] } });
+export async function whatsappAgentChatTurnWorkflow(args: WhatsAppChatTurnArgs): Promise<void> {
+  const typingScope = new CancellationScope({ cancellable: true });
+  // Settled the moment it exists: a scope cancelled by a FAILING turn leaves
+  // nobody to await its promise, and an unhandled rejection inside a
+  // workflow fails the run. Only our own cancellation is ever swallowed.
+  const typing = typingScope.run(async () => {
+    for (;;) {
+      await markReadBestEffort(args);
+      await sleep(WHATSAPP_TYPING_INDICATOR_REISSUE_MS);
+    }
+  }).then(() => undefined, (err: unknown) => { if (isCancellation(err)) { return undefined; } throw err; });
+  let plan: WhatsAppTurnPlan;
+  try {
+    plan = await decideTurn(args);
+  } finally {
+    typingScope.cancel();
+  }
+  // … before anything is delivered, so a finished answer never waits behind a sleeping indicator.
+  await typing;
+  await deliverWhatsAppTurnActivity({ workspaceId: args.workspaceId, userId: args.userId, threadModelId: args.threadModelId, inboundWamid: args.inbound.wamid, inboundAtISO: args.inbound.inboundAtISO, plan });
+}
+async function markReadBestEffort(args: WhatsAppChatTurnArgs): Promise<void> {
+  try { await markWhatsAppInboundReadActivity(args); } catch (err) { if (isCancellation(err)) { throw err; } }
+}
```

`decideTurn` is the flow chart above, each node one activity call and one arm of a `switch`; `waitForSenderIdle` and `waitForAgent` are poll loops over pure reads (`sleep` between polls, a deadline that turns into "busy" and "still working"). `whatsappReopenerWorkflow` is one activity.

**Code:** the workflow starts the typing loop beside the turn, decides the plan, cancels the loop, waits for it to settle, then delivers once. The loop issues the read receipt immediately and again every ~25 seconds; any failure inside it other than cancellation ends the loop silently.
**Logic:** **[review fix].** The first session's version awaited the first read-receipt call in front of the turn and let the loop's promise be awaited only after `decideTurn`. Two consequences, both checked against the SDK: the indicator is cosmetic, yet a failure of it delayed or failed the turn; and a loop that rejects while nobody is awaiting it — the sender revoked mid-turn, or the `finally` cancelling the scope when `decideTurn` itself throws — surfaces as an unhandled rejection, which the Temporal worker reports as a workflow failure. A failure the whole turn shares (the sender is gone) is not hidden by this: the next activity surfaces it.
**Technical:** the only imports beside `@temporalio/workflow` are `chat_text` and `chat_window` (pure) and types, so the bundle stays free of server code — verified by the bundle build. The first read-receipt call may be abandoned when the scope is cancelled; the worker finishes that HTTP call anyway, and a typing indicator landing just before the reply is harmless. No timer keeps the turn alive: the cancelled `sleep` rejects at once.

**`front/temporal/whatsapp/chat_activities.ts`** (new, 359)

```diff
+export class WhatsAppChatTurnNonRetryableError extends Error {}
+export const WHATSAPP_CHUNK_PACING_MS = 1_000;
+async function makeChatTurnAuth({ workspaceId, userId }): Promise<Authenticator> {
+  const auth = await Authenticator.fromUserIdAndWorkspaceId(userId, workspaceId);
+  if (!auth.workspace() || !auth.user() || !auth.isUser()) { throw new WhatsAppChatTurnNonRetryableError("The sender is no longer a user of this workspace."); }
+  return auth;
+}
+export async function deliverWhatsAppTurnActivity({ workspaceId, userId, threadModelId, inboundWamid, inboundAtISO, plan }): Promise<WhatsAppTurnDelivery> { …one arm per plan action; every result logged in full and returned… }
```

**Code:** eight thin wrappers. Each builds the sender's `Authenticator` (a sender who is no longer a user is non-retryable), calls one function of `chat_turn.ts`, and returns its value. `deliverWhatsAppTurnActivity` takes the workflow's plan — `none`, `system_reply`, `agent_reply` or `reopener` — and performs exactly one delivery.
**Logic:** an outcome the teammate must be told about is a value the workflow turns into a reply; only an infrastructure failure throws, and Temporal then retries. Deciding in the workflow and delivering in one activity keeps "what the teammate receives" to a single place.
**Technical:** **[review fix]** the header claimed "a retry can never repeat a send". That was false: activities are at-least-once. The header now says what holds — the two deliveries are fire-once through the ledger key; **posting the inbound is not**, so a worker lost in the ~second the post takes can post the teammate's message twice and start a second agent run.

**`front/temporal/whatsapp/client.ts`** (+89 / −1), **`worker.ts`** (+25 / −1), **`workflows.ts`** (+10 / −1)

```diff
+  const workflowId = `whatsapp-chat-${args.inbound.wamid}`;
+    await client.workflow.start(whatsappAgentChatTurnWorkflow, { args: [args], taskQueue: QUEUE_NAME, workflowId, workflowIdReusePolicy: WorkflowIdReusePolicy.REJECT_DUPLICATE, memo: { workspaceId: args.workspaceId, threadModelId: args.threadModelId } });
+    return true;
+  } catch (e) {
+    if (e instanceof WorkflowExecutionAlreadyStartedError) { return true; }
+    logger.error(/* … */, "The WhatsApp chat turn could not be started (Temporal unreachable or refused)");
+    return false;
+  }
```
```diff
+const CHAT_TURN_ACTIVITIES = { markWhatsAppInboundReadActivity, storeWhatsAppInboundMediaActivity, revokeWhatsAppConsentForTranscribedStopActivity, readWhatsAppConversationTurnStateActivity, postWhatsAppInboundActivity, readWhatsAppTurnOutcomeActivity, deliverWhatsAppTurnActivity, sendWhatsAppReopenerActivity };
 …
-    activities,
+    activities: { ...activities, ...CHAT_TURN_ACTIVITIES },
```
```diff
+export { whatsappAgentChatTurnWorkflow, whatsappReopenerWorkflow } from "./chat_workflows";
```

**Code:** `launchWhatsAppChatTurnWorkflow` starts one workflow per inbound and reports `false` when Temporal could not be reached (an already-started turn is `true`). `launchWhatsAppReopenerWorkflow` is fire-and-forget like the Phase-1 launchers, keyed by the status event's id. The worker registers the eight activities by name; `workflows.ts` re-exports both workflows because it is the bundle's entry point.
**Logic:** unlike Phase 1's launchers this one reports failure — a turn that never starts is a teammate left unanswered, and the ingest route turns the `false` into a 503. The Re-opener launcher can stay fire-and-forget: the caps live in the claim, so nothing can over-send if a trigger is lost.
**Technical:** **[review fix]** the comment claimed a redelivery finds the turn "already running — or already finished — and nothing starts". Temporal's `REJECT_DUPLICATE` refuses only an *open* duplicate; a finished turn would start again. That case is covered one layer up by WA-2's event dedupe and one layer down by the ledger's reply key, and the comment now says so. The client module imports `./chat_workflows` in the Node process to name the workflow type — the same pattern Phase 1 uses with `./workflows`.

### Supporting changes

**`front/lib/whatsapp/client.ts`** (+263 / −1)

```diff
+  | "media_too_large"                         // on WhatsAppGraphErrorKind
+  | { kind: "invalid_interactive_message"; reason: "too_many_buttons" | "button_title_too_long" | "empty_body" }   // on WhatsAppSendError
+export interface WhatsAppQuickReplyButton { id: string; title: string }
+export const WHATSAPP_INTERACTIVE_MAX_BUTTONS = 3;
+export const WHATSAPP_INTERACTIVE_BUTTON_TITLE_MAX_LENGTH = 20;
+export interface WhatsAppMediaMetadata { url: string; mimeType: string | null; sha256: string | null; fileSize: number | null; filename: string | null }
+export interface WhatsAppDownloadedMedia { bytes: Buffer; contentType: string | null }
+  async markReadWithTyping({ wamid })             // not a send: flag gate only
+  async getMediaUrl({ mediaId })                  // not a send: flag gate only
+  async downloadMedia({ url, maxBytes })          // the download needs the access token
+  async sendInteractiveButtonsMessage(input)      // IS a send: every gate + the ledger
```

**Code:** four methods on the one Graph boundary, plus the types they return and a local pre-flight of the button message (at most 3 buttons, titles of at most 20 characters, a non-empty body).
**Logic:** keeping every Graph call on the existing client means the flag, STOP, monthly-cap and ledger gates apply to chat exactly as to notifications; the two reads deliberately bypass the cap and the ledger because they send nothing.
**Technical:** the button payload is the documented Cloud API shape and was **not** exercised by the live probe — which is why the delivery keeps a plain-text fallback. The catalog comment changes from 8 to 12 entries. `downloadMedia` refuses an oversized body from `Content-Length` before reading it.

**`front/lib/whatsapp/templates.ts`** (+47 / −3), **`send_service.ts`** (+7), **`types/whatsapp.ts`** (+18 / −1)

```diff
+  | "chat_reopener"                               // on WhatsAppCatalogTemplateName
+    { name: "chat_reopener", language: "en", category: "utility",
+      bodyText: `{{1}} replied to your message in Uday, but the reply could not be delivered here because more than 24 hours passed since your last message. Send any message in this chat to receive the reply and continue the conversation with your agent.`,
+      bodyExample: ["Tender Ops"] },
+    { name: "chat_reopener", language: "hi", … },
 …
+export function whatsappReopenerAgentParam(agentName: string): string { … "Your agent" when blank; bounded at 60 characters }
```
```diff
+    case "invalid_interactive_message":
+      return { outcome: "failed", error: `invalid interactive message (${error.reason})`, retryable: false };
```
```diff
+  | "chat_reply"
+  | "chat_reopener";                              // on WhatsAppSendKindType
+  whatsappAgent: WhatsAppDesignatedAgentType | null;   // on WhatsAppConnectionType
+export interface WhatsAppDesignatedAgentType { agentConfigurationId: string; agentName: string }
```

**Code:** the twelfth catalog entry in both languages; the send outcome mapping for the new typed error; two ledger kinds; the designation on the connection type.
**Logic:** the Re-opener is transactional by construction — it reports the outcome of the teammate's own request. It is a new template name, never an edit of a locked one.
**Technical:** connections created before this change do not have the template; a Re-opener to those is a typed skip (`template_issue`) until the catalog is re-provisioned. Chat replies count against the monthly cap.

**`front/lib/api/assistant/messages.ts`** (+21), **`front/lib/resources/conversation_resource.ts`** (+45), **`front/lib/api/assistant/conversation/destroy.ts`** (+7)

```diff
+export async function renderConversationMessagesByModelIds(auth, conversation, messageModelIds): Promise<Result<MessageType[], ConversationError>> {
+  const rows = await conversation.fetchMessagesByModelIds(auth, messageModelIds);
+  if (rows.length === 0) { return new Ok([]); }
+  return batchRenderMessages(auth, conversation, rows, "full", null, true);
+}
```
```diff
+  static async listAgentMessageStatuses(auth, { conversationModelId, messageModelIds }): Promise<{ messageModelId: ModelId; status: AgentMessageStatus }[]> {
+    if (messageModelIds.length === 0) { return []; }
+    const rows = await MessageModel.findAll({ attributes: ["id"], where: { workspaceId: auth.getNonNullableWorkspace().id, conversationId: conversationModelId, id: { [Op.in]: messageModelIds } }, include: [{ model: AgentMessageModel, as: "agentMessage", required: true, attributes: ["status"] }] });
+    …
+  }
```
```diff
+  // The WhatsApp chat thread references the conversation (RESTRICT FK): it is
+  // the sender's conversation cache (ticket #462), and must go with it.
+  await WhatsAppChatThreadResource.deleteForConversation(auth, { id: conversation.id });
```

**Code:** a status-only read for the poll, the reload renderer over a few rows for the answer, and one deletion call in `destroyConversation`.
**Logic:** polling reads no content; the answer is rendered once, when terminal, through the same path a page reload uses — so the teammate receives the body the app shows.
**Technical:** the cleanup tripwire in `conversation_resource.test.ts` (`KNOWN_CONVERSATION_RELATED_MODELS`) requires every model with a conversation foreign key to be listed and cleaned up; the model was not registered until this session — a real gap the first session left, closed by a four-line hunk.

**The `"whatsapp"` message origin** — `types/assistant/conversation.ts` (+3), `sdks/js/src/types.ts` (+1), `lib/api/assistant/conversation.ts` (+1), `lib/api/analytics/source_labels.ts` (+1, "WhatsApp"), `lib/api/programmatic_usage/common.ts` (+3, `"user"`), `lib/notifications/workflows/conversation-unread.ts` (+2, no in-app unread notification), `components/agent_builder/observability/constants.ts` (+4).

```diff
+  | "whatsapp"       // on UserMessageOrigin
```

**Code:** a new origin for the user message the turn posts, threaded through every exhaustive switch over origins.
**Logic:** the message is the teammate's own, so analytics and usage treat it as user-authored like Slack or Teams; the in-app unread notification is suppressed because the teammate is answered on WhatsApp.
**Technical:** the JS SDK's origin list is updated in step (the SDK parity tripwire would fail otherwise).

**`front/lib/api/audit/workos_audit.ts`** (+2 / −1), **`front/admin/audit_log_schemas/whatsapp_connection.agent_designated.json`** (new, 11) — the new audit action and its schema. **`front/poke/temporal/activities.ts`** (+3) — a comment recording that chat threads are destroyed with their conversations before bindings are hard-deleted. **`front/tests/utils/whatsapp_test_utils.ts`** (+40) — `stubWhatsAppGraphFetchSequence`, a Graph stub that answers a sequence (the media path makes several calls).

### Tests (18 files)

| File | Cases | What it pins |
|---|---|---|
| `connectors/src/api/webhooks/webhook_whatsapp_bot.test.ts` | +1 | a button tap surfaces as its label |
| `front-api/routes/w/[wId]/whatsapp/connection/agent/index.test.ts` | 5 | designate, clear, non-admin refused, missing field refused, unknown agent refused with guidance |
| `lib/whatsapp/agent_designation.db.test.ts` | 14 | resolution order (designated → workspace default → global default), fall-through for an archived agent and for one the sender cannot use, `none`; the admin control's every refusal; the designation survives a reconnect; the audit event |
| `lib/whatsapp/chat_thread.db.test.ts` | 6 | thread round-trip, anchor moves only forward, Re-opener claims under the caps, moving to a new conversation, **the lost-insert race answers the existing thread** |
| `lib/whatsapp/chat_window.test.ts` | 23 | every boundary of the window, the caps and the idle horizon |
| `lib/whatsapp/chat_text.test.ts` | 22 | chunking loses nothing and caps at 4; markdown map; the spoken-STOP rule is strict; each reply fits one message; button limits |
| `lib/whatsapp/client_chat.test.ts` | 14 | request shapes of the four client methods; the two reads touch neither cap nor ledger; local refusals make no HTTP call |
| `lib/whatsapp/client.test.ts` | ±6 | the catalog is now 12 POSTs |
| `lib/whatsapp/templates.test.ts` | +5 | 12 entries, each name × language once; the Re-opener's agent parameter flattened, bounded, never empty |
| `lib/whatsapp/chat_inbound.test.ts` | 13 | text, button tap, the three media kinds, unsupported types, a media message without its reference stays actionable, null only for text without text, timestamp parsing |
| `lib/whatsapp/chat_media.test.ts` | 12 | URL then download with the token; one re-resolve on expiry and no more; type and size refused before any download |
| `lib/whatsapp/chat_media_store.db.test.ts` | 4 | document, photo, voice note stored as conversation files; transcript read back; transcription counted once |
| `lib/whatsapp/event_processor.db.test.ts` | +3 / −1 | a non-STOP message never touches consent; an unreadable type is routed, not dropped; a reference-less photo is not "unhandled" |
| `lib/whatsapp/inbound_routing.db.test.ts` | 20 | who gets an answer and who is silent (with the reason); conversation continuity, the idle horizon, re-designation, a deleted conversation; the window anchor never moves back; **the first-message race leaves one conversation**; `launch_failed` and its idempotent redelivery |
| `lib/whatsapp/chat_turn.db.test.ts` | 30 | posting (mention, attribution to WhatsApp, exactly one agent start; nothing posted outside the window; archived agent); busy / gone; the four outcome reads; read receipt + typing in one call; delivery (one message, chunking with buttons on the last, plain-text fallback, the chunk cap, nothing free-form outside the window, the Re-opener on a 131047, nothing after STOP, **the ledger key**, **mentions become names**, **fire-once across a retry**, **a retry sends only what was left**); the system reply (with no thread, outside the window, anchored on the thread, **fire-once**); spoken STOP revokes consent; **a voice note without a transcript is refused**; **a transcribed one is stored with its transcript** |
| `lib/resources/conversation_resource.test.ts` | +4 | the cleanup tripwire now lists `whatsapp_chat_thread` |
| `poke/temporal/activities.test.ts` | +1 | the workspace's chat threads are destroyed with their conversations, ahead of the hard delete |
| `lib/notifications/workflows/conversation-unread.test.ts` | +2 | a WhatsApp-origin answer raises no unread notification |

## Pros and cons

**Pros**

- Every "when" is a pure function of instants (`chat_window.ts`, `chat_text.ts`, `chat_inbound.ts`): 58 DB-free tests pin the boundaries, and the workflow bundle imports nothing server-side.
- One Graph boundary (`client.ts`): a chat reply cannot bypass the flag, STOP, cap or ledger gates that a notification obeys.
- The router reuses `resolveSendableBindingForUser` — chat is not a way around a refusal notifications respect.
- Every send the teammate can see is fire-once for its inbound (`chat_turn.ts` dedupe keys; `reopener.ts` claim + key).
- A bound teammate inside the window always hears something: each `WHATSAPP_AGENT_CHAT_REPLIES` names what happened.
- The typing indicator can no longer delay or fail a turn (`chat_workflows.ts`).
- An agent in a restricted space is resolved with the sender's own permissions (`agent_resolution.ts`); tested.

**Cons**

- **Posting the inbound is at-least-once** (`chat_activities.ts`, `postWhatsAppInboundActivity`): a worker lost in the ~second the post takes re-posts the message and starts a second agent run. Deliberate — making it idempotent needs a stored marker per inbound — and documented.
- **The workflow has no test of its own** (`chat_workflows.ts`): the repository has no workflow test harness (no use of Temporal's test environment anywhere), and introducing one was out of scope. Its logic is verified by typecheck, the bundle build and reading.
- **One send context per chunk** (`deliverWhatsAppAgentReply`): a four-chunk answer resolves the context four times. Bounded by the chunk cap; the common one-chunk answer costs one extra indexed read.
- **Voice notes need transcription** (`prepareInboundWhatsAppMedia`): on a deployment without a managed transcription key, or in a workspace that turned it off, a voice note is refused with "please type". Safe, but a visible limitation.
- **Three blocking foreign keys** on the thread table couple it to the conversation-delete and workspace-teardown orders.
- **The button message is unprobed**: the documented payload, a plain-text fallback, and no live evidence yet.
- **`applied` widened** (ingest route): the response field now counts enqueued turns.
- **The catalog must be re-provisioned** on every existing connection for the Re-opener to exist.
- **One acceptance criterion is not met**: see risk 1.

## Risks & follow-ups

1. **Unknown numbers are silent, never auto-bound — a deviation from ticket #462.** The criterion reads "directory match → auto-bind + normal chat". The product has no phone directory to match against, so an unknown number is logged and not answered. Surfaced on the PR and the ticket for a decision: build a directory source, or drop the clause.
2. **The Re-opener's copy promises more than the code delivers.** "Send any message in this chat to receive the reply": the teammate's next message starts a normal turn, and the agent sees its earlier, undelivered answer in the conversation history — but that answer is not re-sent. Following up means storing the undelivered reply on the thread and delivering it on re-entry.
3. **The workflow's orchestration is unverified by execution.** `decideTurn`'s order, the two poll loops and the typing loop have no automated test. A workflow harness (Temporal's test environment) would close this.
4. **Voice-note behavior depends on deployment configuration.** Operator check: is `UDAY_MANAGED_ELEVENLABS_API_KEY` set in production, and is voice transcription on for the pilot workspace? If not, every voice note is refused.
5. **A designated agent in a restricted space** answers only for members of that space; other teammates silently get the default agent. Correct for access control, but the admin surface gives no warning.
6. **Monthly cap exhausted means silence.** When the workspace's cap is reached, replies are skipped with reason `cap_exhausted` and the teammate is told nothing. It is the operator's own guardrail (decision #430), logged, but it breaks the "never silence" rule.
7. **Two inbounds racing as a previous run ends.** One is posted as a pending message (`postInboundToWhatsAppAgent` → `busy`): the teammate is told to send again, and the running agent's answer to the pending message is not delivered to WhatsApp. A narrow window; noted.
8. **A refused voice note leaves its file behind** as an unattached conversation file (conversation-file deletion on destroy is a pre-existing gap).
9. **No per-user timezone.** The posted message's context uses the fixed workspace zone (`WHATSAPP_WORKSPACE_TIMEZONE`): the user model has no timezone field in this fork.
10. **Sender phone numbers appear in logs** for silent refusals (`inbound_router.ts`) — following the existing Phase-1 precedent (`phone_bindings.ts`), not a new exposure.
11. **Roll order matters**: front-workers before front-api, or an unknown workflow type is started against an old worker.
12. **The interactive payload and the whole flow have never run live.** The first real message on the pilot number is the first live test.

## Verification

Run locally in the worktree on 2026-11-24, after the final commit (`a5979e08e5`).

| Check | Command | Result |
|---|---|---|
| Typecheck, front | `tsgo --noEmit -p tsconfig.json` | **exit 0, 0 errors** |
| Typecheck, front-api | same | **exit 0, 0 errors** |
| Typecheck, front-spa | same | **exit 0, 0 errors** |
| Typecheck, connectors | same | **exit 0, 0 errors** |
| Lint | `biome check` over the changed files | front 57 files, front-api 4, sdks 1, connectors 2 — **0 errors, no fixes** |
| Temporal bundles | `build-temporal-bundles.ts` (with CI's placeholder `FRONT_DATABASE_URI`) | **✓ Built 30 bundles** |
| Front neighbours (64 files: `lib/whatsapp`, conversation, messages, analytics, notifications, internal actions) | `vitest --run` | **1 246 passed, 1 failed** |
| DB-free WhatsApp lane | `vitest --run --config vitest.whatsapp.config.mjs` | **13 files / 243 tests passed** |
| front-api WhatsApp routes | `vitest --run whatsapp` | **3 files / 16 tests passed** |
| Connectors, full suite | `vitest --run` | **279 passed, 1 failed** in the loaded run; the one re-run alone **2 / 2 passed** |
| Turn + thread suites (final) | `vitest --run` | **2 files / 36 tests passed** |

**The two local failures, both timing, neither in the diff:**

- `conversation_resource.test.ts › … hydrates nextWakeupAt in the DB paginated list` — "Test timed out in 5000ms" (5 350 ms; 5 394 ms when run alone). This test takes 5.4 s on this machine before this work; the diff does not touch the code it runs. Main's CI is the arbiter.
- `connectors/src/lib/html_to_markdown.test.ts › … falls back to plain text for deeply nested markup` — timed out at 5 793 ms while two typechecks ran at the same time; alone it passes in 1 441 ms. The file is not in the diff.

**Red-first, by mutation.** Each fix was switched off in turn and the tests re-run; the files were then restored and confirmed byte-identical with `cmp`.

| Group | Switched off | Result | Tests that failed |
|---|---|---|---|
| A | the race cleanup | 1 failed / 49 passed | the first-message race test |
| B | mention conversion; voice-note refusal | 2 failed / 48 passed | the mention test; the untranscribed-voice-note test |
| C | the ledger key and the already-sent check | 4 failed / 46 passed | the ledger-key test; fire-once across a retry; a retry sends only what was left; the system reply's fire-once |

**Two environment faults found and fixed while verifying** (neither is in the diff):

- The shared local test database carried a unique index on `messages` (`messages_workspace_id_conversation_id_rank_version_unique`) that no migration in the tree creates — a leftover from an older revision of the baseline migration. It made five branch tests fail locally. Dropped from `front_test_shard_0`; CI builds its databases from migrations and cannot have it.
- Building the Temporal bundles locally writes `front/dist/temporal-bundles/*.js`, and front-spa's `tsconfig` includes all of `../front` with `allowJs` while excluding only its own `dist` — so a later local spa typecheck reports 30 × `TS1473` in those bundles. The output is ignored by git and removed after the build; CI is unaffected.

**Not run**

- A workflow-level test of `chat_workflows.ts` — no harness exists in the repository (risk 3).
- Any live exchange with Meta: typing indicator, quick-reply buttons, media download, the Re-opener template. The feature is behind a default-off flag and has never been deployed.
- CI: the PR had not been opened when this section was written.
- The suites written in the first session were authored alongside their implementation, but that session's red-first evidence did not survive it; only the eight tests marked above are evidenced red-first.
## Continued — 2026-11-24, later: the PR round and the merge

Range of this continuation: `b5201d5f88` (one commit on the PR branch) and the merge commit `de1f16fa98f3`. One file changed, one line: `front/lib/api/audit/schema_versions.json`.

### What the first verification did not cover

The lanes above were all green when the PR was opened, and the PR's own checks were green too. Three things then surfaced that none of those lanes could see.

**1. The audit consistency suite was red, and it only runs on the main push.** Danger's comment on the PR reported that `whatsapp_connection.agent_designated` had no entry in `schema_versions.json`. Running the suite named the failure exactly:

```diff
+  "whatsapp_connection.agent_designated": 1,
```

**Code:** one entry in the version map the audit library reads to send each event's schema version.
**Logic:** the first session added the schema file and the emit site (AUD4) but not the map entry (AUDIT10). The map is what `createAuditLogEvent` sends with every event.
**Technical:** `lib/api/audit/audit_log_schemas.test.ts` asserts "every AuditAction has a registered version". It is a DB-backed front test, so it runs in the main-push shards and in no PR check — merging the PR as first pushed would have turned `main` red. Before the fix: 1 failed, 8 passed (that file); after: 19 passed across `lib/api/audit`. The number `1` is the first version of a new schema; the WorkOS registration itself is a post-merge, pre-deploy step (below).

**2. The WorkOS registration could not be done from this machine.** The command Danger prescribes (`register_audit_log_schemas.ts --execute --changed`) was run against this machine's default WorkOS credentials and was refused: that key is a placeholder. WorkOS has no endpoint for listing schemas (a read-only `GET /audit_logs/schemas` answered 404 against both the development and the production credentials), so **which WhatsApp audit schemas are registered in the production environment is unknown** — including the seven from earlier tickets. Nothing was changed in either environment. The PR's deploy plan now carries the registration as an operator step, by action name, for all eight WhatsApp actions; an event emitted before its schema exists fails validation and that audit record is lost, with nothing else breaking.

**3. The other labels and warnings.** `sdk-ack` was added (the JS SDK change is one added origin value). Danger's four warnings were checked against the PR: the migration reminder is covered by the deploy plan; the new `WorkspaceAwareModel` is included in the conversation and workspace deletion paths (and tested); the new route is internal and marked `@ignoreswagger`, so no OpenAPI docs deploy is needed; no Temporal activity was renamed.

### One more lane, and one product question

Because the audit miss showed that the local lanes did not cover every suite the main push runs, the suites around each surface this change touched were run as well: `lib/api/audit`, `lib/api/analytics`, `lib/api/programmatic_usage`, `lib/notifications`, `lib/swr`, `lib/api/files`, `scripts/migration-runner.test.ts`, `lib/resources/space_resource.test.ts`, `lib/api/assistant/credit_cost.test.ts`, `credit_check.test.ts` — **24 files, 456 tests, all passed**.

Re-reading the classifier raised a question for the product owner rather than a change: a teammate who *reacts* to an answer (a thumbs-up) gets the honest notice "Uday can't read "reaction" messages yet…" every time, because every unreadable type is answered. A reaction carries no request; ignoring reactions silently seems right. Recorded on the PR and left for a decision.

### The independent review

A reviewer on a fresh context was started when the PR opened and told to report back only. It had not reported by merge time, more than two hours later. **The PR was merged on the strength of this session's own review (the six fixes above), Danger, and the lanes named here.** If that review reports later, its findings are to be handled as fixes before deploy.

### Verification (this continuation)

| Check | Result |
|---|---|
| Audit consistency suite, before the fix | `1 failed / 8 passed` — "Missing schema versions for: whatsapp_connection.agent_designated" |
| Audit consistency suite, after | `lib/api/audit`: **2 files / 19 tests passed** |
| Additional lanes around the changed surfaces | **24 files / 456 tests passed** |
| PR checks, head `b5201d5f88` | **11 of 11 non-skipped check runs succeeded** (the test shards are skipped on PRs by design) |
| Danger, after the fix | **0 failures**, 4 informational warnings |
| Merge | `de1f16fa98f3`, merged at 11:33 UTC |
| Main CI for `de1f16fa98f3` | **all six runs green** — Lint & Build & Test (front, 3 shards), (front-api, 8 shards), (connectors); Typecheck (spa), (extension); Build & Push to ECR (the deployable images exist). Reported by the operator; verified once against the runs list |

## Continued — 2026-11-26: two operator decisions

Both open product questions were decided by the operator on 2026-11-25 ("go ahead with your recommendations") and land here.

**Decision 1 — reactions are ignored silently.** A reaction (a thumbs-up on an answer) carries no request; answering every unreadable type meant a reaction got "Uday can't read "reaction" messages yet…" each time.

**Decision 2 — the unknown-number auto-bind clause is dropped** (ticket #462's acceptance criterion 5, second half). No phone directory exists in the product to match a number against, and auto-binding an unknown number would contradict the operator's own earlier decision (#427): an admin enters the numbers, verified on the first message. Unknown numbers stay silent with a logged reason. No code change — the criterion is closed as dropped-by-decision on the ticket.

**`front/lib/whatsapp/chat_inbound.ts`** (+6 / −1)

```diff
- * (a text message without text) — the caller ignores it.
+ * (a text message without text, or a reaction) — the caller ignores it.
 …
+  // A reaction (a thumbs-up on an answer) carries no request, so it is
+  // ignored rather than answered — unlike a type chat cannot read, which a
+  // bound teammate is honestly told about (operator decision, 2026-11-25).
+  if (event.type === "reaction") {
+    return null;
+  }
```

**Code:** the classifier returns null for `type: "reaction"`, before the unsupported-type fall-through; the processor then reports `unhandled` (`message:reaction:no-content`) and no turn starts.
**Logic:** the "never silence a bound teammate" rule is about requests; a reaction is not one. Types chat genuinely cannot read (video, sticker…) keep their honest notice.
**Technical:** no schema or connectors change — reactions already flow through the normalizer as their type. `chat_inbound.test.ts` moves "reaction" out of the unsupported-types list into its own null test; `event_processor.db.test.ts` gains the never-routed test.

**Verification:** red/green by mutation — with the branch disabled, exactly the two new tests fail (2 failed / 33 passed); with it, 35/35 pass across both files. `tsgo` front: 0 errors; biome clean. (The first red/green attempt ran against a down local Postgres — the known flapping cluster on 5432/5433, restarted with `pg_ctlcluster 18 main restart -- -o "-p 5433"` — and proved nothing; both runs were repeated after it was up.)
