# T7 — Verification sweep, 8 inline replies, verdict

Blocked by: T1–T6.

## Verification
- `terraform fmt -check -recursive`; `terraform validate`.
- `./tf.sh plan` with REAL redis token + qdrant key (+ CA material), role-assumed:
  expect previous 21 adds + tls resources (~8) + 0 destroy; 0 secrets in plan text.
- `cd core && cargo check && cargo check --bins` exit 0 (workflow gate; paste to PR).
- Template renders via templatefile in scratch + `bash -n` (both nodes);
  shellcheck if available.
- Grep sweeps: `/clusterz`, `.10` claims, prose-in-env-values.
- CI: GHA now enabled — push must leave checks green.

## Replies
- Reply in EACH of the 8 inline threads: fix summary + commit + evidence
  (plan-gated proofs marked apply-gated with the DoD step that proves them).
- Top-level review reply: per-finding table + verification block.
- `gh pr edit 66`: body refresh (.100, TLS, smoke, collections verdict).
- Issue #10 comment: inventory evidence + disposition + open-until.
- AGENTS.md work-history entry. NO merge (operator reviews).

## Verdict
Final mergeability assessment to the user in-session.
