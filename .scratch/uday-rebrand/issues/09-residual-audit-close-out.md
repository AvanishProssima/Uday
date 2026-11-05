# 09 — Residual audit + branch close-out

**What to build:** Proof that Phase 1 is complete: a residual-audit script that greps BOTH the source tree and the BUILT front-spa/front bundles for user- or agent-visible "Uday", diffs the hits against a documented keep-list (Phase-2 identifiers, DB slugs, docs/legal links kept by decision, marketing/ and x/ trees, `<uday_system>` tag, MCP wire name), and fails on anything outside the keep-list. Stragglers the audit finds are fixed. The branch closes with the full front test suite, a visual pass on key pages (login, onboarding, conversation, settings, shared frame), a branch-wide two-axis code review, and an AGENTS.md work-history entry.

**Blocked by:** 01, 02, 03, 04, 05, 06, 07, 08.

**Status:** done (implemented on ws-4/uday-rebrand; audit CLEAN)

- [ ] Audit script committed; source + built-bundle scans produce zero non-keep-list hits
- [ ] Keep-list documented (what stays "uday" and why)
- [ ] Full front test suite green; all workspaces typecheck
- [ ] Visual pass on key pages renders Uday branding throughout
- [ ] Branch-wide two-axis code review run and findings closed
- [ ] AGENTS.md work-history entry records the Phase-1 state + operator follow-ups (backfill run, mailbox, SendGrid template, store listings)
