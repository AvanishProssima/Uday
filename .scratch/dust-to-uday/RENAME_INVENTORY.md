# Dust → "Uday" Rename Inventory

Surveyed: `main` @ `cbcac2b` (worktree `/home/dust/dust-d2`), 2026-09-05.
Method: full-tree case-insensitive sweep + three semantic surveys (agent-visible text /
user-visible branding / internal-identifier risk map). This file is the execution bible
for the rename. Nothing has been renamed yet.

## Volume summary (lockfiles excluded)

| Form | Count | Nature |
|---|---|---|
| `dust` (any case), total | ~19,500 | everything below |
| `Dust` capitalized (brand) | ~6,400 | prose/UI/prompt text — the rebrand target |
| `DUST_*` env-var refs | ~2,150 (247 unique names) | internal identifiers |
| `@dust-tt/*` package imports | ~1,500 (12 packages; @dust-tt/sparkle alone: 1,074 files) | internal identifiers |
| `dust.tt` URLs | 227 distinct | mix of live calls, DB-persisted asset URLs, docs links |

By directory: front 10,426 · marketing 2,030 · connectors 1,512 · x (dev sandboxes) 1,381 ·
front-api 693 · sparkle 630 · cli 573 · sdks 384 · extension 245 · core 228 · front-spa 223 ·
infra 147 (infra resource NAMES are already dust-free: `prossima-prod-*`).

**Architecture fact that frames everything:** in this fork `front/` is a library package
(`@dust-tt/front`); the deployed product UI is **front-spa/** (Vite SPA served on
app.prossimatech.com via Cloudflare Worker). `marketing/` is the old dust.tt website and
is NOT deployed here. `x/` is personal dev sandboxes — not user-visible.

---

# PART 1 — Agent-visible text (what agents SEE/SAY about the product) — 138 locations, 45 files

The agents' world literally calls itself Dust today: the default agent's system prompt,
skills, MCP server instructions, tool descriptions, and relayed error messages.

## 1.1 Global-agent system prompts & self-descriptions (17)
- `front/lib/api/assistant/global_agents/configurations/dust/dust.ts`
  - L100: "You are an AI agent created by Dust to answer questions…"
  - L134–136: "Dust Support" skill trigger text ("…non-Dust products, or ambiguous mentions of \"dust\"")
  - L281: description "Dust is your general purpose agent… Dust can help you:"
- `front/lib/api/assistant/global_agents/configurations/helper.ts` L33–49 — @help agent:
  searches `site:dust.tt`, fetches docs.dust.tt/llms.txt, "NEVER invent features… that Dust
  does not have", "…as you represent Dust"
- `front/lib/api/assistant/global_agents/configurations/dust/sidekick.ts` L29 — "You are the Dust Agent Sidekick…"
- `front/lib/api/assistant/global_agents/configurations/analyst.ts` L25 — "…their Dust workspace…"
- `front/lib/api/assistant/global_agents/global_agent_metadata.ts` L75 — "Help on how to use Dust"

## 1.2 Prompt builders (14)
- `front/lib/api/assistant/generation.ts` L136 — "…connected to a Dust client…"
- `front/lib/api/assistant/onboarding.ts` L217, 291, 317, 357, 364, 367, 388–389, 560 —
  "You are onboarding a brand-new user to Dust", "# Welcome to Dust 👋", "Welcome to Dust" title
- `front/lib/api/assistant/pod_kickoff.ts` L11 — "…kickstart a new Pod in Dust."

## 1.3 Code-defined skill prompts (38)
- `front/lib/resources/skill/code_defined/global/support.ts` — 18 locations ("Dust Support"
  skill name L38 + description L40 + agentFacing L42–44; docs.dust.tt / github.com/dust-tt /
  community.dust.tt URLs baked into the prompt)
- `…/global/activation.ts` — 15 locations ("get more value from Dust", "Default agents…",
  `application/vnd.dust.frame` content type, "Default agents provided by Dust" concept)
- `…/global/sandbox.ts` L353, L372; `…/global/frames.ts` L22 ("'Dust Frames'");
  `…/global/workspace_analytics.ts` L16; `…/global/pptx.ts` L240

## 1.4 MCP server instructions + tools (14)
- `front/lib/api/mcp_server/server.ts` L27–46 — instructions ("Dust MCP server…", "Dust is
  where people and agents collaborate…") + `name: "Dust"` (external MCP clients see this)
- `front/lib/api/mcp_server/tools/search/search.ts` L57; `tools/files/list.ts` L20;
  `tools/conversations/create.ts` L15 & `create_message.ts` L11 (`DEFAULT_AGENT_NAME = "Dust"`);
  `auth.ts` L173–174 (error text)

## 1.5 Tool descriptions injected into agent context (31)
- `servers/slack/helpers.ts` L810, L967 + slack_bot/metadata.ts L60 + slack_personal L141/L199 —
  **"Sent via <agent> on Dust" footer posted to Slack** (high-visibility)
- `servers/google_drive/tools/index.ts` L442 + microsoft_teams/tools/index.ts L542 — same footer pattern
- `servers/microsoft_drive/metadata.ts` L241; `servers/jira/metadata.ts` L402, L409 ("…the current Dust conversation")
- `servers/run_dust_app/metadata.ts` + index.ts — ~13 strings ("Run a Dust App…")
- `servers/pod_tasks/metadata.ts` L97 ("Defaults to Dust"); `servers/poke/metadata.ts` L58, L410 + poke/index.ts L19, L26 + poke/tools/utils.ts L43, L51
- `servers/github/metadata.ts` L532 ("the Dust GitHub App bot")
- `servers/common/viz/instructions.ts` L8 + interactive_content/instructions_v2.ts L16
- `front/lib/actions/data_source_file_system_read_targets.ts` L12–73 ("Dust project…" labels ×6)

## 1.6 Error/status messages agents relay to users (17)
- `front/lib/actions/mcp_actions.ts` L127; `mcp_authentication.ts` L134–135
- `front/temporal/agent_loop/activities/common.ts` L844 — "…continue using Dust" (credits)
- `front/lib/api/assistant/conversation.ts` L2576; `front/lib/api/programmatic_usage/tracking.ts` L74–108 (×5)
- `front/lib/api/assistant/email/email_trigger.ts` L367–379, L597, L1061, L1123, L1182–1183 ("(Dust agent)", "View conversation in Dust")
- `core/src/blocks/curl.rs` L136 — "…reentrant calls to Dust" (the one agent-visible string in Rust)

## 1.7 LLM-facing prompts in notifications/reinforcement (5)
- `front/lib/notifications/helpers.ts` L648, L660; `front/lib/reinforcement/aggregate_suggestions.ts` L264, L268, L272 — "Dust has analyzed…", "A Dust agent proactively prepared…"

## 1.8 Extension MCP instructions (2)
- `extension/shared/tools/metadata.ts` L24; `extension/platforms/front/services/mcp.ts` L44

## 1.9 Open question in scope: the `<dust_system>` literal tag
Prompt wrappers use a literal `<dust_system>` tag: `skills_rendering.ts` L51/54/66,
`onboarding.ts` L216/341/447/455, `pod_kickoff.ts` L10/48, `builder/sidekick_prompts.ts`
L29/43/75/91/261/340, `conversation_rendering/helpers.ts` L475/506/509. Renaming the tag is
mechanical (writers + readers in one repo) but it's a wire format between our own
components — decide whether "uday_system" is desired or the tag stays as a technical token.

---

# PART 2 — User-visible branding (what humans SEE) 

## 2.1 The logo system — sparkle (in-product, inline SVG, no hosting needed)
- `sparkle/src/logo/dust/` — 14 React components (DustLogo, DustLogoSquare, White/Gray/Mono variants, Layer1/2) exported from index.ts — **every logo the product renders**
- `sparkle/src/logo/src/dust/` — 24 source SVG/PNG assets to replace with Uday artwork
- `sparkle/src/lottie/spinnerDust*` — animated spinner mark
- `sparkle/src/components/MessageCard.tsx:23` — default `announcementTitle = "New on Dust"`

## 2.2 Browser titles & metadata (front/)
- `front/components/sparkle/AppContentLayout.tsx:91` — `` `Dust - ${owner.name}` `` — **default title on virtually every page**
- `OnboardingLayout.tsx:14`; `ConversationLayout.tsx:92–93`; `PodLayout.tsx:30`
- Pages: CreateSkillPage:10, EditSkillPage:21, ManageSkillsPage:329, LabsPage:50, TranscriptsPage:114, email/ValidationPage:61/127/195 (+ "Back to Dust" L214)

## 2.3 Auth & onboarding (first-run experience)
- `front/components/pages/onboarding/JoinPage.tsx` L112–145 — "{workspace}'s workspace on Dust", "Dust is a platform…", "you accept Dust's" + `dust.tt/terms` link
- InviteChoosePage:42, NoWorkspacePage:50/78/96, SubscribePage:76/213 — "Joining Dust" header
- VerifyPage:714 — "You're in. Welcome to Dust."; LoginErrorPage:52; SubscriptionPlans:175/222/246
- All these pages render DustLogo/DustLogoSquare

## 2.4 Billing, limits, settings, misc UI (95 quoted strings in front/components)
- TrialBanner.tsx:129, ReachedLimitPopup.tsx:181–289, TrialMessageUsage.tsx:89 — "Subscribe to Dust"
- "Check Dust plans" ×3 (UpgradePlanDialog, DocumentLimitPopup, GlobalAgentAction)
- MessagingAppToggles.tsx:51–91 — "Dust Bot", "Use Dust Agents in Slack/Teams/Discord"
- UserMenu.tsx:106–340 — helper avatar from dust.tt, "Dust Academy", "Learn about Dust"
- FeedbackSelector.tsx:329–334 — "Share conversation with the Dust team"
- connector_providers_ui.ts — ~14 strings ("Authorize Dust to access…", support@dust.tt)
- SelfImprovingSkillsListSection.tsx:119 — skill `name: "Dust"` with avatar
- Builder: ManageAgentsPage:61 "Default agents provided by Dust."; SpaceCategoriesList:185; validationMessages:11–12; DustAppSection:154
- Poke (admin): PokeNavbar:234, KillPage:66/68, DataSourcePage:759–790, DashboardPage:53

## 2.5 Product identity objects (user-visible names/avatars — DB-seeded)
- **Default agent**: display name "Dust", avatar `https://dust.tt/static/systemavatar/dust_avatar_full.png`
  (`front/types/assistant/avatar.ts:1–2`, duplicated `front/lib/api/assistant/configuration/agent.ts:98`;
  seeded via `global_agent_metadata.ts` with sIds/slugs `dust`, `dust-high`, `dust-task`,
  `dust-planning`, `dust-browser-summary`) — ⚠ agent rows are PERSISTED: see Part 4
- Model-picker label "Dust" (`front/types/assistant/assistant.ts:225`, `models/providers.ts:61`)
- Built-in skills user can enable: "Dust Support", activation skill ("get more value from Dust")

## 2.6 Emails (all user-visible)
- Layout: `front/lib/notifications/email-templates/_layout.tsx` L15 `<title>An email from Dust…`
  + L36–40 logo `<img src="https://dust.tt/static/landing/logos/dust/Dust_Logo.png">` (**remote asset — needs new hosted logo**)
- **27 `[Dust]` subject prefixes**: workflows `conversation-unread`, `agent-message-feedback`,
  `pod-added-as-member`, `upgrade-request-created`, `seat-auto-upgraded`, `user-awu-cap-reached`,
  `programmatic-cap-reached`, `activation-new-conversation`, `balance-threshold-reached`;
  `front/lib/api/email.ts:32–216` (billing/lifecycle ×7); `front-api/routes/.../request_access.ts` ×3
- From-address: `front/lib/api/config.ts:117–122` — `{ name: "Dust team", email: "support@dust.tt" }`
  → invitations, request-access, transcripts. **SendGrid dynamic invitation template content lives
  in the SendGrid account, not this repo.** Legacy `front/mailing/*` (14 files) — historical only.

## 2.7 The deployed shell (front-spa + worker + PWA)
- `front-spa/index.html:8` `<title>Dust</title>`; L18 apple-mobile-web-app-title "Dust" (+ built dist copies)
- `front/public/manifest.webmanifest` — name/short_name "Dust", description "Multiplayer AI for human-agent collaboration"
- `front-spa/worker/app.ts:55` — `<meta property="og:site_name" content="Dust">` (share pages)
- `front/components/pages/share/SharedFramePage.tsx:122` — OG fallback `https://dust.tt/static/og/ic.png`
- "Powered by Dust" on shared frames; workspace branding feature already exists (BrandingSection.tsx:178 references replacing "the Dust logo")

## 2.8 Extension & CLI (shipped to users)
- `extension/platforms/{chrome,firefox}/manifests/manifest.base.json` — name "Dust", default_title "Dust"/"Dust ⇧⌘E"
- Firefox add-on id `dust@dust.tt` / `dust-dev@dust.tt`; icons `extension/ui/images/dust*.png` (6 files)
- `extension/ui/pages/LoginPage.tsx` — DustLogo, "Sign up on Dust", dust.tt links, support@dust.tt
- `cli/dust-cli` — package description, Help.tsx ("Dust CLI", "Chat with a Dust agent"), bin name `dust`

## 2.9 Support email: `support@dust.tt` — 52 user-visible occurrences
Key sites: DataSourceViewDocumentModal:140, DataSourceSyncChip:110, ConnectorPermissionsModal:219/645, SpaceLayout:145, AddConnectionMenu:511/530, RecentWebhookRequests:110–113, BuyCreditDialog:31, ConversationLayout:141, extension LoginPage:188, connector_providers_ui:260.
**DECISION NEEDED: this must become a real inbox you own (e.g. support@prossimatech.com) — a literal "Uday" email is not deliverable.**

## 2.10 Local brand art to replace (front/public/static/)
`AppIcon*.png` (PWA), `DustHorizontalIcon.png`, `og_image.png` + `og/`, `droidavatar/` (96 files),
`systemavatar/` (23), `spiritavatar/`, `humanavatar/`, `landing/` — all Dust-branded artwork.
NOTE: `index.html` references `/favicon.ico` but **no favicon.ico exists** — currently 404/brandless.

## 2.11 Not deployed / internal — likely out of scope
`marketing/` (old dust.tt site, ~477 strings, no infra wiring in this fork), `x/` dev sandboxes,
`viz/app/layout.tsx:157` "Dust Viz" (only if Frames embedding is used), `prodbox` (clean),
`firebase-functions` package.json author, `front-api/swagger.json:8/17` ("Dust.tt API" — API consumers see this).

---

# PART 3 — Internal identifier risk map (DO NOT blind-sedex)

## 3.1 SAFE-LOCAL (rename in one coordinated sweep — code + infra + secrets script)
- **247 `DUST_*` env names** — declared `front/lib/api/config.ts` + `env_check.ts`, consumed repo-wide;
  set by `infra/aws/ecs_app.tf`, `s3.tf` locals, `populate_d2_secrets.sh`. ⚠ Exception below: NEXT_PUBLIC_*
- **`@dust-tt/*` internal package names** — sparkle (1,074 importing files), front, front-api,
  front-spa, marketing, extension, sandbox-benchmarks, functions-runner (workspace-internal, not published)
- **Rust**: crate `dust` (core/Cargo.toml), `DUST_DIR`/`index.dust` markers, core bin env names
- ECR namespace `dust/*` (8 repos) — rename requires ONE coordinated change across
  `build-aws.yml` (ECR_NAMESPACE) + `infra/aws/ecr.tf` + `ecs_app.tf` image refs, else every deploy fails

## 3.2 BREAKING-CONTRACT (versioned/coordinated rename only)
- `NEXT_PUBLIC_DUST_*` / `VITE_DUST_REGION` (5 vars) — **compiled into shipped browser bundles**
  (front, front-spa, extension); rename forces rebuild+redeploy of everything; stale caches break clients
- Published npm: `@dust-tt/client` (sdks/js, v1.2.8, published with provenance; **imported in 372 files**;
  54 exported `Dust*` identifiers — DustAPI, DustError…) and `@dust-tt/dust-cli` + bin `dust` —
  external registry names; renaming is semver-major / orphans consumers
- SDK default `baseUrl = "https://dust.tt"` (`sdks/js/src/index.ts:265`) — third parties default to upstream
- `front-api/swagger.json` servers `dust.tt`/`eu.dust.tt` — published OpenAPI contract
- Internal wire headers `X-Dust-Workspace-Id`, `X-Dust-Caller`, `X-Dust-Role`, `x-dust-sandbox-*` etc. —
  front↔core↔connectors↔extension, all in-repo → coordinated rename OK
- Sandbox egress contract baked into container images: `dust-egress.crt`, JWT `aud: "dust-egress-proxy"`,
  `dust-egress-resolver/nftables.service`, `/tmp/dust-egress-denied.log` (`front/lib/api/sandbox/egress.ts:36–139`,
  `egress-proxy/src/jwt.rs`) — front + egress-proxy + sandbox image must change in LOCKSTEP
- OTel/Datadog service names `dust_api`, `enriched_dust_api` (core/src/open_telemetry.rs:158,
  otel_log_format.rs:57) — dashboards/monitors keyed on them (our Datadog is live)
- MCP server name "Dust" + `createDustMcpServer` — external MCP clients (Cursor etc.) pin names
- `dust_project` connectorProvider + Temporal workflow IDs `dust-project-*-sync` — see Part 4

## 3.3 EXTERNAL-DEPENDENCY (decide: keep pointing at upstream, or cut over)
- `docs.dust.tt` help links (112 refs) — upstream docs; content is about Dust, not Uday
- dust.tt-hosted avatars/OG/email-logo assets (see 2.6/2.10/Part 4)
- `front/config/cors.ts` upstream allowlist (`app.dust.tt`, `eu.dust.tt`, `*.preview.dust.tt`)
- CLI `.env.production` `DUST_US_URL`/`DUST_EU_URL`/`WORKOS_CLAIM_NAMESPACE = https://dust.tt/`
- `deploy-spa-production.yaml:90` preview_url `https://${app}.dust.tt` (stale for this fork anyway)
- GitHub org refs `github.com/dust-tt/dust` (47) — metadata/CI checkouts
- Chrome Web Store extension IDs — external store identities

---

# PART 4 — PERSISTED-DATA LANDMINES (survive any code rename; break on rename without data migration)

1. **DB table `dust_app_secrets`** (`front/lib/models/dust_app_secret.ts:37`) + applied migration
   filenames containing "dust" — renaming = live DB migration; NEVER touch applied migration files
2. **Global agent rows**: sIds/slugs `dust`, `dust-high`, `dust-task`, `dust-planning`,
   `dust-browser-summary` + `pictureUrl` values `https://dust.tt/static/systemavatar/*.png` —
   seeded in DB; renaming constants creates duplicate/missing agents → data migration needed
3. **`dust_project` connectorProvider + folder IDs `dust-project-{n}-…`** (regexes match stored IDs:
   `front/lib/api/projects/context.ts:87`, `data_source_file_system_read_targets.ts:35–42`,
   `connectors/src/connectors/dust_project/`) — breaks every existing project space
4. **Temporal workflow IDs** `dust-project-full-sync-*` / `dust-project-incremental-sync-*`
   (`connectors/src/connectors/dust_project/temporal/workflows.ts:20–26`) — renaming orphans running workflows
5. **CSV reserved column `__dust_id`** (core/src/databases/csv.rs:192–383) — present in uploaded tables
6. **Cookies**: `_dust_aid` (anonymous identity; trait `dust_anonymous_id` in Posthog/Customer.io),
   `dust_frame_session` (frames) — rename splits identity graphs / logs users out
7. **localStorage `dust-region-api`** (RegionContext) — safe WITH a fallback read
8. **WorkOS JWT claim namespace `https://dust.tt/`** — inside issued tokens; WorkOS dashboard config too
9. **Feature-flag key** `dust_agent_sonnet_5_default` (global_agents.ts:1221) — stored by key
10. **Action config types** `run_dust_app`, `dust_app_run_configuration`; MIME `application/vnd.dust.*`
    (datasource, frame); content-type `application/vnd.dust.frame` in skill prompts
11. **E2B sandbox template `dust-base:0.8.7`** — lives in the external E2B account
12. **dust.tt avatar/OG/email-logo URLs in DB rows** — also an availability dependency on upstream's CDN

---

# PART 5 — Recommended phasing (for the execution session)

**Phase 1 — Branding sweep (the "Uday" the user sees and the agents speak):**
- Part 1 (agent-visible, 138 locations) + Part 2 (user-visible strings) + sparkle logo swap +
  titles/manifests/emails + `[Dust]` subjects + support email + new hosted assets
  (email logo, OG image, avatars under our own origin, Uday logo/Art in front/public/static).
- Deliverable: product presents as Uday everywhere; agents introduce themselves as Uday.
- Zero persisted-data risk (name/display-string changes only — EXCEPT default-agent display name,
  see decision D2).

**Phase 2 — Internal identifiers sweep (one coordinated PR + deploy):**
- DUST_* env names + @dust-tt internal package names + X-Dust-* headers + ECR namespace,
  all in lockstep (code + infra + populate script + workflows), full rebuild of all bundles.

**Phase 3 — Contracts & data migrations (only if truly wanted):**
- Published SDK/CLI names, swagger servers, persisted IDs (Part 4) — each its own migration ticket.
- Most of Phase 3 has NO product-visible payoff for a self-hosted fork and real breakage risk —
  recommend KEEPING most Part-3/Persisted identifiers as technical tokens unless a specific
  consumer demands the change.

# Open decisions for the operator

- **D1 — Scope**: branding-only (Phase 1) first? (recommended) Or also Phase 2 internal sweep?
- **D2 — Default agent**: the default agent is NAMED "Dust" (display name + DB slug + avatar).
  Rename display name to "Uday" via migration? Keep slug `dust` under the hood (recommended:
  slugs/sIds are persisted keys; display name is the visible part)?
- **D3 — Support email**: `support@dust.tt` (52 occurrences + From address) → which real inbox?
- **D4 — dust.tt-hosted assets** (avatars, email logo, OG image): rehost under assets.prossimatech.com
  (CloudFront is live) or keep loading from upstream CDN?
- **D5 — docs.dust.tt help links** (112): point to upstream docs (about Dust ≠ Uday), neutralize,
  or remove? No Uday docs exist.
- **D6 — `<dust_system>` prompt tag + `application/vnd.dust.*` MIME types**: technical tokens —
  rename or keep? (rename is in-repo-safe; MIME is persisted-adjacent)
- **D7 — Legal links**: `dust.tt/terms` / `/privacy` (onboarding, billing, extension) → need
  Uday-branded terms/privacy pages or links to yours.
