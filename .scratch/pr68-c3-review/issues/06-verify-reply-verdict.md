# 06 — Verify, reply to every inline review comment, final verdict

**What to build:** The review-fix pass is proven, communicated, and mergeable. All C3 IaC gates
re-run green on the fixed branch (fmt / validate / plan vs the pre-fix evidence), each of the 8
inline review comments gets a substantive reply pointing at the closing commit + evidence, and
the PR carries a final mergeability verdict. AGENTS.md work-history records what landed.

**Blocked by:** 01, 02, 03, 04, 05.

**Status:** ready-for-agent

- [ ] `terraform fmt -check -recursive` clean; `terraform validate` Success
- [ ] Red-verification evidence for ticket 02's validations (bad-value plans fail with the new
      messages)
- [ ] Real plan via tf.sh with the real TF vars: 2 to add / 0 to change / 0 to destroy;
      password still `(sensitive value)` in the captured plan (0 secret occurrences)
- [ ] A reply posted to each of the 8 inline comments (IDs 3791510520, 3791510521, 3791510523,
      3791510525, 3791510526, 3791510527, 3791510530, 3791510531) with what changed + evidence
- [ ] Final verdict comment on PR #68 (mergeable or not, and why)
- [ ] Branch pushed; PR body updated; AGENTS.md work-history entry added
