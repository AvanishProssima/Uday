# 07 — Logos & brand art (blocked on operator-provided logo files)

**What to build:** The Uday logo — built from the operator-provided SVG + PNG — replaces the Dust logo system everywhere the product renders art: the design-system logo component set (full/square/mono/white variants) and its source assets, the animated spinner mark, the PWA app icons + a real favicon (fixing today's missing /favicon.ico), the browser-extension icons, the horizontal icon, the share OG image, and the email logo. All consumer imports are updated; no dust.tt-hosted art remains in any product surface. The default-agent and helper avatars are derived from the same art (they become the URLs ticket 05's backfill points to). No placeholder art ships — this ticket waits for the real files.

**Blocked by:** Operator input — the logo files (SVG preferred for derivation; PNG accepted), plus a statement of any brand color if variants need recoloring.

**Status:** blocked (awaiting operator assets — provide SVG+PNG logo to proceed; everything else in Phase 1 is code-complete)

- [ ] Design-system logo components render the Uday mark in all variants; zero references to the old logo components remain
- [ ] PWA icons + favicon present and referenced (no 404 favicon)
- [ ] Extension icons replaced (all required sizes)
- [ ] Email logo + share OG image local and Uday-branded
- [ ] Default-agent + helper avatar assets derived and locally hosted
- [ ] Built bundles contain no Dust-branded art; visual check of logo in app header, login, emails
