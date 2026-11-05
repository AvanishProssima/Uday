# Deep check — uday "Get Pod information" -32602 + GitHub `@me` search + PR #330 verdict (2026-11-04)

Investigation task (no product code changed). The operator's screenshot from the
uday deployment showed two failures in one conversation and asked whether
merging PR #330 (the deep-rebrand draft) would make the problems — and the
dust identifiers — vanish. Verdict up front: **#330 fixes neither failure and
is not mergeable today (red typecheck, incomplete SDK rename, no data-cutover
story).** Both failures are root-caused below with live prod evidence.

Evidence conversation: `conversations` id **283** (workspace
`txF19TxDsq`, named "avanish.upadhyay"), agent message **387**, run on
deepseek-chat via litellm, 2026-11-04 21:26 UTC — exactly the screenshot
conversation.

---

## 1. `MCP error -32602 … Invalid arguments for tool get_information … path ["dustPod","uri"]`

### Code lens (where it breaks)

- The pod uri contract lives in
  `front/lib/actions/mcp_internal_actions/input_schemas.ts:28`:
  `POD_CONFIGURATION_URI_PATTERN = /^pod:\/\/dust\/w\/(\w+)\/pods\/(\w+)$/`.
- Builder: `front/lib/actions/mcp_internal_actions/pod_configuration_uri.ts:8`
  → `pod://dust/w/${workspaceId}/pods/${podId}` (workspace **sId**, pod sId).
- The `dustPod` argument of every `pod_manager__*` tool is
  `z.string().regex(POD_CONFIGURATION_URI_PATTERN)` — a dot anywhere in the
  `w/` segment fails `\w+` → the zod `invalid_string` error surfaces verbatim
  as `MCP error -32602` in the tool detail panel.

### Logic lens (who produced the bad uri — the actual bug)

**Not the server. The model fabricated the uri.** Prod DB
(`agent_step_contents`, workspace `txF19TxDsq`):

| row | tool | dustPod.uri passed by the model | result |
|---|---|---|---|
| 2542 | `pod_manager__semantic_search` | `pod://dust/w/avanish.upadhyay/pods/vlt_q03Y149aTx` | -32602 (dot fails `\w+`) |
| 2544 | `pod_manager__get_information` | `pod://dust/w/avanish.upadhyay/pods/vlt_q03Y149aTx` | -32602 (the screenshot) |
| 2548 | `pod_manager__semantic_search` | `pod://dust/w/txF19TxDsq/pods/vlt_q03Y149aTx` | succeeded |

Key facts:

- **Every workspace sId in prod is clean alphanumeric** (live query:
  `txF19TxDsq, HUSJWOfOVI, 83Y0v2BA7q, hc0OPCW2em, CKyDvQQ0b0, jXzt425yD3,
  7Z7IWKTOcN, xwF4JoKBAI`). The workspace named "avanish.upadhyay" has sId
  `txF19TxDsq`. Nothing in the DB is dotted — my initial dotted-sId hypothesis
  was disproven by the data.
- All server-side uri builders pass the real sId
  (`input_configuration.ts:279` renders `project.workspace.sId` at run time;
  `pod_manager/tools/index.ts:834/:1022` pass `owner.sId`). The pod_manager
  code has **never changed** since the fork's initial commit — deployed build
  == main here.
- The model (deepseek-chat) **composed** the uri from the workspace *name*
  (which it sees in conversation context) + the pod sId (`vlt_…`, learned
  from a previous tool output). It guessed; the regex rejected the dot; one
  minute later it self-corrected with the true sId and the identical call
  succeeded. An earlier conversation (rows 2438–2468, workspace
  `hc0OPCW2em`) shows the same class: row 2464 put the **pod sId in the
  workspace slot** (`pod://dust/w/vlt_ySrW3XjMJt/pods/vlt_ySrW3XjMJt`) — that
  one *passes* the regex and fails later at lookup, so the regex is not even
  the real guard.

### Technical lens (design conclusion)

The failure mode is "model guesses an opaque composite identifier". The tool
contract says `dustPod` is *optional* ("will fallback to the conversation's
Pod") but nothing tells the model to never fabricate one, and the error
message doesn't teach the contract.

**Recommended fix (small, no schema migration):**
1. Tool descriptions (pod_manager metadata): "NEVER construct or guess
   `dustPod.uri`. Copy it verbatim from a previous `list_pods`/`create_pod`
   output. Omit `dustPod` entirely to target the conversation's Pod."
2. Actionable errors: on uri parse failure return "Invalid pod uri — omit
   dustPod to use the conversation's Pod, or copy the uri exactly from
   list_pods output" instead of the raw zod dump.
3. (Strongest) stop letting the model supply it at all: server-side
   auto-fill of the conversation's pod for `pod_manager` tools (the
   configurable-tool-input machinery already knows it), or a fallback that,
   when the uri's pod sId exists in the *current* workspace, ignores a
   mismatched workspace segment and logs.
4. Optionally widen the regex segments to `[\w.\-]+` as defense-in-depth —
   but only together with semantic (workspace, pod) validation, since the
   regex already passes garbage that later fails lookup.

---

## 2. GitHub search "isn't returning results with @me"

### What actually ran (rows 2552–2575)

The agent **enabled the GitHub toolset live** (`toolsets__list` →
`toolsets__enable` `msv_q03Y149W2T` — the #385 toolset-enable fix is
*working in prod*), then ran `github__search_advanced`:

| query | outcome (from the stored outputs/agent narration) |
|---|---|
| `Portfolio in:name,description user:@me` | nothing |
| `user:@me sort:updated` | nothing |
| `portfolio in:name,description` | **many public results** |
| `user:avanishupadhyay portfolio` | nothing |
| `user:prossimatech portfolio` | nothing |
| `org:prossimatech` | nothing |
| `get_issue`/`list_issues`/`list_pull_requests` on `octocat/Hello-World` | **worked** — "the GitHub connection is working" |

### Root cause

**There is no GitHub connection in this workspace.** Live DB:
`mcp_server_connections` for ws `txF19TxDsq` contains only gmail
(`ims_bnZYnmhR7O`, workspace) and google_sheets (`ims_ARsg16H979`,
workspace) plus two unmatched personal-actions servers — **no
`ims_Q8Ac4uf35L` (github, id=1, computed with the repo's own
`internalMCPServerNameToSId` and cross-checked against three known-good
matches) row at all.**

With no connection, `authInfo?.token` is undefined and
`createOctokit` (`front/lib/api/actions/servers/github/tools/index.ts:85`)
constructs `new Octokit({ auth: undefined })` → **every search executed
anonymously**. Anonymous GitHub search: public data works (that's why the
generic portfolio search and octocat reads succeeded); `user:@me` can never
resolve; the guessed usernames/org (`avanishupadhyay`, `prossimatech`) have
no matching public repos → "no results". The agent burned ~10 steps
rediscovering this; the tool never told it.

Note the in-repo doc (github/metadata.ts:532) already records the second
layer: even WITH the workspace (shared) GitHub App connection, `@me` resolves
to the app bot — the user's username must be passed explicitly. So there are
two stacked traps: no connection ⇒ anonymous ⇒ `@me` dead; workspace App
connection ⇒ `@me` = bot ⇒ user-scoped qualifiers dead.

**Recommended fix:**
1. Operator leg: connect GitHub — a **personal** connection (then `@me`
   works as documented) or the workspace GitHub App (then agents must pass
   explicit usernames).
2. Product leg (small): when `authInfo?.token` is absent, fail the tool with
   "GitHub is enabled but not connected — connect it in Settings → Tools"
   instead of silently searching anonymously; or tag outputs
   "(unauthenticated, public results only)". Silent-anonymous is the trap
   that produced this conversation.

---

## 3. PR #330 — "phase-2 deep rebrand — complete removal of dust identifiers"

State: **OPEN DRAFT** (`ws-4/uday-deep-rebrand`, ~3000 files), **tsgo RED**
(one typecheck leg fails; dependent test shards skip).

What it does to the surfaces in this investigation:
- Renames the uri schemes **and** regexes:
  `pod://dust/…` → `pod://uday/…`, same for `agent://`, `data_source_configuration://`,
  `table_configuration://` — builder + regex changed together (consistent).
  **The `(\w+)` segments are untouched** → the pod-uri failure mode of §1
  survives the rebrand unchanged.
- Renames internal mime strings `application/vnd.dust.tool-input.*` →
  `vnd.uday.tool-input.*` (incl. `dust-pod` → `uday-project`) and imports
  `@dust-tt/client` → `@uday-tt/client`.
- **Touches 0 files under `sdks/`** — but the SDK package on main is still
  `@dust-tt/client` (`sdks/js/package.json`) and the front's mime constants
  (`INTERNAL_MIME_TYPES`, `INTERNAL_MIME_TYPES_VALUES`) are imported from it.
  The PR therefore references a renamed SDK that does not exist in the tree
  — consistent with the red typecheck. This alone blocks merge.
- All three `://dust/w/` producer files on main ARE covered by the PR
  (`input_configuration.ts`, `pod_configuration_uri.ts`,
  `query_tables_v2/metadata.ts`) — no missed scheme site found.

Risks even once it compiles (cutover class):
- **Persisted data keeps the old strings**: stored tool contents (mime
  `vnd.dust.tool-input.dust-pod`, uris `pod://dust/…`) live in
  `agent_step_contents` and agent memory/instructions forever. After
  cutover, parsers accept only `://uday` and schemas const-check only
  `vnd.uday.*` → old conversations lose rich rendering/validation, and any
  model replayed old uris fails exactly like §1. Needs dual-accept at the
  parse/render layer or a migration.
- Fleet skew: SPA vs front-api vs front-workers roll at different times;
  mixed acceptance windows must be harmless (they currently aren't).

**Answer to the operator's question: merging #330 would NOT make the
screenshot errors vanish** — §1's regex is unchanged and §2 is a
connection/behavior issue, not branding. And #330 cannot be merged today:
red tsgo, missing SDK rename, no old-data cutover story. Recommendation:
keep the draft, add the sdks/ rename leg, add dual-accept parsing for
`://dust` + `vnd.dust.*` from persisted data, re-run typecheck, and land the
§1/§2 product fixes independently of it.

---

## Deployment context

- Deployed front-api/front-workers (Nov-02 roll, per work history) predate
  merged #385 (the tool-fixes code leg still owes a build+roll), but the
  pod_manager, github server, and input_configuration code involved here is
  byte-identical from the fork's initial commit through today's main —
  **deployed == main for both bugs; neither is a staleness artifact.**
- Live proof the #385 toolset config fixes are already effective:
  `toolsets__list`/`toolsets__enable` executed successfully mid-conversation
  (rows 2552/2554).

## Artifacts

- Investigation script (persistent):
  `.scratch/deepcheck-330/db_check.py` (read-only SSM-tunnel DB checks).
  Ephemeral query rounds ran from `/tmp/deepcheck{2..13}.py`; bastion
  `i-07ab7ce4f2b6a6560` was launched for the tunnel and **terminated**
  after use; no data was modified anywhere.
- Evidence rows: `agent_step_contents` 2542/2544/2548 (pod uri), 2550–2575
  (github searches), `mcp_server_connections` 1–26, `workspaces` (8 rows,
  all-alnum sIds).
