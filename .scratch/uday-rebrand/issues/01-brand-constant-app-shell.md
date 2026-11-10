# 01 — Brand constant + app shell (titles, manifest, social preview)

**What to build:** The product's name is "Uday" everywhere the shell presents it. A single product-name constant is introduced in the shared front config seam and consumed by the templated/dynamic surfaces: the default browser-title templates (app layout, onboarding, conversation, pod), the static SPA shell (index.html title + apple-mobile-web-app-title), the PWA manifest (name, short_name, description → "AI agents for your workspace"), and the share-worker's og:site_name meta. A user opening any page, installing the PWA, or pasting a share link sees "Uday", never "Uday".

**Blocked by:** None — can start immediately.

**Status:** done (implemented on ws-4/uday-rebrand)

- [ ] Every browser-title template renders "Uday — …" (app, onboarding, conversation, pod, skill create/edit/manage, labs, transcripts, email-validation pages)
- [ ] front-spa index.html `<title>` and apple-mobile-web-app-title say "Uday"
- [ ] manifest.webmanifest name/short_name "Uday", description "AI agents for your workspace"
- [ ] Share worker emits og:site_name "Uday"
- [ ] Built front-spa output (dist) contains no "Uday" in titles/manifest
- [ ] `tsgo --noEmit` + `biome ci` on changed files green; affected tests updated and green
