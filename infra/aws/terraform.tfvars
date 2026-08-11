# Prossima AWS foundation — Phase B (WS-0) inputs.
# Values verified 2026-08-11 against the live account.
#
# Run Terraform as the assumed role
# arn:aws:iam::372303522230:role/ProssimaWorkspacesAdminRole (AdministratorAccess)
# in the AWS Organizations management account 372303522230 (org o-tq9ny6o1b8).
# Use ./tf-apply.sh (or --profile prossima-tf) to assume the role per session.

# ---------------------------------------------------------------------------
# AWS Organizations (required — organization trail, no defaults)
# ---------------------------------------------------------------------------
organization_id                    = "o-tq9ny6o1b8"
organization_management_account_id = "372303522230"

# ---------------------------------------------------------------------------
# GitHub OIDC build role (B3) — repo prossima-ai/Beta-App-ProssimaAI
# Captured via: gh api repos/prossima-ai/Beta-App-ProssimaAI --jq '{owner:.owner.id, repo:.id}'
# ---------------------------------------------------------------------------
github_owner_id = "218339806"
github_repo_id  = "1318210564"

# ---------------------------------------------------------------------------
# Tunables — validated defaults for the first apply.
# ---------------------------------------------------------------------------
# NAT gateways OFF for the first apply to validate cheaply (~$0 vs ~$96/mo).
# Private subnets rely on VPC endpoints only. Flip to `true` in a second apply
# once the plan is clean and this is confirmed as the real prod deploy.
enable_nat_gateway = false
