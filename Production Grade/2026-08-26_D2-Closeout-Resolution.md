# D2 Close-Out — Resolution of the 2026-08-22 Audit

*2026-08-26 · companion to `2026-08-22_Post-Deployment-Full-Review.md` (the audit) · spec: issue #100 · PRs #114–#122*

> **ADDENDUM 2026-08-29 — FULLY CLOSED, including the operator tail.**
> #108 (secrets election + F7 wiring), #113 (final sweep), #14 and #100 all
> closed 2026-08-26; #112 closed 2026-08-29 with the connectors webhook
> hostname live as **`connectors.prossimatech.com`** (NOT connectors.app… —
> Hostinger serves `app.*` from an uneditable website-zone; parent-zone names
> are the only servable shape; dedicated ACM cert attached via SNI; full
> evidence on the issue). L1 (apex TLS) was fixed by the operator —
> `app.prossimatech.com` serves the SPA with valid TLS. NOVU carries a real,
> API-validated key. WorkOS is production (issuer 200, zero staging). The
> one carried caveat: the app cert's `_hash.app` validation CNAME is gone
> from DNS and must be restored (Hostinger-support path) before ACM's
> renewal window (~mid-2027) — tracked on #112.

The audit's diagnosis — *"complete in infrastructure, incomplete in wiring"* —
is resolved. Every Wave-0/1/2/3 item it scheduled is implemented, reviewed,
deployed, and live-evidenced; the tracker (issues #88–#113) carries the
per-ticket proof. What remains open is operator-gated by design.

## The four "do these today" incidents (§3.1)

| # | Finding | Resolution |
|---|---|---|
| L1 | Apex SPA host TLS-broken | **OPEN — operator (Hostinger DNS)**; folded into #112. `www.app` serves correctly meanwhile. |
| L2 | front-workers OOM loop | **CLOSED (#101)**: 4096 MB + heap cap + dead telemetry off; zero stopped tasks since the roll. |
| L3 | Datadog key plaintext in the running task def | **CONVERGED (#84)**: the temporal FireLens stack is fully managed with the key in Secrets Manager (`$${DD_API_KEY}` fluent-bit substitution); **key rotation remains operator-owed** (leaked in :3–:6 documents + chat). |
| L4 | Mistral Large → undeployed LiteLLM | **CLOSED (#102)**: all 11 LiteLLM endpoints de-registered until D5, with sort-regression locks + a registry tripwire. |

## First-use breakages (§3.2)

| # | Resolution |
|---|---|
| F1 | **CLOSED (#104)** — tika service live at `tika.prossima.internal:9998` (in-VNC probe: HTTP 200), `TEXT_EXTRACTION_URL` wired on all consumers. |
| F2 | **CLOSED (#89)** — core redis TLS (`tokio-rustls-comp`; rslock inherits → oauth token refresh works); upsert worker main-loop is the live proof. |
| F3 | **CLOSED (#90)** — connectors-workers service RUNNING with pollers registered. |
| F4 | **CLOSED (#88)** — core's Rust `file_storage` (GCS \| S3 behind `STORAGE_BACKEND`); S3 suite 3/3 against the prod bucket; `table-updates` bucket created. |
| F5 | **CLOSED (#105)** — egress getter throw → typed `Err` at the seam; `DISABLE_SANDBOX_TOOLS=true` until E6 keeps the tools visibly off. |
| F6 | **CLOSED (#106)** — discovery advertises the API origin; live `200 application/json`. |
| F7 | **Partly operator (#108)** — the batch-populate mechanism exists (5th family wired); the keep/off election per key is the operator's. |
| F8 | Same as F7. |
| F9 | **CLOSED (#111)** — `temporal.prossima.internal:7233` via Cloud Map; zero connect-deadline errors post-roll; the IP-refresh runbook is deleted. |

## Security findings (§3.3)

S1 = L3 (converged; rotation owed) · S2/S4/S5/S6/S7/S8 remain scheduled
audit items (not D2-wiring; S4's ES CA is the closest to actionable).

## Operability (§3.4)

O1 partially (images still `:latest`; F2 owns pinning) · **O2 CLOSED**
(the tf.sh apply guard — which then enforced every apply of the close-out;
park-list now EMPTY) · **O3 CLOSED (#107)** (`commitHash` reports the real
SHA) · O4 partly (firelens group managed + 30d retention via #84; `diag*`
families still cleanup candidates) · O5 partly (SPA topology split-brain
folds into #112/L1) · **O6 CLOSED (#110)** (supervision + honest exits;
env-check in workers = O7 CLOSED (#109)) · O8 remains (core ES
verification) · O9 mostly resolved (backoff retry on the upsert worker;
region/egress items owned by D6/E6).

## What the close-out also delivered beyond the audit

- **PR #84 converged** the temporal FireLens/Datadog stack into Terraform
  (managed group, secret-backed key, service convergence — the standing
  drift since 2026-08-20 is gone; first clean unrestricted plan since then).
- **CI hardened**: the core-test disk class solved at the root (4-round
  ledger on #88); build-aws gained a buildx fallback when the Depot trial
  ended (8/8 green through it; `BUILD_ENGINE` variable flips back).
- **Ops machinery**: boot env-validation on every entry point, worker
  supervision, the two-axis review flow (Standards + Spec) on every ticket.
