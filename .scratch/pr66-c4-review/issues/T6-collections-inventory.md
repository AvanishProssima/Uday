# T6 — Live collections inventory + disposition (F6, Spec P1)

Blocked by: none (user gate on disposition).

## Problem
PR claims "zero collections to migrate" inferred from clean Postgres DBs. The
Qdrant store is independent of Postgres; SETUP_VERIFICATION.md:145-146 recorded
collection `c_openai_text-embedding-3-large-1536` on 2026-08-01. Reviewer demands
a live inventory of the authoritative source (docker-compose pair) + migration or
explicit owner-approved disposition. #10 stays open until evidence exists.

## Steps
1. `docker start uday-qdrant_primary-1 uday-qdrant_secondary-1` (volumes intact;
   they were running until 2026-08-11).
2. Capture: `GET /collections`, per-collection `GET /collections/{c}` (config)
   + `POST /collections/{c}/points/count {"exact":true}`, `GET /cluster`, `/readyz`.
3. Save raw outputs to `.scratch/pr66-c4-review/evidence/collections-inventory-<date>.md`.
4. Stop both containers again (restore prior host state).
5. PRESENT inventory to user → execute branch:
   - MIGRATE: README snapshot/restore runbook (post-apply), #10 open until counts match.
   - START-CLEAN: C1-precedent owner decision recorded in #10 + README.
6. Rewrite README "Collections — verified verdict" citing LIVE evidence.

## DoD
- Evidence file with timestamped raw outputs committed to scratch.
- README verdict cites the live inventory, not DB inference.
- Issue #10 comment with evidence + disposition + open-until condition.
