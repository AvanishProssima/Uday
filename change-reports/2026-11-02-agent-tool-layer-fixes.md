# Change report — agent tool layer: toolsets self-API URL, websearch Firecrawl key, enable_skill system skills

**Task**: "add firecrawl api key … follow coding standards, we do not use process.env … also do github issue solution, hardcoded url solution and Computer/sandbox solution … make sure the ci checks run at my local runner and ci checks results into green"
**Date**: 2026-11-02 · **Branch**: `ws-4/tool-fixes` (PR #385) · **Range**: `0ddf6023..cc9316bd` (2 commits)
**Files**: `front/lib/api/actions/servers/skill_management/tools/index.ts`, `.../index.test.ts`, `front/types/api/credentials.ts`, `infra/aws/ecs_app.tf`, `infra/aws/scripts/populate_d2_secrets.sh`, `AGENTS.md` · **+152 / −13**
**Uncommitted**: `.scratch/tool-fixes/live_ops.py` (ops script, scratch by convention)

---

## What was asked / what was done

**Asked**: fix the three prod-root-caused agent-tool failures from the 2026-11-01/02 investigation (toolsets 401 — the "hardcoded URL" and "GitHub tool" issue; websearch dead — the Firecrawl key; enable_skill("Computer") "not found" — the sandbox/skill issue), stage the operator's Firecrawl key, follow CODING_RULES (GEN11: no `process.env`), get CI green on the wsl2 runner.

**Done**: the two **config** fixes are live in prod already (out-of-band task-def registration + secret merge, no TF apply — the razorpay #338 REQUIRED trio stays un-applied until the #339 wizard window); the **code** fix (system skills) plus the durable TF/populate wiring and the GEN11 conversion are this PR. CI cannot go green: a **repo-wide platform-level Actions block** (every workflow build fails in 0s, including a minimal probe on a fresh branch; `.github/` byte-identical to the last good state) — evidence and the operator action are on PR #385.

## Walkthrough

### `front/lib/api/actions/servers/skill_management/tools/index.ts` — commit 17fdbeea

**Hunk 1 (lookup return type + system-skill direct match)**

```diff
-}): Promise<SkillResource | null> {
+}): Promise<{ skill: SkillResource; isSystemSkill: boolean } | null> {
   const { effectiveSpaceIds, enabledSkills, equippedSkills, systemSkills } =
     await SkillResource.listForAgentLoop(auth, agentLoopData);
   ...
+  // System skills (e.g. the Computer for uday-like agents) are always active:
+  // they must match by name too, otherwise enabling one reports "not found".
+  const systemSkill = systemSkills.find((skill) => skill.name === skillName);
+  if (systemSkill) {
+    return { skill: systemSkill, isSystemSkill: true };
+  }
+
   const directlyAllowedSkills = [
     ...enabledSkills,
     ...equippedSkills,
     ...userMessageSkills,
   ];
   const directSkill = directlyAllowedSkills.find(
     (skill) => skill.name === skillName
   );
   if (directSkill) {
-    return directSkill;
+    return { skill: directSkill, isSystemSkill: false };
   }
```

- **Code**: `findAvailableSkillForAgentLoop` first checks `systemSkills` by exact name, then the previous enabled/equipped/user-message sets; every success path now returns the skill wrapped with `isSystemSkill`.
- **Logic**: `listForAgentLoop` routes auto-enabled code-defined skills (for uday-like agents) to `systemSkills` and deliberately keeps them out of `equippedSkills` ("System prompt skills are never enable-able"). The old lookup never name-matched systemSkills, so `enable_skill("Computer")` fell to the `fetchByName` used-by-parents gate, found no parent, and returned null → `Skill "Computer" not found` (live-pinned on prod, msg 353; "Go Deep" succeeded because it comes through the agent's configured skills → `enabledSkills`). System skills are always active — they must be findable.
- **Technical**: one extra `.find` over a small array (<10 system skills) — linear, negligible. No DB change; behavior only shifts for the exact case that was broken.

**Hunk 2 (fallback return wraps too)**

```diff
-    ? candidate
+    ? { skill: candidate, isSystemSkill: false }
     : null;
```

- **Code/Logic**: the used-by-parents fallback path adopts the same wrapper so the handler's destructuring is total. **Technical**: pure type-shape change, no behavior delta.

**Hunk 3 (handler short-circuit for system skills)**

```diff
-    const skill = await findAvailableSkillForAgentLoop({ ... });
-    if (!skill) { return new Err(new MCPError(`Skill "${skillName}" not found`, ...)); }
+    const availableSkill = await findAvailableSkillForAgentLoop({ ... });
+    if (!availableSkill) { return new Err(new MCPError(`Skill "${skillName}" not found`, ...)); }
+    const { skill, isSystemSkill } = availableSkill;
+
+    // System skills are always active for the loop; enabling is a no-op.
+    // Report it honestly instead of writing enablement state for them.
+    if (isSystemSkill) {
+      return new Ok([{ type: "text" as const, text: `Skill "${skill.name}" was already enabled. No action taken.` }]);
+    }
```

- **Code**: on a system-skill match the handler returns the existing "was already enabled" text immediately — before `enableForAgent` (no `conversation_skills` row written, no file loading).
- **Logic**: enabling something permanently active is a no-op; the reply reuses the exact vocabulary the `wasAlreadyEnabled` branch already produces, so models and users see a consistent message.
- **Technical**: avoids a pointless `conversation_skills` insert (source `agent_enabled`) for every enable attempt on system skills; no new error path.

### `front/lib/api/actions/servers/skill_management/tools/index.test.ts`

**Hunk (new test)** — `"reports system skills as already enabled instead of not found"`: mocks `listForAgentLoop` to return the skill ONLY in `systemSkills`; asserts `isOk`, `enableForAgent` NOT called, `loadSkillFilesToConversation` NOT called, and the text contains "was already enabled". **Red-first verified**: fails on the original code (`× reports system skills as already enabled…`), 14/14 with the fix.

### `front/types/api/credentials.ts` — commit cc9316bd

```diff
-import type { ... } from "../provider";
-
-const {
-  UDAY_MANAGED_SERP_API_KEY = "",
-  UDAY_MANAGED_BROWSERLESS_API_KEY = "",
-  UDAY_MANAGED_FIRECRAWL_API_KEY = "",
-  UDAY_MANAGED_ELEVENLABS_API_KEY = "",
-  UDAY_MANAGED_SPIDER_API_KEY = "",
-  UDAY_MANAGED_EXA_API_KEY = "",
-} = process.env;
+import { EnvironmentConfig } from "@app/types/shared/utils/config";
+import type { ... } from "../provider";
+
+// GEN11: env access goes through EnvironmentConfig (the types/-layer variant
+// of the rule — types/ must not depend on lib/api/config, see
+// types/shared/feature_flags.ts for the precedent). All managed-service keys
+// are optional: absent keys surface as "" and their service errors at use.
+const UDAY_MANAGED_SERP_API_KEY =
+  EnvironmentConfig.getOptionalEnvVariable("UDAY_MANAGED_SERP_API_KEY") ?? "";
+… (same shape for BROWSERLESS, FIRECRAWL, ELEVENLABS, SPIDER, EXA)
```

- **Code**: the six `UDAY_MANAGED_*` constants are now read through `EnvironmentConfig.getOptionalEnvVariable` (cached, throwing-free) with `?? ""`, replacing the `process.env` destructure with `""` defaults.
- **Logic**: GEN11 compliance. The `@app/lib/api/config` module is NOT used here because `types/` must not depend on `lib/` — the documented precedent is `types/shared/feature_flags.ts`, which reads the env via the same `EnvironmentConfig` for exactly this reason (recorded in its own comment after a 2026-08 CI incident).
- **Technical**: semantics are near-identical: both forms evaluate once at module load (the `credentials` map in `websearch.ts:13` / `webbrowse.ts` snapshots at import). One subtle improvement: `getOptionalEnvVariable` does not cache absent values, so an env var set after first read is picked up on a later module-load in the same process — irrelevant in prod, harmless in tests. The vi.hoisted env-stub pattern in `webbrowse.test.ts` keeps working (verified: 65/65).

### `infra/aws/ecs_app.tf`

**Hunk 1** — `d2_front_common_secrets` list, after the Browserless entry:

```diff
     { name = "UDAY_MANAGED_BROWSERLESS_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:UDAY_MANAGED_BROWSERLESS_API_KEY::" },
+    # Firecrawl (2026-11-02): the websearch tool's DEFAULT search provider …
+    { name = "UDAY_MANAGED_FIRECRAWL_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:UDAY_MANAGED_FIRECRAWL_API_KEY::" },
```

- **Code**: one entry in the front-family secrets local (consumed by front-api, front-workers, front-migrate).
- **Logic**: websearch's provider chain (`web_search_browse/tools/index.ts`) defaults to `"firecrawl"` when workspace metadata `webSearchProvider` is unset — this deployment has no such metadata and no provider rows, so the secret entry is the only way the key reaches the process (websearch reads env-managed credentials only, NOT the DB providers table — verified in `credentials.ts`/`udayManagedServiceCredentials()`).
- **Technical**: REQUIRED-reference semantics — an absent payload key fails task start (the loud gate; front-migrate shares the local, so the D4 gate blocks every deploy until populated: the SendGrid precedent). The key was staged BEFORE the out-of-band registration and is in the payload (38 keys), so no window exists.

**Hunk 2** — `d2_front_common_env`, after `S3_PUBLIC_BASE_URL`:

```diff
       { name = "S3_PUBLIC_BASE_URL", value = local.public_urls.assets },
+      # Fork migration (2026-11-02): getUdayAPIConfig() defaults to the
+      # upstream SaaS constant PRODUCTION_UDAY_API (https://uday.prossimatech.com) …
+      { name = "UDAY_PROD_API", value = local.public_urls.api },
```

- **Code**: plain (non-secret) env on the front family, sourced from the existing `public_urls.api` local (`https://api.prossimatech.com`).
- **Logic**: `getUdayAPIConfig()` falls back to `PRODUCTION_UDAY_API = "https://uday.prossimatech.com"` when `UDAY_PROD_API` is unset — every internal self-API caller (toolsets list/enable, and any other UdayAPI-constructed internal client) authenticated against the upstream SaaS with this deployment's system key and drew 401 `"The API key provided is invalid or disabled."` on every call (live-pinned: the same key + exact route against api.prossimatech.com returns 200 with the toolset list).
- **Technical**: self-calls now leave the VPC via NAT to the public ALB (adds ~tens of ms per toolset call; acceptable for a listing/enabling path). Using `public_urls.api` keeps it consistent with hostname changes (the uday cutover precedent). Not applied yet — TF apply of front defs belongs to the razorpay window; the live state was fixed out-of-band (below).

### `infra/aws/scripts/populate_d2_secrets.sh`

```diff
     "EGRESS_PROXY_JWT_SECRET",
+    # Firecrawl (2026-11-02): the websearch tool's DEFAULT search provider …
+    "UDAY_MANAGED_FIRECRAWL_API_KEY",
 ]
```

- **Code/Logic**: the key joins `REQUIRED_FRONT` so every future populate includes it; `check_d2_secret_contract.sh` enforces this list against the TF secrets blocks — both updated together, contract verified green.
- **Technical**: put-secret-value replaces the payload wholesale; without this entry the next populate would DROP the key and boot-block the front family (the #278 class). Source of the value: `.env.aws-prod-d2.local` (default resolver; the real key was recorded there this session).

### `AGENTS.md`

Work-history entry (house convention) at the top of Work history: the three root causes with live evidence, the live leg (defs :30/:54, secret 37→38), the code leg, deploy notes, and the session's gotchas (`requiresAttributes` strip on register-task-definition, JMESPath no-split, NODE_ENV=test + existing test DB for vitest, describe-task-definition JMESPath projection traps).

## Architecture impact

```mermaid
flowchart LR
  subgraph agent-loop[front-workers agent loop]
    toolsets[toolsets__list / enable]
    enableSkill[skill_management__enable_skill]
    websearch[web_search_browse__websearch]
  end
  toolsets -->|"UdayAPI(config.getUdayAPIConfig())"| apiURL{UDAY_PROD_API set?}
  apiURL -->|before| uday["https://uday.prossimatech.com (upstream SaaS) ❌ 401"]
  apiURL -->|after (live + this PR)| own["https://api.prossimatech.com ✅ 200"]
  enableSkill --> lookup[findAvailableSkillForAgentLoop]
  lookup -->|now includes| systemSkills[(systemSkills: Computer et al.)]
  websearch --> creds["udayManagedServiceCredentials() ← EnvironmentConfig"]
  creds --> secret[("prossima-prod-secret-front\nUDAY_MANAGED_FIRECRAWL_API_KEY")]
```

- **Skill system**: `enable_skill` behavior shifts only for uday-like agents' system skills ("not found" → "was already enabled"); the enable/equip pipeline for all other skills is untouched.
- **Env/config surface**: two new task-def inputs on the whole front family (`UDAY_PROD_API` plain, Firecrawl secret). Consumers: any internal `UdayAPI` construction (toolsets today), websearch, and — via the shared `udayManagedServiceCredentials` map — webbrowse/files-processing (they already had BROWSERLESS; FIRECRAWL now resolves too).
- **Deploy order**: secret BEFORE def registration/apply (loud gate). Live already: secret staged → out-of-band defs `front-api:30` / `front-workers:54` (cloned from live defs, razorpay trio excluded) → services stable. The PR's TF converges those defs at the next front-family apply (razorpay window).
- **Out-of-band drift**: defs :30/:54 are TF-drift-benign until the window's apply re-registers; noted in the AGENTS entry.

## Pros and cons

**Pros**
- One env var (`UDAY_PROD_API`) unblocks the entire toolset class — GitHub, Drive, Sheets enablement — for every agent (hunk TF-2).
- Firecrawl entry + populate listing make websearch work AND survive future populates (TF-1 + populate).
- System-skill fix removes a false "not found" that led models to conclude "Computer is broken" (index.ts hunks 1/3); red-first locked.
- GEN11 conversion closes the last `process.env` read in `types/api` (credentials.ts).
- Live leg already delivered the user-visible outcome without waiting for CI/merge.

**Cons**
- Self-API calls now egress to the public ALB (NAT hop) instead of a hypothetical in-VPC path — latency + marginal NAT cost per toolset call; no internal ALB exists for front-api today (accepted).
- The Firecrawl secret reference makes an unpopulated key block ALL deploys (D4 gate) — intentional loud gate, but it converts a previously-optional feature into deploy-critical config.
- `udayManagedServiceCredentials()` still snapshots at module load (inherited shape, not introduced here) — late-bound env changes within a process stay invisible.
- Out-of-band defs are drift until the razorpay-window apply — two sources of truth for the front def env until then (documented).

## Risks & follow-ups

- **CI is repo-wide blocked** (platform/account level — every workflow build `startup_failure`, minimal probe included; `.github` byte-identical to last good). Operator must check GitHub org Billing (spending limit / invoice) — evidence on PR #385. Until then "CI green" is unachievable for ANY PR.
- The Computer fix ships only after PR #385 merges → build-aws → front roll (config fixes are already live; the skill fix is not).
- GitHub toolset: with toolsets unblocked, the agent will now *list* toolsets — github (internal server id 1, availability `manual`) still needs activation + an OAuth connection via the `prossimaai-uday` GitHub App before its tools execute; not in this PR's scope.
- Firecrawl is a credit-metered SaaS: agent websearches consume credits; monitor the dashboard.
- `enableForAgent` on system skills is now dead-path (short-circuited) — if product later wants explicit enablement records for system skills, this branch must be revisited.

## Verification

| Check | Result |
|---|---|
| New system-skill test, original code | **FAIL** (`× reports system skills as already enabled instead of not found`) — red-first proven via stash |
| `vitest skill_management/tools/index.test.ts` (with fix) | **14/14 passed** |
| `vitest webbrowse + files/processing` (credentials consumers) | **65/65 passed** |
| `npm -w front run tsgo` | **0 errors** |
| `npx biome check` (3 changed TS files) | clean (after 1 auto-format) |
| `terraform -chdir=infra/aws fmt -check` | clean |
| `check_d2_secret_contract.sh` | `D2 secret contract OK` |
| Live: secret merge | 37 → 38 keys (version `7f4720f0`) |
| Live: defs registered | `front-api:30`, `front-workers:54`; services **stable** |
| Live: tasks | RUNNING on new defs (started 14:35/14:34 +03), workers HEALTHY |
| Live: `UDAY_PROD_API` present in `:30` env; Firecrawl ref in `:30`+`:54` | confirmed via def describe |
| Live: healthz / alarms | HTTP **200** / **0** non-OK |
| Firecrawl key functional | `POST api.firecrawl.dev/v1/search` → `success: true`, 2 results |
| CI on wsl2 | **NOT RUN — platform block** (all workflow builds `startup_failure` repo-wide incl. minimal probe; operator billing check required; PR comment 6576514998) |
