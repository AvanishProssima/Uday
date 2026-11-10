# Change report — 2026-10-27/28 — Razorpay implementation run: tickets #334–#339 delivered as PRs #357/#359/#361/#365/#367/#368, each with a closed pr-review round

## Header

- **Task (user's words):** "Go ahead and start implementing each tickets one by one in correct order, after each tickets are implemented, commit and push to newly created branch and then create a pr. Use skills pr-review to review the pr report me after each processes implemented successfully. Use matt-pocock skills."
- **Dates:** 2026-10-27 → 10-28 · **Worktree:** `/home/uday/uday-razorpay` (fresh off origin/main at `bb2b26be`), stacked branches · **Main checkout** (`/home/uday/uday`, branch `ws-4/selfhosted-ci-tail`): only this report + an AGENTS.md entry (uncommitted, beside a sibling session's entry).
- **Delivered:** 6 stacked PRs, 15 commits, every PR through the two-axis `pr-review` loop to ledger-empty; **13 review findings fixed in-PR** (1 of them a genuine BLOCKER, 2 would-have-shipped spec violations).
- **Counts (worktree, per PR bodies):** ~+1,500/−560 across front/, front-api/, front-spa/, infra/aws/, sdks/js/, dockerfiles/.

## What was asked / what was done

**Asked:** implement tickets #334→#340 in order, one branch+PR each, pr-review per PR, report per completion.

**Done:** #334–#338 fully implemented; #339's codeable half (the rollout wizard — the rest is only-human by design); #340 correctly untouched (blocked-by #339, annotated with everything the reviews routed to it). All six PRs' review ledgers driven to empty. **Nothing was applied or deployed** — #338's tf change merges but applies only in #339's operator key-staging window (the deliberate #278-class gate).

## The delivery map (PR by PR)

| PR | Ticket | What it delivers | Review round |
|---|---|---|---|
| **#357** (base main) | #334 | Provider-agnostic pack-grant module extracted from the Stripe webhook handler; **latent #263 bug fixed** (guard ran after the wallet-start that trips it — tier grant was unreachable on the happy path) | 4 gaps → fixed (lost-race disambiguation, honest throw-contract, full delta list, unmocked stacking test) |
| **#359** (on #357) | #335 | Razorpay client seam (no SDK; HMAC-SHA256 over raw body, timing-safe; 30s timeout) + config/probes/vite fakes + mounted `/api/razorpay/webhook` with the full event-semantics table (per-attempt `payment.failed` log-only etc.) | 3 gaps → fixed (`rzp_test` placeholder rejection, fetch timeout, BACK16 handler extraction) |
| **#361** (on #359) | #336 | Purchase rail swap: INR catalog prices, flag-gated `purchaseCreditPack` (link-before-row), lazy dead-link sweep, card-setup surface deleted, `invoiceId`→`paymentId`, SDK flag parity (the tsgo tripwire caught the missing copy) | 3 gaps → fixed (reference_id charset+construction + decision-7 amendment recorded, row-fail invariant test-locked, sweep-safety tests) |
| **#365** (on #361) | #337 | Frontend: Stripe.js out, ₹+$ dual display, hosted-page open (noopener), poll with honest 404 early-exit, flag-gated visibility (fixes the dead-502 button), hooks contract | 3 gaps → fixed (REACT2 disabled fetch, noopener/contract guard/test hardening, **CheckoutPage "orphan" claim exposed as FALSE** — routed page, would crash on #338's env removal) |
| **#367** (on #365) | #338 | Infra swap: RAZORPAY trio REQUIRED in tf+populate, Stripe pair out, publishable-key build-arg + the routed checkout page removed together, env_check Stripe probes out; **apply deferred to the operator window** | 2 gaps → fixed (staging-runbook comments corrected to the real drill plan, price-id removed-in-effect note + template entries) |
| **#368** (on #367) | #339 (codeable half) | The rollout wizard (account/KYC → TEST-key capture → staging → apply window → verify-boot → drill → go-live), typed confirmations, masked read-backs | 2 gaps → fixed incl. a **BLOCKER**: the stage→apply window armed the #278 class (payload swap dropped keys the live old defs referenced) — closed structurally with transitional Stripe payload keys |

## Walkthrough (the load-bearing hunks, by lens)

### Grant module (`front/lib/credits/pack_grant.ts`, PR #357)

**Code:** `grantCreditPackForPayment({auth, paymentReference, packCode})` → typed `PackGrantOutcome` union; order: pack lookup → row fetch → replay guard (`startDate != null` → `already_granted`) → `credit.start()` (lost-race disambiguation re-fetch → `already_granted`) → `internalGrantOrExtendBackendPlan` in try/catch (`tier_grant_failed` keeps the started wallet, never throws). **Logic:** the guard-before-start order is the corrected invariant — the start IS what sets the guard's marker; amount comes from the row (fixed at purchase), plan/duration from the catalog (payload never trusted). **Technical:** domain failures typed+loud; infra failures propagate deliberately (webhook 5xx → provider retry beats swallow+200+Poké); statsd parity on happy path.

### Razorpay seam (`front/lib/payments/razorpay.ts`, PR #359)

**Code:** three operations — `createRazorpayPaymentLink` / `fetchRazorpayPaymentLink` (Basic auth, `AbortSignal.timeout(30s)`, typed `RazorpayApiError`) and `verifyRazorpayWebhookSignature` (HMAC-SHA256 hex over raw body, length-guarded `timingSafeEqual`). **Logic:** paise amounts, notes ≤15×256, `reference_id` ≤40 — the API facts verified against razorpay.com docs. **Technical:** no SDK dependency; the seam is the single fake-point for all tests (route suites + purchase suite mock exactly this module).

### Webhook (`front-api/routes/razorpay/webhook.ts` + `front/lib/api/razorpay/webhook_handler.ts`, PR #359)

**Code:** route = transport (raw-body verify → parse → 403/400 arms → delegate); handler = the event table: `payment_link.paid` → grant (notes-routed, **no legacy-free-plan guard** — fresh workspaces are the primary customer; the Stripe-side guard was a latent never-live-tested bug); `payment_link.cancelled` → delete pending row (paid/cancelled race leaves started rows); `payment.failed` **log-only** (per-attempt: UPI-fail→card-success is normal — test-locked); `payment.captured` log-only backstop; `refund.processed` alert; `chargeback.created` freeze via best-effort correlation. **Technical:** `x-razorpay-event-id` logged; `deletePendingCreditRowForLink` exported for the purchase sweep's reuse (neutral `[Pack Payments]` prefix).

### Purchase rail (`front/lib/credits/packs.ts` rewrite + routes, PR #361)

**Code:** flag gate → `ensurePackPlanRow` → lazy sweep (pending `plink_` rows → fetch link → expired/cancelled/404 → delete) → create link (INR paise from catalog, notes routing, `-`-separated time-anchored `reference_id`) → pending row keyed by `plink_` id. **Logic:** link-before-row (an unpaid link with no row is harmless; row-fail-after-link refuses loudly — no `paymentUrl` leaves the server: test-locked); pending rows never block repurchase; the sweep is the zero-migration expiry enforcement (spec decision 12). **Technical:** catalog `amountInrPaise` (₹2,499/₹9,999 defaults) vs USD-micros wallet (charge-INR/meter-USD split, spec decision 8); zero DB migrations (verified by review); `payments_disabled`/`payment_error` error surface; `priceMicroUsd` marked legacy display-only.

### Frontend (`CreditPacksSection.tsx` + hooks, PR #365)

**Code:** section hidden unless `prepaid_packs_razorpay`; ₹ big-price + USD-credits description; Buy → open `short_url` (`noopener`) → poll by `paymentId` (404×2 → honest "Payment not completed"; 30×2s window → "processing" fallback); hooks: `useCardSetup` deleted, `usePurchaseCreditPack` speaks the new contract with a malformed-response guard. **Logic:** flag-off workspaces fetch nothing (REACT2 `disabled` forward — a review catch); polling closes the webhook-arrival window without refresh. **Technical:** component suite runs on fake timers with API mocks only; no Stripe.js anywhere in the packs flow.

### Infra (PR #367)

`ecs_app.tf` trio-in/Stripe-out (same loud-gate mechanism; all three front-family defs consume the list, front-migrate = the D4 gate — verified), populate REQUIRED swapped, contract script green both-sides-changed, Dockerfile build-arg + ENV out, `subscription/checkout` route removed **with** the build-arg (the #365 review proved it reachable), env_check Stripe probes out. **Apply deferred** — the PR body carries the plan-enumeration obligation for the window.

### Wizard (PR #368)

**Code:** 7-step interactive bash; `ask`/`ask_secret` EOF-safe through command substitutions; `ensure_env_entry` delete-then-append (metachar-safe — throwaway-tested with `sec&ret|value`); typed `STAGE`/`APPLY` confirmations; masked capture echo + `get-secret-value` read-back; `rzp_test_`/`rzp_live_` prefix gates. **Logic:** the runbook encodes the real sequencing (TEST keys staged in the drill window — env_check's warn-only flag IS the expected boot signal; LIVE at go-live). **Technical:** the review's BLOCKER — the wholesale payload swap dropping keys the live old defs still referenced — fixed structurally: Stripe pair as TRANSITIONAL `OPTIONAL_FRONT` payload keys (inert while unreferenced; removal owned by #340).

## Architecture impact

```mermaid
flowchart LR
  subgraph NOW[Delivered — flag default OFF, nothing applied]
    UI[CreditPacksSection<br/>₹+$ dual, flag-gated] -->|POST purchase| P[purchaseCreditPack<br/>lazy sweep → link → pending row]
    P -->|short_url new tab noopener| RZ[Razorpay hosted page<br/>UPI / cards / netbanking]
    RZ -->|signed webhook| WH[/api/razorpay/webhook/] --> GM[pack_grant module<br/>guard → wallet → tier]
    WH -.->|cancelled| DEL[delete pending row]
    P -.->|next purchase| DEL
  end
  subgraph GATE[Operator window — #339, wizard #368]
    K[stage TEST keys → tf apply → verify-boot<br/>→ drill ₹2,499 TEST → live keys → flag global]
  end
  NOW -->|blocked on| GATE
```

- **Consumers shifting:** pack buyers (INR hosted checkout, UPI payable), operator (wizard replaces a Stripe account that never existed; #278's class dies at the apply), developers (one provider seam; grant logic provider-agnostic and shared by both handlers).
- **Deploy order encoded in the stack:** #357→#365 merge in order (each PR retargets to main automatically as its parent merges); **#367 merges but does not apply**; #368's wizard drives the apply+drill+go-live.
- **Schema: zero migrations.** Private API contract changes (deleted setup routes, `paymentId` rename) shipped client+server together across #336/#365.

## Pros and cons

**Pros**
- Six tracer-bullet PRs, each independently verifiable, stacked so each review saw only its ticket's diff; the frontier is exactly the operator window.
- The review loop paid repeatedly: the guard-order bug (#357 round), the per-attempt trap test-lock (#359), the reference-id charset before drill day (#361), the **false "orphan" claim that would have crashed a routed page** (#365), the runbook contradictions before the operator followed them (#367), and the **stage→apply boot-block window** (#368 — a genuine BLOCKER caught only by tracing the payload swap against live task-defs).
- Zero DB migrations; one small new seam; the dormant upstream stack untouched (upstream-mergeable).
- Everything behind a default-OFF flag — landing order never mattered for safety.

**Cons**
- Stacked PRs: the operator must merge in order (#357 → #368); each retargets automatically but the chain is one-at-a-time.
- Transitional Stripe payload keys ride the secret until #340 (deliberate window-safety; dead weight after).
- Chargeback correlation is best-effort (payload-dependent); uncorrelatable chargebacks alert loudly instead of freezing — an accepted v1 edge, not silent.
- The 30-link test-mode cap constrains the drill's breadth (recorded on #339).
- `priceMicroUsd` lingers as legacy display until #337-follow-up decides its fate (marked).

## Risks & follow-ups

- **The apply window is the one live-risk left** — the wizard + #367's plan-enumeration obligation own it; the transitional keys close the staging gap structurally.
- #339's remaining steps are only-human (account/KYC, drill, go-live); #340 is blocked on live money and carries the routed cleanup items (docs, config dotfiles, elasticache comment, transitional keys).
- If the ₹ defaults change, the catalog is the single source (operator confirms at wizard step 1).
- The SDK parity mechanism worked as designed (caught the missing flag copy at typecheck) — future flags must update both lists.

## Verification

- **Per-PR gates (all run in the worktree, all green):** `pack_grant` 8/8; webhook 13/13; purchase+status 11/11; env_check 29/29; component suite 7/7; coupon-redeem stacking lock 14/14 (unchanged files); subscription+committed+downgrade 51/51 (unchanged); tsgo **0 errors** on front, front-api, and after the flag ripple, the rebuilt sdks/js; biome clean on every touched file; `terraform fmt -check -recursive` clean; `check_d2_secret_contract.sh` green after both-side swaps.
- **Review loops:** 6 PRs × two-axis agent reviews (fresh-context reviewers, live test runs of their own) → 13 findings, every one fixed in-PR with evidence replies; ledgers closed with summary comments on each PR.
- **Wizard flows (throwaway copy):** metachar round-trip, replacement, 0600 forcing, EOF-at-menu (fast exit), EOF-mid-capture (no empty writes), prefix gates.
- **CI:** all six PRs report **0 failing, 0 pending** checks.
- **Not run (honest):** any live AWS apply, any Razorpay network call, the real drill — all gated on the operator window by design; full front test matrix (8 shards) not run locally — CI shards carry it (0 fails).
