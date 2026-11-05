# Uday rebrand — production cutover runbook (PR #330)

This file is TRACKED on the rebrand branch so the deployer always has it. The
rename itself is inert until deploy; the ordering below is mandatory because
the PR renames contracts (env names, DB names, wire types) in lockstep.

## ⛔ Merge precondition

**Do not merge before `terraform apply` has created the `uday/*` ECR repos.**
The merge push itself triggers build-aws, which pushes to those repos — with
the repos absent, main's build goes red and `latest` images stop updating.
A targeted apply of the ECR set is enough for the merge; the full apply comes
at step 3. (Alternative considered and rejected: an ensure-repos step inside
build-aws would grant the CI role ecr:CreateRepository — not worth widening
the build role for a one-time event.)

## Step 0 — rotate the leaked credentials (independent of this PR, do first)

The four operator env backups committed and pushed in the rebrand branch's
first commit (removed from the tip in 876d90c5, still in pushed history) are
a real credential exposure — 146 unique key names including
AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY, core/connectors/databases_store
DATABASE_URIs (with passwords) and their read replicas, DD_API_KEY,
E2B_API_KEY, EGRESS_PROXY_JWT_SECRET, WorkOS, GitHub App, Google Drive,
Browserless, LiteLLM master, Datadog DB passwords. Full classified inventory:
`.scratch/uday-rename/SECRET_ROTATION.md` (untracked; recover the key-name
list from history with `git show ee01caf:.env.aws-prod-backup-20261006` etc.)
Rotate regardless of what happens with this PR, then audit CloudTrail /
Datadog / WorkOS / GitHub logs for foreign use.

## Step 1 — populate secrets (DUAL-WRITE), BEFORE terraform

`infra/aws/scripts/populate_d2_secrets.sh` now emits BOTH key generations:
every `UDAY_*` key plus its pre-rebrand `UDAY_*` alias, and the legacy DSN
aliases point at `/uday_*` dbnames. Run it (`--dry-run` first) BEFORE the
terraform apply: from this moment, BOTH the running pre-rebrand task defs and
the post-apply rebranded task defs resolve their secrets, no matter what
recycles when. (The dual-write block is dated in the script; step 9 removes
it.)

## Step 2 — full `terraform apply`

Creates `uday/*` ECR repos (if not applied for the merge precondition),
re-registers task defs carrying `UDAY_*` env names, and the DB-name-bearing
DSN values (already safe: dual-write covers both generations).

## Step 3 — maintenance window: database renames

Scale ECS services to zero, then catalog-only renames (near-instant):

```sql
ALTER DATABASE uday_front RENAME TO uday_front;
ALTER DATABASE uday_api RENAME TO uday_api;
ALTER DATABASE uday_oauth RENAME TO uday_oauth;
ALTER DATABASE uday_connectors RENAME TO uday_connectors;
ALTER DATABASE uday_databases_store RENAME TO uday_databases_store;
```

Keep services down until step 5's gate begins (they would crash-loop on the
old DSNs once the DBs are renamed — dual-write's legacy DSN aliases only
cover the PRE-rename period, which is why the window is here).

## Step 4 — build-aws on the merge commit

Pushes images to the `uday/*` repos (they exist since the merge
precondition).

## Step 5 — gate + roll ALL services

`deploy_gate.sh deploy core oauth connectors connectors-workers tika
litellm web-session egress-proxy front-api front-workers datadog-agent`
(the complete KNOWN_SERVICES list). There is NO front-sse service in this
fork — the upstream Danger rule fires on shared code paths but this
deployment serves SSE from front-api/front-workers. The gate boots
front-migrate against the dual-written secret, so misordering fails loudly.

## Step 6 — connectors drain, then post-deploy migrations

In-flight connector sync workflows started by pre-rebrand code reference the
old table/column names (`uday_project_*`, `udayFileId`, …). Before the
post-deploy migrations apply (front-migrate/connectors-migrate run them),
drain: wait for the connectors Temporal queues to empty (or scale
connectors-workers to 0 briefly). Then let the gate's migrate steps apply
`20261023000000_rename_rebrand_legacy_identifiers.sql` (front + connectors) —
guarded catalog-only renames plus the `uday_project`→`uday_project` provider
value updates. ⚠️ These migrations are loaded guns on ANY deploy of this
image: never let a routine deploy of this branch happen outside this runbook.

## Step 7 — data backfills

```
npx tsx scripts/backfill_uday_wire_types.ts --execute   # contentType vnd.uday→vnd.uday
npx tsx scripts/backfill_uday_identity.ts --execute     # persisted avatar URLs
```

Both idempotent, dry-run by default.

## Step 8 — verify + alarm sweep

healthz on front-api, all services stable on new digests, alarms green, a
chat round-trip, one connector sync cycle.

## Step 9 — close the compat window (a day later)

1. Re-run populate WITHOUT `add_legacy_aliases` (delete the function + the
   audit's exception for this file in the same commit) — secret payloads drop
   the `UDAY_*` aliases and legacy DSNs.
2. Delete the old `uday/*` ECR repos.
3. Delete the `.env.bak-pre-uday`-class local files (they hold live values).
4. Refresh `AGENTS.md` runbooks (they name pre-rebrand resources).
5. Optional operator calls: untrack `.scratch/`, drop the redundant DSML
   stash, decide on `/home/uday` hostname-level naming.

## Rollback

Pre-rename images still run against dual-written secrets at any point before
step 6. After step 6, rollback additionally requires the reverse catalog
renames (documented inside both migration files' comments) — the renames are
instant and reversible, but pick a window: in-flight rebranded code expects
the NEW names symmetric to how old code expected the old ones.
