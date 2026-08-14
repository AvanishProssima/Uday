# AWS Cutover — GitHub Workflow

This is the operating manual for working the AWS cutover one issue at a time.
It defines the branch convention, the issue → PR → close loop, and how the two
**premise gates** (B2, E0) are handled. Read this before starting any ticket.

> **Source of truth:** `Production Grade/2026-08-06_V2-aws-tickets.md` (the operative,
> canonical per-ticket scope/DoD) and the GitHub tracker (epic #1). The older
> `2026-08-06_V2b-…grilled.md` plan is **historical** — kept as the grilled-decision audit
> trail, not operative truth. This doc only covers *how to work* an issue; the *what and why*
> live in the operative docs.

---

## 1. The unit of work = one GitHub issue

Every ticket in `2026-08-06_V2-aws-tickets.md` maps 1:1 to a GitHub issue. There is one root
**epic** issue that lists them all in dependency order. Each issue carries:

- A **label** per phase (`phase-B` … `phase-F`) and per type (`code` / `iac` /
  `ops` / `premise-gate`).
- A **milestone** = the phase it belongs to.
- A body with: **Why**, **Scope** (files / commands), **DoD** (definition of
  done), **Dependencies** (other issue numbers), and **Risk callouts**.

You work issues in dependency order (see the epic's dependency graph). Do not
start an issue whose dependencies are not **implementation-complete**.

> **Two dependency states — never conflate them:**
> - **Implementation merged** (the code/IaC is in the active base) — this is
>   what lets you *start* dependent work.
> - **Operator acceptance complete** (apply/evidence/smoke attached; the issue
>   is closed) — required to *close* dependents, never to start them.
>
> B1 is the canonical example: its Terraform merged in #37, so Phase C work
> could start; issue #2 stays **open** until the operator DoD (tfstate, a real
> apply, an idempotent re-plan, root-MFA evidence) is attached. A rule demanding
> "dependencies closed" would deadlock the entire plan on intentionally-open
> operator gates.

---

## 2. Branch naming convention

```
ws-<phase-number>/<ticket-id>-<short-kebab-description>
```

| Phase | Prefix | Example branch |
|---|---|---|
| Phase A (WS-3) | `ws-3/` | `ws-3/phase-a-storage-abstraction` |
| Phase B (WS-0/1) | `ws-1/` | `ws-1/b2-bedrock-model-availability` |
| Phase C (WS-2) | `ws-2/` | `ws-2/c5-temporal-address-override` |
| Phase D (WS-4) | `ws-4/` | `ws-4/d4-migration-pre-deploy-gate` |
| Phase E (WS-5) | `ws-5/` | `ws-5/e0-mountpoint-betapause-gate` |
| Phase F (WS-6/7) | `ws-6/` | `ws-6/f5-dns-cutover` |

Rules:

- **Always branch off the active base** (`origin/$ACTIVE_BASE` — defined just
  below), never off another ticket's branch. One issue = one branch = one PR.
- Lowercase, kebab-case, no issue title in the branch — just the ticket id and
  a 2–4 word slug.

> **⚠ Temporary exception (until the feat branch merges to main):**
> As of V2 (2026-08-06), `origin/main` holds only the initial commit. All real
> work (Bedrock/DeepSeek providers, RDS cutover, V1 plan, Phase A) lives on
> `feat/bedrock-litellm-and-deepseek-providers` and has not been merged to main.
>
> **Active base (use for EVERY workflow command — exactly these):**
> ```bash
> ACTIVE_BASE=feat/bedrock-litellm-and-deepseek-providers
>
> git fetch origin "$ACTIVE_BASE"                                  # refresh first
> git checkout -b ws-<N>/<ticket-id>-<slug> "origin/$ACTIVE_BASE" # branch FROM the remote tip
> # …implement…
> git rebase "origin/$ACTIVE_BASE"                                 # if the base moved
> git push -u origin ws-<N>/<ticket-id>-<slug>
> gh pr create --base "$ACTIVE_BASE" …                            # PR base = active base, NOT main
> # worktree variant:
> git worktree add ../<slug> -b ws-<N>/<ticket-id>-<slug> "origin/$ACTIVE_BASE"
> ```
> Branching off bare `main` would not compile (the code depends on feat-branch
> changes); a PR against `main` lands on the wrong base. Once `feat/…` merges
> to `main`, set `ACTIVE_BASE=main` and delete this exception.
- If an issue needs multiple PRs (rare), suffix: `…-part2`.

---

## 3. The issue → branch → PR → close loop

```
1. Pick an issue whose deps are all closed.
2. Assign it to yourself; move the issue to "In Progress".
3. git checkout "$ACTIVE_BASE" && git pull   # = feat/bedrock-litellm-and-deepseek-providers (see §2)
4. git checkout -b ws-<N>/<ticket-id>-<slug>
5. Implement. Commit with messages like:
      feat(ws-4): add TEMPORAL_ADDRESS override (refs #<issue>)
   or fix(ws-2): … / chore(ws-1): … — start with the conventional-commit type,
   scope = ws-<N>, and reference the issue. Always `refs #<issue>` — never a
   closing keyword (see "Closing keyword" below for why).
6. Push: git push -u origin ws-<N>/<ticket-id>-<slug>
7. Open a PR targeting "$ACTIVE_BASE" (NOT main). PR body references the issue
   and lists the DoD checkboxes. Link any verification output (tsgo/cargo
   output, smoke results).
8. On PR merge, close the issue per the "Closing keyword" rule below and move
   it to "Done".
```

**Closing keyword — `refs` only, while the base isn't the default branch:** use
**`refs #<issue>`**; do **not** use `closes`/`fixes`/`resolves`. Two reasons:

1. **GitHub ignores closing keywords on PRs whose base is not the repository's
   default branch.** While `ACTIVE_BASE` is `feat/…` (not `main`), a `closes #N`
   in the PR body silently does nothing — the issue never auto-closes, so the
   keyword is a false promise. Close issues manually (and link the merged PR)
   until PRs target `main`.
2. Most tickets here mix code/IaC with **live operator acceptance** (applied
   infra, a reachable DB, replica verification, smoke tests) that a merged diff
   cannot demonstrate. Manual closure after the evidence is attached to the
   issue is the correct control regardless of the base branch.

One issue per PR keeps the history reviewable and rollback-safe.

---

## 4. Verification per PR — the typecheck gate

Every `code` issue must include this verification in its PR before merging:

```bash
# Front / front-api / connectors (TypeScript)
cd front       && npx tsgo --noEmit   # exit 0
cd front-api   && npx tsgo --noEmit   # exit 0
cd connectors  && npx tsgo --noEmit   # exit 0
# Core (Rust)
cd core && cargo check && cargo check --bins   # both exit 0
```

Paste the exit codes into the PR. A `code` PR with a non-zero typecheck does
not merge.

`iac` issues verify with `terraform plan` (clean, no unexpected diff). `ops`
issues verify with the command's documented output (e.g. `aws bedrock
list-foundation-models` diff, smoke HTTP 200, etc.).

---

## 5. Premise gates — B2 and E0

Two issues are labeled `premise-gate` because their result can **reopen a
decision**, not just unblock downstream work:

- **B2 — Bedrock model availability in ap-southeast-2.** If a required model
  (Claude/Mistral/DeepSeek family) is not available even cross-region, the
  **region decision reopens**. Run B2 *first*, same-day.
- **E0 — Mountpoint-for-S3 survives E2B `betaPause`.** The entire Phase E
  sandbox design rests on this; zero repo evidence exists either way (the only
  empirical signal is for *gcsfuse*, the current GCP setup). If Mountpoint
  fails, the FUSE choice (goofys) or the durability model changes.

**How to handle a premise gate:**

1. Run the gate. Paste the raw output into the issue as a comment.
2. Add a verdict comment: `VERDICT: PASS` or `VERDICT: FAIL — <what changes>`.
3. On PASS: close the issue, unblock dependents (remove the `blocked` label
   from every issue that depends on it).
4. On FAIL: keep the issue open, label it `blocked`, and write a follow-up
   comment describing the design change. The epic and the affected downstream
   issues must be updated before proceeding.

Do **not** start any issue that depends on an open premise gate.

---

## 6. Dependencies at a glance

```
Phase A (DONE) ────────────────────────────────► Phase E (needs WS-3)
                                                      │
Phase B ──► Phase C ──► Phase D ──────────► Phase F (cutover)
   │           │           │
   │           └─ C5 needs C1+C3
   └─ B2 (premise gate) ✅ PASS — closed
```

> Dependencies in this graph mean **implementation merged** (§1's two-state
> rule) — not "issue closed". B1's issue stays open on operator acceptance
> while its merged Terraform unblocks Phase C.

**Critical path:** B2 → C1 → C5 → D2 → D4 → (D milestone) → E0 → E1 → E4 → E5
→ F5.

The epic issue has the full numbered dependency list. When in doubt, check the
epic.

---

## 7. Where things live

| Artifact | Location |
|---|---|
| The plan (what/why) | `Production Grade/2026-08-06_V2-aws-tickets.md` (operative scope) — the V2b grilled plan (`2026-08-06_V2b-…grilled.md`) is **historical**, kept as the decision audit trail |
| Per-ticket detail | `Production Grade/2026-08-06_V2-aws-tickets.md` (canonical) |
| Phase-C current state | `Production Grade/2026-08-10_Phase-C-Status-and-Remaining-Work.md` |
| This workflow (how) | `Production Grade/2026-08-06_V2-github-workflow.md` |
| Work history (what's been done) | `AGENTS.md` (top section, newest first) |
| Root tracking issue | the `epic`-labeled issue (see AGENTS.md for its number) |

When you finish an issue, add a short entry to the `AGENTS.md` work history so
the next session knows what landed.
