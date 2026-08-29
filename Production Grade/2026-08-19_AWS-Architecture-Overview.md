# Prossima — AWS Production Architecture Overview

*Prepared 2026-08-19 · updated 2026-08-29 (D2 FULLY CLOSED — 16/16 close-out tickets) · ap-southeast-2 · infrastructure-as-code (Terraform)*

## How AWS powers the app

```
                        USERS / CLIENTS
                              │
                    ┌─────────▼──────────┐
                    │  Route53 DNS (F5)  │  ← domain: prossimatech.com (Hostinger,
                    └─────────┬──────────┘    CNAME path; ACM cert ISSUED)
                    ┌─────────▼──────────┐
                    │ CloudFront + WAF   │  ← C7/F1: public assets (avatars),
                    │ (C7/F1)            │     attack filtering
                    └─────────┬──────────┘
                    ┌─────────▼──────────┐
                    │  ALB + ACM TLS     │  ← D1: HTTPS entry, health checks
                    └─────────┬──────────┘
        ══════════════════════▼══════════════════════════════════════
          VPC (3 AZs, private subnets) — ECS Fargate cluster (D2)
        ═════════════════════════════════════════════════════════════
   ┌──────────┬──────────┬─────────┬─────────┬────────────┬────────┐
   │front-api │front-    │core-api │ oauth   │connectors  │tika    │
   │(chat API)│workers   │(Rust:   │(auth)   │(Slack/     │(text   │
   │          │(Temporal │ RAG/qdr)│         │ Notion/M$) │extract)│
   │          │ jobs)    │         │ +conn-  │            │        │
   │          │          │         │ ectors- │            │        │
   │          │          │         │ workers │            │        │
   └────┬─────┴────┬─────┴────┬────┴───┬────┴─────┬──────┴───┬────┘
        │          │          │         │          │           │
   ┌────▼──────────▼──────────▼─────────▼──────────▼───────────▼─────┐
   │ STATEFUL LAYER (all Multi-AZ / replicated)                      │
   │ • App RDS PostgreSQL (5 DBs)      • Redis cache ×2 groups       │
   │ • Temporal RDS (2 DBs)            • OpenSearch: app + visibility │
   │ • Qdrant vector DB (2× EC2)       • Temporal server (ECS)        │
   └──────────────────────────────────────────────────────────────────┘
   STORAGE: 12 × S3 (uploads, data-sources, traces…) — SSE-KMS, versioned
   OPS: GitHub Actions + Depot → 7 ECR images; KMS CMK; Secrets Manager;
        CloudTrail; CloudWatch alarms; AWS Backup (Qdrant)
```

## Inventory & cost estimate (full use)

| Category | Count | Detail | ~$/mo | Status |
|---|---|---|---|---|
| VPC / network | 1 VPC | 6 subnets (3 AZ), 3 NAT GW, IGW, 5 VPC endpoints | ~135 | ✅ live |
| Compute (Fargate) | 8 services | 7 app tasks + Temporal (1 vCPU avg; workers/tika 4GB) | ~300 | ✅ all live (D2 + close-out) |
| RDS | 2 instances (7 logical DBs) | 2 × t4g.small Multi-AZ, CMK, PITR | ~100 | ✅ live, migrated |
| ElastiCache | 2 groups (4 nodes) | redis t4g.small×2 + cache t4g.micro×2 | ~80 | ✅ live, smoked |
| OpenSearch | 2 domains (4 nodes) | app search + Temporal visibility, t3.small×2 each | ~114 | ✅ live, indices created |
| EC2 (Qdrant) | 2 × t4g.medium | 2 × 50GB EBS + daily snapshots, Raft cluster | ~66 | ✅ live, TLS+auth |
| S3 | 13 buckets | 10 app (incl. table-updates #88) + model-config + tfstate + AWS-Config | ~16 | ✅ live, DoD-verified |
| ECR | 8 repos | scan-on-push, lifecycle | ~5 | ✅ **8/8 images built** (tika #104) |
| Edge | 1 ALB (live) + CloudFront + WAF | D1/C7/F1 | ~40 | ✅ ALB live (D1); C7/F1 pending |
| Security/Ops | KMS ×1, Secrets ~6, CloudTrail, GuardDuty, CloudWatch | | ~45 | 🟡 core live; F1 pending |
| **TOTAL** | **≈ 35 distinct services** | **~25 always-on compute/data nodes** | **≈ $760/mo** | |

## Delivery status (one line per layer)

- **Storage abstraction** — done in ALL THREE runtimes (front Phase A,
  connectors D0, core #88): everything runs on S3 (`STORAGE_BACKEND=s3`)
- **Foundation + images** — done; CI builds all 8 containers on merge
  (buildx on runners since the Depot trial ended; Depot restorable via the
  BUILD_ENGINE variable)
- **Stateful layer (databases, search, cache, vectors, workflow engine)** —
  **live and acceptance-tested end-to-end** (each proof executed against the
  running system)
- **App layer (D2)** — **LIVE**: 7 app services + temporal + tika, login +
  chat + search + sync + extraction all serving; core on redis-TLS and S3
  since the close-out; Temporal on Cloud Map DNS (#111)
- **TLS certificates** — the app-family cert (app + *.app +
  api.prossimatech.com) is issued and attached as the listener default;
  a dedicated connectors.prossimatech.com cert rides the same listener
  via SNI (`aws_lb_listener_certificate`, 2026-08-29 — the Hostinger
  app-zone made the app.* hostname plan undeployable; see CHANGELOG V2.3)
- **Remaining**: the D2 close-out is FULLY closed (#108/#112/#113 all
  resolved 2026-08-26..29: WorkOS production, real NOVU key, F7 secrets
  wired, connectors webhook host live). Next: D3–D7 (probes, migration
  gate, LiteLLM, region config, alarms) → sandbox phase (E) → hardened
  cutover (F)

*Scaling levers: everything is sized at the smallest HA-credible units for
beta; documented upgrade paths exist per component (recorded in the
infrastructure repository).*
