# 05 — Default-agent identity backfill (display name + avatar)

**What to build:** The default assistant that every workspace sees is named "Uday" with a Uday-hosted avatar — including workspaces created BEFORE this change. The seed/metadata code that stamps the default agent's display name and avatar is updated, and an idempotent one-time backfill script updates existing workspace rows (display name + avatar URL) without touching technical slugs or any other agent configuration. The script supports dry-run, is safe to run twice, and is operator-gated for the production run (documented command in the runbook section it lands in). New workspaces get the new identity from seed code alone.

**Blocked by:** 02 — agent prompts (identity copy consistent); 07 — logos & brand art (the Uday avatar asset this backfill points to).

**Status:** done (implemented on ws-4/uday-rebrand; audit CLEAN)

- [ ] Seed code stamps display name "Uday" + local avatar URL for fresh workspaces
- [ ] Backfill script updates existing default-agent rows' display name + avatar URL only; slugs/sIds/config untouched
- [ ] Script is idempotent (second run = no-op), has a dry-run mode printing planned changes, and fails loud on unexpected rows
- [ ] Avatar URL points at the locally-hosted Uday asset (no uday.prossimatech.com CDN dependency)
- [ ] Runbook entry with the exact production command + expected output
- [ ] Script-level test proving idempotency + dry-run on a fixture workspace
