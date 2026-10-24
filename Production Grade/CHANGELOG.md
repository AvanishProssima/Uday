# AWS Cutover — Plan & Architecture Changelog

This file tracks how the AWS-cutover plan and architecture evolve over time.
Each version is a snapshot of the planning artifacts at a point in time, so the
architectural reasoning and decisions are auditable as the work progresses.

The **current** plan is always the highest-version entry below. Older versions
are kept for history (they show *why* later decisions changed).

---

## V2.4 — 2026-09-12 · Pre-E complete: chat live on AWS, full observability+HA posture, readiness policy settled; Phase E is next

Everything between V2.3 and this entry closed the Phase-D engineering board
and hardened the running platform. The architecture now in production:

- **Chat is LIVE end-to-end on AWS** (2026-09-02, #17/D5): front-api →
  Temporal workers → **LiteLLM ECS service** (`litellm.prossima.internal:4000`)
  → Bedrock. Working models: deepseek-chat / deepseek-v3p2 / mistral-large
  (native bare ids) + the Claude set via **system-defined `au.` cross-region
  inference profiles** (ap-southeast-2 → ap-southeast-4; both ARN shapes in
  the task policy). The last Claude blocker is AWS-side — the Marketplace
  binding → operator ticket **#191**. The workspace default model is
  deepseek-chat until that lands.
- **Datadog everywhere (#D8)**: all 8 app families ship logs firelens-direct
  to Datadog (the `/aws/ecs/prossima-prod-*` CW groups carry only the
  ROUTER's logs — a query-placement fact that bit #134's docs); the front
  pair runs dd-trace; connectors has the StatsD agent sidecar. One DD API
  key in Secrets Manager (`prossima-prod-secret-datadog`) feeds every
  consumer. NOTE: the Datadog **read** API needs an *application* key the
  repo does not hold — trend queries are UI-side until one is added.
- **Alarms + paging live (#19/D7)**: `prossima-prod-alerts` SNS (email
  confirmed), 16 metric alarms + the essential-container-exit EventBridge
  page + the Temporal canary Lambda (DescribeNamespace through Cloud Map —
  the only probe that catches DB-dead-while-RUNNING). Thresholds derived
  from measured 7-day baselines.
- **Readiness policy settled (#15/D3 + follow-ups #132/#134/#137/#138/#135)**:
  every service's `/ready` gates on `failed` ALONE (Postgres); core reports
  redis/elasticsearch/qdrant and oauth reports redis in an additive
  `degraded` body field + `readiness_probe` emission rows (service/
  dependency/outcome/duration_ms) — a reporting dependency can never flip
  the 503. The per-dependency gating table + promotion triggers live in
  `infra/aws/README.md` ("Readiness probe trends"). Deployment hygiene:
  drain-aware `/ready` (SIGTERM → 503 first), cancel-safe `db_ready`,
  **core+oauth at desired_count=2**. ES ping counts as ok only on 2xx
  (review-round catch: the transport returns Ok for any HTTP status).
- **Migration gate (#16/D4)**: `deploy_gate.sh` pre-deploy → roll → wait →
  post-deploy is the deploy path for every image/task-def change; a failed
  migration task blocks the roll by construction.
- **Browserless is the DEFAULT browse provider fleet-wide (#186/#182)**:
  populated secret + `BROWSERLESS_ATTEMPT_TIMEOUT_MS=90000` (the 408
  root-cause: markdown+links+screenshot renders measured 31.7s against the
  30s default). The `webbrowser` MCP tool has four providers
  (firecrawl/spider/exa static + browserless rendering).
- **HA baseline**: core 2/2 + oauth 2/2 (static desired_count=2); 9/9 ECS
  services RUNNING healthy; both redis replication groups available;
  qdrant 2-node raft on the rotated AL2023 AMI.
- **Product identity**: the fork rebranded user-visible surfaces to **Uday**
  (PRODUCT_NAME constant, prompts/skills/UI/email; Phase-2 identifiers —
  UDAY_* env vars, @uday-tt packages, DB slugs — deliberately KEPT; the
  rebrand audit's keep-list is that scope document).
- **Pre-E backlog emptied by triage** (Batch 0-5, 2026-09-10/12): closed on
  live re-verification #65 #8 #57 #12 #2 #4 #5 #19 #17 #18 + #50 #15 #16
  #128-#138 arcs + #71 (makeScript execute contract) + #180 (Tika 4.0
  406 — endpoint-pinned format selection; PDF/Office ingestion restored).
  Open tails are operator-side only: #191 (Marketplace), #186/#182
  (browserless live-evidence retry), #178/#173 (PO PDF chat), #180 (Drive
  PDF probe), #7 (replica amend-and-close decision).

**Next per the roadmap: Phase E (sandbox subsystem), entering via E0 #20** —
the empirical premise gate (Mountpoint-for-S3 survives E2B `betaPause`).
Zero repo evidence either way (the only verified FUSE survival is gcsfuse,
which does not transfer); PASS unblocks E1-E6, FAIL reshapes the FUSE choice
and E5's pod-state durability design. Operator tails run in parallel.

---

## V2.3 — 2026-08-29 · D2 fully closed; Hostinger app-zone discovery; connectors hostname relocated + multi-cert TLS

**D2 is complete** — 16/16 close-out tickets closed on live evidence
(#108 secrets election + F7 wiring, #112 production posture, #113 final
sweep → #14 + spec #100; WorkOS production, real API-validated NOVU key,
zero-organic-error log sweep). The architectural decisions this final
stretch forced:

- **Hostinger has TWO server-side zone cuts, one panel.** Everything under
  `app.prossimatech.com` (the SPA website) is served from a website-zone
  the hPanel DNS page cannot edit: records for `app.*` names SAVE (parent
  serial moves) but never answer (the NXDOMAIN's SOA owner flips to
  app.prossimatech.com). Proven twice live; retroactively explains the
  D1-era "app CNAME never took effect" mystery. **Consequence: public
  hostnames must be parent-zone names** (`api`, `connectors` — the
  servable shape) or live inside Hostinger's own website machinery
  (`app`, `www.app`).
- **connectors webhook hostname = `connectors.prossimatech.com`** (was
  connectors.app.prossimatech.com). DNS = one CNAME (`connectors` → ALB).
- **TLS = two certificates on one listener (SNI), not one big cert.** The
  dedicated connectors cert attaches via `aws_lb_listener_certificate`
  (`additional_certificate_arns` does not exist on `aws_lb_listener` in
  provider 6.58). Rationale: san-adding would re-request the app cert and
  re-validate `app`/`*.app`, whose `_hash.app` validation CNAME is GONE
  from DNS (an app-zone casualty) — that path can never complete. The
  app cert's SAN set is now FROZEN by design; its renewal (~mid-2027)
  needs the validation record restored via Hostinger support (tracked on
  #112).
- **SPA delivery decision recorded on #32/F6**: keep Hostinger static now
  (verified 200 + valid TLS through IP rotations), target CloudFront+S3
  on AWS at F6 (rides C7's distribution; needs a us-east-1 ACM cert),
  Cloudflare-Workers path rejected (needs full-NS move for a benefit a
  CloudFront Function delivers).

**Next per the roadmap:** D4 #16 (migration pre-deploy gate, critical
path) → D3 #15, C7 #50 infra half, D5-LiteLLM #17, D7 #19 (+ the
CloudWatch-vs-Datadog alerting decision), F2 #28; E0 #20 runnable anytime.

---

## V2.2 — 2026-08-14 · Round-2 review resolution (correction set)

The V2.1 entry below claimed a "no content change" rename — inaccurate twice
over: the rename left **live links to removed filenames**, and this round's
corrections are substantive. What changed (round-2 review of PRs #46/#47):

- **V2b grilled plan → HISTORICAL.** Stamped with a known-stale-facts delta
  list; operative truth is now the tickets file + epic #1 + the Phase-C status
  doc. (Chosen over an in-place overhaul: the citation surface for V2b as
  source-of-truth was 3 lines in 3 docs — not ~30 as first claimed — so a
  stamp is strictly cheaper than maintaining a 5th copy of operative truth.)
- **Tickets rewritten to the 2026-08-14 grilling decisions:** B4 = LiteLLM
  thin build (7th component + digest-bump ops cadence); C3 = code+IaC (client
  swap + ap-southeast-2 settings files + analytics v2 + retire dead
  `conversation_search`); **new C7 (#50)** owns public S3 delivery
  (CloudFront/OAC + `S3_PUBLIC_BASE_URL` + avatar signed-URL fallback); C5 =
  self-contained infra DoD + explicit `TEMPORAL_MTLS=off` mTLS contract;
  E3/E4/E5 rewritten as contract-level acceptance criteria; E6 = GCS→S3 port
  **+ AWS deployment** (one deliverable); D2 note (egress-proxy excluded).
- **Workflow rules fixed:** two-state dependencies (implementation merged vs
  operator acceptance — the old "deps closed" rule deadlocked on open operator
  gates); executable `ACTIVE_BASE` command set; **refs-only closing keywords**
  (GitHub ignores `closes`/`fixes`/`resolves` on PRs targeting a non-default
  base — they were a silent no-op).
- **Waves reordered:** B4 after B3 (needs its ECR repos); D2 only after D1 +
  B4 + all of C1–C6 including C5.
- **Link repairs:** `AWS-Production-Migration-Plan.md` references in
  `AWS_MIGRATION_MANUAL_STEPS.md` + the B2 runbook re-pointed to
  `2026-08-04_V1-aws-migration-plan.md`; phase-A…F label descriptions updated
  off the removed plan filename.
- **Tracker:** C7 created as #50; B4/C3/C5/E6 issue bodies updated; C5's
  Phase-D acceptance criteria written into D5 (#17) and D7 (#19); epic #1
  re-pointed off V2b.

## V2.1 — 2026-08-06 · Document rename

**No content change.** All planning artifacts renamed to a consistent
`YYYY-MM-DD_V<n>-<kebab-desc>.md` scheme so they sort chronologically and read
descriptively. All cross-references (in-repo docs + GitHub epic #1 and the 30
issue bodies) updated to the new names.

| Old name | New name |
|---|---|
| `AWS-Production-Migration-Plan.md` | `2026-08-04_V1-aws-migration-plan.md` |
| `Production-Ready-AWS-Plan.md` | `2026-08-05_V2a-aws-deployment-plan-draft.md` |
| `PRODUCTION-DEPLOYMENT-PLAN.md` | `2026-08-06_V2b-aws-deployment-plan-grilled.md` |
| `TICKETS.md` | `2026-08-06_V2-aws-tickets.md` |
| `WORKFLOW.md` | `2026-08-06_V2-github-workflow.md` |
| `CHANGELOG.md` | `CHANGELOG.md` (unchanged — it IS the version log) |

H1 titles in the two deployment-plan variants were made distinct (`V2a draft`
vs `V2b grilled`) since both previously carried the same generic title.

---

## V2 — 2026-08-06 · Grilled + Phase A landed

**The audited plan.** Built by stress-testing V1 (a full grilling pass that
verified every citation against the live code) and folding in the corrections.
Phase A (storage abstraction) was implemented in the same pass.

### Artifacts (this version)
- `2026-08-06_V2b-aws-deployment-plan-grilled.md` — the plan (supersedes V1's
  `2026-08-04_V1-aws-migration-plan.md` for facts; V1 is kept for history).
- `2026-08-06_V2-aws-tickets.md` — per-ticket detail, one subagent-assignable ticket per item.
- `2026-08-06_V2-github-workflow.md` — branch naming, issue→PR→close loop, premise-gate handling.
- `2026-08-05_V2a-aws-deployment-plan-draft.md` — earlier variant, folded into the above.

### Architectural decisions locked in (V2)
- **Cloud:** AWS ap-southeast-2. GCP kept warm during cutover, then decommissioned.
- **Storage abstraction (WS-3, Phase A):** shallow polymorphic-handle design.
  `StorageBackend` interface + `GCSStorageBackend` (renamed from `FileStorage`)
  + `S3StorageBackend`. The handle exposes the full 9-method surface so the
  ~42 `.file()` callers compile unchanged against either backend. `copyFile`
  KEEPS `destinationStorage` (1 caller does a real cross-bucket copy — verified).
- **Sandbox (WS-5):** Mountpoint-for-S3 pending the E0 premise gate (zero repo
  evidence it survives `betaPause`; only gcsfuse survival is empirically known).
- **Temporal:** self-host on ECS, with a `TEMPORAL_ADDRESS` code change because
  the address is hardcoded as `${TEMPORAL_NAMESPACE}.tmprl.cloud:7233` in two
  places (`front/lib/temporal.ts:79`, `connectors/src/lib/temporal.ts:74`).

### Grilling corrections folded in (vs. V1)
- "~22 `.file()` callers" → **~42** (V1 undercounted by ~2×).
- "`copyFile` all 12 callers same-bucket" → **WRONG**: 1 caller
  (`front/lib/utils/files.ts:16`) does a cross-bucket copy. `destinationStorage`
  is kept.
- The §A1/TICKET-A1 contradiction on `file()` → resolved in favor of the
  polymorphic handle.
- egress-proxy health endpoint is `/healthz`, not `/` (verified
  `egress-proxy/src/health.rs:38`).
- `init_db.rs:12` silently no-ops on missing env (`print!`, no newline, exit 0).
- `e2b_template.ts` path is `providers/`, not `image/`; SDK method is
  `fromAWSRegistry`, not `fromECRRegistry`.
- SPA workflow is at repo-root `.github/workflows/`; `UDAY_API_URL` is a literal
  in `wrangler-app.toml:11`.

### Phase A status (V2)
**DONE.** `tsgo --noEmit` clean across front / front-api / connectors. All 4
bypass sites free of runtime `@google-cloud/storage` imports. S3 live
round-trip deferred to operator (needs a real bucket). See the `AGENTS.md`
work-history entry "Storage abstraction — Phase A (WS-3) complete".

### Open premise gates (V2)
- **B2** — Bedrock model availability in ap-southeast-2 (can reopen the region).
- **E0** — Mountpoint survives E2B `betaPause` (can reopen the FUSE/durability design).

---

## V1 — 2026-08-04 · Initial GCP→AWS migration plan

**Artifact:** `2026-08-04_V1-aws-migration-plan.md` (kept for history; superseded
by V2 for facts).

The first cut: a full WS-0 → WS-7 breakdown of moving the platform from GCP to
AWS. Contained several citation inaccuracies and an undercount of the storage
work, which the V2 grilling corrected. Phase A was not yet designed in detail.
