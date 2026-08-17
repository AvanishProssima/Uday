# 04 — Pin db_engine_version in terraform.tfvars

**What to build:** db_engine_version is a required variable (no default) but the committed terraform.tfvars omits it, and tf.sh runs plan/apply with -input=false — so ./tf.sh plan fails with no way to prompt. Pin an approved PostgreSQL 16.x version in terraform.tfvars (with a comment on how to list/confirm versions) so the default plan works out of the box.

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] terraform.tfvars sets db_engine_version to a PG-16 minor
- [ ] terraform validate clean; ./tf.sh plan shape no longer blocked on the missing var
- [ ] P2 finding acknowledged in the PR summary comment
