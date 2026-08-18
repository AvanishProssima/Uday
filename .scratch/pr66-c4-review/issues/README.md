# PR #66 (C4 Qdrant EC2) — review-fix tickets

Source: CHANGES_REQUESTED review by killer-block-coder-95 (2026-08-16), 8 inline
findings (Standards 4 / Spec 6, worst P1). All fixes land on `ws-2/c4-qdrant-ec2`
as commit series to the SAME PR. No merge (operator reviews).

User decisions locked at plan time:
- TLS: enable now (Option A).
- gRPC smoke: add read-only core bin `qdrant_list_collections`.
- Collections: capture live inventory → show user → execute disposition branch.

| Ticket | Finding (thread) | Priority | Blocked by |
|---|---|---|---|
| T2 | F2 fail-closed exact-volume bootstrap (`.tftpl:51`) | P1 | — |
| T1 | F1 executable replacement path (`qdrant.tf:261`) | P1 | — |
| T3 | F7 TLS everywhere (`qdrant.tf:73`) | P1 | T2 (same files) |
| T4 | F3 outputs split (`outputs.tf:181`) + F4 `.10` drift (`README:450`) + F8 SG self-ingress (`qdrant.tf:102`) | P1/P2 | T3 (outputs/https) |
| T5 | F5 executable smoke + real gRPC (`README:526`) | P1 | T3 (TLS scheme) |
| T6 | F6 live collections inventory + disposition (`README:474`) | P1 | — (user gate) |
| T7 | verification sweep + 8 inline replies + verdict | — | T1–T6 |
