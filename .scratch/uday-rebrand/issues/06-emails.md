# 06 — Emails: layout, subjects, sender identity

**What to build:** Every email the product sends presents as Uday. The shared email layout's title ("An email from Uday about …") and header logo (served locally, not from Dust's CDN), all notification/billing/request-access subject prefixes "[Uday] …", the From identity ("Uday team" <support@prossimatech.com>) used by invitations, lifecycle emails, and request-access, and the body copy that speaks of "the Uday workspace" / "continue using Uday" / "View conversation in Uday". Notification-prompt text that an LLM uses to draft digest copy is covered by ticket 03's prompt sweep; this ticket is the mail surface itself.

**Blocked by:** 01 — brand constant + app shell (the shared name constant the layout consumes).

**Status:** done (implemented on ws-4/uday-rebrand)

- [ ] Email layout title + locally-hosted logo render Uday
- [ ] Zero "[Dust]" subject prefixes remain in production email paths
- [ ] From name/email = "Uday team" <support@prossimatech.com> across invitation, generic email, request-access, and transcript paths
- [ ] Email body copy (billing, caps, digests, share/view links text) says Uday
- [ ] Email-rendering tests updated and green; `tsgo --noEmit` + `biome ci` green
