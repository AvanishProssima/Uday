# T4 — Populate-script hardening + cross-file schema contract test

Review findings closed: S1 (P1 — secret files can stay group/world-readable),
S3 (P3 — secret schema duplicated between script and ecs_app.tf; missed edit
= ECS startup or lazy runtime failure).

## Changes

### populate_d2_secrets.sh — fail-closed mode check

1. New check (uses the already-imported `stat` module — currently an unused
   import): every secret-bearing source file that exists
   (`.env`, `.env.aws-prod-d2.local`, `.env.aws-prod-rds.local`,
   `.env.aws-prod-opensearch.local`, `.env.aws-prod-qdrant.local`,
   `.env.aws-prod-redis.local`) must have mode & 0o077 == 0, else
   `FATAL: <file> is group/world-readable (chmod 600 <file>)` before any
   payload is built. Note: the file does not need +x for the script itself —
   it is invoked via `bash`/`./` with its own tracked 755.

### New scripts/check_d2_secret_contract.sh

2. Cross-file contract test (bash + python3, no jq):
   - Parse `ecs_app.tf`: per secret family, the set of keys referenced by
     `valueFrom = "<arn>:<KEY>::"` (core/oauth/connectors blocks +
     `d2_front_common_secrets` for the front family).
   - Parse `populate_d2_secrets.sh`: the REQUIRED key lists per family.
   - Assert SET EQUALITY per family: referenced == REQUIRED.
     - referenced-but-not-REQUIRED = task fails at start (absent key)
     - REQUIRED-but-not-referenced = dead inventory / drift
   - Exit non-zero with a precise diff on mismatch.
   - Runs offline (static parse — no AWS, no terraform).

## DoD

- Green on the fixed tree; RED verification: flip one key in one file →
  precise failure naming the family + key
- `bash -n` clean on both scripts
