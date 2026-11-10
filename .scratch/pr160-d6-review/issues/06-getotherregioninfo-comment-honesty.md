# R5 (P3, informational) — "Dead on the AWS single-region deployment" comment is not literally true

**Finding (Spec axis, implemented-but-comment-wrong):** the comment added on
`getOtherRegionInfo()` in `front/lib/api/regions/config.ts` claims the
function is "reachable in practice only from the GCP dual-region deployment
(or dev with the URLs configured)". Not literally true: there is ONE live
AWS caller — the front-api email webhook's relay-to-other-region path
(`front-api/routes/email/webhook.ts:197`): on an unknown-sender lookup
error where `shouldRelayToOtherRegion` fires and the relay itself fails,
the failure-log context evaluates `regionsConfig.getOtherRegionInfo().name`
at argument-construction time. On AWS that throws (unset `UDAY_EU_URL`) —
**identically to the pre-D6 `us-central1` behavior** (both take the same
`"europe-west1"` "other" branch), so behavior is unchanged and pre-existing,
but the comment's reachability claim is false as written.

**Fix:** rewrite the comment to name the live caller and its identical
pre/post behavior (comment-only; the behavior itself belongs to the
PR's pre-existing-findings list, not this PR's fix scope). Also append the
path as finding 4 of the PR body's "Pre-existing findings" section (REST
PATCH — `gh pr edit` is broken on this repo).

**Verification:** tsgo green; the d6 scratch suite still green
(comment-only change); PR body updated.
