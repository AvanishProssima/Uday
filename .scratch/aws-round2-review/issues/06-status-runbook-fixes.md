# 06 — #47 status-doc + runbook fixes, replies, push

**What to build:** On the #47 branch (rebased on the fixed #46): the runbook's DB-init
uses the versioned init script (creates reminder_agent BEFORE ownership; includes the
6th DB) instead of the broken inline SQL; break-glass teardown documents the real
sequence (flip prevent_destroy → teardown vars → apply → destroy → restore guards); the
"compulsory Phase-D wiring" table gains the Qdrant API key + Temporal cert/key/mount
contract; the C5-cycle text reflects the self-contained DoD; the C3 index command is
contingent on ticket 05's PR and says v2; C3 named in the Phase-C code summary (+ issue
update); 8-bucket smoke contingent on the multi-bucket PR; closed #48 removed from all
live lists; the reconcile-C1 statement corrected. Then: reply + resolve ALL 25 round-2
threads across both PRs, push both branches, re-request review.

**Blocked by:** 01, 02, 03, 04, 05.

**Status:** ready-for-agent

- [ ] MANUAL_STEPS: init-script invocation replaces inline SQL; break-glass sequence real
- [ ] Status doc: creds in D2/D7 table; C5 cycle broken; C3 summary + contingent index step; #48 removed
- [ ] Issue #9 updated (code scope) as part of tracker sync follow-through
- [ ] All 25 threads replied + resolved; both branches pushed; review re-requested
