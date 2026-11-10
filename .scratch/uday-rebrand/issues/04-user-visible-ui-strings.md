# 04 — User-visible UI strings sweep

**What to build:** The whole in-app UI copy says "Uday": onboarding/auth ("{workspace}'s workspace on Uday", "Joining Uday", "Welcome to Uday", signup/terms copy), billing and limits ("Subscribe to Uday", "Check Uday plans", trial/credit popups), workspace settings ("Uday Bot", "Use Uday Agents in Slack/Teams/Discord", SSO/auto-join, notification prefs), builder and spaces ("Default agents provided by Uday", "Create a Uday App"), user menu ("Learn about Uday", academy entry), feedback prompts ("Share conversation with the Uday team"), analytics, labs, poke admin, connector-provider setup copy ("Authorize Uday to access…"), and the model-picker's product label. Every user-visible support pointer becomes ashish@prossimatech.com. The default-agent display name string is handled by ticket 05 (seeded identity) — not here.

**Blocked by:** None — can start immediately.

**Status:** done (implemented on ws-4/uday-rebrand)

- [ ] Onboarding/auth/join flows read "Uday" end-to-end (join, invite, no-workspace, verify, subscribe, trial, login-error, maintenance)
- [ ] Billing/limit/trial/credit surfaces say "Subscribe to Uday" / "Check Uday plans" etc.
- [ ] Settings toggles, builder, spaces, poke, labs, analytics, feedback copy say Uday
- [ ] All user-visible ashish@prossimatech.com strings → ashish@prossimatech.com (UI copy; email From handled in ticket 06)
- [ ] Model-picker product label reads Uday
- [ ] Legal/docs link targets unchanged (keep-list) — only surrounding copy changes
- [ ] Component tests asserting old copy updated and green; `tsgo --noEmit` + `biome ci` green
