# T1 — Executable replacement path (F1, Standards P1 · Spec P2)

Blocked by: none.

## Problem
`user_data_replace_on_change = true` (key/image/user-data/AMI changes replace
instances) but instance `prevent_destroy = true` makes Terraform REJECT any plan
containing that replacement; `disable_api_termination` is a second guard. The
README rotation/upgrade flow cannot run after first apply.

## Fix
- REMOVE `lifecycle { prevent_destroy = true }` from both `aws_instance` blocks
  (replaceable compute; `disable_api_termination = var.qdrant_deletion_protection`
  remains the EC2-side guard). KEEP prevent_destroy on `aws_ebs_volume`
  (state-bearing; survives replacement and re-attaches).
- README: staged rollout runbook — (1) tfvars `qdrant_deletion_protection=false`
  → preliminary `./tf.sh apply` (in-place attribute update only); (2) targeted
  apply secondary + its attachment; (3) verify re-join; (4) targeted primary;
  (5) verify cluster + marker-on-volume; (6) flip var back → apply.
  AMI-roll note: SSM parameter rolls → same staged flow.
- README teardown: add the preliminary apply step; prevent_destroy now covers
  only the volumes' for_each block.

## DoD
- `-target` plan with a bumped image: ONE instance replaced, 0 volumes destroyed.
- Marker-on-volume proof documented as apply-gated DoD step.
