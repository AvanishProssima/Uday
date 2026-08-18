# 03 — Tickets-file scope rewrite + tracker sync

**What to build:** The operative tickets encode the eight locked decisions as hardened by
user review: B4 = thin LiteLLM build (pinned-digest FROM + baked config.yaml, 7th workflow
component) with an honest DoD **and a digest-bump item on the ops cadence** (digest-rot
guard — pinned upstream security fixes don't arrive until bumped); C3 = code+IaC (client
swap, ap-southeast-2 settings files as code work, analytics v2, retire dead
conversation_search); C6 references a NEW C7 public-delivery ticket (CloudFront+OAC+base
URL+avatar E2E, **depends on D1's shared ACM cert**) **and the avatar
publicUrl()→signed-URL fallback code change is in C7's scope regardless of the infra**
(converts a hard 500 → degraded-but-working avatar; covers CloudFront/DNS misconfig
windows); C5 = self-contained infra DoD (own secrets, direct-endpoint CLI smoke) +
conditional client mTLS implemented as an **explicit `TEMPORAL_MTLS=off` opt-out flag — NOT
silent inference from absent cert vars** — plus an **env-check.ts boot-warn entry** for prod
running Temporal plaintext, and the **GO-gate TLS scope resolved in writing** (TLS
everywhere = internet-facing endpoints; VPC-internal Temporal is the documented exception);
E3/E4/E5 rewritten as contract-level acceptance criteria (hardening registry mirror +
regression test; fromAWSRegistry with short-lived STS keys + rotation; replica type file→s3
with canonical prefix, keep deleteByPrefix) with design deferred to a pre-Phase-E grill; E6
expanded to GCS→S3 port + full AWS deploy; D2 stays 6 task defs with a note. Tracker:
create the C7 issue; update issues for B4, C3, C5, E6; **write the moved C5 acceptance
criteria literally into the D5 and D7 issue bodies** (or the cycle breaks but the
acceptance vanishes); re-point epic #1's V2b citation. Resolves threads #46-5…#46-11.

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] B4 ticket: thin-build strategy + truthful 7-image DoD + digest-bump ops-cadence note
- [ ] C3 ticket: settings files as code prereq, v2 analytics, retire conversation_search
- [ ] C6/C7 split with cross-references; C7 depends on D1 (ACM); avatar fallback code change in C7 scope
- [ ] C5 ticket: self-contained DoD + `TEMPORAL_MTLS=off` explicit flag + env-check warn + GO-gate TLS note
- [ ] E3/E4/E5 contract-level criteria; E6 port+deploy expansion; D2 note
- [ ] GitHub: C7 issue created; B4/C3/C5/E6 issues updated; D5/D7 bodies receive the moved C5 acceptance; epic #1 V2b citation re-pointed
- [ ] Reply + resolve threads #46-5..11
