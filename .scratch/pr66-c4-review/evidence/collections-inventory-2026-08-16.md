# Live inventory — source Qdrant (docker-compose), 2026-08-16 ~15:21 UTC

Reviewer thread: PR #66 `README.md:474` [Spec P1] — "Do not mark collection
migration N/A without inventorying the source Qdrant".

Method: the two stopped containers (`uday-qdrant_primary-1`,
`uday-qdrant_secondary-1`, image `qdrant/qdrant:v1.18.3`, volumes intact since
they were stopped 2026-08-11) were started, queried over REST on
`localhost:6333`, then stopped again (host state restored). Raw outputs below
are unabridged command results.

## Result: exactly ONE collection, ZERO points

- `GET /collections` → `{"result":{"collections":[{"name":"c_openai_text-embedding-3-large-1536"}]},"status":"ok"}`
- `GET /collections/c_openai_text-embedding-3-large-1536` →
  `status: green`, `points_count: 0`, `indexed_vectors_count: 0`,
  `segments_count: 96`; vectors `1536` / `Cosine` / `on_disk: true`;
  `shard_number: 2`, `sharding_method: custom`, `replication_factor: 2`,
  `write_consistency_factor: 1`; quantization scalar `int8` quantile 0.99
  `always_ram: true`; payload schema: parents/tags/document_id_hash/
  data_source_internal_id/timestamp (all `points: 0`); `update_queue.length: 0`.
- `POST /collections/c_openai_text-embedding-3-large-1536/points/count {"exact":true}`
  → `{"result":{"count":0},"status":"ok"}`
- `GET /collections/c_openai_text-embedding-3-large-1536/cluster` → 48 shards
  (24 shard keys × 2 replicas) ALL `points_count: 0`, ALL `state: Active`,
  `shard_transfers: []`.
- `GET /cluster` → `status: enabled`, 2 peers (qdrant_primary/qdrant_secondary
  gossip URIs), `raft_info: term 22591, commit 511, pending_operations 0,
  leader elected, role Leader, is_voter true`.
- `GET /readyz` → `all shards are ready` (plain text).

## Interpretation

The collection SHELL exists — created by the `qdrant_create_collection` bin
during the 2026-08-01 SETUP_VERIFICATION TICKET-05 run (config matches the bin's
output exactly: 1536d Cosine, custom sharding 24 keys, replication_factor 2,
scalar int8 always_ram) — and it has NEVER held vectors (0 points across all 48
shards, 0 indexed vectors, empty update queue, no orphan payload counts).

There is therefore **no vector data to migrate**: the correct migration is to
recreate the collection shells on the EC2 cluster post-apply via the same bin
(already the documented post-D2 operator step). This corrects the PR's original
"zero collections" reasoning (which inferred from clean DBs) with live
evidence: one collection, zero points.
