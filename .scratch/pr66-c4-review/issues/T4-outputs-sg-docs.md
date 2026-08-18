# T4 — Outputs split, SG self-ingress, doc drift (F3 + F4 + F8)

Blocked by: T3 (outputs depend on https scheme).

## F3 (Standards P2, outputs.tf:181)
- `qdrant_env_vars` → REAL deployable values only (the URL).
- New output exposing secret env NAME/SOURCE separately (never a value).

## F8 (Spec P1, qdrant.tf:102)
- 6335 ingress: `self = true` ONLY (drop vpc_cidr on the gossip port).
- ADD self-ingress 6333/6334 (Qdrant docs: peers use all three ports between
  nodes) so the D2 tighten-to-ECS-SG cannot break the cluster.
- 6333/6334 vpc_cidr rules stay until D2; comments corrected ("replace vpc_cidr
  with the ECS task SG as source; RETAIN the self peer rules").
- Fix outputs.tf `qdrant_security_group_id` description direction: D2 grants
  ingress INTO this SG FROM the ECS task SG (ECS SG is the source, not the
  reference holder).

## F4 (Standards P2, README:450)
- `.10` → `.100` in qdrant.tf header + README; PR body via `gh pr edit`.
- Grep sweep: no `/clusterz`, no `.10` claims, no stale 10.42.32.10 refs.
