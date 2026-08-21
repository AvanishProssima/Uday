# T5 — README D2 runbook correctness

Review findings closed: S2 (P1 — plan→apply skips the saved-plan
confidentiality/approval gate), P1-3 (P1 — first-deploy ordering cannot
populate secrets), P1-6 (P1 — temporal refresh does not activate the new
address; front-api missed), P2-2 (P2 — Hostinger record name wrong).

## Changes to `infra/aws/README.md` Phase D2

1. **Two-stage first deploy** (P1-3): the populate script only
   `put-secret-value`s — the shells must EXIST first. Sequence becomes:
   - Stage 1 apply: `-target=aws_secretsmanager_secret.d2` ONLY
   - populate (dry-run then real)
   - Stage 2 apply: everything else (the existing target list minus the
     now-applied shells target is fine to keep — idempotent)
   Services now start only AFTER their secrets exist — the crash-loop
   bootstrap window disappears (step 5 note updated accordingly).
2. **Saved-plan gate** (S2): mirror D1 verbatim — targets as a bash ARRAY
   `TARGETS+=(...)` / `"${TARGETS[@]}"`, then
   `plan -out=d2.tfplan "${TARGETS[@]}"` → `chmod 600 d2.tfplan` →
   REVIEW (approval gate) → `apply d2.tfplan` → `rm d2.tfplan`.
3. **TEMPORAL_ADDRESS refresh runbook** (P1-6): ECS services pin a
   task-definition ARN — targeting ONLY task defs registers new revisions
   the services never adopt (`--force-new-deployment` relaunches the OLD
   revision/IP). Rewrite: the apply targets must include the SERVICES
   (TF updates `task_definition` on the service → ECS rolls it), and
   front-api shares TEMPORAL_ADDRESS so ALL THREE consumers
   (front-api, front-workers, connectors) must roll.
4. **Hostinger CNAME** (P2-2): record Name is zone-relative — `connectors`
   would create `connectors.prossimatech.com`, not
   `connectors.app.prossimatech.com`. Name = `connectors.app` (first-deploy
   step 6 + Teardown section).
5. **Step 1 file creation** (pairs with T4): `install -m 600
   .env.aws-prod-d2.local.example .env.aws-prod-d2.local` (mode-correct
   copy; script now fails closed on loose modes).
6. DoD block: add the contract-test invocation to the verification list;
   keep the existing evidence commands.

## DoD

- Sequence steps are internally consistent (populate after shells exist,
  apply before services reference secrets is fine — services are stage 2)
- grep: no remaining `connectors` CNAME Name without `.app`; no
  plan→apply adjacency without chmod/review/rm in D2
