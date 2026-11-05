# 02 — Reconcile canonical RDS runbook to reminder_agent + PostgreSQL 16

**What to build:** The canonical operator runbooks still prescribe the `uday_app` role and PostgreSQL 14, while PR #45's bootstrap creates `reminder_agent` on a PG-16 instance. Bring `MANUAL_STEPS.md` (role + version) and `AWS_MIGRATION_MANUAL_STEPS.md` (R1) in line — atomically with PR #45 — so following either the canonical runbook or the new bootstrap yields the same role + version.

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] MANUAL_STEPS.md DSNs/role use reminder_agent (not uday_app) + PostgreSQL 16
- [ ] AWS_MIGRATION_MANUAL_STEPS.md R1 says PostgreSQL 16
- [ ] reply posted on the P1/GEN1 review thread
