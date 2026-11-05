# 03 — Agent-visible tool descriptions, MCP prose, relayed errors

**What to build:** Everything agents see outside the core system prompts says "Uday". MCP server instructions and tool descriptions (search, files, conversations), the cross-platform "Sent via <agent> on Uday" footers (Slack, Slack personal, Teams, Google Drive, Microsoft Teams), tool-parameter descriptions that mention the product, poke/run-app/file-target labels, and the error/status strings agents relay to users (interruption, MCP auth, credits/caps, dashboard references, email-agent suffixes). The MCP server's wire name and any wire identifiers stay exactly as-is — this ticket changes prose only.

**Blocked by:** None — can start immediately.

**Status:** done (implemented on ws-4/uday-rebrand)

- [ ] MCP server instruction text describes "Uday" (workspace/conversation/pod/skill definitions); wire name unchanged
- [ ] All injected "Sent via …" footers across Slack/Teams/Drive read "on Uday"
- [ ] Tool/parameter descriptions and poke/file-target labels contain no user-readable "Uday"
- [ ] Relayed error strings (credits, caps, MCP auth, interruption, email agent suffix) say Uday
- [ ] Existing tests asserting these strings updated and green; `tsgo --noEmit` + `biome ci` green
