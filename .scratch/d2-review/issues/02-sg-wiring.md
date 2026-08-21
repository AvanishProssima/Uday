# 02 — SG wiring: shared app task SG + data-store ingress tightening

**What to build:** The network layer for the app tasks. One shared hub SG
(`prossima-prod-app-task`) that all 5 services attach, plus the documented tightening of
every data-store SG from `vpc_cidr` to that SG — the "D2 tightens" steps the Phase C files
left as TODOs (rds.tf, opensearch.tf, elasticache.tf, qdrant.tf comments all point here).

- New `app-task` SG: egress all (NAT pull, DNS, stores); ingress 3000 from the ALB SG
  (output `alb_security_group_id` — never `0.0.0.0/0`); self-referencing ingress on
  3000/3001/3002/3006 for inter-service calls (front-api↔core/oauth/connectors via the
  D2 Cloud Map names; source = the same SG).
- Tighten existing SGs (change `cidr_blocks = [var.vpc_cidr]` sources to
  `security_groups = [app-task]`):
  - `aws_security_group.rds` 5432 (README §C1: "5432 from vpc_cidr → ECS task SG in D2")
  - `aws_security_group.opensearch` 443 (§C3)
  - ElastiCache SG 6379 (§C2)
  - `aws_security_group.temporal_task` 7233 (§C5 — the SG resource is NOT one of the two
    parked #84 resources; editing it is safe. Only `aws_ecs_service.temporal` +
    `aws_iam_role_policy.temporal_task_execution` are parked.)
- `aws_security_group.qdrant`: ADD 6333+6334 ingress from app-task (§C4: client rules
  with task SG source) while RETAINING the self-referencing peer rules 6333/6334/6335 —
  do not replace them.

This is a pure tighten: no rule ends up wider than pre-D2. The temporal bootstrap task
family also runs under `temporal_task` and is unaffected (the ingress rule governs who
may connect TO Temporal, and the bootstrap talks to its own DB/ES, not 7233).

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] `fmt` + `validate` clean; plan shows the new SG + exactly 4 tightened rules + 2
      added qdrant rules, nothing else from this ticket.
- [ ] No ingress rule in the final state uses a CIDR wider than its pre-D2 self.
- [ ] Descriptions ASCII-only; each rule carries a "from/to" description.
