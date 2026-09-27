#!/bin/sh
# Datadog agent secret backend (spec #283): resolves ENC[<handle>] handles
# found in check configs from the container environment.
#
# Agent contract (docs.datadoghq.com/agent/guide/secrets-management):
#   stdin  : a JSON array of handle strings, e.g. ["DATADOG_DB_APP_PASSWORD"]
#   stdout : a JSON object mapping each handle to its value
#   exit 0 on success; a missing/empty value is surfaced by the agent as a
#   loud check-config error (the failure mode we want - fail, never default).
#
# POSIX sh on purpose: the agent image ships no system python in PATH, so
# this uses only tr/cut/printf. Handles are restricted to [A-Z0-9_] BEFORE
# any eval (they originate from our own baked conf.yaml, but the guard makes
# the eval airtight regardless). Values are emitted verbatim - the minted
# passwords are hex, which needs no JSON escaping; a value containing "
# or \ would need escaping added here.
input=$(cat)
handles=$(printf '%s' "$input" | tr -d '[]" \n\t' | tr ',' '\n')
sep=""
printf '{'
for h in $handles; do
  h=$(printf '%s' "$h" | tr -cd 'A-Z0-9_')
  [ -n "$h" ] || continue
  eval "v=\${$h:-}"
  printf '%s"%s":"%s"' "$sep" "$h" "$v"
  sep=","
done
printf '}\n'
