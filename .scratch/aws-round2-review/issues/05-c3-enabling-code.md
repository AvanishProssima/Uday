# 05 — C3 enabling code: ap-southeast-2 index settings + retire dead entry

**What to build:** The documented C3 operator step actually runs against AWS: the three
live index families carry `ap-southeast-2` settings files (byte-copies of the prod
variants, which are identical across existing prod regions), and the dead
`conversation_search` entry is retired from the index registry (its app read/write paths
were already removed; a deletion script exists). Lands on its own branch off the active
base → its own PR referencing the C3 issue, so the doc PRs can point at it as the
enabling prerequisite (same contingency pattern as the multi-bucket test PR).

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] ap-southeast-2 settings present for user_search v1, agent_message_analytics v2, agent_document_outputs v1
- [ ] Dead conversation_search registry entry retired; typecheck clean; deletion script unaffected
- [ ] PR opened off the active base, refs the C3 issue
