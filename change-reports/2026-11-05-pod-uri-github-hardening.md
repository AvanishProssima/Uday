# Pod-uri guesses self-heal + GitHub tools refuse unconnected runs (PR #415, 2026-11-05)

Implements the two product fixes from the 2026-11-04 deep check
(`change-reports/2026-11-04-uday-pod-uri-github-me-deepcheck.md`), which
root-caused the operator's screenshot: pod_manager tools dying on a bare
`MCP error -32602` (model fabricated `dustPod.uri` from the workspace NAME)
and GitHub `search_advanced` silently running anonymously (toolset enabled,
never OAuth-connected). Branch `ws-4/pod-uri-github-hardening`, single-purpose
commits 804b3c10 + 03391c43 (review fixes).

## Code lens — every hunk explained

| File | Change |
|---|---|
| `input_schemas.ts` | `POD_CONFIGURATION_URI_PATTERN` segments widen `(\w+)` → `([^/]+)`; new exported `POD_URI_HINT` (single source of the model-facing uri contract); the dustPod zod regex message is built from it (`not a Pod URI - ${POD_URI_HINT}`) so the -32602 the model sees teaches the way out instead of `Invalid`. |
| `pod_manager/helpers.ts` | `getPod`: a workspace-segment mismatch now logs a warn (segment truncated to 200 chars) and **falls through to the same `fetchReadablePod(auth, podId)`** — the pod id is resolved in the authenticated workspace with the unchanged `canRead` gate; unresolvable guesses return `Pod not found: <id>. ${POD_URI_HINT}`. Parse failures return `Invalid Pod URI. ${POD_URI_HINT}`. New `fetchReadablePod` helper dedupes fetch+canRead+error across both paths. |
| `pod_manager/metadata.ts` | All **13** `dustPod` parameter describes now carry `POD_URI_HINT` (9 were "Optional Pod to X, will fallback to the conversation's Pod.", 2 — `retrieve_recent_documents`, `create_conversation` — had **no description at all**, 1 custom `move_conversation` describe got the hint appended, plus the 13th). |
| `pod_manager/metadata.test.ts` (new) | Tripwire: every tool exposing `dustPod` must describe "never construct", "conversation's Pod", "list_pods"; `checked >= 13` guards against the parameter disappearing. |
| `github/tools/index.ts` | `requireGithubConnection` decorator wraps **every** tool (`buildTools(...).map(...)`): no `extra.authInfo?.token` ⇒ `Err(MCPError(GITHUB_NOT_CONNECTED_ERROR, { tracked: false }))` — an error naming the fix (connect in Settings > Tools; `@me` resolves to the account on a personal connection, to the workspace app bot on a workspace connection). No silent anonymous execution. |
| Tests | `pod_configuration_uri.test.ts` (new, 4 cases: round-trip, dotted/dashed segments parse, non-pod uris reject, schema message carries the hint), `helpers.test.ts` (+3: name-segment self-heal, pod-id-in-both-slots self-heal, unresolvable guess ⇒ actionable error), `github/tools/index.test.ts` (+2: `authInfo: undefined` refused across 3 tool shapes, `token: ""` refused). |

## Logic lens — why these are the right semantics

- **Fabrication, not corruption, was the failure**: live rows 2542/2544 (workspace name in the sId slot) vs 2548 (correct sId, success one minute later). The schema was punishing a *guess* that the resolver can cheaply correct — the pod id is the trustworthy half and the workspace filter already protects cross-workspace reads.
- **Schema permissive, semantics strict**: widening `[^/]+` moves the real gate to `fetchReadablePod` (workspace filter + `canRead`), where it was already correct. The pre-existing invariant (unreadable ⇒ `Pod not found`, no sId-probing oracle) is preserved on both paths — review-verified.
- **Errors that teach**: every pod-uri failure mode now returns the same contract sentence; the model demonstrated in prod it self-corrects when told the actual sId — now it's told the *rule* on every failure.
- **Refuse > mislead**: an anonymous GitHub search returns public data that *looks* like a working connection (the agent in conversation 283 concluded "the GitHub connection is working"); a refusal names the missing action.

## Technical lens

- The -32602 comes from the MCP SDK's `registerTool` argument validation, serializing zod issues — a custom message on the regex reaches the model verbatim (screenshot's `"message":"Invalid"` was zod's default; now it's the hint).
- `authInfo` is only set when a real connection/credential exists (`mcp_metadata.ts`: bearer credentials or `getConnectionForMCPServer` ⇒ `token: access_token`); the platform-credential fallback sets `token: ""`, which the guard also refuses (falsy). A fabricated non-empty token would 401 loudly in octokit — never silently anonymous.
- No cycles: `input_schemas.ts` imports neither consumer.

## Architecture effects

- `POD_URI_HINT` is now the single seam between schema validation text, parameter descriptions, and runtime errors — wording changes are one-line.
- `requireGithubConnection` is a decorator at the toolset boundary: any future github tool inherits the guard by construction (no per-handler discipline needed).
- Blast radius deliberately narrow: the same `\w+` narrow-segment class still exists on `data_source_configuration://`, `table_configuration://`, `agent://` patterns — those uris are server-injected (not model-fabricated) and ride the #330 rebrand; left untouched.

## Pros / cons

**Pros:** the screenshot failure self-heals inside one conversation; contract is taught on every surface (description, -32602, runtime error); github misconfig becomes a named action instead of empty results; 8 red-first tests lock it.
**Cons / accepted trades:** schema now accepts any two non-slash segments (dead uris die one layer later, with a better message); self-heal success is model-invisible (server-log only) — posted as ledger question gap #4 for a product call on annotating success payloads; a user who deliberately uses GitHub tools anonymously (public repos only) now gets refusals — judged correct for this product (tools target the user's own repos).

## Verification (evidence)

- Red-first: with the implementation stashed, **8 of the 10 new tests failed on main** (2 pass-by-construction); with it applied, all pass.
- Final: focused 6-file run **90/90 green** (pod_manager dir incl. helpers+metadata+tripwire, pod_configuration_uri, github tools, input_configuration, tool_approval_labels); earlier neighbors mcp_servers_metadata (N), mcp_internal_actions/utils, mcp_actions **99/99**; `tsgo` 0 errors; `biome check` clean on all touched files; CI on the PR: 4× tsgo, format-check, danger-front, danger-connectors, react-doctor all **pass** (full front shard suite runs on the merged-tree backstop).
- pr-review ledger: 4 gaps posted (1 Spec body-counts, 2 Standards hint triplication, 3 Standards twin blocks + unbounded log field, 4 Spec question self-heal visibility); gaps 1–3 fixed (body PATCH + commit 03391c43) with anchored fix comments; gap 4 open for a product decision; own-fix review subagent: no findings.
