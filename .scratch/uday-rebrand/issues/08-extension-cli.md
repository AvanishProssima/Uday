# 08 — Extension + CLI user-facing surfaces

**What to build:** The shipped extension and CLI present as Uday: extension manifest display name and browser-action title, the extension login page (logo slot, "Sign up on Uday" copy, support email), the conversation-container helper text, and the extension's agent-facing MCP instruction sentence; the CLI package description and help output ("Uday CLI", "Chat with a Uday agent"). External store identities (Chrome Web Store IDs, Firefox add-on ID) and all internal package names stay — store listing text is an operator follow-up.

**Blocked by:** None — can start immediately.

**Status:** done (implemented on ws-4/uday-rebrand)

- [ ] Extension manifests: display name/action title "Uday"; add-on IDs unchanged
- [ ] Extension UI copy (login, helper text, MCP instruction) says Uday; support email swapped
- [ ] CLI help/descriptions read "Uday CLI" / "Uday agent"; package wire names unchanged
- [ ] `tsgo --noEmit` + `biome ci` green in extension and cli workspaces
