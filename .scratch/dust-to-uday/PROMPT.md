# Uday → Uday rename — handoff
Read `RENAME_INVENTORY.md` in this directory FIRST. It is the complete survey of main @ cbcac2b:
- PART 1: 138 agent-visible locations (system prompts, skills, MCP instructions, tool descriptions, relayed errors)
- PART 2: user-visible branding (sparkle logos, titles, onboarding, emails, [Uday] subjects, ashish@prossimatech.com, extension/CLI, assets)
- PART 3: identifier risk map (what must NOT be blind-sedexed: UDAY_* envs, @uday-tt packages, ECR uday/* namespace, headers)
- PART 4: 12 persisted-data landmines (DB slugs, connectorProvider, Temporal IDs, cookies, __uday_id)
- PART 5: recommended phasing + open decisions D1-D7 for the operator.
Recommended first move: Phase 1 branding sweep on a branch off main, worktree /home/uday/uday-d2.
