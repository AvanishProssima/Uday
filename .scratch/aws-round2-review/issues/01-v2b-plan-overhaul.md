# 01 — V2b plan → historical stamp + citation fixes (Q1 = b, REVISED per user review)

**What to build:** V2b stops being a live source of truth nothing maintains: it gets a
HISTORICAL banner (retained as the grilled-decision audit trail) carrying a ~10-line
"known-stale facts" delta list, and the live citations treating it as source-of-truth are
re-pointed (WORKFLOW.md ×2 here; epic #1 in 03's tracker sync; Phase-C status header in 06).
Justification (corrected — the original "~30 citations" claim was false): only 1 of 32
issues cites V2b; the citation surface is 3 lines in 3 docs; a comprehensive in-place
update would permanently maintain a 5th copy of operative truth that nothing reads as
canonical. Resolves review threads #46-1, #46-2, #46-3, #46-4.

**Blocked by:** None — can start immediately.

**Status:** in-progress

- [ ] HISTORICAL banner + known-stale delta list at top of V2b: ① Phase B "uday-aws-infra" repo → ADR-001 in-monorepo `infra/aws`; ② "15 aliases / DeepSeek R1" → 11 aliases / `deepseek.v3.2`, B2 PASS; ③ RDS import/snapshot → C1 fresh-create Path A (merged #45); ④ E5 `aws s3 cp` alternative → banned (SEC3), direct-S3 design; ⑤ S3 suite "deferred" → verified 2026-08-11 (18 passed / 3 expected skips)
- [ ] WORKFLOW.md: source-of-truth citations (header line 7 + §7 table line 176) re-pointed to tickets + Phase-C status
- [ ] Reply + resolve threads #46-1..4 (stamp + delta list; cite the corrected justification)
