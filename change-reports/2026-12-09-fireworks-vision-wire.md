# Change report — Fireworks vision catalog + wire format (PR #539)

**Task (user's words):** "ship both parts with the probe as the acceptance gate" — make all Fireworks models usable for image/PDF agent work: (1) correct the vision catalog flags, (2) fix the Fireworks parallel-tool-call wire failure.
**Date:** 2026-12-09 · **Branch:** `ws-4/fireworks-vision-wire` (squashed to `127e7b3a30` on main via PR #539)
**Fixed point:** `696b3abbcd` (origin/main before) → `127e7b3a30` · **+324 / −13**, 5 files.
**Deployed:** `prossima-prod-front-api:38` + `prossima-prod-front-workers:62` (images `uday/front-api:latest`=`4e3a154c`, `uday/front-workers:latest`=`869dd925`, tag `127e7b3`, pushed 21:28 IST). Services stable, healthz 200, 0 CloudWatch alarms.
**Acceptance:** probe re-run on the new revision — `[A kimi-k3/fireworks 3-parallel (RED control)] OK text="DONE"` (was `400 Kimi K3 tool messages need a resolvable tool name` in every pre-fix probe and in prod since Dec 6).

---

## What was asked / what was done

The PO intake flow died whenever the `PO_Reader` child agent fired parallel tool calls on Fireworks-served Kimi models ("The request was invalid" from Dec 6), and the operator's manager reported that "vision models can't read images or crawl through PDFs" on other Fireworks models too. A live probe (one-off ECS tasks running the real endpoint classes, 2026-12-07..09) established two independent root causes and their exact blast radius:

1. Fireworks' Kimi K3 family resolves grouped `tool` results against preceding assistant `tool_calls` by name (ambiguous for same-tool batches) or by order (only matches the canonical ONE-assistant-message-with-N-calls shape) — the platform emitted N consecutive single-call assistant messages, so any parallel-batch turn 400'd.
2. The catalog marked 10 genuinely vision-capable Fireworks models `supportsVision: false`, so the agent-loop renderer never sent them pixels — `files__cat` of a page image returned JSON metadata, not an image.

This change ships both fixes with the probe as the acceptance gate.

## Walkthrough

### `front/lib/model_constructors/sdk/openai_completions/converters/input/index.ts` (+24/−11)

**Hunk 1 — imports**

```diff
-import type { Payload } from "@app/lib/model_constructors/types/input/messages";
+import type { BaseConversation, Payload } from "@app/lib/model_constructors/types/input/messages";
+import type {
+  ChatCompletionCreateParams,
+  ChatCompletionMessageParam,
+} from "openai/resources/chat/completions";
```
**Code:** adds the two types the new method signature needs. **Logic:** types only, no behavior. **Technical:** none.

**Hunk 2 — overridable composite**

```diff
     modelToHostModel = (modelId: Model): string => modelId;
+
+    // Overridable composite: assembles the full chat message array from the
+    // provider-agnostic conversation. Endpoints with provider-specific wire
+    // quirks override this to post-process the assembled array (e.g.
+    // `FireworksStream` merges consecutive single-call assistant messages —
+    // Fireworks' Kimi family cannot resolve grouped tool results against
+    // them).
+    conversationToMessages(
+      conversation: BaseConversation
+    ): ChatCompletionMessageParam[] {
+      return conversationToOpenAICompletionsMessages(conversation, this);
+    }
```
**Code:** new class method on `WithOpenAICompletionsInputConverter` that delegates to the existing free function `conversationToOpenAICompletionsMessages(conversation, this)` — the same call that previously lived inline in `buildRequestPayload`.
**Logic:** the file's documented leaf/composite design says composites are override points; until now the top-level assembly was a free function call, unreachable by subclass overrides. Promoting it to a bound method makes the whole message array overridable per client, exactly like the existing per-leaf overrides (`toolCallResultMessageToFireworksMessage` was already this pattern at the leaf level).
**Technical:** for every non-overriding endpoint (litellm, deepseek, xai, google_ai_studio, google_agent_platform, and their model subclasses) the dispatched call is byte-identical — verified by the zai payload suite and the litellm endpoint-registration suite staying green. Cost: one virtual method dispatch per request build (nothing).

**Hunk 3 — call the composite**

```diff
       return {
         model: this.modelToHostModel(this.constructor.model),
-        messages: conversationToOpenAICompletionsMessages(conversation, this),
+        messages: this.conversationToMessages(conversation),
```
**Code:** `buildRequestPayload` now routes message assembly through `this`, enabling the override. **Logic:** same output by default. **Technical:** subclasses that override `buildRequestPayload` and call `super.buildRequestPayload` (litellm adds stream flags, fireworks adds `stream`/`stream_options`) inherit the override transparently — single dispatch chain, no duplicated assembly.

### `front/lib/model_constructors/stream/clients/fireworks.ts` (+61)

**Hunk 4 — imports**

```diff
 import type {
+  BaseConversation,
   BaseToolCallResultMessage,
   Payload,
 } from "@app/lib/model_constructors/types/input/messages";
+  ChatCompletionAssistantMessageParam,
   ChatCompletionChunk,
   ChatCompletionCreateParamsStreaming,
+  ChatCompletionMessageParam,
   ChatCompletionToolMessageParam,
```
Types for the merge helper and the override. No behavior.

**Hunk 5 — `mergeConsecutiveAssistantToolCalls` (new function, with rationale comment)**

```diff
+function mergeConsecutiveAssistantToolCalls(
+  messages: ChatCompletionMessageParam[]
+): ChatCompletionMessageParam[] {
+  const out: ChatCompletionMessageParam[] = [];
+  let pending: ChatCompletionAssistantMessageParam[] = [];
+  const flush = () => {
+    if (pending.length === 0) { return; }
+    if (pending.length === 1) { out.push(pending[0]); }
+    else {
+      out.push({
+        role: "assistant",
+        content: null,
+        tool_calls: pending.flatMap((m) => m.tool_calls ?? []),
+      });
+    }
+    pending = [];
+  };
+  for (const m of messages) {
+    if (m.role === "assistant" && Array.isArray(m.tool_calls) &&
+        m.tool_calls.length === 1 && (m.content ?? null) === null) {
+      pending.push(m);
+    } else { flush(); out.push(m); }
+  }
+  flush();
+  return out;
+}
```
**Code:** a single linear pass over the assembled chat messages. A message qualifies as "pending" only when it is (a) an assistant message, (b) carrying exactly one entry in `tool_calls`, (c) with no text content. Consecutive qualifiers accumulate; any other message — or the end of the array — flushes: a run of one passes through untouched, a run of N collapses into one assistant message with `content: null` and all N tool_calls in original order.
**Logic:** establishes the invariant "a Fireworks request never contains ≥2 consecutive single-call assistant messages" — i.e. every grouped `tool` result batch is always preceded by exactly one assistant message whose `tool_calls` array matches the results 1:1 by order. This is the canonical OpenAI wire shape (the shape OpenAI itself emits for parallel calls), which is why it is safe for every Fireworks model including the ones that tolerated the old shape.
**Technical:** O(n) single pass, no allocation beyond the merged messages; runs on EVERY Fireworks request build (all Fireworks-served endpoints inherit the override from `FireworksStream`). The `content: null` merged form is what the OpenAI SDK's own client produces for tool-call turns. Edge cases: text+call turns keep text as a separate assistant message before the merged tool_calls message (accepted by Kimi — only tool↔result association is contract-checked); non-adjacent calls (separated by text) intentionally do not merge, preserving per-call grouping semantics that the previous "resolve by order" fallback relied on. `m.tool_calls ?? []` guards the optional field on the SDK type.

**Hunk 6 — the override**

```diff
   override toolCallResultMessageToMessage =
     toolCallResultMessageToFireworksMessage;
+
+  // See `mergeConsecutiveAssistantToolCalls`: the Kimi family only resolves
+    // grouped tool results in the canonical one-assistant-message shape.
+  override conversationToMessages(
+    conversation: BaseConversation
+  ): ChatCompletionMessageParam[] {
+    return mergeConsecutiveAssistantToolCalls(
+      super.conversationToMessages(conversation)
+    );
+  }
```
**Code:** `FireworksStream` overrides the new composite, post-processing the default assembly.
**Logic:** the fix lives at the CLIENT level, not per-endpoint, so every Fireworks-served endpoint (kimi-k3, kimi-k3p1-pro, deepseek-v4p1-flash*, minimax-m3*, glm-5p3-flash, ember-1, qwen*, hy4, inkling, muse, nemotron) gets the canonical shape; *none of them regressed from it* because the merged shape is the standard one all of them already accept.
**Technical:** inheritance chain: model endpoint classes (`MoonshotAiKimiK3GlobalFireworksStream` etc.) extend `FireworksStream` via per-model config mixins → the override applies to all ~20 Fireworks endpoints with zero per-endpoint changes. No behavior change for any endpoint whose request contains at most one call per turn.

### `front/types/assistant/models/fireworks.ts` (10 × `supportsVision: false` → `true`)

**Code:** mechanical flag flip on ten `StaticModelConfigurationType` entries: `kimi-k3p1-pro`, `minimax-m3`, `minimax-m3p1-flash`, `glm-5p3-flash`, `ember-1`, `qwen4-max`, `qwen3p8-max`, `muse-spark-open`, `inkling-2-mini`, `hy4-flash`.
**Logic:** the agent-loop renderer (`conversation_rendering/helpers.ts`) only converts tool-result image items into `image_url` blocks when `model.supportsVision` is true; these flags were false while live probes proved the models read a rendered test image correctly, so agent flows silently starved them of pixels. The flip is data-only: it re-enables the existing rendering path.
**Technical:** compiled into front-api AND front-workers images (the flag is read server-side in both); the SPA picker may lag (manual web deploys) but the server-side gate is what controls pixel delivery. Consumers of the pricing/marketing snapshots unaffected — `supportsVision` appears 0 times in all four marketing snapshot files (verified before applying the `marketing-snapshot-ack` label). Deliberately NOT flipped: `glm-5p3` and `nemotron-lightning-3p5-30b-a3b` (live `400 image inputs not supported` — genuinely blind), `deepseek-v4p1-flash(-1017)` (flaky live evidence: one correct read, one empty response — needs a dedicated probe before flipping), `qwen3p8-2p4t-a95b` (untested).

### `front/lib/model_constructors/stream/clients/fireworks.test.ts` (+205)

**Code:** `assistantToolCalls`/`functionToolCallsOf` helpers (type-narrowing the OpenAI SDK's function/custom tool-call union) + a `build()` harness (kimi-k3 endpoint, `configSchema.parse({})`) + 4 new tests: the merge test (3 same-name parallel calls + grouped results → exactly one merged assistant message, ids and names in order, results following 1:1), byte-identity of single calls, mixed-name batch merge (text kept separate), and the non-adjacent non-merge guard.
**Logic:** the merge test is the direct encoding of the Fireworks contract violation; the guards pin the boundaries chosen in hunk 5 so the merge cannot silently start eating text or bridging unrelated calls.
**Technical:** red-first — with only the tests applied, 2 of 5 failed (`soloCalls` 3 vs expected 0) and 3 passed; after hunk 5+6, 5/5.

### `front/vitest.fireworks-client.config.mjs` (new, +27)

**Code:** DB-free vitest config (`@app` alias to `front/`) covering `fireworks.test.ts`, `zai.test.ts`, `kimi_k3.test.ts`.
**Logic/Technical:** the default `vite.config.mjs` globalSetup demands a live test database that pure payload tests don't need — same rationale as the existing `vitest.urlparser.config.mjs` family; makes the wire-format regression suite runnable locally and keeps the offline bar for the loader path.

## Architecture impact

```mermaid
flowchart LR
  subgraph agentLoop[Agent loop / multi-action step]
    A[actions executed] --> R[render helpers.ts: supportsVision gate]
    R -->|"image items → image_url blocks (vision models only)"| M
  end
  M[BaseMessage conversation] --> C{conversationToMessages}
  C -->|default = free function| O[openai_completions messages]
  C -->|"override: mergeConsecutiveAssistantToolCalls"| F[canonical shape]
  O --> L[litellm / deepseek / xai / google clients]
  F --> FW[FireworksStream → ~20 endpoints incl. kimi-k3 / k3p1-pro]
```

- **Layer touched:** `model_constructors` (the new-model SDK layer) — the shared openai-completions input converter and the Fireworks client; plus the static model catalog in `types/`.
- **Callers:** every Fireworks-served endpoint class inherits the override; `buildRequestPayload` subclasses (litellm/fireworks) inherit unchanged. No DB migrations, no API surface change, no env changes — deploy order is a plain image roll (done: :38/:62).
- **Behavior shift:** agent loops running Fireworks models with parallel tool batches now succeed (previously 400 for the Kimi family); agent loops on the ten flag-corrected models now receive real image pixels (previously JSON metadata).

## Pros and cons

**Pros**
- Fixes a prod-outage class (PO intake dead since Dec 6) at the platform level rather than by model avoidance — no agent reconfiguration needed, all ~20 Fireworks endpoints benefit from one override.
- The merged shape is the OpenAI-canonical form: zero risk of trading the Kimi 400 for a new failure on other providers (they never see the override), verified by the zai/litellm suites.
- Catalog flags are now evidence-based (live-probed) instead of assumed; the probe itself doubles as a reusable vision/wire audit for the next model addition.
- Single-call and text-bearing requests stay byte-identical — cache-friendly prefixes and existing behavior preserved.

**Cons**
- The merge runs on every Fireworks request build (a linear pass over messages) — negligible, but it is unconditional work added to the hot path.
- `deepseek-v4p1-flash(-1017)` vision remains unresolved (flaky probe evidence) and stays `supportsVision: false` — vision-seeking flows must keep avoiding it until a dedicated probe settles it.
- `qwen3p8-2p4t-a95b` vision is untested (flag unchanged); the audit covered 12 of the catalog's 14 vision-unknown Fireworks ids.
- The Kimi order-matcher behavior is Fireworks-side and could change without notice; the tripwire tests pin our side but a provider regression would need a probe re-run to detect.
- The pre-existing local tsgo baseline (11 errors in pristine main, anthropic fixtures + environment-specific sdk_drift phantom) required excluding the `front-typecheck` lefthook hook for the local commit (documented `LEFTHOOK_EXCLUDE` path); CI typecheck is the authoritative gate and passed.

## Risks & follow-ups

- **Follow-up (ticket-worthy):** a vision/wire audit should gate future Fireworks model additions (the probe covers it in ~5 min); ideally wired into the endpoint-suite harness so new models can't ship with wrong flags.
- **Follow-up:** settle deepseek-v4p1-flash vision (two more probe runs; if stable-correct, flip the flag; if confirmed flaky, keep false and document).
- **Known sharp edge (pre-existing):** `deploy_gate.sh deploy` does not register new task-def revisions — image rolls still need the manual register-from-service-ARN procedure (hit twice this session; script `.scratch/roll_fwfix.sh` in the worktree encodes the working whitelist form).
- **Known sharp edge (pre-existing):** the stale `uday-tt/client` dist made `sdk_drift.test.ts` fail locally (phantom); CI builds the SDK fresh and is green. A local `npm run build -w sdks/js` clears it.
- The `content: null` merged assistant message changes the exact bytes of parallel-turn requests for ALL Fireworks models (only the Kimi family required it; the others accepted both shapes). No provider-side regression observed in probes or suites, but it is the one deliberate wire-format change non-Kimi Fireworks users experience.

## Verification

- **RED:** `npx vitest --config vitest.fireworks-client.config.mjs --run` → `Tests  2 failed | 3 passed (5)` (both merge tests, `soloCalls` expected 0 got 3 / got 2).
- **GREEN (same command post-fix):** `Tests  5 passed (5)`; extended config (fireworks+zai+kimi_k3): `Test Files  3 passed (3), Tests  11 passed (11)`.
- **litellm endpoint registration:** `Test Files  1 passed | 48 skipped (49), Tests  23 passed | 48 skipped (71)` (offline bar; live legs gated by RUN_LLM_TEST).
- **tsgo:** pristine main `11` errors (anthropic fixtures `fallback_credit` ×10 + sdk_drift phantom) → with change `11` errors, **none in touched files** (`grep` for touched paths in `tsgo_fwfix2.log`: empty).
- **biome:** `Checked 4 files in 4s. No fixes applied.` after `--write` auto-format of 2 files.
- **CI (PR #539):** 9 pass / 9 skipping / 0 fail after `marketing-snapshot-ack` label (Danger's only finding was the snapshot-sync rule; `supportsVision` verified absent from all four marketing snapshot files).
- **Live acceptance (front-api:38 one-off task, post-roll):** `[A kimi-k3/fireworks 3-parallel (RED control)] OK events=7 dt=658ms text="DONE"` — previously `FAIL status=400 msg="Invalid request to Fireworks: 400 Kimi K3 tool messages need a resolvable tool name…"`. Vision matrix unchanged: nova-pro/kimi-k3/kimi-k3p1-pro/minimax-m3p1-flash/glm-5p3-flash/ember-1/qwen4-max/qwen3p8-max/minimax-m3/muse-spark-open/inkling-2-mini/hy4-flash all read `739158`; glm-5p3 + nemotron-lightning-3p5 still live-400 (correctly catalogued blind); deepseek still flaky (empty this run); qwen3-vl misread again (`774158`, third consecutive misread — deprioritized).
- **Deploy state:** services on `:38`/`:62`, `SERVICES_STABLE`, `healthz=200`, CloudWatch `describe-alarms --state-value ALARM` → empty.
- **Not run:** connectors/core rolls (no changes there), the live LLM endpoint suites with RUN_LLM_TEST (provider-side behavior already covered by the probe), marketing page visual check (field ignored by snapshots).
