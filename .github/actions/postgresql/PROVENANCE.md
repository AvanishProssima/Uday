# Vendored action

`action.yml`, `entrypoint.sh`, `Dockerfile` and `LICENSE` are a verbatim copy
of the `postgresql-action` repository at commit
`91c1ba371e7f9529945c312bb2883e9e0630063b` (MIT — see `LICENSE`). Do not edit
those four files by hand. A local change is allowed only when it is recorded
under "Local changes" below.

## Why vendored

The four test suites used to fetch and execute this action from the
organization this repository was forked from. Code and CI configuration in
this repository must not point at that organization, and this directory is
what makes that true for CI. Historical documents still refer to the
upstream product — `AGENTS.md` and two change reports; they are outside
that rule.

The other external actions these four workflows use — `actions/checkout`,
`mikepenz/action-junit-report`, the Rust toolchain and cache actions, … —
belong to unrelated organizations and are all pinned by full commit hash.

The organization that owns the upstream repository is named in the body of
the oldest commit that touched this directory, and is deliberately not
repeated here. This needs a full clone; a shallow clone has no history:

    git log --reverse --format=%B -- .github/actions/postgresql

## Updating

"Upstream" is the repository that commit message names. Its latest commit at
the time of writing is the one pinned above, so there is nothing newer to
take; this section is for when that changes.

Take a single upstream commit as the source of truth and compare its tree
with this directory:

    gh api "repos/<owner>/postgresql-action/git/trees/<commit>" \
      --jq '.tree[] | "\(.mode) \(.sha) \(.path)"'   # upstream: modes + blob SHAs
    git ls-tree HEAD .github/actions/postgresql/     # here

For each of the four copied files, the mode and the blob SHA must be equal on
both sides. Nothing else has to match: the upstream tree also carries
`README.md`, `test/` and a CI workflow that are deliberately not copied, and
this directory carries this note. Then update the commit hash at the top of
this file.

Verify both mode and content. A blob hash covers content only, and a wrong
mode is exactly the failure this vendoring shipped once: the entrypoint was
committed non-executable, the image built fine, and the container died with
`exec: "/entrypoint.sh": permission denied` — green through every static
check, caught only by a dispatched suite run. CI now checks it: the
"Check local-action entrypoint modes" step in `lint-github-actions.yml`.

## Local changes

Upstream may never carry a fix we need. A local change to one of the four
files is allowed when it is recorded here with the reason and the exact
difference from the copied commit, so the copy never drifts silently.

None so far.

## Known properties of the copied code

As of the commit above; the copy is verbatim.

- `Dockerfile` uses the floating major tag `FROM docker:27`. Three of this
  repo's images pin their third-party base by digest
  (`dockerfiles/tika.Dockerfile:19`, `dockerfiles/datadog-agent.Dockerfile:28`,
  `dockerfiles/litellm.Dockerfile:16`); the rest use tags.
  Left floating to keep the copy verbatim; tolerable for a CI-only image that
  is rebuilt on every run. Pin by digest if that ever changes, and record it
  under "Local changes".
- `entrypoint.sh` interpolates its inputs unquoted into a single `sh -c`
  string: inputs must be literals. All four call sites comply (literals, or
  the numeric `matrix.shardIndex`). Never pass free text into this action.
- The `postgresql init scripts` input bind-mounts a hard-coded
  `/home/runner/work/...` hosted-runner path into the container; no call site
  in this repo uses it.
