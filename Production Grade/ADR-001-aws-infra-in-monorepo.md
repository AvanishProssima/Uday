# ADR-001: AWS infrastructure Terraform lives in the app monorepo

- **Status:** Accepted
- **Date:** 2026-08-08
- **Authority:** `Production Grade/GLM5.2-Execution-Prompt.md:16` — "Edit/Write:
  author real code and Terraform as files (in-repo or a new `uday-aws-infra`
  workspace)." This ADR records which of the two permitted options was chosen.
- **Supersedes:** none
- **Revisit trigger:** multi-account fan-out or regulated-environment isolation
  (see Consequences).

## Context

The AWS cutover needs a home for its Terraform. Two options were on the table:

1. **In-repo** — fold the AWS Terraform into the existing app monorepo under
   `infra/aws/`.
2. **Separate workspace** — spin up a dedicated `uday-aws-infra` repo (or
   workspace) and consume it from the app via remote state / CI references.

At decision time the downstream phases (B2 — RDS/ElastiCache/OpenSearch, B3 —
ECR, B4 — app buckets) had *already* been planned to stack on `infra/aws/` as a
shared foundation (VPC, KMS, CloudTrail, account baseline). Splitting the repo
now would force rebasing those phases onto a new workspace layout.

## Decision

Keep the AWS Terraform **in the app monorepo at `infra/aws/`** for v1.

## Rationale

- **Avoids rebasing B2/B3/B4**, which already reference `infra/aws/` resources
  (subnets, the foundation CMK, the org trail). Moving the foundation out would
  break those stacked branches for no functional gain at v1 scale.
- **One CI / PR flow.** Terraform changes review through the same GitHub PR
  pipeline as application code — `terraform fmt`/`validate` run in CI, and a
  single PR can carry both an app change and the infra it depends on. This is
  the lower-friction option while the platform team is small and there is one
  AWS account.
- **Matches the existing convention.** The repo already co-locates
  non-application ops config (e.g. `litellm/config.yaml`, `tools/process-compose.yaml`)
  alongside app code; `infra/aws/` is consistent with that.

## Consequences

- **Positive:** no cross-repo state wiring, no second CI config, stacked phases
  keep working without rework.
- **Negative:** Terraform blast radius shares a repo and PR queue with app
  changes; anyone with app-repo write access can open infra PRs (mitigated by
  branch protection / required reviews on `infra/aws/**` paths, to be set in
  Phase F hardening).
- **Coupling:** an app-only hotfix can't ship without pulling the current state
  of the infra directory (and vice versa), though in practice both live on
  `main` so this is a non-issue at v1 cadence.

## Revisit triggers

Re-evaluate when **any** of these become true:

- **Multi-account fan-out** — a second AWS account (staging, or a separate
  data-plane account) makes a shared `infra/aws/` ambiguous about *which*
  account a given `terraform apply` targets. At that point, splitting per
  account (or a dedicated infra repo with workspaces) reduces wrong-account
  risk.
- **Regulated-environment separation** — if compliance (SOC 2 / ISO 27001
  evidence, change-control gates) demands distinct review/approval and audit
  trails for infra vs. app, a separate repo with its own protected pipeline is
  the cleaner shape.
- **Infra-only on-call rotation** — if a dedicated platform team owns infra
  on-call separately from app on-call, separating the repo lets them move at
  their own cadence.

None of these apply at v1 (single account, single region, one platform team),
so the simpler in-repo choice stands.
