#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# CI cost (#230, parent #229) - changed-files -> ECR component resolution.
#
# build-aws.yml's push path uses this to build ONLY the images whose inputs
# changed in the push, instead of the full 10-image matrix on every main
# merge. Measured motivation: the ECR workflow was 60% of ~500 billed
# Actions min/day, and 11 of 29 pushes over the baseline window changed no
# image inputs at all.
#
# The mapping below is DERIVED FROM EACH DOCKERFILE'S COPY/ADD SURFACE -
# when a Dockerfile gains a build input, its row here must grow too.
# test_resolve_build_components.sh is the tripwire; run it after any change
# here (and update it when a Dockerfile changes).
#
# Mapping table (provenance = what the Dockerfile copies):
#   front-api + front-workers  <- front/ front-spa/ front-api/ sparkle/
#                                 dockerfiles/front.Dockerfile
#                              <- sdks/js/ scripts/db/            (shared w/ connectors)
#                              <- package.json package-lock.json  (shared w/ connectors,
#                                                                 web-session)
#   core + oauth               <- core/ dockerfiles/core.Dockerfile
#                                    (oauth.Dockerfile copies /core too)
#   oauth only                 <- dockerfiles/oauth.Dockerfile
#   connectors                 <- connectors/ dockerfiles/connectors.Dockerfile
#   web-session                <- web-session/ dockerfiles/web-session.Dockerfile
#   egress-proxy               <- egress-proxy/ dockerfiles/egress-proxy.Dockerfile
#   litellm                    <- litellm/ dockerfiles/litellm.Dockerfile
#   tika                       <- dockerfiles/tika.Dockerfile (digest-pinned, no tree)
#   datadog-agent              <- dockerfiles/datadog-agent.Dockerfile
#                                 dockerfiles/datadog-agent/ (DBM thin build, #283)
#   ALL                        <- .github/workflows/build-aws.yml (self)
#                                 .github/configs/ (build args feed every image)
#
# Contract (the workflow depends on every line of this):
#   --push          changed file paths on stdin (one per line, git
#                   diff --name-only output; CRLF tolerated); the component
#                   matrix as JSON on stdout, exit 0. [] = "nothing to
#                   build" and is a SUCCESS - the caller skips all build
#                   jobs and goes green. Human-readable provenance summary
#                   goes to STDERR ONLY (stdout must stay machine-clean).
#   --all           the full canonical matrix (the caller's fallback for
#                   degenerate push diffs: all-zeros before-SHA, unreachable
#                   history, failed git diff). Failure mode = today's full
#                   build, never a silently skipped image.
#   --component X   dispatch mode: validate X and echo ["X"].
# Exit codes: 0 resolved; 2 usage/validation error.
#
# Known limitation: line-based, so a path containing a newline would be
# misread (git quotes such names; this repo has none - git diff --name-only
# without -z is the intended producer).
# ---------------------------------------------------------------------------
set -euo pipefail

# The workflow's own matrix order - keep both in lockstep.
CANONICAL="front-api front-workers core connectors oauth egress-proxy litellm tika web-session datadog-agent"

usage() {
  cat >&2 <<'EOF'
usage: resolve_build_components.sh --push        (changed paths on stdin)
       resolve_build_components.sh --all         (full matrix - fallback)
       resolve_build_components.sh --component X (dispatch: validate + echo)
EOF
}

die_usage() {
  echo "error: $*" >&2
  usage
  exit 2
}

# classify <file-path>: sets SELECTED (space-separated components) and RULE
# (the provenance label the stderr summary prints). Globals by design -
# called per line in the main shell, no subshell churn.
classify() {
  case "$1" in
    # All-ten rules first: the workflow and the shared build-args config
    # affect every image regardless of tree.
    .github/workflows/build-aws.yml)
      SELECTED="$CANONICAL"; RULE="build-aws.yml self-change" ;;
    .github/configs/*)
      SELECTED="$CANONICAL"; RULE="shared build-args config (.github/configs)" ;;
    # Front pair: everything front.Dockerfile copies.
    front/*|front-spa/*|front-api/*|sparkle/*|dockerfiles/front.Dockerfile)
      SELECTED="front-api front-workers"; RULE="front tree (front.Dockerfile COPY surface)" ;;
    sdks/js|sdks/js/*)
      SELECTED="front-api front-workers connectors"; RULE="sdks/js (copied by front + connectors)" ;;
    scripts/db|scripts/db/*)
      SELECTED="front-api front-workers connectors"; RULE="scripts/db (copied by front + connectors)" ;;
    package.json|package-lock.json)
      SELECTED="front-api front-workers connectors web-session"; RULE="root lockfile (all Node images)" ;;
    # Core workspace: BOTH Rust images build from /core.
    core/*|dockerfiles/core.Dockerfile)
      SELECTED="core oauth"; RULE="core tree (core + oauth both copy /core)" ;;
    dockerfiles/oauth.Dockerfile)
      SELECTED="oauth"; RULE="oauth.Dockerfile" ;;
    connectors/*|dockerfiles/connectors.Dockerfile)
      SELECTED="connectors"; RULE="connectors tree" ;;
    web-session/*|dockerfiles/web-session.Dockerfile)
      SELECTED="web-session"; RULE="web-session tree" ;;
    egress-proxy/*|dockerfiles/egress-proxy.Dockerfile)
      SELECTED="egress-proxy"; RULE="egress-proxy tree" ;;
    litellm/*|dockerfiles/litellm.Dockerfile)
      SELECTED="litellm"; RULE="litellm config" ;;
    dockerfiles/tika.Dockerfile)
      SELECTED="tika"; RULE="tika.Dockerfile (digest-pinned thin build)" ;;
    dockerfiles/datadog-agent.Dockerfile|dockerfiles/datadog-agent/*)
      SELECTED="datadog-agent"; RULE="datadog-agent DBM thin build (Dockerfile + baked conf.d)" ;;
    *) # docs, infra, tracker files, other workflows: not image inputs.
      SELECTED=""; RULE="" ;;
  esac
}

emit_matrix() { # $@ = components, already deduped/canonical-ordered by caller
  local first=1 c
  printf '['
  for c in "$@"; do
    if [ "$first" -eq 0 ]; then printf ','; fi
    printf '"%s"' "$c"
    first=0
  done
  printf ']\n'
}

MODE="${1:-}"
case "$MODE" in
  --all)
    [ "$#" -eq 1 ] || die_usage "--all takes no further arguments"
    emit_matrix $CANONICAL
    exit 0
    ;;
  --component)
    [ "$#" -eq 2 ] || die_usage "--component takes exactly one component name"
    ARG="$2"
    found=""
    for c in $CANONICAL; do
      if [ "$c" = "$ARG" ]; then found=1; fi
    done
    [ -n "$found" ] || die_usage "unknown component '$ARG' (known: $CANONICAL)"
    emit_matrix "$ARG"
    exit 0
    ;;
  --push)
    [ "$#" -eq 1 ] || die_usage "--push takes no further arguments (paths come on stdin)"
    [ -t 0 ] && die_usage "--push needs the changed paths on stdin (refusing to read a terminal)"
    ;;
  *)
    die_usage "unknown mode '${MODE:-<none>}'"
    ;;
esac

declare -A SELECTED_MAP=() RULE_MAP=()
total=0
unmatched=0

while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  [ -z "$line" ] && continue
  total=$((total + 1))
  classify "$line"
  if [ -n "$SELECTED" ]; then
    for c in $SELECTED; do
      if [ -z "${SELECTED_MAP[$c]:-}" ]; then
        SELECTED_MAP["$c"]=1
        RULE_MAP["$c"]="$RULE"
      fi
    done
  else
    unmatched=$((unmatched + 1))
  fi
done

# Provenance summary - STDERR ONLY (stdout is the machine contract).
{
  echo "resolve: ${#SELECTED_MAP[@]} component(s) from ${total} changed file(s) (${unmatched} not image inputs)"
  for c in $CANONICAL; do
    [ -n "${SELECTED_MAP[$c]:-}" ] && echo "  $c <- ${RULE_MAP[$c]}"
  done
} >&2

# Emit in canonical order (reuse emit_matrix).
ORDERED=()
for c in $CANONICAL; do
  if [ -n "${SELECTED_MAP[$c]:-}" ]; then ORDERED+=("$c"); fi
done
emit_matrix "${ORDERED[@]}"
