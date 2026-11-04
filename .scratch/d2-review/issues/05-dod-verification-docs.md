# 05 — DoD verification loop + docs + follow-up issues

**What to build:** Land it live and prove it. The operator-gated apply sequence, the live
evidence pack against the issue #14 DoD, the README Phase D2 section, and the follow-up
issues for the three gaps D2 deliberately does not fix.

- **Apply sequence (operator gates each step):**
  1. `./tf.sh plan -out=d2.tfplan` with the full TF_VAR env — review shows ONLY D2
     additions + the 2 parked temporal drifts; **TARGETED saved-plan discipline until
     PR #84 merges**: build the plan with positive `-target` list (all except
     `aws_ecs_service.temporal` + `aws_iam_role_policy.temporal_task_execution`) so the
     apply cannot touch the live temporal shape. Show the plan before applying.
  2. Operator runs `populate_d2_secrets.sh` (from 01) against the real secrets.
  3. `./tf.sh apply d2.tfplan` → services boot; tasks fail-loud until secrets resolve.
- **Live evidence (the DoD):**
  - `aws ecs describe-services` ×5: RUNNING, stable (no crash-loops; CW logs checked for
    `[env-check]` blocks + repeated restarts).
  - `aws elbv2 describe-target-health` on `prossima-prod-front-api`: healthy; the deploy
    verification asserts `/api/healthz/startup` → 200 (the alb.tf contract).
  - `curl https://app.prossimatech.com/api/healthz` → **200**; `:80` still 301s to https;
    no TLS regressions.
  - Secrets: grep every registered task-def revision's container JSON — only `valueFrom`
    ARNs, zero plaintext secret values.
  - Idempotence: re-plan → only the 2 parked temporal drifts.
- **Docs:** README Phase D2 section (topology, env/secret schema pointer, the
  TEMPORAL_ADDRESS refresh runbook + rotation-Lambda hazard, connectors Hostinger CNAME
  step, stop-timeout/grace contract, the D5 remainder = LiteLLM only, troubleshooting);
  AGENTS.md work-history entry; epic #1 Phase D line updated (D2 ✅); issue #14 completion
  comment with the evidence (close per the refs/manual rule — operator call).
- **Follow-up GitHub issues (filed here, not fixed in D2):**
  1. core S3 port: `GoogleCloudStorageDatabasesStore` (tables), `gcs_background.rs`
     (UDAY_TABLE_UPDATES_BUCKET — not even created in C6), `file_storage_document.rs`
     (data-source document content) are GCS-only Rust — tables + those doc paths stay
     broken on AWS until ported.
  2. core Redis TLS: `redis = {0.24, features=["tokio-comp"]}` has no TLS — core cannot
     reach the TLS-mandatory ElastiCache (table-upserts worker + optional cache).
  3. connectors-workers ECS service: `start:web` is API-only; connectors' Temporal
     workers are a separate process absent from the 5-service set (sync workflows idle).
- **Cost note for the PR:** ~5 × Fargate 1vCPU/2GB (≈ $110/mo at 1 task each) + oauth at
  0.5/1GB.

**Blocked by:** 03, 04.

**Status:** ready-for-agent

- [ ] All live-evidence items green and pasted into the PR / issue #14.
- [ ] Re-plan idempotent apart from the 2 parked temporal drifts.
- [ ] README + AGENTS.md + epic updated; 3 follow-up issues filed with file:line evidence.
- [ ] Zero secrets in any pasted output (scrub before posting).
