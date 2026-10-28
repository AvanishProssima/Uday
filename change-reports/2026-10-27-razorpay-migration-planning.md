# Change report — 2026-10-27 — Razorpay migration: impact check, dedicated-PR decision, spec #333 + review, tickets #334–#340

## Header

- **Task (user's words):** "move on from stripe to razorpay now, do a brief check how much code changes… We have a dedicated pr for this, Decide what to do with that pr. Create an implementation plan… Create plan, Take a review, divide into tickets, then we will proceed to each ticket one by one. Use matt-pocock skills."
- **Date:** 2026-10-27 · **Branch:** `ws-4/selfhosted-ci-tail` (the LIVE checked-out branch — the session snapshot claimed `ws-4/tender-agents-docs`, the recorded header-vs-reflog gotcha, caught at commit time; no repo code changed)
- **Fixed point:** uncommitted/untracked session work. Repo diff: `.scratch/razorpay/` (new, 8 files, 230 lines) + `change-reports/2026-10-27-razorpay-migration-planning.md` (this file) + an AGENTS.md work-history entry (~30 lines, sitting atop a sibling session's uncommitted 63-line CI entry — deliberately NOT committed here).
- **Tracker state changed (outside git):** issues **#333 (spec) + #334–#340 (tickets) created**, **#255/#256/#258/#259 closed** as superseded, **#278** commented (closes at #338), review evidence comment on #333.
- **Counts:** +~265 / −0 repo lines, all Markdown planning artifacts. Zero code, zero infra, zero schema.

## What was asked / what was done

**Asked:** assess the Stripe→Razorpay migration size, resolve the fate of "the dedicated PR", and produce a reviewed, ticket-split implementation plan — fast, using the matt-pocock skill flow.

**Done:** ran the main flow (`ask-matt` routing → facts → sharpen → `to-spec` → review → `to-tickets`). Established by exhaustive search that **no Razorpay PR exists anywhere** (PRs, issues, branches, commits — all empty); the "dedicated PR" is **#263, already merged** — decided its fate as *architecture kept, payment seam swapped*. Produced a full Stripe-touchpoint inventory (Explore agent, 53 tool reads) proving the swap surface is small and well-seamed; verified Razorpay API facts against primary docs; wrote spec **#333**; ran a two-axis review that caught **2 blockers + 6 should-fixes** and folded every finding back into the spec; split into **7 tracer-bullet tickets with blocking edges** and disposed the superseded Stripe tickets.

## Walkthrough

### 1. `.scratch/razorpay/spec.md` (94 lines, created then edited 9 times)

**Code:** the spec artifact — Problem, Solution, 26 user stories, 16 implementation decisions, testing decisions, out-of-scope, further notes. Published verbatim as issue #333 (body updated after the review round).

**Logic:** the spec's load-bearing design, decision by decision:
- **Scope = the prepaid-packs rail only.** PR #263's provider-agnostic core (pack catalog, credit wallet, grant/extend stacking, lapse sweep, free-access coupons) is retained untouched; the dormant upstream Stripe stack (subscriptions/portal/PAYG/AWU — never active here, no Stripe account ever existed) is not migrated, not removed, not abstracted. A `PaymentProvider` abstraction was considered and rejected: one live consumer, two very different flows — speculative generality.
- **Payment UX = Razorpay Payment Links** (hosted `short_url` per purchase). #263's UI already opens a `paymentUrl` in a new tab (its 3DS fallback), so the hosted link rides an existing UX seam with zero new frontend payment SDK. The Stripe card-on-file rail (embedded setup session → confirm → default-PM → invoice→finalize→pay) is **dropped, not ported**: packs are one-off purchases that lapse to free; they never re-bill, so saved cards / RBI e-mandates buy nothing.
- **Grant extraction as the FULL grant** (review fix): replay guard → `credit.start()` (wallet half; amount from the pack catalog constant, never from payload) → `internalGrantOrExtendBackendPlan` (tier half, stacking byte-for-byte). The original draft named only the tier half — a customer would have gotten a tier with an empty wallet.
- **Failure = delete, terminal-only** (review blocker fix): the credit model has no "failed" state (pending vs active derives from `startDate`); the existing convention is deleting the row (the voided-invoice path). Terminal triggers: `payment_link.cancelled` webhook + lazy expiry check on next purchase. `payment.failed` is **log-only** — it fires per *attempt* while the link stays open (UPI fail → card success is normal), and treating it as terminal would delete the row then lose the later `payment_link.paid`: a paid customer with no credits.
- **`payment.captured` demoted to log-only** (review fix): a bare payment entity has no guaranteed payment→link correlation (notes ride the link/order), so it cannot find the credit row; `payment_link.paid` is self-sufficient (embeds link + payment entities).
- **`isLegacyFreeNoPlan` guard consciously dropped** (review fix): the Stripe resolver silently drops grants for workspaces whose only subscription is the `free_no_plan` sentinel — i.e. **fresh workspaces, the primary pack customer**. A latent, never-live-tested Stripe-side bug; the Razorpay handler builds its admin from notes without it.
- **`chargeback.created` → existing provider-agnostic freeze** (review upgrade): ports Stripe's dispute auto-freeze instead of degrading to log-only — the freeze path is provider-independent and cheap to wire.
- **Currency split: charge INR, meter USD.** Pack catalog gains an INR price (paise); wallet accounting stays USD-micros (LLM usage is USD-metered). UI shows both ("₹2,499 · $30 of credits + 30 days"). Defaults ₹2,499/₹9,999 pending operator confirmation.
- **Zero DB migrations** (review-verified): routing rides Razorpay `notes` (≤15 keys/256 chars) + unique `reference_id` (≤40 chars); the credit row's existing opaque globally-unique `invoiceOrLineItemId` column keys by `plink_` id (nothing in the runtime parses Stripe id shapes — verified).
- **Workspace feature flag gates the flow** (default OFF) — rollout gate and post-launch kill-switch, deploy-free to flip via the existing poke toggle; also fixes today's unconditionally-rendered section with a dead-Stripe 502 behind its button.
- **Infra swap with the #278 lesson baked in:** `RAZORPAY_KEY_ID/KEY_SECRET/WEBHOOK_SECRET` in as REQUIRED, Stripe pair out of task-def secrets + populate script, publishable-key build-arg out of the image — landing **in the same window as** operator key staging, never before (required-but-absent keys boot-block every future front task-def revision).

**Technical:** the spec cites a verified inventory, not estimates: the entire app's Stripe calls funnel through one client constructor (`getStripeClient`, `front/lib/plans/stripe.ts:87`); the provider-coupled surface is ~10 files across packs orchestration, the pack primitives, the purchase/commit rail, the webhook route+handler, the packs UI+hooks, and infra — vs the untouched provider-agnostic core. Razorpay facts (payment-link API shape, notes limits, webhook HMAC-SHA256-over-raw-body, event semantics, test-mode 30-link cap, port 80/443 requirement) verified against razorpay.com docs.

### 2. `.scratch/razorpay/issue-{1..7}-*.md` (7 files, 136 lines)

**Code:** the ticket bodies (Parent / What to build / Acceptance criteria / Blocked by), published in dependency order as #334–#340 with real numbers substituted into each Blocked-by as they were created.

**Logic:** tracer-bullet decomposition — each ticket a complete verifiable slice sized for one fresh context window:
1. **#334 — grant-module extraction** (prefactor, zero behavior change; the unchanged-green test suite IS its acceptance proof). No blockers → the entry point.
2. **#335 — Razorpay client seam + config probes + signed webhook that grants a pack** (client: create link / fetch link / verify signature only; route reads raw body inline; full event-semantics table).
3. **#336 — purchase rail swap** (INR catalog field, link creation + pending row keyed by `plink_`, flag gating server-side, lazy expiry cleanup, card-setup surface dies, `stripe_error`→`payment_error`).
4. **#337 — frontend** (Stripe.js out, ₹+$ dual display, open hosted URL, poll with honest 404 early-exit, flag-off hidden).
5. **#338 — infra/secrets swap** (blocked by 335+336+337 so one deploy carries the swap; closes #278 on live-boot evidence).
6. **#339 — operator wizard + rollout** (account/KYC, webhook dashboard config, test-mode drill, go-live; supersedes #259).
7. **#340 — post-live cleanup** (unmount dormant Stripe routes, CI-config + docs residue — explicitly *after* live money).

**Technical:** edges encode the two hard sequencing facts: code can land in any order behind the OFF flag, but the infra/secrets change has exactly one safe window (with key staging); cleanup must not precede live money. Tickets avoid file paths per the to-tickets contract; acceptance criteria are behavior-shaped (e.g. "per-attempt trap is test-locked").

### 3. Tracker mutations (outside git)

**Code:** `gh issue create` ×8 (spec + 7 tickets), `gh issue edit 333` (review-folded body), comments on #333 (review evidence, ticket map) and #278 (resolution path), closes of #255/#256/#258/#259 with supersession comments.

**Logic:** the supersession IS the "dedicated PR" decision executed: #263 is merged and stands; its never-completable Stripe activation tickets die with a pointer to their Razorpay equivalents; #259's rollout intent re-homes on #339; #278's boot-blocker gets a named death (#338) instead of lingering.

**Technical:** per the standing repo gotcha, superseded issues were closed explicitly with `--comment` rather than relying on any auto-close mechanism; #278 stays open until live-boot evidence (closing it now would hide a still-live boot-blocker — stand-ins are still the only mitigation until #338).

### 4. AGENTS.md work-history entry (~30 lines, uncommitted)

**Code/Logic:** a dated program entry at the top of the work history recording the decision, the design shape, the review catches, the ticket chain, and the Razorpay gotchas (per-attempt `payment.failed`, no payment→link correlation, 40-char `reference_id`, test-mode 30-link cap, port 80/443) so future sessions don't re-derive them. **Technical:** left uncommitted because a sibling session's own uncommitted 63-line CI entry sits in the same file — committing would have dragged foreign work into this commit; both entries ride together at the next commit.

## Architecture impact

No runtime architecture changed this session — this report documents the *planned* shape. The before/after the tickets will produce:

```mermaid
flowchart LR
  subgraph BEFORE[PR #263 live shape - Stripe, never activatable]
    UI1[CreditPacksSection<br/>Stripe.js embedded] -->|setup session| S1[Stripe customer +<br/>default payment method]
    UI1 -->|buy| P1[purchase: one-off invoice<br/>create→finalize→pay]
    P1 --> WH1[/api/stripe/webhook<br/>invoice.paid/ --> G1[grant block:<br/>credit.start + tier]
  end
```

```mermaid
flowchart LR
  subgraph AFTER[Razorpay target shape - tickets 334-340]
    UI2[CreditPacksSection<br/>flag-gated, no Stripe.js] -->|buy| P2[purchase: create payment link<br/>INR, notes-routed, pending row]
    P2 -->|short_url new tab| RZ[Razorpay hosted page<br/>UPI / cards / netbanking]
    RZ -->|signed webhook| WH2[/api/razorpay/webhook<br/>payment_link.paid/ --> GM[shared grant module<br/>replay guard + credit.start + tier]
    P2 -->|next purchase| LX[lazy expiry cleanup<br/>fetch link, delete dead rows]
    RZ -.->|chargeback.created| WH2
    WH2 -.->|freeze| CR[(credit wallet)]
  end
```

- **Who shifts behavior:** pack buyers (INR hosted checkout instead of embedded card capture — UPI finally payable); the operator (Razorpay dashboard replaces a Stripe account that never existed; #278's boot-blocker class dies); developers (one new small seam; the grant logic becomes provider-agnostic and shared).
- **Deploy order is load-bearing and encoded in ticket edges:** code (335–337) behind the OFF flag in any order → #338 infra+keys in one window → #339 drill+flip → #340 cleanup.
- **Schema: none. API surface: private route contract renames one field and deletes the setup/confirm pair (web app is the only consumer).**

## Pros and cons

**Pros**
- Minimal-diff provider swap at a pre-existing seam — the inventory proved one client constructor funnels everything; the plan touches ~10 coupled files and leaves the entire grant/wallet/coupon core untouched.
- Payment Links eliminate the highest-risk port (card capture, e-mandates) because the product never re-bills — an honest simplification, not a shortcut.
- Zero DB migrations → deploy risk is code+config only.
- The review round paid for itself twice over: both blockers (fake failed-state; per-attempt failure eating paid purchases) would have shipped as unimplementable/loss-making tickets.
- Flag-default-OFF makes every code ticket landable immediately, decoupling delivery from the operator's account/KYC timeline.

**Cons**
- `invoiceOrLineItemId` now semantically holds `plink_` ids (field name lies a little; accepted — column is opaque by design and renaming would cost a migration).
- Refund reversal stays manual in v1 (`refund.processed` alerts only) — deliberate; automated clawback deferred until volume justifies it.
- The dormant Stripe stack stays in-tree until #340 — dead weight and a continuing source of "is this live?" confusion for one more cycle.
- One extra purchase round-trip vs saved-card (no one-click rebuy) — the price of dropping mandates; repeat purchase = new link.
- `payment.captured` backstop demoted to log-only: if `payment_link.paid` were ever dropped by Razorpay, recovery is manual (status polling + lazy fetch) — accepted because the primary event is self-sufficient and replay-guarded.

## Risks & follow-ups

- **Razorpay payload assumptions** (`payment_link.paid` shape, notes echo) are doc-verified, not live-verified — the #339 test-mode drill is the closure step; drill variables recorded on the ticket (30-link test cap, instrument coverage).
- **Operator inputs outstanding:** ₹ price confirmation (defaults proposed), account+KYC, webhook dashboard config, live keys — all sequenced inside #339; nothing blocks code tickets #334–#337.
- The `chat_credit_enforcement` flag remains default-OFF (orthogonal, pre-existing): packs can be sold before wallet enforcement bites — unchanged from #263's state.
- Spec decisions cite current file shapes; if the uday rebrand PR (#330) or other branches restructure billing UI first, re-read the affected tickets before implementing (tickets deliberately avoid file paths to survive this).

## Verification

- **Dedicated-PR search (all empty = the decision's evidence):** `gh search issues/prs --repo … "razorpay"` → `[]`; open-PR list (3 PRs: #331/#330/#220 — none Razorpay); `git log --all -i --grep=razorpay` → empty; branch/remote grep → only #263's `ws-4/prepaid-packs-coupons`.
- **Stripe footprint:** repo-wide rg → 3,076 match lines, concentrated `front/lib` (81 files) / routes (32); single client seam confirmed at `front/lib/plans/stripe.ts:87`; no `STRIPE_API_KEY` anywhere; STRIPE_SECRET_KEY ×12 / WEBHOOK_KEY ×9 / PUBLISHABLE ×8 reference sites enumerated.
- **Explore-agent inventory:** 53 file reads, delivered a categorized A/B/C/D inventory with file:line cites (active #263 flow vs dormant upstream vs infra vs data model) — the spec's every provider-coupled claim traces to it.
- **Razorpay primary docs:** payment-links create API (params, paise, notes ≤15×256, `reference_id` ≤40, response `plink_`/`short_url`/status machine) and webhook signature (HMAC-SHA256 hex over raw body, `X-Razorpay-Signature`, raw-body rule, event-id dedupe header) — both fetched and quoted in-session.
- **Spec review (general-purpose agent, 88 tool uses):** verdict "not ready for ticket-splitting" with 2 [BLOCKER] + 6 [SHOULD-FIX] + findings 8–15 OK-CONFIRMED; every blocker/fix folded into spec #333 (edited body re-published) and summarized in the issue comment — the follow-up split ran only after the fold.
- **Tracker state (published):** spec **#333**; tickets **#334, #335, #336, #337, #338, #339, #340**; closes #255/#256/#258/#259 ✓; comments on #333 (×2) and #278 ✓.
- **Not run:** any code/test suite (no code changed — nothing to run); the drill itself is ticket #339's obligation.
