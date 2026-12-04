#!/usr/bin/env bash
# Run router-cli / net-router with the Orbi 1Password Environment.
# Never prints credentials. Mirrors DisplayTwin/scripts/router-with-env.sh.
set -euo pipefail

if [[ $# -eq 0 ]]; then
  printf 'Usage: %s <router-cli-args...>\n' "$0" >&2
  exit 2
fi

ROUTER_ENV_ID="${ROUTER_1PASSWORD_ENVIRONMENT:-rmgjrcjn6p2zai5l5mfogjsyvy}"

if command -v router-cli >/dev/null 2>&1; then
  router_bin="$(command -v router-cli)"
elif [[ -x /Users/glam/.local/bin/router-cli ]]; then
  router_bin=/Users/glam/.local/bin/router-cli
elif [[ -x /Users/glam/Git/guillermolam/router-cli/target/debug/net-router ]]; then
  router_bin=/Users/glam/Git/guillermolam/router-cli/target/debug/net-router
elif [[ -x /Users/glam/Git/guillermolam/router-cli/target/release/router-cli ]]; then
  router_bin=/Users/glam/Git/guillermolam/router-cli/target/release/router-cli
else
  printf 'router-cli not found on PATH or in sibling router-cli build outputs\n' >&2
  exit 1
fi

if ! command -v op >/dev/null 2>&1; then
  printf '1Password CLI (op) is required to inject router credentials\n' >&2
  exit 1
fi

exec op run --environment="${ROUTER_ENV_ID}" -- bash -c '
set -euo pipefail
if [[ -z ${ORBI_USERNAME:-} && -n ${ROUTER_ORBI_USERNAME:-} ]]; then
  export ORBI_USERNAME="$ROUTER_ORBI_USERNAME"
fi
if [[ -z ${ORBI_PASSWORD:-} && -n ${ROUTER_ORBI_PASSWORD:-} ]]; then
  export ORBI_PASSWORD="$ROUTER_ORBI_PASSWORD"
fi
unset OP_SERVICE_ACCOUNT_TOKEN
exec "$@"
' -- "$router_bin" "$@"
