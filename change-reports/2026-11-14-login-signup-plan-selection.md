# Change report — in-app login/signup screen (Google/GitHub/Zoho) + first-login plan selection

- **Task (user's words):** "Build a login and signup screen with google, github and zoho connectors. By default, a person tries to login gets a option to see our subscription screen where we offer Free plan for trial, pro and max .. He chooses the plan and redirected to workspace"
- **Date:** 2026-11-14 · **Branch:** `ws-4/login-signup-plan-flow` (worktree `/home/dust/dust-login`)
- **Range:** `a302996180` (origin/main at branch point) → `c66742e228`
- **Files:** 31 changed · **+1202 / −131**
- **Decisions locked with the operator:** Zoho ships gated on config (operator ready to do WorkOS/Zoho console setup); paid tiers = Razorpay prepaid packs (Pro ₹2,499 / Max ₹9,999); plan screen shows on first login **and** when the trial/subscription has ended.

## What was asked / what was done

**Asked.** The product had no visible login/signup screen: unauthenticated visitors were bounced by the shared fetcher straight to the WorkOS-hosted AuthKit page, and plan selection only existed behind the in-workspace paywall (whose non-Metronome targets — `trial`/`subscribe` → `subscription/checkout` — were partially unrouted 404s).

**Done.** (1) A branded in-SPA sign-in/sign-up screen at `/signin` / `/signup` with Google, GitHub, Zoho (config-gated) and email (AuthKit fallback) buttons; `/api/workos/login` learned a validated `provider` passthrough. All unauthenticated 401s, logout, and the marketing header now land on the screen. (2) A plan-selection stop at `/w/:wId/choose-plan` shown to fresh workspace creators on first login and to lapsed (`canUseProduct=false`, non-CP) users via the paywall: Free card restores/starts the Free Trial plan through a new `POST /subscriptions/choose-free`; Pro/Max cards buy the Razorpay packs through a shared purchase+poll hook; every path ends in the workspace. New workspaces get the `prepaid_packs_razorpay` flag at creation so purchases are live for them while the global default stays OFF (kill-switch).

```mermaid
flowchart LR
  Visitor -->|401 fetcher / marketing / logout| Signin["/signin · /signup (SignInPage)"]
  Signin -->|provider=Google/GitHub/Zoho/authkit| Login["GET /api/workos/login"]
  Login --> WorkOS["WorkOS social / custom OIDC / AuthKit"]
  WorkOS --> Callback["/api/workos/callback"]
  Callback --> PerformLogin["performLogin"]
  PerformLogin -->|first login, flow=created| ChoosePlan["/w/:wId/choose-plan?welcome=1"]
  PerformLogin -->|returning| WS["/w/:wId/conversation/new"]
  Paywall["WorkspacePage paywall<br/>(canUseProduct=false, non-CP)"] -->|reason=lapsed| ChoosePlan
  ChoosePlan -->|Free| ChooseFree["POST subscriptions/choose-free"] --> WSorWelcome["/welcome (first login) · /conversation/new"]
  ChoosePlan -->|Pro/Max| Packs["usePackPurchaseAndActivation → Razorpay link + poll"] --> WSorWelcome
```

## Walkthrough

### Part 1 — login/signup screen

**`front-api/routes/workos/[action].ts` — hunk 1 (provider resolution, new pure function)**

```diff
+export function resolveLoginProviderParams(
+  provider: unknown
+):
+  | { ok: true; provider: "authkit" | "Google" | "GitHub"; connectionId?: string }
+  | { ok: false; reason: "zoho_not_configured" } {
+  if (!isString(provider) || provider === "authkit") return { ok: true, provider: "authkit" };
+  if (provider === "Google" || provider === "GitHub") return { ok: true, provider };
+  if (provider === "Zoho") {
+    const connectionId = config.getWorkOSZohoConnectionId();
+    if (!connectionId) return { ok: false, reason: "zoho_not_configured" };
+    return { ok: true, provider: "authkit", connectionId };
+  }
+  return { ok: true, provider: "authkit" };
+}
```

- **Code:** maps the query param to WorkOS authorization params. Google/GitHub pass through as native social providers; `Zoho` resolves to the custom OIDC connection id from config and rides the `provider:"authkit" + connectionId` shape enterprise SSO orgs already use; everything unknown/absent falls back to `authkit`.
- **Logic:** single choke-point allowlist — the SPA's `SignInProvider` type documents it must stay in sync. Fallback-not-reject for unknown values mirrors the existing `screenHint` posture (garbage query params never 500); the one loud failure is Zoho-without-config, which is an operator-visibility condition, not user error.
- **Technical:** pure function (env read aside) → unit-testable without Hono; `connectionId` shape reuses a code path proven live for org SSO, so no new WorkOS API surface.

**`[action].ts` — hunk 2 (handleLogin rewiring)**

```diff
     const {
       organizationId,
+      provider,
       screenHint, ...
     } = query;
+    const providerParams = resolveLoginProviderParams(provider);
+    if (!providerParams.ok) {
+      return redirect(ctx, "/login-error?reason=zoho_not_configured");
+    }
...
+    const explicitSocialConnection =
+      providerParams.provider !== "authkit" || providerParams.connectionId !== undefined;
     const enterpriseParams = {};
-    if (organizationIdToUse) {
+    if (organizationIdToUse && !explicitSocialConnection) {
...
     const authorizationUrl = getWorkOS().userManagement.getAuthorizationUrl({
-      provider: "authkit",
+      provider: providerParams.provider,
       ...enterpriseParams,
+      ...(providerParams.connectionId ? { connectionId: providerParams.connectionId } : {}),
```

plus the `state` object now omits `organizationId` when a social connection is explicit (mirrors the params we actually send). The swagger doc block gains the `provider` parameter (enum `authkit|Google|GitHub|Zoho`).
- **Code:** the authorize call now routes by provider; enterprise org resolution (cached WorkOS connection lookup) is skipped when the caller explicitly picked a social/connector button.
- **Logic:** the login screen and the enterprise org flow are two different intents; provider and organization/connection are mutually exclusive routing hints in WorkOS, so explicit choice wins.
- **Technical:** zero behavior change for every existing caller (no `provider` param → identical authkit path incl. org SSO); the extension PKCE params, `screenHint`, `loginHint`, `returnTo` validation all untouched.

**`[action].ts` — hunk 3 (logout default)**

```diff
   const sanitizedReturnTo = validatedReturnTo.valid
     ? validatedReturnTo.sanitizedPath
-    : config.getStaticWebsiteUrl();
+    : "/signin";
```

- **Code/logic:** a bare logout now returns to the sign-in screen (via `redirectTo`, which prefixes `getAppUrl()` for relative paths) instead of the marketing site. **Technical:** explicit `?returnTo=` callers (SSO-enforced logout chains) unaffected.

**`front/lib/api/config.ts` — two new getters**

```ts
getWorkOSZohoConnectionId: () => EnvironmentConfig.getOptionalEnvVariable("WORKOS_ZOHO_CONNECTION_ID"),
isZohoLoginEnabled: (): boolean => process.env.NEXT_PUBLIC_UDAY_ZOHO_LOGIN === "1",
```

- **Code:** server-side optional env for the connection id; client-safe bake-time flag for rendering the button. **Logic:** the two are independent gates on purpose — a stale SPA bake shows a button that the server refuses honestly (`zoho_not_configured`), never a silent no-op. **Technical:** `isZohoLoginEnabled` uses the `process.env.NEXT_PUBLIC_*` client pattern (`getAppUrl` precedent); the SPA build maps it via `vite.config.ts`'s NEXT_PUBLIC→`process.env` define loop, verified through the deploy-spa workflow's export chain.

**`front/components/pages/onboarding/SignInPage.tsx` (new)** — the screen: Uday logo, headline (`Welcome back` / `Create your account` per path), Google/GitHub buttons (`icon={GoogleLogo}` / `GithubLogo` from sparkle), Zoho button only when `config.isZohoLoginEnabled()` (local `SvgZoho` glyph — see sparkle hunk), divider, primary `Continue with email` (`provider=authkit` keeps every existing user's path alive), signin/signup switcher, terms line. Exports `buildSignInUrl({provider, screenHint, returnTo, utmParams})` (pure, tested): builds `${API}/api/workos/login?provider=…` with `returnTo` (deep-link restore through the existing state mechanism) and `utm_*` forwarding so marketing attribution survives the extra hop (`collectUtmParams` reads them off the router query). **Technical:** mode comes from `router.asPath.startsWith("/signup")` because `withSuspense` doesn't forward props; `window.location.href` navigation (full redirect, matching JoinPage's pattern).

**`front/components/pages/onboarding/LoginErrorPage.tsx`** — new `case "zoho_not_configured"` with a "Sign in with Zoho isn't set up yet" message (the page switches on `reason`; the pre-existing `?type=` API calls were already falling to the default case — this keeps the honest-refusal path readable).

**`front-spa/src/app/routes/loginRoutes.tsx`** — lazy `SignInPage` + two unauthenticated routes `/signin`, `/signup` under `UnauthenticatedPage` (signals app-ready, dismisses the HTML loading screen).

**`front/lib/swr/fetcher.ts` — the redirect flip**

```diff
-            window.location.href = `${config.getApiBaseUrl()}/api/workos/login${returnTo}`;
+            window.location.href = `${config.getAppUrl()}/signin${returnTo}`;
```

- **Code/logic:** every in-app 401 (`not_authenticated`, redirecting fetcher) now lands on the branded screen; the screen forwards `returnTo` when a provider is picked, so deep links still restore post-callback. **Technical:** `nonRedirectingFetcher` (public website, share frames) is untouched by construction; the `returnTo` encoding (relative path+search, omitted on `/`) is unchanged, matching what the login route's `validateRelativePath` expects.

**Marketing wiring** — `marketing/pages/sign-up.tsx` now redirects to `appendUTMParams(\`${config.getAppUrl()}/signup\`)`; `LandingLayout.tsx` header "Sign in" href → `${config.getAppUrl()}/signin` and the now-unused `postLoginReturnToUrl` destructuring dropped (interface prop kept — callers still pass it). Deliberately NOT repointed: the ~7 deep marketing CTAs that pass `loginHint` (email capture) straight into `/api/workos/login` — they keep their email-prefill behavior and still work since the default route is unchanged.

**Sparkle** — `Zoho.tsx` (geometric Z mark in Zoho red `#E42527`, with a swap-for-official-asset comment) + `ZohoLogo` in `registry.ts`/`index.ts`. The SignInPage intentionally uses a **local** glyph instead: the SPA resolves `@uday-tt/sparkle` through a pre-built `dist`, so depending on the new export would couple the screen to a sparkle rebuild (and in dev worktrees, to another checkout's dist).

**Tests (part 1)** — `[action].test.ts` (new, 6): default/authkit passthrough, Google/GitHub, unknown→authkit (incl. case-sensitivity and `MicrosoftOAuth`), Zoho unset → `{ok:false}`, Zoho set → connectionId mapping. `SignInPage.test.tsx` (new, 6): `buildSignInUrl` URL contract (returnTo encoding, screenHint, utm) + render assertions (buttons present, Zoho gated by flag, signup headline).

### Part 2 — plan selection

**`front/lib/api/signup.ts`**

```diff
-      flow: "no-auto-join" | "revoked" | "joined" | null;
+      flow: "no-auto-join" | "revoked" | "joined" | "created" | null;
...
-    return new Ok({ flow: "joined", workspace: lightWorkspace });
+    // "created" (vs "joined"): the signup minted a brand-new workspace with
+    // this user as admin — performLogin routes first logins of this flow to
+    // the plan-selection screen. ...
+    return new Ok({ flow: "created", workspace: lightWorkspace });
```

- **Code:** the workspace-creation branch of `handleRegularSignupFlow` (no memberships, no invite, no verified-domain join) returns a distinct flow value. **Logic:** plan choice is an owner concern — invite/domain joins and SSO signups keep `joined`/`null` and never see the screen. **Technical:** widening a string union on an internal Result; all existing consumers compare specific values, so no caller changes.

**`front/lib/api/login.ts`**

```diff
-  let targetFlow: "joined" | null = null;
+  let targetFlow: "joined" | "created" | null = null;
...
   const redirectOptions = { welcome: isFirstLogin, ... };
+  if (isFirstLogin && targetFlow === "created") {
+    redirectOptions.planSelection = true;
+  }
...
-export const buildPostLoginUrl = (workspaceId, options?: { welcome?; conversationId?; utmParams? }) => {
+export const buildPostLoginUrl = (workspaceId, options?: { ...; planSelection?: boolean }) => {
   let path = `${config.getAppUrl()}/w/${workspaceId}`;
-  if (options?.welcome) path += "/welcome";
+  if (options?.planSelection) path += "/choose-plan";
+  else if (options?.welcome) path += "/welcome";
+  if (options?.planSelection && options?.welcome) searchParams.set("welcome", "1");
```

(now exported for tests). **Logic:** first login of a *creator* → `/w/:wId/choose-plan?welcome=1`; `welcome=1` tells the screen to route into the profile wizard afterwards. A `returnTo` deep link still wins when present (the user came for content — plan choice defers; they're on Free Trial meanwhile). **Technical:** the existing audit/first-use/metadata side effects run unchanged for every flow; only the final URL differs for this one flow.

**`front-api/routes/w/[wId]/subscriptions/choose-free.ts` (new)** — `POST /`, billing permission (`admin`/`billing`, same as POST /subscriptions). If the current plan `limits.canUseProduct` → `{success:true}` no-op; else `upsertFreePlans()` + `internalSubscribeWorkspaceToFreePlan` to `FREE_UPGRADED_PLAN` (dev: `FREE_BYOK`), then `getOrCreateWorkOSOrganization` when the plan is upgraded (mirrors `createWorkspaceInternal`). **Logic:** a lapsed pack resolves to `FREE_NO_PLAN` (`subscription_resource.ts:100` default) which locks the product — this restores the same usable free tier a fresh workspace gets, making the Free card honest for lapsed users and a no-op for fresh ones. **Technical:** reuses the grant primitive the coupon/pack rails use; 500 → `internal_server_error` JSON per route conventions; `@ignoreswagger` per the repo's annotation tripwire (caught by the pre-commit hook on the first commit attempt).

**`front-api/routes/w/[wId]/subscriptions/index.ts`** — `app.route("/choose-free", chooseFree)` + import (2-line mount, sibling of awu-purchase).

**`front/lib/client/credit_packs.ts` (new)** — `usePackPurchaseAndActivation({workspaceId, onActivated})`: the exact purchase→`window.open`→poll(30×2s, 404×2=abandoned)→refresh-auth-context→notify flow extracted verbatim from `CreditPacksSection`, plus `onActivated` callback awaited after activation. `CreditPacksSection.tsx` refactored onto it (its 7-test suite passes unchanged — interface preserved: same cards, same busy states). **Logic:** one flow, two screens — the billing section and the plan screen can't drift. **Technical:** network stays in lib per REACT2; the hook returns `{busyPack, buyPack}` so both call sites render identical busy behavior.

**`front/components/pages/onboarding/ChoosePlanPage.tsx` (new)** — BarHeader + UserMenu chrome (SelectSubscriptionPage's layout), heading switches on `?reason=lapsed` ("Your plan has ended"). Free card (PlanCard, ₹0) → `chooseFree` submit → POST choose-free → push destination. Pack cards for `PRO_PACK_30`/`MAX_PACK_120` **from the `useCreditPacks` catalog** (prices/descriptions single-sourced with what the charge actually is: ₹2,499/₹9,999, "tier for 30 days + $N of credits"); Get Pro/Get Max → shared hook with `onActivated` → redirect. Destination: `?welcome=1` → `/welcome`, else `/conversation/new`. Flag off / empty catalog → dashed "Paid plans are coming soon" panel, Free still available. **Technical:** `useCreditPacks` errors degrade to `packs: []` → Free-only render (a non-admin stray visitor gets a usable screen); busy cross-disable prevents concurrent Free+bought flows.

**`front-spa/src/app/routes/onboardingRoutes.tsx`** — `choose-plan` route with `handle: { requireCanUseProduct: false }` — the paywall whitelist mechanism; without it the page itself would be paywalled out for exactly its lapsed audience.

**`front-spa/src/app/layouts/WorkspacePage.tsx` — paywall retarget**

```diff
-    const target = authContext.isEligibleForTrial
-      ? isMetronomeCheckout ? "select-subscription" : "trial"
-      : "subscribe";
+    const isCreditPriced = isCreditPricedPlan(authContext.subscription.plan);
+    const target = isCreditPriced ? "select-subscription" : "choose-plan?reason=lapsed";
```

- **Code/logic:** locked (non-CP) workspaces now land on the pack screen instead of the phone-verification trial page / the `subscribe` page whose checkout link 404s. **Technical:** the gate moved from billing *mode* (`computeIsMetronomeCheckout`, which defaults ON and would have kept routing everyone to the CP page) to the workspace's actual plan being credit-priced — CP workspaces keep their seat flow, everyone else gets the Razorpay screen. `isMetronomeCheckout` is still used for the ProfileOnboardingDialog line.

**`front/lib/iam/workspaces.ts`**

```diff
+  await FeatureFlagResource.enable(workspace, "prepaid_packs_razorpay");
```

in `createWorkspaceInternal` (after workspace+groups+spaces exist). **Logic:** new workspaces can buy packs from their first minute; the global flag default stays OFF as the kill-switch (`feature_flags.ts:266`). **Technical:** one flag row per workspace; purchases still fail honestly server-side (`payments_disabled`) until Razorpay keys are live, which the flag-off rendering on the screen already mirrors.

**Env/infra** — `ecs_app.tf`: `WORKOS_ZOHO_CONNECTION_ID` added to `d2_front_common_secrets` (shared by front-api/front-workers/front-migrate defs) with the empty-stand-in rationale in a comment; `populate_d2_secrets.sh`: key added to `REQUIRED_FRONT` (the payload must contain it — empty string until the connection exists — before the next def re-registration, the #278 boot-block lesson); `.env.aws-prod-d2.local.example`: documented empty field; `.github/configs/us-central1/.env.prossima` gets `NEXT_PUBLIC_UDAY_ZOHO_LOGIN=1` (this deployment's bake config — button renders on next SPA deploy; server refuses honestly until the connection id is staged), `us-central1/.env.prod` and `europe-west1/.env.prod` get `0`.

**Tests (part 2)** — `login.test.ts` +5 (`buildPostLoginUrl`: plain, welcome, plan-selection+welcome, plan-selection alone, cId/utm passthrough); `ChoosePlanPage.test.tsx` (new, 5): catalog-priced cards render, flag-off → Free-only + notice, Start Free → POST + `/conversation/new`, `?welcome=1` → `/welcome`, Get Max → `buyPack("MAX_PACK_120","Max Pack")`.

## Architecture impact

- **Auth surface:** the WorkOS hosted page is demoted from default UX to the email fallback (`provider=authkit`) and enterprise org flows. One new query param on a public route — allowlisted server-side, never echoed.
- **Post-login contract:** `handleRegularSignupFlow`'s flow union grew; `performLogin`'s redirect grammar grew one option (`planSelection`). Consumers: the WorkOS callback, `/api/login`, the extension PKCE path (unaffected — no provider).
- **Paywall:** single decision point (`WorkspacePage`) now branches on plan-is-CP instead of billing mode; `trial`/`subscribe`/`trial-ended` pages become unreachable from the paywall (routes left intact).
- **Billing:** `choose-free` is the first user-facing write to the subscription outside the webhook/grant rails; it reuses `internalSubscribeWorkspaceToFreePlan` (also used at workspace creation), so cache invalidation and seat-reset semantics are inherited, not reinvented.
- **Deploy order:** (1) secret payload gains `WORKOS_ZOHO_CONNECTION_ID` (empty ok) **before** any front def re-registration; (2) front-api/front-workers roll carries the API changes; (3) SPA build+upload carries the screen (button visible, Zoho gated on bake); (4) WorkOS dashboard: enable Google+GitHub social; create the Zoho org+custom OIDC connection → stage its id into the secret + roll; (5) Razorpay keys live (wizard #339) before Pro/Max actually charge.

```mermaid
sequenceDiagram
  participant U as User (lapsed pack)
  participant SPA as SPA (fetcher/WorkspacePage)
  participant API as front-api
  U->>SPA: opens /w/x/conversation
  SPA->>API: GET auth-context → 401 not_authenticated
  SPA->>SPA: redirect → /signin?returnTo=/w/x/conversation
  U->>SPA: clicks "Continue with Google"
  SPA->>API: GET /api/workos/login?provider=Google&returnTo=…
  API-->>U: 307 → WorkOS Google OAuth
  U->>API: /api/workos/callback (code)
  API->>API: performLogin (flow, planSelection)
  API-->>U: 307 → /w/x/choose-plan (first login) or returnTo (deep link)
```

## Pros and cons

**Pros**
- Zero-regression auth: existing email users, enterprise SSO, extension PKCE, invite links all take the unchanged default path (hunk-level: provider default `authkit`).
- One Razorpay purchase flow shared by two screens (extraction hunk) — no drift between billing section and plan screen.
- Prices single-sourced from the pack catalog endpoint; the cards cannot display a number the charge disagrees with.
- Zoho ships dark-safe: button gated on bake flag, click refused honestly server-side, operator enables without redeploying the SPA (secret + roll only… note: SPA redeploy needed once to unhide the button, which is pre-set to 1).
- Kill-switch preserved: global flag default OFF; per-workspace enablement is surgical.

**Cons**
- `ChoosePlanPage` reuses `PlanCard` (built for CP seat cards) with pack semantics — the "credits" slot now shows ₹ price; visually consistent, semantically a slight repurpose.
- `returnTo` deep links skip the plan screen for first-login creators (deliberate, but a fresh creator entering via a shared conversation link never sees plan selection until they lapse).
- The lapsed Free card grants unlimited `FREE_UPGRADED` to a user who may have just let a paid pack expire — a pricing-leak-shaped product decision, accepted per "Free plan for trial".
- Local Zoho glyph in SignInPage duplicates the sparkle `ZohoLogo` (avoids dist-rebuild coupling; two marks to keep in sync if brand changes).
- Social signups bypass the AuthKit `user_registration` domain-blacklist action (it only gates AuthKit signups) — the blacklist has no effect on the new buttons.

## Risks & follow-ups

1. **Zoho end-to-end unverified (operator dependency).** The custom-OIDC-connection login shape is proven for org SSO but the specific Zoho connection isn't; also, users arriving via that connection carry its WorkOS `organizationId` claim — `pickPostLoginWorkspaceId` falls through to `workspaces[0]`, but the SSO-flow branch in `performLogin` should be re-checked against a real Zoho login (verification item, not a known bug).
2. **Secret boot-block class:** next front def registration requires `WORKOS_ZOHO_CONNECTION_ID` present in the payload (empty string fine) — stage before any TF apply/re-registration.
3. **Pro/Max buttons charge nothing until Razorpay keys are live** (#339 wizard) — screen stays honest via flag, but new-workspace flag is now pre-enabled: purchases will return `payments_disabled` errors in that window.
4. **Dead CP pages left in place:** `SubscribePage`/`TrialEndedPage`/`SelectSubscriptionPage` checkout CTAs still navigate to the unrouted `subscription/checkout` (pre-existing); paywall no longer routes there. Cleanup belongs to a CP-flow ticket.
5. **SPA deploy leg is manual** (Hostinger FLAT-tarball pattern) — the screen isn't visible until that upload happens.
6. CI full-suite run on the self-hosted runner is the remaining gate (not run from this session).

## Verification

Run in worktree `/home/dust/dust-login` (node_modules symlinked from the main checkout; local test DB `front_test_shard_0` on :5433; redis started):

- `front` vitest (focused): `login.test.ts` + `SignInPage.test.tsx` + `ChoosePlanPage.test.tsx` → **3 files / 19 tests passed**.
- `front` vitest (neighbors): onboarding + `workspace/billing` + `lib/iam` → **4 files / 26 tests passed** (includes the pre-existing 7-test `CreditPacksSection.test.tsx` against the refactored component).
- `front-api` vitest: `routes/workos/[action].test.ts` + `routes/w/[wId]/subscriptions/` → **6 files / 28 tests passed** (includes the pre-existing 10-test subscriptions suite). An initial 5-file failure was diagnosed as missing `@hono/mcp`/`@novu/framework` resolution in the shared node_modules — fixed by symlinking `front-api/node_modules` from the main checkout (the same tests pass there); not a code defect.
- tsgo: `front` **0 errors** · `front-api` **0 errors** · `front-spa` **0 errors** · `sparkle` **0 errors** · `marketing` (tsc) **0 errors** — all with explicit exit codes.
- biome: `check --error-on-warnings` on all 17 changed TS files → clean (2 auto-fixed during `--write`).
- Pre-commit hooks (lefthook): all green on the final commit `c66742e228`; the swagger-annotation tripwire **caught** the un-annotated `choose-free.ts` on the first attempt (fixed with `@ignoreswagger`, commit re-run).
- **Not run:** full CI suite (self-hosted runner), live e2e login (needs WorkOS dashboard social enablement + deploy), TF plan for the ecs_app.tf change, SPA production build.

## Continued — 2026-11-14: push, PR #442, and the signup → WorkOS-account cross-check

Branch pushed; **PR #442** opened (verification + operator steps in the PR body and a follow-up comment). The operator asked to specifically verify that **signing up creates the account in the WorkOS dashboard**. Four checks, all run:

**1. Code trace (the mechanism).** Every auth path funnels through WorkOS User Management: button → `/api/workos/login?provider=X` → WorkOS authorize → `/api/workos/callback` → `authenticateWithWorkOSCode` (`front/lib/api/workos/authenticate.ts:16`, `userManagement.authenticateWithCode`) → **WorkOS itself provisions the user on first authentication** — the returned user object (with `workOSUserId`) is the input to `performLogin` → `createOrUpdateUser` (`front/lib/iam/users.ts:102`), which only upserts the local row keyed by `workOSUserId`. There is no code path that creates an identity outside WorkOS; the local account cannot exist without the WorkOS one.

**2. Live directory proof (read-only API, credentials from the operator env file, values never printed).** `GET api.workos.com/user_management/users` → **12 users in the production WorkOS directory** — every signup since 2026-09 (the team + invited users; e.g. `av***@gmail.com` 2026-11-02, `ag***@gmail.com` 2026-11-04) is there. The "signup lands in the WorkOS dashboard" behavior is already live-proven by the platform's own history; the new buttons ride the identical chain — only the front door changes.

**3. Denial surface.** The AuthKit Actions webhook (`front-api/routes/workos/actions/[actionSecret].ts:113-132`) is the only code that can refuse a signup, and it denies `user_registration` **only for blacklisted email domains**; authentication actions are always allowed. No blanket-deny risk for social signups.

**4. Provider values + enablement (live probes against `api.workos.com/user_management/authorize` with the prod client id).**

| provider | result |
|---|---|
| `authkit` | 302 → `miraculous-radiance-68.authkit.app/bootstrap` ✅ |
| `Google` | 302 → callback with `error=connection_strategy_invalid` ("The provider 'Google' is not valid") |
| `GitHub` | 302 → callback with `error=connection_strategy_invalid` |
| `GoogleOAuth` / `GitHubOAuth` / `MicrosoftOAuth` | 404 — not valid values at all |

Conclusion: `Google`/`GitHub` are the correct enum strings (the `…OAuth` spellings don't exist on this endpoint), and `connection_strategy_invalid` means **social auth is not enabled in the WorkOS dashboard for this environment** — confirmed against workos.com/docs/authkit/social-login ("providers must first be configured and enabled"). Until the operator enables them, a Google/GitHub click lands on WorkOS's error redirect → our callback's no-code branch (`[action].ts:457-462`) → the honest `/login-error` page; email login is unaffected. The re-run probe one-liner is in the PR comment (expect 302 → accounts.google.com / github.com once enabled).

**Findings → operator queue (updated):** (1) WorkOS Dashboard → Authentication → **enable Google + GitHub** (now confirmed REQUIRED, not precautionary); (2) Zoho OIDC connection + stage `WORKOS_ZOHO_CONNECTION_ID`; (3) Razorpay keys (#339) before Pro/Max charge; (4) stage the (empty-string) Zoho key before the next front def re-registration; (5) merge → build-aws → roll front-api/front-workers → SPA upload.
