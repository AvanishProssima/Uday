#!/bin/bash
# Uday Sandbox Profile - Shared Infrastructure
# Entry point sourced by the host wrapper. Sources the provider-specific
# profile (anthropic.sh, openai.sh, gemini.sh) when UDAY_PROFILE is set
# and the matching file exists. Older images that ship only this file
# define the tool functions inline and ignore UDAY_PROFILE.

set -o pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export SCRIPT_DIR
UDAY_TOOLS_CMD="${UDAY_TOOLS_CMD:-$SCRIPT_DIR/uday-tools}"
export UDAY_TOOLS_CMD

source "$SCRIPT_DIR/shell.sh"

run_uday_tool() {
  # shellcheck disable=SC2206
  local uday_tools_cmd=( $UDAY_TOOLS_CMD )
  "${uday_tools_cmd[@]}" "$@"
}
export -f run_uday_tool

ls() {
  command ls -al "$@"
}
export -f ls

if [ -n "${UDAY_PROFILE:-}" ] && [ -f "$SCRIPT_DIR/${UDAY_PROFILE}.sh" ]; then
  source "$SCRIPT_DIR/${UDAY_PROFILE}.sh"
fi
