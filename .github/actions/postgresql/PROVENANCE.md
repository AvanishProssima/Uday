# Vendored action — do not edit by hand

`action.yml`, `entrypoint.sh`, `Dockerfile` and `LICENSE` are a verbatim copy
of the `postgresql-action` repository at commit
`91c1ba371e7f9529945c312bb2883e9e0630063b` (MIT — see `LICENSE`).

Why vendored: the four test suites used to fetch and execute this action from
the organization this repository was forked from, and this repository points
at that organization nowhere — CI included. The other third-party actions
these workflows still use (`actions/checkout`, `docker/build-push-action`, …)
belong to unrelated organizations and are referenced by full SHA; they are
not affected by that rule.

## Updating

Re-copy all four files from a single upstream commit and verify **both content
and mode** against that commit's tree. Content hashes alone do not cover file
modes, and a wrong mode is exactly the failure this vendoring shipped once:
the entrypoint was committed non-executable, the image built fine, and the
container died with `exec: "/entrypoint.sh": permission denied` — green
through every static check, caught only by a dispatched suite run.

    git ls-tree <upstream-commit>                  # expected modes + blob SHAs
    git ls-tree HEAD .github/actions/postgresql/   # must match, file for file

## Local changes

Upstream may never carry a fix we need. Local changes are allowed, but must be
recorded here with the reason and the delta from the copied commit, so the
copy never drifts silently.

## Known deviations and contract notes (recorded 2026-11-26; copy is verbatim)

- `Dockerfile` uses the floating major tag `FROM docker:27`, unlike this
  repo's production images, which pin by digest (e.g.
  `dockerfiles/tika.Dockerfile:19`). Left floating to keep the copy
  byte-identical; tolerable for a CI-only image that is rebuilt on every run.
  Pin by digest if that ever changes, and record the delta here.
- `entrypoint.sh` interpolates its inputs unquoted into a single `sh -c`
  string: inputs must be literals. All four call sites comply (literals, or
  the numeric `matrix.shardIndex`). Never pass free text into this action.
- The `postgresql init scripts` input bind-mounts a hard-coded
  `/home/runner/work/...` hosted-runner path into the container; no call site
  in this repo uses it.
