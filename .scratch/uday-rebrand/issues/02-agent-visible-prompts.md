# 02 — Agent-visible prompts: global agents + skills

**What to build:** Every prompt the agents read describes the product as "Uday". The global agents' system prompts and descriptions (the default general-purpose agent, @help, the builder sidekick, @analyst), the onboarding and pod-kickoff prompt builders, and the code-defined skill prompts (support, activation, sandbox, frames, workspace analytics, pptx) speak of "Uday" workspaces/products — agents introduce themselves as Uday. The "Uday Support" skill becomes "Uday Support": its Uday-specific grounding sources (Uday docs site, Uday community, Uday GitHub repo) are stripped and it grounds on generic public web search, never claiming Uday capabilities or URLs. The default agent's self-description becomes neutral-positive ("You are Uday, an AI agent that…"). DB slugs/agent identifiers are NOT touched (technical keys).

**Blocked by:** None — can start immediately.

**Status:** done (implemented on ws-4/uday-rebrand)

- [ ] No global-agent prompt/description instructs the agent it was created by/named Uday; default agent self-description reads "You are Uday, an AI agent that…"
- [ ] Onboarding/pod-kickoff builders produce Uday copy (welcome title, quick replies, feature mentions)
- [ ] "Uday Support" skill: renamed, description rebranded, zero Uday-specific grounding sources/URLs in prompt text
- [ ] Activation/sandbox/frames/analytics/pptx skill prompts contain no user-readable "Uday"
- [ ] Skill/agent-related tests that assert old copy are updated and green
- [ ] `tsgo --noEmit` + `biome ci` green
