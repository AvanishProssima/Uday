# 01 — Sizing decision recorded on issue #9; topology claims honest everywhere

**What to build:** The production topology (t3.small.search ×2 across 2 AZs) is backed by an
authoritative, findable record: a decision comment on issue #9 stating the workload, capacity
and availability reasoning — including the accepted trade-off against AWS's "avoid t3.small in
production" guidance and the upgrade triggers. Every code comment / tfvars / README mention that
previously asserted "operator decision 2026-08-16" and "Multi-AZ parity with C1/C2/C4" either
cites that record or states the plain availability property (one AZ loss halves capacity).

**Blocked by:** None — the operator chose "keep t3.small ×2 + record on #9" (2026-08-16).

**Status:** ready-for-agent

- [ ] Decision comment posted on issue #9: workload (3 index families, beta-scale traffic),
      capacity (20 GB gp3/node start), availability (2 AZs, N−1 = 50% capacity accepted for beta),
      the AWS t3.small caveat + why accepted, and upgrade triggers (sustained CPU-credit
      depletion / search-latency SLO miss / storage > ~70%)
- [ ] opensearch.tf header sizing comment cites the #9 record; "Multi-AZ parity" claim replaced
      with the actual availability statement
- [ ] variables.tf (instance type description) + terraform.tfvars comment + README C3 intro all
      cite the #9 record instead of asserting an unrecorded approval
- [ ] No remaining "operator decision 2026-08-16" / "Multi-AZ parity with C1/C2/C4" strings in
      the C3 surface
