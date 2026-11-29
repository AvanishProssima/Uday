# Change report — pr-review of PR #502 (brand audit in CI) + stale-allowlist tripwire fix

**Task** (user's words): "pr#502 and then merge, make sure to go for ways consuming less token for glm.. use production practices"
**Date:** 2026-11-29 · **Branch:** `ws-4/brand-audit-in-ci` (PR #502) · **Range:** `80374c5b68..3d928361f6` (fixed point = PR head at review start)
**Files:** `scripts/audit-uday-rebrand.py` (+13/−2, 4 hunks) · this report
**Merge method:** merge commit (repo convention — #476, #510 both landed that way)

## What was asked / what was done

**Asked:** run the pr-review skill over PR #502, then merge it; keep the process token-lean (GLM) and production-grade.

**PR #502 under review** (by its author, not this session): a new `.github/workflows/brand-audit.yml` runs `scripts/audit-uday-rebrand.py` on every PR, every push to `main`, and on demand; the script gains `ALLOWED_LITERALS` (exact strings allowed in exactly one file each — the one sanctioned `(such as Dust)` mention in the `@help` prompt, and the pre-rebrand `dust/*` ECR repo names in `infra/aws/ecs_app.tf`) plus three new whole-path exclusions (`branding_guard.ts` + its test — self-referential tripwire; `change-reports/` — documents about work derived from upstream); `CODEOWNERS` gets a comment-only rewrite (operator decision from #476's review).

**Review performed:** two-axis (Spec / Standards) review of the 3-file diff pinned at the PR head, every body claim checked against the diff, three claims verified **executably** rather than by reading:

- old script (merge-base version) against the PR head tree → `FAIL: 13 stragglers` — the body's "13 deliberate mentions" claim is exact;
- new script against the same tree → `OK`, exit 0;
- the workflow's `actions/checkout` pin `de0fac2e…` matches 35 other workflow files; `runs-on: ubuntu-latest` matches the repo's tiny-gate convention (`actionlint`, `format-check` are hosted too — the wsl2 self-hosting program kept sub-2-minute gates hosted by design).

**One gap found, fixed, and landed on the PR branch** — the stale-allowlist blind spot detailed below. Candidates examined and dropped, each with a reason: `str.replace` masking *all* occurrences of a literal (the table's contract is file-scoping; `"dust/*"` occurs 2× deliberately); no vitest for a python script (no python test infra exists — the workflow itself runs the script on every PR, which is the executable check, and the gap fix makes it self-verifying); CODEOWNERS "request vs require" wording (operator decision, recorded in the PR body); concurrency group shape (PR and `main` runs correctly never cancel each other); line-number drift from the literal removal (single-line literals, no shift).

## Walkthrough

**`scripts/audit-uday-rebrand.py` — hunk 1 (docstring: the inverse contract)**

```diff
 This audit gates CI (.github/workflows/brand-audit.yml), so it must exit 0
 on a healthy tree: every deliberate mention needs an entry in excluded() or
-ALLOWED_LITERALS, with its reason.
+ALLOWED_LITERALS, with its reason — and the inverse holds too: an entry whose
+literal no longer occurs in its file fails as stale, so a dead allowance
+cannot linger unnoticed (e.g. after the cutover removes the dust/* repos).
```

**Code:** module docstring only — nothing executes differently from this hunk.
**Logic:** the PR's own docstring stated the forward contract (every mention needs an entry); the fix states the inverse (every entry needs its mention) so the documented contract and the enforced one match.
**Technical:** the docstring is what a maintainer reads before editing the allowlist; naming the cutover consequence (`UDAY_REBRAND_CUTOVER.md` step 9 removes the `dust/*` repos) ties the tripwire to the known future event that would otherwise strand the `ecs_app.tf` entry.

**`scripts/audit-uday-rebrand.py` — hunk 2 (accumulator)**

```diff
     stragglers: list[tuple[str, str]] = []
+    stale: list[tuple[str, str]] = []
```

**Code:** a second accumulator beside `stragglers`, same shape `(path, detail)`.
**Logic:** separates "brand violation found" from "allowance without cause" — two different failure classes, two different remediations (remove the mention vs. remove the entry).
**Technical:** no allocation cost concern (at most one tuple per allowlist entry per file).

**`scripts/audit-uday-rebrand.py` — hunk 3 (count-while-replacing — the actual tripwire)**

```diff
         for allowed in ALLOWED_LITERALS.get(rel, ()):
-            text = text.replace(allowed, "")
+            if allowed in text:
+                text = text.replace(allowed, "")
+            else:
+                stale.append((rel, allowed))
```

**Code:** the containment test runs first; a present literal is replaced exactly as before, an absent one is recorded in `stale` instead of being a silent no-op.
**Logic:** this is the gap's fix. `str.replace` on a missing needle returns the input unchanged and exits 0 — the pre-fix script could not distinguish "allowance in use" from "allowance dead". Now absence is a finding.
**Technical:** `in` + `replace` scans the text twice per literal (was once); with 3 literals over 2 files this is noise. Behavior is byte-identical whenever every literal is present — the fix cannot fire on a healthy tree, which the real-tree exit 0 proves.

**`scripts/audit-uday-rebrand.py` — hunk 4 (failure report)**

```diff
         for path, where in stragglers[:80]:
             print(f"  {path}: {where}")
         return 1
+    if stale:
+        print(f"FAIL: {len(stale)} stale ALLOWED_LITERALS entry/entries (literal no longer present — remove the entry):")
+        for path, allowed in stale:
+            print(f"  {path}: {allowed!r}")
+        return 1
```

**Code:** after the stragglers block, a `stale` block prints one line per dead entry (file + `repr()` of the literal) and exits 1.
**Logic:** the message states the remediation ("remove the entry") — the operator reading a red CI row needs no archaeology.
**Technical:** if both classes coexist in one run, stragglers win and exit happens there; the stale entries surface on the next run after the violations are fixed — sequential discovery, accepted to keep the existing block structure untouched. No `[:80]` cap: the table has 3 entries.

## Architecture impact

```mermaid
flowchart LR
  PR[PR opened / sync] --> WF[brand-audit.yml job]
  PUSH[push to main] --> WF
  WD[workflow_dispatch] --> WF
  WF -->|checkout, pinned v6.0.2| AUD[scripts/audit-uday-rebrand.py]
  AUD -->|git ls-files| TREE[(tracked files)]
  AUD --> EX[excluded paths]
  AUD --> AL[ALLOWED_LITERALS per-file]
  AL -->|present| MASK[replace, scan continues]
  AL -->|absent| STALE[stale list -> exit 1]
  TREE -->|DUST regex hit| STRAG[stragglers -> exit 1]
  AUD -->|exit 0| GREEN[check green]
```

The change is confined to the audit script's allowlist path; the workflow file, its triggers, and the exclusion list are untouched. Consumers of the exit code are exactly the CI check (every PR, every `main` push) and any human running the script locally — both now see stale entries as red. Nothing else imports the script. No deploy coupling (CI-only; the script is not shipped in any image).

## Pros and cons

**Pros**
- The one silent failure mode of the new allowlist (a dead entry after the excused string disappears) is now a loud CI failure — allowlist drift gets the same treatment the #412 brand guard's drift-sync leg gave it.
- Zero behavior change on a healthy tree (containment-guarded replace) — the fix cannot add false positives.
- Self-verifying in CI: the workflow runs the script on every PR, so the tripwire needs no new test infrastructure.
- Remediation is named in the failure message.

**Cons**
- Sequential discovery when stragglers and stale entries coexist (stragglers exit first; stale entries wait a run) — kept to avoid restructuring the existing block.
- An `excluded()` path that is *also* keyed in `ALLOWED_LITERALS` would bypass the stale check (excluded files never reach the literal loop). No such overlap exists today; mixing the two mechanisms is a config error the docstring's either/or phrasing steers away from. Accepted, not guarded.
- Two text scans per literal instead of one (immaterial at 3 literals).

## Risks & follow-ups

- The `ecs_app.tf` entry is *expected* to go stale when `UDAY_REBRAND_CUTOVER.md` step 9 removes the `dust/*` repos — the audit will go red at that moment **on purpose**; the operator doing step 9 must delete the table entry in the same change. Same for `helper_prompt.ts` if the sanctioned sentence is ever reworded.
- The stale check only sees files the audit scans; deleted files whose entries linger are caught too (the literal can't occur in a file that no longer exists) — that case reports the entry against the key path, which is still actionable.
- Audit remains substring-based (any-case 4 letters) — the PR body's documented limitation, unchanged by this fix.

## Verification

| Check | Command | Result |
|---|---|---|
| Claim: "13 deliberate mentions" | old script (merge-base) vs PR head worktree | `FAIL: 13 straggler(s)` → exit 1 — count exact |
| Claim: audit green on healthy tree | new script vs PR head worktree | `OK: zero dust…` → exit 0 |
| Reproduce gap (red first) | stale entry seeded into pre-fix script copy | `OK …` → exit **0** (silent — the gap) |
| Fix trips | same seed against fixed script | `FAIL: 1 stale ALLOWED_LITERALS entry/entries…  helper_prompt.ts: 'zzz-stale-literal-that-occurs-nowhere'` → exit 1 |
| Fix inert on healthy tree | fixed script vs real tree | exit 0 |
| Syntax | `python3 -m py_compile` | clean |
| CI after push (3d928361f6) | `gh pr checks 502` | actionlint 13s ✓, **audit 12s ✓**, format-check 1m53s ✓, danger-front ✓, danger-connectors ✓, react-doctor ✓ |
| Ledger mechanics | gap `<!-- pr-review:gap:1 -->` posted; fix reply `<!-- pr-review:fix:1 -->` posted (top-level — GitHub's GraphQL `AddCommentInput` no longer accepts `inReplyTo`, `subjectId` resolves only Issue/PR nodes, so threaded replies are impossible on this schema) | both live on the PR |

**PR review ledger: 1 gap → 1 fixed, 0 open.** Merged after the final summary comment with a merge commit.

## Continued — 2026-11-29 (gap 2: merge-ref red from a concurrent main merge)

**What happened:** CI on the report commit failed the new `audit` job — `FAIL: 2 stragglers: front/lib/static_assets/icon_guard.ts: line 11, icon_guard.test.ts: line 23`. Neither file is touched by PR #502: they arrived on `main` via PR #497 (commit `dde1dfd514`, "replace the remaining Dust artwork…") **between this PR's two audit runs**. The `pull_request` event checks out the merge ref, so the audit correctly saw them; `main` itself could not catch them because the audit workflow only exists once this PR merges. First real catch of the gate this PR ships.

**Fix (`scripts/audit-uday-rebrand.py`, one hunk in `excluded()`):**

```diff
+        # SELF-REFERENTIAL rebrand documentation: the icon guard records the
+        # artwork-swap history (the 2026-11-25 dust.tt → self-hosted URL heal
+        # can't be described without naming what was healed from) and its
+        # tests name the removal legs — branding_guard precedent, cited in
+        # that file's own header.
+        or path in {
+            "front/lib/static_assets/icon_guard.ts",
+            "front/lib/static_assets/icon_guard.test.ts",
+        }
```

**Code:** two whole-path exclusions, ahead of the `branding_guard` pair they mirror. **Logic:** the mentions are historical prose (the URL-heal comment names what was healed *from*; the test describe names the removal leg) — rewording would falsify recorded history, and the PR body prescribes documented exceptions for exactly this. **Technical:** whole-file exemption (not literal-scoped) — the file is a hash-pinning guard, not a word-matcher, so the `branding_guard`-class whole-file precedent is the honest scope; the cost is that future "dust" added to those two files goes unseen, same accepted cost as `branding_guard`.

**Also landed:** merge commit `1cf17752ae` bringing `origin/main` into the branch so the locally verified tree is exactly the tree CI will audit.

**Verification (gap 2):** red-first reproduced locally on the merged tree (same 2 stragglers, exit 1) → with the exclusion, `OK`, exit 0; `py_compile` clean; CI re-run green on the push (audit 12s).

**Ledger: 2 gaps → 2 fixed, 0 open.**
