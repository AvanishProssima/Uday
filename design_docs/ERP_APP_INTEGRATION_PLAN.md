# ERP App ↔ Dust Integration Plan

**Status:** Draft for review
**Date:** 2026-09-04
**Author:** Platform team
**Audience:** Engineering + management

---

## 1. Executive summary

We have clients whose business data lives in **ERP App** (one product; one
company's data per client). We want Dust assistants to answer questions over
that data and take actions in it. The recommended build is a single service
we operate — the **ERP Gateway** — with two planes:

1. **Tool plane:** an MCP server that gives Dust agents live tools (lookups,
   push-down queries, and write actions against the ERP App API).
2. **Data plane:** a sync worker that copies a curated subset of ERP data
   into Dust's search index and SQL-queryable tables via the public Dust API.

Phase one connects to Dust as a **custom remote MCP server** — zero changes
to the Dust codebase, zero Dust deploys required by ERP-side churn. The
integration can later be "graduated" to a first-class integration (the same
way NetSuite is registered) with no architectural rework.

Delivery is planned in **two scale tracks** chosen by data volume:

- **Track A (each core entity < ~500k rows):** sync master data *and*
  transactional data fully into Dust tables; simple tool set. Roughly
  **5–7 engineer-weeks**.
- **Track B (millions of rows):** sync only master data + pre-computed
  aggregates; all heavy/long-tail queries are **pushed down to the ERP**
   through query tools (the pattern NetSuite's own integration uses).
  Roughly **7–9 engineer-weeks**.

Both tracks share the same gateway skeleton and the same phases 0–2 and 4;
the tracks diverge only in phase 3 (data-plane strategy). **The track
decision can be deferred until after the entity inventory in Phase 0.**

---

## 2. Background: what NetSuite is, and how Dust integrates it

**NetSuite (Oracle NetSuite)** is a widely-used cloud ERP for mid-sized
companies. An ERP is the system of record for a business's money and goods:
general ledger, accounts receivable/payable, order management, inventory and
warehousing, procurement, and some CRM/HR. When people ask an assistant
"what's our open AR?", "which SKUs are below reorder point?", or "create a
purchase order" — ERP data and ERP APIs are what answer that.

**How it is integrated in this Dust deployment:** NetSuite is *not* a
built-in connector. There is no NetSuite sync pipeline in
`connectors/src/connectors/`. Instead it is registered as a **remote MCP
server** in `front/lib/actions/mcp_internal_actions/remote_servers.ts`
(id 10017, behind feature flag `netsuite_mcp`, `authMethod: "oauth-static"`).
Concretely this means:

- A workspace connects its NetSuite account once (OAuth).
- Agents get NetSuite **tools**: `ns_getRecord`,
  `ns_getRecordTypeMetadata`, `ns_listAllReports`, `ns_runReport`,
  `ns_getSubsidiaries`, `ns_listSavedSearches`, `ns_runSavedSearch`,
  `ns_runCustomSuiteQL`, `ns_getSuiteQLMetadata`, `ns_createRecord`,
  `ns_updateRecord`.
- No ERP data is copied into Dust. Every question becomes a live tool call;
  heavy analytics run *inside* NetSuite (`runSavedSearch`, `runCustomSuiteQL`)
  and the agent receives only the small result set.

Three design lessons from that registration, which we copy:

1. **Push-down queries.** `runCustomSuiteQL` / `runSavedSearch` make the ERP
   do the heavy lifting. This is exactly how we handle millions of rows
   without copying them.
2. **High stakes on writes.** All NetSuite read tools are `never_ask`
   (run freely); `ns_createRecord` and `ns_updateRecord` are `high`
   (require human approval). Our write guardrails mirror this.
3. **Metadata tools.** `ns_getSuiteQLMetadata` lets the agent discover the
   schema before querying. A `describe_erp_schema` tool is cheap and pays
   for itself immediately.

---

## 3. Recommended architecture: the ERP Gateway

One service, owned by us, deployed in our AWS environment (same network
neighborhood as Dust). It owns the entire ERP App relationship.

```
                         ERP Gateway (our service)
                         ┌────────────────────────────────────────┐
  Dust workspace ───────►│ Tool plane (MCP server)                │
  (custom remote MCP,    │  reads:   entity lookups, metadata     │
   gateway bearer token) │  heavy:   run_erp_query / run_report   │
                         │  writes:  create_*/update_* + confirm  │
                         ├────────────────────────────────────────┤
  Dust workspace ◄───────│ Data plane (sync worker)               │
  (public Dust API)      │  master data → tables (full sync)      │
                         │  aggregates  → tables (scheduled)      │
                         │  Track B: webhooks/CDC or watermarks   │
                         ├────────────────────────────────────────┤
                         │ Cross-cutting: per-client OAuth token  │
                         │  store · idempotency · audit log       │
                         └──────────────────┬─────────────────────┘
                                            ▼ HTTPS + OAuth
                                      ERP App API
```

**Why an external gateway rather than building inside Dust:**

- ERP App specifics (credentials, allowlists, field quirks per client)
  churn client-by-client; keeping them out of Dust means Dust deploys are
  never blocked on ERP-side issues.
- Dust natively supports user-added remote MCP servers with per-connection
  bearer-token credentials and custom headers (`sharedSecret` /
  `customHeaders` in `front/lib/actions/mcp_metadata.ts`) — the integration
  point already exists, tested, with no code change.
- The same gateway can later be registered first-class (like NetSuite, or
  as an internal MCP server per the repo's `dust-mcp-server` runbook) for
  builder UI presence and native approval flows — graduation, not rewrite.

**Network topology:** tool calls are inbound HTTPS from Dust to the
gateway, then gateway → ERP App API. Both hops are plain outbound-to-public
when ERP App is a SaaS product (our case: OAuth + documented REST/GraphQL
API). If any future client's ERP is on-premise behind a firewall, the
fallback designs are (a) client reverse-proxies their ERP API, (b) a
client-hosted gateway agent with an outbound-only command queue, or
(c) a tunnel. None of these change the core design; (b) changes the
gateway's request path to async.

**Authentication model:**

- **Gateway ↔ ERP App:** the gateway runs the full OAuth dance itself —
  per-client credentials, refresh-token storage, rotation. Nothing about
  ERP OAuth touches Dust.
- **Dust ↔ Gateway:** each client workspace configures one connection
  (gateway URL + gateway-issued bearer token). The ERP identity is the
  company's integration user (Dust "platform actions" model); per-action
  attribution comes from the gateway's audit log.

---

## 4. The two scale tracks

The deciding constraint is **Dust's table limits** (verified in code):
max **500,000 rows per table** (`core/src/databases/csv.rs:23`), max 512
columns, and table queries return at most **2,048 rows** per query
(`core/src/sqlite_workers/sqlite_database.rs:48`). Dust tables are the
agent's working memory — not a data warehouse.

### Track A — "everything fits" (each core entity < ~500k rows)

Sync **all** of it into Dust tables. No push-down query machinery needed.

| Aspect | Design |
|---|---|
| Data plane | Full sync of master **and** transactional entities (orders, invoices, inventory snapshots) into tables; scheduled (e.g., nightly; master data daily or hourly) |
| Sync mechanics | `updated_at` watermark polling per entity; nightly reconciliation pass |
| Tool plane | Lookups rarely needed (data is in tables) — tools are mostly **actions** + a few freshness-sensitive lookups (stock levels, order status) |
| Freshness | Bounded by sync schedule (fine for ERP questions) |
| Complexity/effort | Lowest; phase 3 ≈ 1 week |
| Watch-outs | Leave headroom under 500k/table (sync the *working window*, e.g., last 24–36 months of transactions, not all history); pre-split big entities by year if needed |

### Track B — "millions of rows" (any core entity > 500k)

Copy only what agents join and summarize; **push everything else down**.

| Aspect | Design |
|---|---|
| Data plane | Three layers: **(1) master data** fully synced (customers, vendors, items, accounts — small, slowly changing); **(2) aggregates** synced as tables (open-AR-by-customer, inventory-by-warehouse, backlog, monthly P&L lines) — precomputed answers to the recurring questions; **(3) long-tail stays in the ERP** |
| Sync mechanics | Webhooks/CDC if the ERP offers them (debounced batch apply + nightly reconciliation); otherwise watermark polling. Aggregates computed by the ERP's reporting endpoints wherever possible (push-down again), else computed in the gateway |
| Tool plane | `run_erp_query` / `run_saved_report` (result capped ≤ 2k rows — same discipline as NetSuite's SuiteQL tool) + `describe_erp_schema` metadata tool + entity lookups by ID |
| Freshness | Master/aggregates on schedule; long-tail is live by construction (queried at ask-time) |
| Complexity/effort | Highest; phase 3 ≈ 2–3 weeks |
| Watch-outs | Query tool must be read-only, enforced server-side in the gateway; aggregate refresh cost must fit API rate budgets |

### What is identical in both tracks

Gateway skeleton, OAuth token store, MCP tool plane for actions and
lookups, write guardrails, audit log, Dust-side connection flow, the
graduation path to first-class. **Only phase 3 differs** — so we start
both tracks the same way and pick the track after the Phase 0 entity
inventory.

---

## 5. Phased delivery plan

| Phase | Deliverable | Exit criteria | Est. effort |
|---|---|---|---|
| **0. Discovery** | ERP App API review: webhooks/CDC availability, rate limits, `updated_since` filtering, pagination style; entity inventory with row counts; top 5–10 real user questions per client; sandbox instance + OAuth app credentials | Adapter spec written; **Track A/B decision made** | 0.5–1 wk |
| **1. Tool plane, read-only** | Gateway service skeleton (MCP server + per-client token store); read/lookup tools; one workspace connected as custom remote MCP server | Agent answers live lookup questions from the sandbox ERP | 1–2 wk |
| **2. Data plane, master data** | Sync worker; master-data entities → Dust tables via public API; reconciliation pass | Agents join/search master data in conversations | 1 wk |
| **3. Track fork** | Track A: full transactional sync **or** Track B: aggregates + push-down query tools + webhook/CDC wiring | Track exit criteria met (A: transactional questions answered from tables; B: aggregate + long-tail questions answered) | A: 1 wk / B: 2–3 wk |
| **4. Write actions** | Write tools with confirmation flow, idempotency keys, append-only audit log; high-stakes taxonomy (`create_draft_*` low → `post_journal_entry` high) | Agent creates a real record in sandbox via human-confirmed flow; retry-safety proven | 1–2 wk |
| **5. Hardening & onboarding** | Monitoring/alerting on sync + tool health; docs; first real client onboarding | First client live; runbook for onboarding client #2 | 1 wk |

**Total rough estimate:** Track A ≈ **5–7 engineer-weeks**, Track B ≈
**7–9 engineer-weeks** (single engineer; estimates are planning-grade, not
commitments — Phase 0 tightens them).

---

## 6. Write-action guardrails (read+write requirement)

Phase one (custom remote MCP) means Dust cannot enforce write safety for
us — **the gateway enforces**:

1. **Fine-grained tool taxonomy.** Split writes by risk: `create_draft_order`
   (low) vs `post_journal_entry` (high). Never a generic `update_record`.
2. **Human confirmation loop for high-stakes writes.** The agent proposes a
   structured change and shows it to the user; execution requires explicit
   confirmation (Dust's conversation UI supports asking the user natively).
3. **Idempotency keys on every write.** An agent retry after a timeout can
   never double-post an order.
4. **Append-only audit log.** Workspace/user, tool, payload, ERP record
   returned — the answer to "who created this order?".

When the integration graduates first-class, Dust's native stakes system
(`never_ask` / `low` / `medium` / `high`) takes over approval UX — exactly
as NetSuite marks `ns_createRecord`/`ns_updateRecord` as `high` — and the
gateway loop stays as defense-in-depth.

---

## 7. Operations & failure modes

- **Sync failures:** sync worker is crash-safe (watermarks only advance
  after successful upsert); nightly reconciliation self-heals drift;
  alerts on sync-age thresholds.
- **ERP API downtime:** tool calls fail loudly with actionable agent-facing
  errors; synced data keeps serving (explicitly stamped with sync time).
- **Token expiry:** gateway refreshes ERP OAuth tokens proactively; alarms
  on repeated refresh failure.
- **Rate limits:** gateway owns budgeting (backoff, batching of webhook
  events); Dust never sees ERP rate errors, only clean tool results.
- **Client offboarding:** revoke gateway token; delete synced tables.

---

## 8. Risks & mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| ERP App API lacks webhooks / `updated_since` filters | Sync cost grows; freshness drops | Track B watermark alternatives (versioned endpoints, polling windows); worst case = scheduled full-refresh of aggregates within rate budget |
| Row counts underestimated (> 500k discovered late) | Track A data plane breaks | Track decision is cheap to revisit: aggregates + push-down can be added without discarding Track A work (same gateway) |
| Agent misuses write tools | Wrong data in client ERP | Confirmation loop + stakes taxonomy + idempotency + audit (§6); sandbox burn-in before first client |
| ERP App API changes / breaks | Tool failures | Zod-validate every upstream response (drift caught early); gateway-only blast radius — fix + deploy gateway, Dust untouched |
| Multiple clients, credential sprawl | Security exposure | Single token store pattern from day one; secrets never in Dust, argv, or logs (repo house rules) |

---

## 9. Prerequisites (needed before Phase 1)

1. ERP App API documentation (auth, endpoints, rate limits, pagination).
2. Sandbox ERP instance + OAuth app credentials for development.
3. Entity list with rough row counts (drives the Track A/B decision).
4. The top 5–10 real questions per client (defines aggregate tables +
   first tool set).
5. Confirmation that ERP App is SaaS-reachable (network topology §3).

---

## Appendix A — Dust integration surfaces (verified in this codebase)

| Surface | What it is | Where |
|---|---|---|
| Built-in connectors | Deep sync integrations (Salesforce, Notion, Zendesk…) with Temporal workflows, webhooks, retrieval | `connectors/src/connectors/<provider>/` |
| Internal MCP servers | Tool integrations hosted inside Dust `front` (HubSpot, Jira, Snowflake…) | `front/lib/api/actions/servers/<provider>/` + the `dust-mcp-server` runbook skill |
| Remote MCP servers | First-class registered external MCP servers — **NetSuite lives here** | `front/lib/actions/mcp_internal_actions/remote_servers.ts` |
| Custom remote MCP | User-added MCP server (URL + bearer token + custom headers) — **our phase-one connection path** | `front/lib/actions/mcp_metadata.ts` |
| API data sources | Push documents/tables into a workspace data source via public API — **our data plane** | Dust public API |

## Appendix B — verified Dust limits relevant to this plan

| Limit | Value | Source |
|---|---|---|
| Max rows per table | 500,000 | `core/src/databases/csv.rs:23` |
| Max columns per table | 512 | `core/src/databases/csv.rs:21` |
| Max rows returned per table query | 2,048 | `core/src/sqlite_workers/sqlite_database.rs:48` |
