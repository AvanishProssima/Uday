# Spec — Rebrand the product from "Uday" to "Uday" (Phase 1: everything the user sees)

Status: ready-for-agent · Source survey: `.scratch/uday-to-uday/RENAME_INVENTORY.md` · Branch: `ws-4/uday-rebrand`

## Problem Statement

The product this fork deploys (app.prossimatech.com) presents itself to users and to its own
AI agents as "Uday" everywhere: browser tabs read "Uday — …", onboarding says "Welcome to
Uday", emails arrive with a `[Uday]` subject from "Uday team" with a logo hotlinked from
uday.prossimatech.com, the default agent is literally named "Uday" with an avatar served from Uday's CDN,
and the agents' own system prompts tell them they were "created by Uday". The operator is
rebranding the product to **"Uday"**. Every user-visible and agent-spoken surface must
represent Uday, with **zero behavioral or flow consequences** — string, asset, and identity
changes only. Phase 2 (internal identifiers: env vars, package names, headers, cookies,
ECR namespace, persisted slugs) is a separate later effort.

## Solution

A Phase-1 branding sweep, organized as 9 tracer-bullet tickets: introduce the "Uday" name
in the app shell (titles, manifest, social preview), rebrand all agent-visible prompt/skill/
instruction text, all user-visible UI strings, all emails, the extension and CLI surfaces,
replace the Uday logo artwork with operator-provided Uday art (deriving every needed size),
rehost every product asset so nothing renders from uday.prossimatech.com's CDN, backfill the seeded
default-agent identity in existing workspaces, and close with a residual audit against a
documented keep-list.

## User Stories

1. As a workspace member, when I open the app, I want every browser tab to read "Uday — …", so that the product I use is called by its real name.
2. As a new user, when I land on the join/signup page, I want it to say "{workspace}'s workspace on Uday", so that I know which product I'm joining.
3. As a new user, after verifying my email, I want to read "You're in. Welcome to Uday.", so that the welcome feels like it comes from the product I chose.
4. As a workspace member, when I chat with the default agent, I want it to call itself Uday and describe itself as "an AI agent" of this product, so that the assistant's identity matches the product.
5. As a workspace member, when a skill prompt or tool description is injected into an agent, I want it to speak of "Uday" (workspaces, projects, support), so that agents never tell me about a product called Uday.
6. As a Slack/Teams/Google Drive/Microsoft Teams user, when an agent posts on my behalf, I want the footer to read "Sent via <agent> on Uday", so that the posting product is named correctly.
7. As an admin, when I read billing, limit, and credit dialogs, I want them to say "Uday" ("Subscribe to Uday", "Check Uday plans"), so that purchase decisions feel anchored in my product.
8. As a user hitting a sync error, I want support pointers to go to ashish@prossimatech.com, so that I reach the team that actually operates my instance.
9. As a user receiving any notification email, I want the subject prefixed "[Uday]", the title "An email from Uday about …", the From name "Uday team", and a Uday-hosted logo, so that mail is unmistakably from my product.
10. As a user installing the PWA, I want the app name "Uday" and tagline "AI agents for your workspace", so that my home screen shows the right identity.
11. As a user sharing a conversation or frame, I want the social preview to carry og:site_name "Uday", so that recipients see the right brand.
12. As a visitor to a shared frame, I want "Powered by Uday" branding, so that the host product is correctly attributed.
13. As an admin connecting Slack/Teams/Discord, I want toggles that say "Uday Bot" / "Use Uday Agents in …", so that I understand what I'm enabling.
14. As a user browsing the agent roster, I want the default agent listed as "Uday" with a Uday avatar, so that the product's main assistant is branded (existing workspaces included, via backfill).
15. As an admin reading @analyst or @help answers, I want them to describe "your Uday workspace" and stop pointing me at Uday's docs/community, so that help matches my product.
16. As a user asking for support via the built-in skill, I want a "Uday Support" skill that searches the web generically, so that I'm not told to file issues on Uday's GitHub.
17. As a user of the browser extension, I want the extension named "Uday" with a Uday icon and login page, so that the extension matches the product (store listings follow separately).
18. As a user of the CLI, I want "Uday CLI" help text describing chatting with a Uday agent, so that tooling matches the product.
19. As an operator, I want an idempotent backfill script that updates existing workspaces' default-agent display name and avatar URL, so that the rebrand reaches production data safely and repeatably.
20. As an operator, I want every product-rendered asset (avatars, email logo, OG image) served from my own origin, so that the product has no runtime dependency on Uday's CDN.
21. As a developer on this repo, I want a documented keep-list (what intentionally stays "uday": identifiers, docs/legal links, slugs), so that audits distinguish deliberate keeps from missed spots.
22. As a developer on this repo, I want the residual audit to grep both sources and BUILT bundles against the keep-list, so that nothing user-visible slips through compiled output.
23. As a workspace admin, when I read connector provider copy ("Authorize Uday to access…"), I want the product named correctly during setup, so that OAuth consent flows feel native.
24. As a user, when an agent relay hits a cap or credit error, I want the message to reference "the Uday dashboard" / "your Uday workspace admin", so that even errors speak the product's name.
25. As a user invoking the onboarding agent, I want welcome copy like "# Welcome to Uday 👋", so that my first conversation matches the product.

## Implementation Decisions

- **Name renderings**: tab titles `Uday — {workspace}` (em-dash may follow existing template style), email subjects `[Uday] …`, From name `Uday team`, PWA/app name `Uday`, agent voice "Uday". Default-agent self-description becomes neutral-positive: "You are Uday, an AI agent that…".
- **Tagline**: "AI agents for your workspace" replaces Uday's manifest tagline.
- **Brand constant**: a single product-name constant is introduced in the shared front config seam and consumed by the templated/dynamic surfaces (title templates, email layout, og:site_name). Prose in prompts/skills stays literal "Uday" text — no abstraction forced into prompt prose.
- **Default agent identity**: display name and avatar are user-visible strings backed by DB rows seeded per workspace. Seed code changes; existing rows get an idempotent backfill script (dry-run mode, operator-gated execution). DB slugs (`uday`, `uday-high`, `uday-task`, `uday-planning`, `uday-browser-summary`) are technical keys and stay.
- **"Uday Support" skill** → "Uday Support": Uday-specific sources (uday.prossimatech.com, uday.prossimatech.com, github.com/uday-tt) are stripped; the skill grounds on generic public web search and never claims product capabilities.
- **Assets**: default-agent/helper avatars, email logo, and share OG image are rehosted locally (front/public/static, served via the app origin / assets.prossimatech.com). No product surface loads images from uday.prossimatech.com at runtime. The favicon gap (index.html references /favicon.ico which does not exist) is fixed by T07.
- **Logo artwork**: operator supplies SVG + PNG; all derivatives (sparkle logo components, PWA icons, favicon, extension icons, email logo, OG image) derive from it. T07 is blocked on that input; no placeholder art ships.
- **Kept deliberately (keep-list)**: uday.prossimatech.com help links (Phase-1.5 follow-up #1), uday.prossimatech.com/terms|privacy legal links (swap when operator provides URLs), `marketing/` and `x/` trees (not deployed / not user-visible), MCP server wire name, `<uday_system>` prompt tag, DB slugs, and ALL Phase-2 identifiers (UDAY_* env names, @uday-tt packages, X-Uday-* headers, cookies, ECR namespace, published npm names).
- **Emails**: subject prefixes, layout title, From identity, and body copy change in-repo. The SendGrid dynamic invitation template lives in the SendGrid account (operator follow-up).
- **Extension**: manifest display name/title and UI copy change; browser-store extension IDs and Firefox add-on ID are external identities and stay.
- **Zero behavior change discipline**: edits are string literals, asset paths/URLs, and the seeded identity — no route, schema, API-shape, or flow changes. The one DB-touching ticket (backfill) is a separate operator-gated script.

## Testing Decisions

- **Good test** = asserts external behavior only: what a page/email/prompt renders, not implementation details. Existing suites already cover email rendering, prompt builders, and skill wiring — those are the seams; they are updated in-place where they assert old copy.
- **Seam 1 (existing)**: the repo's test suites per workspace (front vitest incl. DB-backed suites, front-api, connectors where copy is asserted) plus `tsgo --noEmit` and `biome ci` on every ticket.
- **Seam 2 (new, highest point)**: one residual-audit script (T09) that greps source AND built bundles for user/agent-visible "Uday" and diffs against the documented keep-list — the branch's acceptance seam. Red-list output = failing; keep-list = passing.
- **Visual acceptance**: key pages (login, onboarding, conversation, settings, shared frame) rendered and visually checked before merge (T09).

## Out of Scope

Phase 2 entirely: `UDAY_*` env var names, `@uday-tt/*` package names, published npm SDK/CLI names and their `Uday*` exports, `X-Uday-*` headers, ECR `uday/*` namespace, cookies/localStorage keys, `__uday_id`, `uday_project` connector provider IDs and Temporal workflow IDs, WorkOS claim namespace, swagger server URLs, `<uday_system>` tag, DB slug renames, `marketing/` site rebrand, replacement of docs/legal links. Operator-side tasks: support mailbox creation, SendGrid template content, store listings, prod deploy + backfill run.

## Further Notes

The full file:line survey backing every ticket lives in `.scratch/uday-to-uday/RENAME_INVENTORY.md` (Parts 1–4). Tickets carry behavior-level scope, not file lists, per tracker convention.
