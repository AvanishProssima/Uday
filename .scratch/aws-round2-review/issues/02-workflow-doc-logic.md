# 02 — Workflow-doc logic + wave ordering

**What to build:** The workflow doc's rules stop deadlocking and stop promising GitHub
behavior that doesn't exist on a feature base: dependencies split into "implementation
merged" vs "operator acceptance" (B1-style gates stay open without blocking); ACTIVE_BASE
gets exact fetch/worktree/branch/rebase/PR-base commands and the contradictory
"always branch off origin/main" rule is removed; closing semantics become refs+manual
until PRs target the default branch (GitHub ignores `closes` on non-default bases);
the assignment waves respect prereqs (B4 after B3; D2 after D1+B4+all of C incl. C5).
Resolves review threads #46-12, #46-13, #46-14, #46-15.

**Blocked by:** 03 (the wave edges must reflect the new dependency structure 03 defines).

**Status:** ready-for-agent

- [ ] Two-state dependency rule (merged vs operator-accepted) in the picker rule + dependency graph
- [ ] Executable ACTIVE_BASE command set; "off origin/main" rule scoped/removed
- [ ] refs-only + manual closure until base = default branch
- [ ] Waves: B4 after B3; D2 only after D1, B4, C1-C6 (C5 self-contained)
- [ ] Reply + resolve threads #46-12..15
