#!/bin/sh
# Datadog agent secret backend (spec #283): resolves the DBM check configs'
# ENC[<handle>] handles from the container environment.
#
# Agent contract, verified against the pinned agent's SOURCE at tag 7.83.3
# (comp/core/secrets/impl/fetch_secret.go, comp/core/secrets/def/type.go,
# comp/core/secrets/utils/utils.go) — not the docs prose:
#   stdin  : a versioned envelope, Go-marshalled with sorted keys, e.g.
#              {"secret_backend_timeout":60,"secrets":["DATADOG_DB_APP_PASSWORD"],"version":"1.1"}
#            Single-backend mode sends the handle WITHOUT the ENC[...] wrapper
#            (utils.IsEnc strips it) and looks the response up by that exact
#            string; field order must not be assumed regardless.
#   stdout : a JSON object keyed by the requested handles, each value an
#            OBJECT: {"<handle>":{"value":"..."}}. The agent unmarshals the
#            WHOLE response into map[string]{value,error} — one bare string
#            value fails the unmarshal for EVERY handle ("returned invalid
#            JSON" is a global error), so the {"value": ...} wrapping is
#            mandatory, and keys outside the request are dead weight. A
#            missing/empty env var emits the per-handle "error" field: the
#            agent surfaces it as a loud check-config error naming the handle
#            (fail, never default to "").
#   exit 0: per-handle problems ride the "error" field; a nonzero exit aborts
#   the whole backend exchange instead.
#
# POSIX sh on purpose: the agent image ships no system python in PATH. Handles
# are restricted to [A-Za-z0-9_] BEFORE any eval (they originate from our own
# baked conf.yaml, but the guard makes the eval airtight regardless). Values
# are emitted with backslash and double-quote escaped; other control
# characters are out of contract (the minted passwords are `openssl rand -hex`
# output — if one ever carried a control char the agent's JSON parse fails
# loudly at startup, which is the failure mode we want).
[ "$#" -eq 0 ] || exit 0 # --version probe (only used with secret_backend_type); nothing to report

input=$(cat)

# Slice the "secrets" array out of the envelope: keep what follows its opening
# bracket and precedes its closing bracket. Handles cannot contain ']' (the
# agent's ENC[...] ends at the first ']'), so the first ']' ends the array.
handles=$(printf '%s' "$input" \
  | sed 's/^.*"secrets"[[:space:]]*:[[:space:]]*\[//' \
  | sed 's/\].*$//' \
  | tr -d '"')

sep=""
printf '{'
for h in $(printf '%s' "$handles" | tr ',' '\n'); do
  h=$(printf '%s' "$h" | tr -d '[:space:]' | tr -cd 'A-Za-z0-9_')
  [ -n "$h" ] || continue
  eval "v=\${$h:-}"
  v=$(printf '%s' "$v" | sed 's/\\/\\\\/g; s/"/\\"/g')
  if [ -n "$v" ]; then
    printf '%s"%s":{"value":"%s"}' "$sep" "$h" "$v"
  else
    printf '%s"%s":{"error":"environment variable %s is not set or empty"}' "$sep" "$h" "$h"
  fi
  sep=","
done
printf '}\n'
