# 05 — README C3 operator paths are executable end-to-end

**What to build:** An operator following README C3 verbatim succeeds. Two gaps: (a) the master
password one-liner `openssl rand -base64 24` fails its own documented validation ~36% of the
time (base64's only specials are `+`/`/`); (b) the post-apply DoD path names "SSM bastion +
port-forward 443" without the command, then addresses the VPC-private domain DNS directly
(unroutable from a laptop), and the three index-creation commands omit the `REGION` env the
script requires outside development. Fix with a rejection-loop generator testing all four
character classes, the exact `aws ssm start-session` port-forward command (C1 pattern, local
port 9443), hostname/SNI-preserving routing that works for BOTH curl and the tsx script (which
has no `--resolve`), and `REGION=ap-southeast-2` on all three index commands + the search
round-trip.

**Blocked by:** None (soft edge: keep the generator's tested bounds consistent with ticket 02's
final validation).

**Status:** ready-for-agent

- [ ] Password generator regenerates until lower+upper+digit+special all present; tested
      locally over many draws (zero failures)
- [ ] DoD section carries the exact start-session command (bastion or post-C4 Qdrant node),
      the local port, and the routing step (hosts entry or curl --resolve) that preserves SNI
      and cert validation
- [ ] Cleanup step for the routing change documented
- [ ] All 3 index-creation commands + the `front.user_search` search round-trip run against the
      tunneled endpoint with `REGION=ap-southeast-2`
