# 03 — Timeouts block removed; comment matches provider reality

**What to build:** No self-contradicting timeout override: the pinned AWS provider v6.58.0
defaults for aws_opensearch_domain are create 90m / update 180m / delete 90m — the current block
leaves create unchanged and HALVES update to 90m while the adjacent comment claims the values
were "raised well past the provider default". A legitimate FGAC + Multi-AZ blue/green update can
therefore time out prematurely. Remove the block (defaults are already correctly sized) and
correct the comment; or retain an explicit 180m update with an accurate comment.

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] No `timeouts` override that lowers any provider default remains
- [ ] The comment above the resource states the actual provider defaults and why no override is
      needed (create ~15–45 min typical; blue/green updates can run long — the 180m default
      covers them)
