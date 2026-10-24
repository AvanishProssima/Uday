# Production-Grade AI Platform on AWS — Project Summary

**Dust @ Prossima Technologies · July – September 2026 · ap-southeast-2**

---

## 1. The one-paragraph version

As Prossima Technologies' engineering intern, I took [Dust](https://dust.tt) — an open-source enterprise AI agent platform (custom AI assistants grounded in a company's real knowledge and tools) — and built its **entire production foundation on AWS, from zero to live traffic**. Over 2+ months I shipped **338 commits and 75 merged pull requests** that stand up **~35 AWS services behind one Terraform codebase**: a multi-AZ Postgres, replicated Redis, OpenSearch, a self-hosted Temporal workflow engine, a 2-node Qdrant vector cluster, 13 SSE-KMS S3 buckets, 9 ECS Fargate services, an ALB + CloudFront edge, a GitHub Actions → ECR → ECS delivery pipeline, and a full observability + paging stack — every layer acceptance-tested against the running system, every deploy gated, every incident root-caused and turned into an alarm. The platform is live today: login, chat, search, sync, and extraction all serving real users, with an end-to-end LLM chat run (deepseek via LiteLLM → AWS Bedrock) proven in production.

This document is the map of that work: what the product is, what the architecture looks like, what I built phase by phase, and the engineering stories behind it.

---

## 2. What the product is

**Dust** is a platform for building and operating AI agents that work with a company's actual knowledge and tools. Concretely, the deployment includes:

- **A chat assistant UI** (streaming conversations, workspace-scoped, SSO login via WorkOS)
- **Custom agents** that non-technical teams build and own
- **Company-knowledge grounding**: connectors sync content from Slack, Notion, GitHub, Google Drive, and Microsoft 365 into a search + vector-store layer (RAG)
- **Tools, actions, and MCP**: agents can call external systems through the Model Context Protocol
- **Durable background work**: every sync, extraction, title-generation, and analytics job runs as a Temporal workflow

Prossima Technologies runs this platform as its own product. My job was to make it *production-grade on AWS* — the open-source codebase was built for a GCP dev setup, and nothing about its production story existed when I started: no databases, no deployment, no CI for AWS, no DNS, no TLS, no alarms, no runbooks.

---

## 3. My role

- **Owner of the entire production-engineering surface**: infrastructure-as-code, CI/CD, deployment tooling, data-plane migration (GCP → AWS), observability, and incident response.
- **Every non-merge commit in the repository is mine** (338 commits, 26 active days, peak 43 in a single day). 75 pull requests merged, numbered into the 160s; each one independently reviewed (frequently `CHANGES_REQUESTED` on the first round) and every finding closed with evidence before merge.
- **Process**: human-owned plans and decisions → AI-assisted implementation → independent two-axis review (code standards + spec conformance) → live acceptance evidence. Planning artifacts live in `Production Grade/`: a grilled V2 deployment plan, 2 ADRs, an architecture overview, and per-phase runbooks.
- Working model: **staged rollouts with saved Terraform plans**, red-verified tests before fixes, secrets never in argv/logs/TF state, and honest "what this does NOT cover" notes in every runbook.

---

## 4. The architecture I built

```
                         USERS / CLIENTS
                               │
                   ┌───────────▼────────────┐
                   │  DNS (Hostinger CNAME  │  prossimatech.com — app, api,
                   │  + ACM-validated certs)│  connectors.prossimatech.com
                   └───────────┬────────────┘
                   ┌───────────▼────────────┐
                   │ CloudFront + OAC       │  public assets (avatars),
                   │ (private S3 origin)    │  SigV4-signed origin fetch
                   └───────────┬────────────┘
                   ┌───────────▼────────────┐
                   │  ALB + ACM TLS (SNI)   │  HTTPS entry, /ready targets,
                   │  host-based routing    │  multi-cert listener
                   └───────────┬────────────┘
      ═══════════ VPC · 3 AZs · private subnets · ECS Fargate ══════════
      │          │          │          │          │          │        │
   front-api  front-     core-api   oauth     connectors  connectors tika
   (Next.js   workers    (Rust:     (Rust:    (Node:      -workers   (text
   chat API)  (Temporal  agents/    auth/     Slack/      (sync      extrac-
              jobs)      RAG/qdrant) OAuth)   Notion/M$/  workflows) tion)
                                             GitHub)
      │          │          │          │       │                │      │
      └──────────┴─────┬────┴──────────┴───────┴────────────────┴──────┘
                       │        LiteLLM proxy (ECS) → AWS Bedrock
                       │        (deepseek / mistral live; Claude mapped,
                       │         awaiting AWS-Marketplace entitlement)
      ═════════════════▼════ STATEFUL LAYER (all Multi-AZ) ══════════════
      │ RDS PostgreSQL ×2 (7 DBs, CMK, force_ssl)                       │
      │ ElastiCache Redis ×2 groups (TLS + AUTH, CMK)                   │
      │ OpenSearch ×2 domains (user search + Temporal visibility)       │
      │ Qdrant vector DB — 2× EC2, Raft, mTLS, XFS, daily snapshots     │
      │ Temporal server (self-hosted, ECS, Cloud Map service discovery) │
      │ S3 ×13 buckets (SSE-KMS, versioned, public-prefix-only policy)  │
      ══════════════════════════════════════════════════════════════════
      OPS: GitHub Actions (OIDC → ECR, 9 images) · deploy_gate.sh migration
      gate · Secrets Manager + rotation Lambda · CloudWatch (16 metric
      alarms + Temporal canary → SNS email paging) · EventBridge · Datadog
      via FireLens · CloudTrail · KMS
```

**Footprint:** ~35 distinct AWS services, ~25 always-on compute/data nodes, ≈ $760/month — deliberately sized at the smallest high-availability-credible units for beta, with documented per-component upgrade paths.

**Three runtimes, one storage abstraction:** the codebase spans TypeScript (front/connectors), Rust (core/oauth/egress-proxy), and Python-side tooling. I ported the storage layer to S3 in **all three** (`STORAGE_BACKEND=s3` behind a typed facade), so the platform is fully AWS-native with no GCP credentials anywhere in production.

---

## 5. The build, phase by phase

### Foundations (late July – mid August)

- **Planning**: wrote the V1 → V2 AWS migration plan, grilled it into a ticketed, reviewable deployment plan (`Production Grade/2026-08-0*_V2*`), with ADR-001 (infra-as-code lives in the monorepo) and ADR-002 (region = ap-southeast-2).
- **CI for AWS**: GitHub Actions with OIDC federation (no long-lived keys) builds **9 container images** (front, front-api, front-workers, core, oauth, connectors, egress-proxy, tika, litellm) to ECR on every merge — sha-tagged, digest-pinned, with scan-on-push.
- **CI overhaul for the whole monorepo**: measured ~42.8k billed minutes/month across 200 runs, then cut it roughly in half — concurrency + cancel-in-progress, changed-files-only Biome, PR-scoped heavy matrices with a `ci:full` label backstop, merged-tree full suites on `main`, retuned shards to <10 min wall-clock, `timeout-minutes` circuit breakers, and a cache-verified static-binary action replacing the apt install that had hung jobs for 36+ minutes on a black-holed mirror.
- **Cost & correctness fixes along the way**: ECR `latest` tag idempotency (tolerating `ImageAlreadyExistsException`), Docker `ARG`-across-`FROM` bug producing empty build shas, GHA billing-spending-limit failure signatures.

### Phase C — the stateful substrate (Aug 14–18)

Each layer applied live, acceptance-tested against the running system, and documented with operator runbooks:

| Layer | What I built |
|---|---|
| **C1 · RDS** | Production PostgreSQL: db.t4g.small **Multi-AZ**, PG 16, CMK-encrypted, `force_ssl`, deletion protection. 4 databases (front/connectors/api/oauth) + a dedicated app role, fresh-ledger migrations converged to **130/63/16/2 tables** — byte-identical to the legacy instance. Initialized through an SSM bastion + port-forward with the whole procedure (ports, sslmode semantics across two drivers, credential rotation) written into the README. |
| **C2 · ElastiCache** | Two Multi-AZ Redis groups (auth + cache), TLS-required, AUTH token, CMK at rest. Live PING/SET/GET/DEL smoke over TLS through tunnels. Caught and documented the flat-socket-options gotcha in redis 4.7.x. |
| **C3 · OpenSearch** | Two domains (app search + Temporal visibility store), 2 AZ each; VPC-attached SGs; SigV4-only access policy. Ported the app client from `@elastic/elasticsearch` to `opensearch-js` v2 and fixed every test that mocked the old response envelope. Honest availability truth documented: 2-nodes/2-AZ/no-dedicated-masters loses quorum on AZ loss — accepted outage behavior, recorded on the sizing ticket. |
| **C4 · Qdrant** | 2-node EC2 Raft cluster: **mTLS everywhere** (internal CA + per-node leaf certs with both server *and* client EKUs — peer channels are mutual TLS), exact-volume bootstrap that matches EBS volumes by NVMe serial and fails closed, systemd mount gating, per-node resources + `moved` blocks for safe staged replacement, API termination guards, smoke harness + a read-only gRPC bin. Both nodes later **rotated live one-at-a-time** (AMI update) with the raft reforming cleanly. |
| **C5 · Temporal** | Self-hosted workflow engine on ECS: dedicated RDS, OpenSearch visibility, bootstrap split (the access policy rejects non-SigV4 auth, which the upstream auto-setup chokes on), search-attribute assertions, Cloud Map private-DNS discovery (`temporal.prossima.internal`) replacing brittle IP pins. Later converged the out-of-band FireLens/Datadog logging stack into Terraform with the Datadog key in Secrets Manager. |
| **C6 · S3** | 13 buckets, SSE-KMS, versioning, lifecycle bounds, TLS-deny policies, public-access-block all-on, per-bucket keys, least-privilege task-role policies (including the read-only egress split). Every bucket DoD-verified with a live write/read/cleanup. |
| **C7 · Public delivery** | CloudFront + Origin Access Control for public avatar serving: private originals never exposed (public-prefix-only bucket policy, CMK decrypt scoped to the CloudFront service principal), the public base URL plumbed through a single source of truth into certs, aliases, and app env. |

### Phase D — the application plane (Aug 19 – Sep 2)

- **D0 · Storage port (GCS → S3)**: a typed S3 boundary (`send(command: unknown)` — the bivariance-correct seam, no casts), a shared upload-lifecycle wrapper (final → await, destroy → abort, uncaught-error sink), lazy GCS imports with a test-proven "zero GCP modules load on S3" guarantee, and the relocation gate at the service boundary. Ported every call site: webhook conflict-retry, Notion round-trips, Microsoft delta storage (streaming), GitHub index/validate — driven by real-semantics in-memory S3 tests.
- **D1 · Edge**: ALB with ACM TLS, health-check target groups, HTTP→HTTPS redirect; Route53 zone + Hostinger CNAME cutover; a wildcard app cert plus a **separate SNI cert** for the connectors webhook host (avoiding a re-validation of the app cert whose DNS validation row the domain's zone layout could not serve). Verified end-to-end across all ALB IPs: SNI-correct certs, 503-before-app → 200-after.
- **D2 · Services**: all **9 ECS Fargate services** as code — task definitions with least-privilege task roles, Secrets Manager shells populated by a fail-closed script (0600 source files, never argv/logs), Cloud Map service discovery for prod-fatal endpoints, security groups documenting every documented tightening, ALB drain contract wired into SIGTERM handling, container health checks, and a **bidirectional contract test** proving the TF secrets blocks and the populate script can never drift. Close-out hardened the rest: the OOM-crash-loop killed with right-sized memory + heap caps, WorkOS production auth + real NOVU notifications live, public webhook ingress restricted to `/webhooks/*` with a triple-gated route, env-check boot gate on every entry point.
- **D3 · Readiness probes**: substantive `/ready` endpoints that actually check dependencies — `SELECT 1` under a timeout in Rust, Sequelize authenticate in Node, GCS token acquisition in the egress proxy — deliberately *outside* the API-key layer, with ALB target groups pointed at them and per-meaning health semantics (shallow process probe for the API, app-DB probe for the workers).
- **D4 · Deploy gate**: `scripts/deploy_gate.sh` — a pre-deploy migration gate that runs DB migrations as one-shot ECS tasks **before** any service rolls, pins each family's exact task-definition ARN, waits for steady state, and never calls `update-service` if a migration fails (proven by a 21-case stubbed harness whose headline case is exactly that). Plus `init_db` loud-fail on missing DSNs and a sanitized psql runner (DSN never in argv; connection via libpq child env; passwords redacted from failures).
- **D5 · LLM access**: a LiteLLM proxy sidecar on ECS fronting AWS Bedrock. Got the first **real end-to-end chat run live in production** (workflow cascade: message → analytics → mentions → title, all through the proxy). Along the way: Bedrock use-case forms, per-model agreements, an **undocumented entitlement API** I signed by hand (SigV4, `x-amz-json-1.1`) because the CLI lacked the operation, cross-region inference profiles (`au.` → ap-southeast-4) with both region's model ARNs mapped, and the five-segment-ARN policy shape that the Converse path-form requires. Claude legs are fully mapped and admin-verified, pending only the AWS-Marketplace payment-instrument binding. Also rebuilt the secret-rotation Lambda that had been **failing invisibly** (see §6).
- **D6 · Region config**: centralized region handling so every URL/ARN consumer derives from one configuration source.
- **D7 · Alarms & paging**: the outage→alarm mapping (§6) turned into **16 CloudWatch metric alarms** with measured-baseline thresholds, an EventBridge rule that pages on worker essential-exit, a **temporal canary Lambda** (every 5 min, a real DescribeNamespace round trip through VPC → Cloud Map → gRPC-gateway), and a confirmed SNS email topic — trip-tested end-to-end by forcing an alarm and watching the page arrive. The README documents every alarm's recovery pairing *and* its honest limits.
- **Ongoing product fixes**: SPA delivery on the static host (shipping the `.htaccess` inside the build artifact, mounting the oauth/share/email sub-app routes on the main router) — the customer-facing edge kept working while the platform underneath it was rebuilt.

---

## 6. Signature engineering stories (interview-ready)

### The invisible outage — and the alarms it bought

Two months in, user chats began hanging forever — infinite spinners, no errors anywhere. Root cause chain, fully live-verified: the RDS-managed Temporal password rotated on schedule; the **rotation Lambda had been failing every single invocation** with a `ParamValidationError` (boto3's ECS client does not translate snake_case flags) and left **zero trace** because its role lacked `logs:CreateLogGroup`; the running Temporal task survived ~6 days on pooled connections; when the pool recycled, every Temporal operation failed, the workers OOM-crash-looped every ~4 minutes (the OOM was a symptom — retry storms across 7 task queues ate 4GB), and runs never started. I fixed the Lambda (plus its observability gap), verified the fix through the mechanism itself (a live rotation triggering a real redeploy), diagnosed the whole chain from logs and metrics, and then built D7 so that **every leg of that outage now pages a human**: rotation errors, DB-dead-while-ACTIVE (the canary — no liveness surface could see this class before), OOM loops, missing tasks, and 5xx bursts with thresholds set from measured 7-day baselines. Both the trip test and the canary smoke passed live.

### The 6-day DNS mystery

The `app.prossimatech.com` hostname saved fine in the DNS panel but never answered — a zone-cut proof showed the name had **its own SOA** on a Hostinger "website zone" that silently masks every `app.*` record the panel writes. Two separate record attempts had failed for this reason; the discovery retroactively explained months of "the CNAME never took effect" folklore, and reshaped the whole cert design (parent-zone names only + an SNI cert for the one subdomain that had to live elsewhere).

### The Rust TLS panic that struck three times

rustls 0.23 panics at first TLS use when two crypto providers are compiled in (ours + a transitive one). It surfaced three separate times — core boot, `init_db` in the migration gate, and the oauth service — each fixed with an explicit, idempotent `install_default_tls_provider()` call. The third strike (oauth crash-looping exit 101 in production, caught by the new health checks doing their job) is why I now treat "every bin that TLSes must install its provider" as a written invariant, not tribal memory.

### Breaking Bedrock open

Claude-on-Bedrock in our region is served only through system-defined cross-region inference profiles, which authorize against the *destination* region's model ARN, and LiteLLM's Converse call puts the model **in the URL path**, which authorizes against a five-segment ARN shape that a canonical six-colon policy silently 403s — with the denials never reaching CloudTrail. Getting deepseek + Claude legs live required hand-signing an undocumented entitlement endpoint, mapping both regions' ARN shapes, and proving each hop with a live invoke. One lesson repeated everywhere: *test against the real mechanism, never against what the docs or dashboards claim.*

### Making CI both faster and honest

The 36-minute apt hang forensics (mirror black-hole, apt's Ign-retry loop, GHA's 360-minute default silently billing it) turned into: static musl binaries from a SHA-verified action cache, circuit-breaker timeouts on every job, shards retuned for wall-clock, and a measured billing model presented to the operator before choosing the gate design. Then a *different* latent failure class (a module-scope config read breaking every partial mock in its import graph, misattributed by junit to a `node_modules` path) taught me to trust a local red→green repro over any reporter.

---

## 7. By the numbers

| Metric | Value |
|---|---|
| Internship span | 2+ months (July – September 2026) |
| Commits | **338** (every non-merge commit in the repo) |
| Pull requests | **75 merged** (repo numbered into the 160s); all findings from review closed with evidence |
| AWS services stood up | ~35 distinct; ~25 always-on nodes |
| ECS Fargate services | 9 (front-api, front-workers, core, oauth, connectors, connectors-workers, tika, litellm, temporal) |
| Databases | RDS Postgres ×2 (7 logical DBs, 211 tables migrated), ElastiCache ×2 groups, OpenSearch ×2 domains, Qdrant ×2-node Raft, S3 ×13 buckets |
| Container images | 9 built to ECR on every merge (OIDC, no static keys) |
| Observability | 16 metric alarms + event rule + 5-minute canary → SNS paging; Datadog via FireLens; CloudTrail |
| CI | ~42.8k min/month measured → ~50% cut; full monorepo suites on every merge |
| Infra code | ~30 Terraform files, ~2,200-line runbook, deploy-gate + secret-contract + smoke test suites |
| Estimated infra cost | ≈ $760/month, documented line-by-line with upgrade triggers |

---

## 8. What this demonstrates

| Competency | Evidence |
|---|---|
| **Infrastructure-as-code** | Every resource in Terraform; zero snowflake servers; drift hunted down and converged (including out-of-band drift others created); saved-plan discipline on every apply |
| **Production operations** | Staged rollouts with gates, health-check semantics designed per service meaning, break-glass paths documented *before* they're needed, honest limits in runbooks |
| **Debugging & incident response** | Multi-layer root-cause chains (DNS zone-cut, TLS provider conflicts, password-rotation outage, SDK arg-parser quirks) — each turned into a fix *and* a guard |
| **Security** | OIDC-only CI, CMK encryption everywhere, least-privilege policies (including the five-segment-ARN class), secrets never in argv/logs/state, fail-closed file-permission checks, PAB all-on, public-prefix-only delivery policies |
| **Testing culture** | Red-verified regression tests before fixes; contract tests that make drift impossible, not just unlikely; DB-free vitest configs; 21-case harnesses for shell tooling; mutation-verified unit tests |
| **Cross-runtime fluency** | Rust (axum services, rustls, gRPC probes), TypeScript/Node (Next.js, Sequelize, Temporal workers, AWS SDK v3), Python (rotation Lambda, SigV4 signing), Bash (deploy gate + harnesses), Terraform/HCL |
| **Cost awareness** | Measured before optimizing (42.8k min/month CI; $760/mo infra with per-line justification); every optimization backed by numbers, not vibes |
| **Communication** | ADRs, runbooks, per-phase acceptance evidence, per-review-thread replies, "what this does not cover" sections — written so the next engineer needs zero tribal knowledge |

---

## 9. Where to look in the repo

- `infra/aws/` — the entire platform as code; `README.md` is the ~2,200-line operator runbook (phases C1–C7, D1–D7, teardown paths, rotation & recovery)
- `infra/aws/scripts/deploy_gate.sh` + `test_deploy_gate.sh` — the migration gate and its 21-case harness
- `infra/aws/scripts/check_d2_secret_contract.sh` — the bidirectional TF ↔ populate-script contract test
- `Production Grade/` — the planning trail: migration plans (V1→V2, grilled), ADRs, architecture overview, post-deployment full review, runbooks
- `AGENTS.md` — the full chronological work log with live evidence per phase
- `front/`, `core/`, `connectors/`, `front-api/`, `front-spa/` — the application work: storage facade ports, readiness probes, LLM wiring, TLS invariants, SPA routing

---

## 10. Current state (September 2026)

The platform is **live and converged**: zero-drift Terraform plans, all services healthy on substantive readiness probes, real chat running end-to-end through the LLM proxy, alarms trip-tested, and the public SPA + webhooks + auth all serving from production hostnames. Remaining operator-side items are documented with resumption steps (Claude's AWS-Marketplace binding, one DNS record inside Hostinger's website zone ahead of a 2027 cert renewal) — each with an owner, a reason, and an exact runbook, which is itself the standard I hold the work to.

---

*Prepared from the repository's git history, infrastructure runbooks, and phase acceptance records, September 2026.*
