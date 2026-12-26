#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ $# == 1 && ( "$1" == staging || "$1" == production ) ]] || { echo 'Specify staging or production.' >&2; exit 2; }
export DDNS_ENV="$1" DDNS_WRANGLER_CONFIG="$PWD/wrangler.deploy.jsonc"
: "${CLOUDFLARE_ACCOUNT_ID:?account ID required}" "${CLOUDFLARE_API_TOKEN:?deploy token required}" "${CF_API_TOKEN:?runtime DNS token required}"
node scripts/prepare-deploy.mjs "$DDNS_ENV"
# Migration and initial configuration must exist before the new Worker can receive traffic.
npx --no-install wrangler d1 migrations apply ONBOARD_DB --config="$DDNS_WRANGLER_CONFIG" --remote
bash scripts/ddns-admin.sh seed-config config.deploy.json
umask 077
TMP=$(mktemp -d)
SECRETS="$TMP/secrets.json"
trap 'rm -f -- "$SECRETS"; rmdir -- "$TMP"' EXIT
jq -n '{CF_API_TOKEN: env.CF_API_TOKEN}' > "$SECRETS"
# Supply encrypted secret bindings in the same deploy, including on a fresh Worker.
npx --no-install wrangler deploy --config="$DDNS_WRANGLER_CONFIG" --secrets-file="$SECRETS" --keep-vars
