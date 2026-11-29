# Uday artwork replacement — the icons the screenshot still caught

- **Date:** 2026-11-26
- **Task (user's words):** "check the icon, it is still there" — with a screenshot of the assistant list showing a Dust mascot avatar on the IREPS_Tender_Tracker card and a green Dust favicon in the tab.
- **Repo state:** branch `ws-4/uday-icon-artwork` (worktree `/home/dust/dust-iconfix`), fixed point `origin/main` @ `0de45ce40b` → HEAD `dde1dfd514`. PR **#497**.
- **Files touched:** 418 changed, **+1060 / −10** (the insertions are the new guard module + test; 402 of the files are binary artwork swaps) — `front/public/static` (199), `marketing/public` (213, incl. 2 new favicons), `front/hooks/useAppHeadSetup.ts`, `front/lib/utils.ts`, `front-spa/index.html`, `front/lib/static_assets/icon_guard.ts` + `.test.ts` (new), `front/vitest.branding.config.mjs`.
- **Deploy artifact:** `.scratch/UPLOAD-ME-uday-dde1dfd514-FLAT.tar.gz` (89,388,737 B, flat, 1308 entries) in the main checkout.
- **Production DB:** untouched this session (the 2026-11-25 heal's URLs stay valid — same filenames, new artwork inside).

## What was asked / what was done

**Asked:** the icon is still there — after yesterday's dust.tt → self-hosted avatar heal and the fresh `de1f16fa98` upload, the assistant list still shows Dust artwork and the tab favicon is wrong.

**Done:** root-caused the screenshot to **three independent Dust-artwork legs** that all survived every previous fix, replaced every piece of upstream artwork under the served public roots with Uday-mark artwork at the **same paths**, bumped the cache-bust versions the code controls, and byte-pinned the whole icon/avatar layer behind a red-first-verified tripwire.

## The diagnosis (evidence chain)

1. **Agent cards = Dust mascots, self-hosted.** `IREPS_Tender_Tracker.pictureUrl` = `/static/droidavatar/Droid_Teal_8.jpg` (from the 2026-11-25 heal snapshot; the heal rewrote the `dust.tt` host but deliberately kept the same artwork paths). `droidavatar/` and `spiritavatar/` — 96 files each — are the upstream product's mascot families, shipped from the initial commit (`36f9a2d849`) and never replaced. 12 of the 58 healed agents with active versions point at them (5 droid, 4 spirit); the emoji-URL rows render natively (the Avatar component parses the URL into an emoji + tailwind color — never fetched), so only droid/spirit rows show artwork.
2. **Tab favicon = the dev favicon.** The built bundle contains `function gje(){return"/static/local_favicon.png"}` — `getFaviconPath()` took its `isDevelopment()` branch because SPA builds bundle React in dev mode (dust-removal ticket 09). `local_favicon.png` (336 B, initial commit) is Dust's green smiley — pixel-matched to the screenshot's tab (RGB ≈ #56a861 family).
3. **`AppIcon_180.png` is the original Dust icon.** Grayscale-normalized correlation with `git show 36f9a2d849:front/public/static/AppIcon_180.png` = **1.000** (and −0.194 against a synthesized dark-Uday variant). The 2026-10-01 commit `2d996cab85` ("replace Dust-branded static icons with the Uday mark") shipped a **mix**: every size except `_180` regenerated as the blue Uday mark; `_180` — the exact file `apple-touch-icon` and iOS home-screen installs use — carried the upstream artwork. The same file's stale variant (1498 B) is live on the docroot right now.
4. Verified-clean by the same methods (dominant color #0a66c2 + glyph-mask correlation against the hand-written `Uday_LogoSquare.svg` ground truth): root `favicon.ico/.png`, `static/favicon*` family, `AppIcon_60/76/120/152/167/192/228.png`, `AppIcon.png` (512), `landing/logos/uday/*`, `og_image.png` + `og/ic.png` (blue-mark OG, T07 provenance), `helper_avatar_full.png` (black bg + white Uday glyph).
5. Also Dust, replaced: `UdayHorizontalIcon.png` (multicolor #3a83f7/#f97272/#13ba82 — the upstream wordmark colors, not the Uday brand) and `systemavatar/uday-deep_avatar_full.png` / `uday-task_avatar_full.png` — `ee01cafe53` renamed `dust-deep`/`dust-task` to `uday-*` as pure renames, leaving the upstream artwork inside; `uday-task` is the pictureUrl of global agents (`global_agent_metadata.ts:757…`, `configurations/uday/deep-dive.ts:621`).
6. The `marketing/public` mirror still carried the **initial-commit Dust set** wholesale (AppIcon.png 2490 B, AppIcon_180 1121 B, favicon 387 B, local_favicon 336 B — byte-sizes matching `36f9a2d849`).

```mermaid
flowchart LR
  subgraph before
    DB[(agent_configurations\npictureUrl =\n/static/droidavatar/Droid_Teal_8.jpg)]
    SPA[SPA renders &lt;img&gt;]
    HOST[Hostinger serves\nDust mascot bytes]
    DB --> SPA --> HOST
    TAB[tab icon] -->|dev-mode build pins| LF[/static/local_favicon.png\nDust green smiley/]
    IOS[apple-touch / iOS] -->|?v=2| A180[/static/AppIcon_180.png\noriginal Dust icon/]
  end
```

## Walkthrough

**`front/public/static/droidavatar/*.jpg` + `spiritavatar/*.jpg` (192 files, binary)** — regenerated with sharp from the Uday mark: the white glyph paths of `landing/logos/uday/Uday_LogoSquare.svg` centered at 30% scale on a 512×512 family-colored background, JPEG q82 (772 KB per family vs 2.7/3.6 MB before).
**Code:** same filenames, same 12 families × 8 shades (`Droid_Teal_8.jpg` stays a teal avatar), shade 1 = 35% tint → 8 = darkened hue; glyph flips to brand blue `#0A66C2` on light backgrounds (Cream/Lime/Yellow lights) where white would vanish.
**Logic:** every existing DB `pictureUrl` and every picker entry (`avatar_picker/types.ts` catalogs) keeps resolving — the swap is content-only, so no migration, and agents visually keep their color identity (the teal tracker stays teal).
**Technical:** JPEG (no alpha) matches the original contract; ~8 KB/file; the CDN's immutable year-cache on these unversioned URLs is why the operator must purge after upload (Risks).

**`front/public/static/AppIcon_180.png` (binary)** — rendered from the Uday mark SVG at 180×180.
**Code/Logic:** makes `_180` identical in design to the already-Uday `_60…_512` set, undoing the `2d996cab85` mix. **Technical:** this is the apple-touch/iOS surface; referenced from `index.html` and `useAppHeadSetup` — both bumped to `?v=3`.

**`front/public/static/local_favicon.png` (binary)** — Uday mark at 32×32.
**Logic:** the tab becomes correct **regardless of build mode** — until ticket 09 lands, dev-mode builds still pin this path, now harmlessly. **Technical:** dev href gains `?v=2` (below) so the edge's cached old bytes can't survive even without a purge.

**`front/public/static/UdayHorizontalIcon.png` (binary, 612×153)** — mark + "Uday" wordmark (DejaVu Sans Bold, brand blue) replacing the multicolor upstream wordmark. Unreferenced by code but publicly served.

**`front/public/static/systemavatar/uday-deep_avatar_full.png`, `uday-task_avatar_full.png` (binary)** — deep-navy `#16233B` and brand-blue squares with the white glyph. **Logic:** the renamed global agents' avatars stop carrying upstream artwork; `uday_avatar_full.png`/`helper` were already Uday and are untouched.

**`marketing/public/**` (213 files: binary mirrors + 2 new)** — the front artwork set copied over the initial-commit Dust set (icons, favicons, avatar families, 4 systemavatars) and `marketing/public/favicon.ico|png` added. **Logic:** the marketing site's public root is a served copy; next marketing build deploys Uday artwork instead of re-shipping Dust. **Technical:** `marketing/public/static/favicon.png` etc. had drifted (different bytes than front) — now pinned equal by the guard.

> **`front/hooks/useAppHeadSetup.ts` — hunk 1 (apple-touch version bump)**
>
> ```diff
> -    // Apple touch icons (?v=2: AppIcon files swapped from Uday to Uday marks;
> -    // /static is immutable-cached, so the version busts stale entries)
> +    // Apple touch icons (?v=3: AppIcon_180 was still the upstream artwork —
> +    // regenerated as the Uday mark; /static is immutable-cached, so the
> +    // version busts stale entries)
>      for (const size of APPLE_TOUCH_ICON_SIZES) {
>        const href = size
> -        ? `/static/AppIcon_${size.split("x")[0]}.png?v=2`
> -        : "/static/AppIcon.png?v=2";
> +        ? `/static/AppIcon_${size.split("x")[0]}.png?v=3`
> +        : "/static/AppIcon.png?v=3";
> ```
>
> **Code:** all nine apple-touch hrefs (sizes + unsized 512) move from `?v=2` to `?v=3`. **Logic:** `/static` answers `cache-control: public, max-age=31536000, immutable` — only a new URL forces a refetch; the version is the content version of the icon set. **Technical:** the appended `<link>`s land after `index.html`'s own, and browsers prefer the last-declared icon — same mechanism that once flipped the tab to Dust now flips it to the new set.

> **`front/lib/utils.ts` — hunk 1 (dev favicon version)**
>
> ```diff
> +  // local_favicon ?v=2: the dev file was still the upstream artwork and the
> +  // CDN edge holds the old bytes for a year — the version busts the entry.
>    return isDevelopment()
> -    ? "/static/local_favicon.png"
> +    ? "/static/local_favicon.png?v=2"
>      : "/static/favicon.png?v=3";
> ```
>
> **Code:** the dev-branch favicon href gains a version. **Logic:** until ticket 09 makes builds true production builds, this branch is what live tabs actually load; querying it sidesteps the edge's year-long entry for the bare URL. **Technical:** the changed constant also changes the chunk hash, so even a cached `PostHogTracker-*.js` can't keep serving the old reference.

**`front-spa/index.html` — hunk 1:** `apple-touch-icon` href `?v=2` → `?v=3` (the shell's own declaration, mirroring the hook). Root `/favicon.png?v=2` untouched — that file was verified Uday and unchanged.

**`front/lib/static_assets/icon_guard.ts` (new, 291 lines)** — the tripwire.
**Code:** `PROTECTED_ICON_ASSETS` byte-pins 215 files (both avatar families, the whole favicon/AppIcon set, 4 system avatars) as `{path, sha256}`; `KNOWN_UPSTREAM_ARTWORK_HASHES` blacklists 12 hashes (the 8 initial-commit icon files + the 4 stale live-docroot variants captured during this session's probes); `verifyProtectedAssets(root)` walks the pins, `findUpstreamArtwork(root)` walks every file under a root matching the blacklist.
**Logic:** artwork updates are fine — regenerate the pins in the same change and the diff shows it — but upstream bytes cannot re-enter silently (reverted file, copy-pasted "fix", docroot hand-upload re-imported into the repo). The blacklist catches Dust bytes even under a renamed file.
**Technical:** pure `crypto`/`fs`, DB-free, importable anywhere (branding_guard precedent); hash-walking `marketing/public` + `front/public` (~700 files) takes ~0.4 s in tests.

**`front/lib/static_assets/icon_guard.test.ts` (new, 4 legs)** — pins hold on both public roots; no blacklisted bytes under either root; picker catalog ↔ disk ↔ pins stay in sync. **Red-first:** with `AppIcon_180.png` reverted to the initial-commit bytes, legs 1 and 3 fail (`2 failed | 2 passed`) — the guard catches exactly the regression class it exists for.

**`front/vitest.branding.config.mjs`** — the DB-free lane's include list gains `lib/static_assets/icon_guard.test.ts` (comment updated): same rationale as branding_guard — byte-scanning must not need the test DB; CI's main shards pick the test up regardless.

```mermaid
flowchart LR
  subgraph after
    DB2[(pictureUrl unchanged)]
    SPA2[SPA]
    HOST2[Hostinger serves\nUday mark, same URL]
    DB2 --> SPA2 --> HOST2
    TAB2[tab icon] -->|?v=2 dev / ?v=3 prod| UDAY[/static/... Uday mark/]
    GUARD[icon_guard.test.ts\n215 byte-pins + 12 Dust hashes] -.fails on.-> ROOTS[front/public\nmarketing/public]
  end
```

## Architecture impact

- **Layers:** static public assets (front + marketing mirrors), one hook, one util, one entry shell, a new guard module + test in a new `front/lib/static_assets/` — no API, DB, or infra surface moves.
- **Consumers:** every browser tab (favicon), iOS/PWA installs (apple-touch + `manifest.webmanifest` icons — the manifest's `AppIcon_192/AppIcon.png` were already Uday), every agent card/mention menu/chat header that renders `pictureUrl`, the avatar picker grid (now shows Uday marks in the Droids/Spirits tabs), PDF/email branding untouched (already Uday).
- **Deploy order:** none required — merge → build → upload is order-free beyond the usual. The operator's upload overlay + **CDN purge** is the activation step (avatars are referenced versionlessly from DB rows; the edge holds the old bytes for up to a year otherwise).
- **Dust-removal program:** shrinks ticket 01 (the docroot's Dust files stop being re-supplied by deploys), feeds ticket 11 (this tarball is the upload candidate); ticket 09 (dev-mode React) remains open and now cannot show a Dust tab even before it lands.

## Pros and cons

**Pros**
- Same-path swap: zero migrations, zero picker changes, agents keep their color families (teal tracker stays teal) — the heal's URL work stays valid.
- The tab icon is fixed at the artwork layer, so it's correct in dev-mode builds (the current reality) and stays correct after ticket 09.
- The guard pins the entire layer with a red-first-proven tripwire; the marketing mirror can no longer drift.
- Tarball is 5.6 MB smaller (JPEG regeneration) and index/chunk references are version-bumped for instant edge freshness on the code-controlled paths.

**Cons**
- 96+96 generated avatars are plainer than the illustrated mascots (flat color + glyph); operators may want richer art later — the pins make that a conscious, diff-visible change.
- The avatar URLs are versionless in the DB, so correctness at the edge depends on the operator's CDN purge (belt-and-suspenders only covers code-referenced icons).
- Marketing's next site build must actually ship for prossimatech.com to gain the favicons — this PR only fixes the repo copy.
- `landing/` product art (451 files) was sampled, not exhaustively pixel-audited; it's publicly served and unreferenced by the SPA — left to dust-removal tickets 01/19.

## Risks & follow-ups

- **Operator activation (required):** upload `UPLOAD-ME-uday-dde1dfd514-FLAT.tar.gz` over `public_html`, then **purge the CDN cache in hPanel** — without the purge, the 192 avatar JPGs and `local_favicon.png`'s bare-URL edge entries can serve the old Dust bytes for up to a year. Verify: the tracker card + tab icon in a hard-refreshed browser.
- **Mixed docroot state observed:** live currently serves `AppIcon.png` 15100 B / `AppIcon_180.png` 1498 B / `local_favicon.png` 566 B / `UdayHorizontalIcon.png` 3606 B — bytes that match **no** tarball and no repo tree (all last-modified 2026-11-25 19:23, same minute as the extraction that DID update index.html). Mechanism unexplained — the full overlay + purge makes it moot, but hPanel's extractor may skip some overwrites; worth watching on the next upload (ticket 10's scripted packaging should assert post-upload bytes, which it already plans to).
- **Ticket 09 (dev-mode React)** remains the durable fix for the favicon split; this change removes its user-visible symptom only. Root-cause hint for 09 from this session: vite.config.ts ends with `define: { ..., "process.env": {} }` — the explicit whole-`process.env` fallback plausibly shadows vite's automatic `process.env.NODE_ENV` replacement, leaving React's conditional unresolved to dev.
- **Landing/product art + banners** (`Pod_Banner.png`, `Skills_Banner.jpg`, etc.): unreferenced by app code except `Pod_Banner`/`og/ic.png` (both verified fine or Uday); the rest are marketing leftovers — audit rides tickets 01/19.
- **Rollback:** `git revert dde1dfd514` restores the previous artwork; the DB needs nothing.

## Verification (commands + actual results)

- Guard: `npx vitest --config vitest.branding.config.mjs --run` → **Tests 11 passed** (4 icon legs + 7 branding legs). Red-first: initial-commit `AppIcon_180` dropped in → `every pinned asset…` + `no known upstream artwork…` **2 failed | 2 passed**; restored → green.
- Typecheck: `npx tsgo --noEmit` (front) → **exit 0, 0 errors** — after building `sdks/js` + `sparkle` in the worktree and fixing the module overlay (see gotchas below); with the naive shared-symlink node_modules it reported 8 phantom errors from another branch's sdk build and 113 more once `front/node_modules` was unlinked.
- Lint: `npx biome check --write` on touched files → fixed 2 (formatting), then clean.
- Artwork checks: glyph-structure correlation of all 192 regenerated avatars vs the SVG-rendered mark → **present in 192/192, worst |corr| 0.908**; old Dust droid vs Uday glyph = 0.358 (distinct). `AppIcon_180` vs initial-commit original = corr **1.000** (the finding), vs synthesized dark-Uday = −0.194.
- SPA build (`npm run build:app`, env: root `.env` → `.github/configs/us-central1/.env.prossima`, `VITE_UDAY_API_URL=$NEXT_PUBLIC_UDAY_API_URL`, `NODE_OPTIONS=--max-old-space-size=6144`) → exit 0, 1m 01s. `dist/app`: `DEFAULT_URL="https://api.prossimatech.com"`; icon bytes vs committed repo bytes **7/7 SAME**; `local_favicon.png?v=2` and `AppIcon.png?v=3` present in chunks; `index.html` carries `AppIcon_180.png?v=3`; 0 dust-named files and 0 `dust.tt` refs (the `grep -i dust` hits are `landing/industry/` — "inDUSTtry").
- Tarball: `UPLOAD-ME-uday-dde1dfd514-FLAT.tar.gz` — 89,388,737 B, 1308 entries, flat; in-tar `AppIcon_180.png` sha `48fc798595ff…` == repo.
- PR #497 opened; CI pending at write time (self-hosted runner — not run to completion in this session).
- **Not run:** browser-level visual confirmation (no browser driver); live-site re-verification after the operator's upload + purge.

## Gotchas (new, for AGENTS.md)

- The main checkout's `node_modules/@types/unist` and `@types/hast` are **symlinks into `.scratch/upstream-absorb/deps/node_modules`** (Nov-16 era) — they type-poison every tsgo/sparkle build that shares that tree (the sparkle build fails on a `Data` index-signature mismatch until real copies replace them). Any fresh worktree needs a **per-worktree overlay**: symlink every root entry except `@uday-tt`, point `@uday-tt/client`+`sparkle` at the worktree's own `sdks/js`/`sparkle`, keep the `front/node_modules` link (per-workspace deps like `openai@6` live there — dropping it costs 113 phantom errors), and build `-w sdks/js -w sparkle` first.
- `install -D` sets mode 755 — binaries copied that way arrive executable; normalize to 644 before committing (28 files caught on amend).
- A tab-by-tab `grep -i dust` over the tarball lights up `landing/industry/` — inDUSTstry. The repo's own audit script already handles this class; raw greps don't.
- Image Reads in this session returned CDN URLs instead of visual input — pixel forensics (dominant-color census + normalized-correlation against ground-truth SVG and initial-commit bytes) replaced eyeballing; grayscale corr cannot separate two blue-square logos (glyph-mask + color census can).
