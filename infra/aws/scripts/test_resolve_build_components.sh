#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# CI cost (#230, parent #229) - mapping tests for resolve_build_components.sh.
#
# Locks the changed-files -> ECR-component mapping row by row, derived from
# each Dockerfile's COPY/ADD surface (see the script's header for the table).
# A future Dockerfile edit that adds a build input fails HERE until the
# mapping grows - that tripwire is the point of this harness.
#
# Also locks the contract the workflow depends on: canonical component
# order, dedup, empty-input -> [], --all fallback shape, dispatch validation,
# and machine-clean stdout (JSON only; summaries go to stderr).
#
# No AWS, no network, no Docker. Run: bash infra/aws/scripts/test_resolve_build_components.sh
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RESOLVER="$SCRIPT_DIR/resolve_build_components.sh"

# case 24 validates JSON via python3 and introspects the Dockerfiles —
# fail loud and early if it is absent (deploy_gate precheck idiom).
command -v python3 >/dev/null 2>&1 || {
  echo "python3 is required (JSON validation + Dockerfile introspection)" >&2
  exit 1
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
FILES="$TMP/changed-files.txt"

# --- assertion helpers (deploy_gate harness idiom) --------------------------
PASS=0
FAIL=0

ok()  { echo "  PASS: $*"; PASS=$((PASS + 1)); }
bad() { echo "  FAIL: $*"; FAIL=$((FAIL + 1)); }

run_resolver() { # args...; sets RC/OUT/ERR in the CURRENT shell.
  # stdin MUST be attached by the caller via file redirection
  # (`run_resolver --push <"$FILES"`), never via a pipeline: a pipeline
  # member runs in a subshell, so RC/OUT/ERR would be set there and never
  # reach the assertions (stale-value trap, hit while writing this harness).
  set +e
  OUT="$(bash "$RESOLVER" "$@" 2>"$TMP/stderr.log")"
  RC=$?
  set -e
  ERR="$(cat "$TMP/stderr.log")"
}

expect_exit_zero() {
  if [ "$RC" -eq 0 ]; then ok "exit 0"; else bad "expected exit 0, got $RC (stderr: $ERR)"; fi
}
expect_exit_nonzero() {
  if [ "$RC" -ne 0 ]; then ok "exit non-zero ($RC)"; else bad "expected non-zero exit, got 0"; fi
}
expect_json() { # $1 = expected JSON array
  if [ "$OUT" = "$1" ]; then ok "matrix == $1"; else bad "matrix == '$OUT', expected '$1'"; fi
}
expect_json_valid() {
  if printf '%s' "$OUT" | python3 -c 'import json,sys; json.load(sys.stdin)' 2>/dev/null; then
    ok "stdout is valid JSON"
  else
    bad "stdout is not valid JSON: $OUT"
  fi
}

ALL='["front-api","front-workers","core","connectors","oauth","egress-proxy","litellm","tika","web-session","datadog-agent"]'

echo "== resolve_build_components.sh mapping tests =="

echo "-- case 1: docs/infra/tracker-only input resolves empty (the 11-of-29 waste class)"
cat >"$FILES" <<'EOF'
AGENTS.md
infra/aws/README.md
infra/aws/ecs_app.tf
Production Grade/CHANGELOG.md
.authors
.github/workflows/build-test-web-session.yml
EOF
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '[]'

echo "-- case 2: web-session tree -> web-session only"
printf 'web-session/src/adapters.ts\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["web-session"]'

echo "-- case 3: core tree -> core AND oauth (oauth.Dockerfile copies /core)"
printf 'core/src/cache.rs\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["core","oauth"]'

echo "-- case 4: oauth Dockerfile alone -> oauth only"
printf 'dockerfiles/oauth.Dockerfile\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["oauth"]'

echo "-- case 5: front tree -> both front targets"
printf 'front/lib/api/assistant/models.ts\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["front-api","front-workers"]'

echo "-- case 6: front-spa input -> both front targets (COPY /front-spa)"
printf 'front-spa/vite.config.ts\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["front-api","front-workers"]'

echo "-- case 7: sparkle input -> both front targets (COPY /sparkle)"
printf 'sparkle/src/components/Button.tsx\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["front-api","front-workers"]'

echo "-- case 8: sdks/js input -> front pair + connectors (canonical order)"
printf 'sdks/js/src/index.ts\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["front-api","front-workers","connectors"]'

echo "-- case 9: scripts/db input -> front pair + connectors"
printf 'scripts/db/migration-runner.ts\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["front-api","front-workers","connectors"]'

echo "-- case 10: root lockfile -> front pair + connectors + web-session"
printf 'package-lock.json\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["front-api","front-workers","connectors","web-session"]'

echo "-- case 11: connectors tree -> connectors only"
printf 'connectors/src/api_server.ts\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["connectors"]'

echo "-- case 12: egress-proxy / litellm / tika thin builds map to themselves"
printf 'egress-proxy/src/main.rs\ndockerfiles/litellm.Dockerfile\nlitellm/config.yaml\ndockerfiles/tika.Dockerfile\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["egress-proxy","litellm","tika"]'

echo "-- case 12b: datadog-agent DBM thin build (Dockerfile + baked conf.d) maps to itself"
printf 'dockerfiles/datadog-agent.Dockerfile\ndockerfiles/datadog-agent/conf.d/postgres.d/conf.yaml\ndockerfiles/datadog-agent/read_secret.sh\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["datadog-agent"]'

echo "-- case 13: build workflow self-change -> all nine"
printf '.github/workflows/build-aws.yml\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json "$ALL"

echo "-- case 14: shared build-args config -> all nine (every image consumes it)"
printf '.github/configs/us-central1/.env.prod\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json "$ALL"

echo "-- case 15: mixed input dedups and keeps canonical order"
printf 'front/lib/a.ts\nfront-api/routes/b.ts\nsdks/js/c.ts\nfront/dist/d.js\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["front-api","front-workers","connectors"]'

echo "-- case 16: empty input -> empty matrix, exit 0"
: >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '[]'

echo "-- case 17: CRLF line endings are tolerated"
printf 'web-session/src/login.test.ts\r\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json '["web-session"]'

echo "-- case 18: --all emits the full canonical matrix (caller fallback path)"
run_resolver --all
expect_exit_zero
expect_json "$ALL"

echo "-- case 19: dispatch mode echoes the chosen component"
run_resolver --component web-session
expect_exit_zero
expect_json '["web-session"]'

echo "-- case 20: dispatch mode rejects an unknown component"
run_resolver --component not-a-component
expect_exit_nonzero

echo "-- case 21: no args / unknown mode -> usage failure, no stdout noise"
run_resolver
expect_exit_nonzero
[ -z "$OUT" ] && ok "no stdout on usage error" || bad "stdout leaked on usage error: $OUT"

echo "-- case 22: stderr carries the per-component provenance summary"
printf 'core/src/cache.rs\nweb-session/src/driver.ts\n' >"$FILES"
run_resolver --push <"$FILES"
if grep -q "core <-" <<<"$ERR" && grep -q "web-session <-" <<<"$ERR"; then
  ok "summary names each component's matching rule"
else
  bad "summary missing provenance: $ERR"
fi

echo "-- case 23: stdout stays valid JSON on a wide multi-rule resolution"
printf 'front/x.ts\nsdks/js/y.ts\ncore/z.rs\npackage-lock.json\n' >"$FILES"
run_resolver --push <"$FILES"
expect_exit_zero
expect_json_valid

echo "-- case 24: Dockerfile COPY surfaces introspected — every repo input a"
echo "            Dockerfile consumes must map to (at least) that image's"
echo "            components — the spec's user-story-17 tripwire"
if python3 - "$RESOLVER" <<'PYEOF'
import json, re, subprocess, sys, os

resolver = sys.argv[1]
repo = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(resolver)))))

# Dockerfile -> the ECR components build-aws produces from it.
df_components = {
    "front.Dockerfile": {"front-api", "front-workers"},
    "core.Dockerfile": {"core"},
    "oauth.Dockerfile": {"oauth"},
    "connectors.Dockerfile": {"connectors"},
    "web-session.Dockerfile": {"web-session"},
    "egress-proxy.Dockerfile": {"egress-proxy"},
    "litellm.Dockerfile": {"litellm"},
    "tika.Dockerfile": set(),  # digest-pinned thin build: no repo COPY inputs
    "datadog-agent.Dockerfile": {"datadog-agent"},  # DBM thin build (spec #283)
}

copy_re = re.compile(r"^(COPY|ADD)\s+(.*)$", re.I)
failures = 0
checked = 0
for df, expected in df_components.items():
    path = os.path.join(repo, "dockerfiles", df)
    if not os.path.isfile(path):
        print(f"  FAIL: {df} not found")
        failures += 1
        continue
    for line in open(path, encoding="utf-8", errors="replace"):
        line = line.strip()
        m = copy_re.match(line)
        if not m:
            continue
        rest = m.group(2).split()
        # --from=<stage> copies BETWEEN build stages — its sources are
        # container paths, not repo-context inputs. Skip the whole line.
        if any(a.startswith("--from=") for a in rest):
            continue
        rest = [a for a in rest if not a.startswith("--")]
        if len(rest) < 2:
            continue
        sources = rest[:-1]  # last token is the destination
        for src in sources:
            # URLs are not repo-context inputs.
            if "://" in src:
                continue
            src = src.lstrip("/")          # the repo's Dockerfiles use leading /
            src = src.rstrip("/")          # normalize dir prefix
            if not src or src == ".":
                continue
            # Repo-context sources must exist in the tree; anything else is
            # a stage/container path that slipped through (defensive).
            if not os.path.exists(os.path.join(repo, src)):
                continue
            # Probe with a synthetic file under the source prefix (the path
            # itself when the source is a file-like name).
            probe = src if "." in os.path.basename(src) else src + "/__PROBE__"
            r = subprocess.run(["bash", resolver, "--push"], input=probe + "\n",
                               capture_output=True, text=True)
            if r.returncode != 0:
                print(f"  FAIL: resolver errored on probe '{probe}' ({df})")
                failures += 1
                continue
            got = set(json.loads(r.stdout))
            checked += 1
            if not expected <= got:
                print(f"  FAIL: {df} COPY {src} -> resolver gave {sorted(got)}, "
                      f"missing {sorted(expected - got)} (stale-image risk: the "
                      f"mapping must cover every input the Dockerfile consumes)")
                failures += 1
print(f"  introspected inputs checked: {checked}")
sys.exit(1 if failures else 0)
PYEOF
then
  ok "every Dockerfile COPY input maps to that image's components"
else
  bad "Dockerfile COPY surface has unmapped inputs (see failures above)"
fi

echo
echo "== result: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ] || exit 1
