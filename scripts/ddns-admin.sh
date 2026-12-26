#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<EOF
Usage: DDNS_ENV=staging|production DDNS_WRANGLER_CONFIG=/path/to/target.json
       $(basename "$0") <command> [arguments]

Commands:
  seed-config [config.json]             Load config.json into KV (config:settings & zone:map)
  invite <username> [ttl_hours]         Generate an 8-digit PIN invite (default: 24h)
  allow-exact <username> <fqdn>         Authorize an exact hostname (e.g., kb.example.com)
  allow-suffix <username> <suffix>      Authorize a domain suffix (e.g., .vpn.example.net)
  revoke-host <username> <host_or_suf>  Remove a hostname or suffix from a user
  show-user <username>                  Display a user's hostname authorizations
  list-users                            List all registered users
  list-invites                          List all active pending invites
  audit [limit]                         Fetch and format recent audit logs (default: 10)
EOF
  exit 1
}

[[ $# -lt 1 || "$1" == --help ]] && usage
case "${DDNS_ENV:-}" in staging|production) ;; *) echo "Set DDNS_ENV to staging or production." >&2; exit 2 ;; esac
CONFIG="${DDNS_WRANGLER_CONFIG:-}"
[[ -f "$CONFIG" ]] || { echo "Set DDNS_WRANGLER_CONFIG to a deployment JSON file." >&2; exit 2; }
KV_ID=$(jq -er '[.kv_namespaces[] | select(.binding == "KV") | .id] | select(length == 1) | .[0] | select(test("^[0-9a-f]{32}$") and . != ("0" * 32))' "$CONFIG")
jq -er '[.d1_databases[] | select(.binding == "ONBOARD_DB") | .database_id] | select(length == 1) | .[0] | select(test("^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$") and . != "00000000-0000-0000-0000-000000000000")' "$CONFIG" >/dev/null
ACCOUNT_ID=$(jq -er '.account_id | select(test("^[0-9a-f]{32}$"))' "$CONFIG")
if [[ -n "${CLOUDFLARE_ACCOUNT_ID:-}" && "$CLOUDFLARE_ACCOUNT_ID" != "$ACCOUNT_ID" ]]; then
  echo "Account environment does not match the selected config." >&2; exit 2
fi
if [[ $(jq -er '.vars.DDNS_ENVIRONMENT' "$CONFIG") != "$DDNS_ENV" ]]; then
  echo "Config is not for the selected environment." >&2; exit 2
fi
export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID"
TARGET_ARGS=(--config="$CONFIG" --namespace-id="$KV_ID" --remote)
# D1 commands use the exact ONBOARD_DB binding from this explicit, validated config.
d1() {
  npx --no-install wrangler d1 execute ONBOARD_DB --config="$CONFIG" --remote --json --command="$1" |
    jq -ec 'if length == 1 and .[0].success == true then .[0].results else error("D1 query failed") end'
}
kv_read_user() {
  local keys
  keys=$(npx --no-install wrangler kv key list --prefix="user:$1" "${TARGET_ARGS[@]}") || return
  if jq -e --arg key "user:$1" 'any(.[]; .name == $key)' <<<"$keys" >/dev/null; then
    npx --no-install wrangler kv key get "user:$1" --text "${TARGET_ARGS[@]}"
  fi
}
normalize_user() {
  local username="${1,,}"
  [[ "$username" =~ ^[a-z0-9_-]{2,32}$ ]] || { echo "Invalid username." >&2; return 2; }
  printf '%s' "$username"
}
read_acl() {
  local raw enrolled
  raw=$(kv_read_user "$1") || return
  if [[ -n "$raw" ]]; then printf '%s' "$raw"; return; fi
  enrolled=$(d1 "SELECT username FROM onboarding WHERE username = '$1' AND secret_hash IS NOT NULL") || return
  jq -e 'length == 1' <<<"$enrolled" >/dev/null || { echo "User '$1' not found." >&2; return 1; }
  jq -nc --arg id "$1" '{id: $id, allowed_exact: [], allowed_suffixes: []}'
}
CMD="$1"
shift

case "$CMD" in
  seed-config)
    FILE="${1:-config.json}"
    [[ -f "$FILE" ]] || { echo "Error: Config file '$FILE' not found." >&2; exit 1; }
    # Strip _comment_* keys and zone_map object before writing config:settings
    SETTINGS_JSON=$(jq -c 'with_entries(select(.key | startswith("_comment") | not)) | del(.zone_map)' "$FILE")
    npx --no-install wrangler kv key put "config:settings" "$SETTINGS_JSON" "${TARGET_ARGS[@]}"
    echo "Seeded config:settings from $FILE"

    # If zone_map is defined in the config file, seed zone:map automatically
    if jq -e '.zone_map and (.zone_map | type == "object")' "$FILE" >/dev/null 2>&1; then
      ZONE_MAP_JSON=$(jq -c '.zone_map' "$FILE")
      npx --no-install wrangler kv key put "zone:map" "$ZONE_MAP_JSON" "${TARGET_ARGS[@]}"
      echo "Seeded zone:map from $FILE"
    fi
    ;;

  invite)
    USER=$(normalize_user "${1:-}")
    TTL_HOURS="${2:-24}"
    [[ "$TTL_HOURS" =~ ^[1-9][0-9]{0,2}$ ]] || { echo "TTL must be an integer (1–720 hours)." >&2; exit 2; }
    (( TTL_HOURS <= 720 )) || { echo "TTL must not exceed 720 hours." >&2; exit 2; }
    LEGACY=$(kv_read_user "$USER")
    if [[ -n "$LEGACY" ]] && jq -e 'has("secret_hash")' <<<"$LEGACY" >/dev/null; then
      echo "User already exists." >&2; exit 1
    fi
    # Uniform sampling from 32 bits (discard values above the last full range).
    while :; do
      SAMPLE=$(od -An -N4 -tu4 /dev/urandom | tr -d '[:space:]')
      (( SAMPLE < 4200000000 )) && break
    done
    printf -v PIN '%08d' "$((SAMPLE % 100000000))"
    INVITE_ID=$(od -An -N16 -tx1 /dev/urandom | tr -d '[:space:]')
    EXP_MS=$(( ( $(date +%s) + TTL_HOURS * 3600 ) * 1000 ))
    RESULT=$(d1 "INSERT INTO onboarding (username, invite_id, pin, expires_at)
      VALUES ('$USER', '$INVITE_ID', '$PIN', $EXP_MS)
      ON CONFLICT (username) DO UPDATE SET invite_id = excluded.invite_id, pin = excluded.pin,
        expires_at = excluded.expires_at, attempts = 0 WHERE onboarding.secret_hash IS NULL
      RETURNING username")
    jq -e 'length == 1' <<<"$RESULT" >/dev/null || { echo "User already exists." >&2; exit 1; }
    printf 'Invite created for %s\nPIN: %s\nExpires in: %s hours\n' "$USER" "$PIN" "$TTL_HOURS"
    ;;

  allow-exact|allow-suffix)
    USER="${1:-}"
    TARGET="${2:-}"
    [[ -z "$USER" || -z "$TARGET" ]] && { echo "Error: username and target required"; usage; }
    USER=$(normalize_user "$USER")
    TARGET="${TARGET,,}"
    TARGET="${TARGET%.}"
    KEY="user:${USER}"

    RAW=$(read_acl "$USER")

    if [[ "$CMD" == "allow-exact" ]]; then
      UPDATED=$(echo "$RAW" | jq --arg h "$TARGET" '.allowed_exact = ((.allowed_exact + [$h]) | unique)')
    else
      UPDATED=$(echo "$RAW" | jq --arg s "$TARGET" '.allowed_suffixes = ((.allowed_suffixes + [($s | ltrimstr("."))]) | map(ltrimstr(".")) | unique)')
    fi

    npx --no-install wrangler kv key put "$KEY" "$UPDATED" "${TARGET_ARGS[@]}" > /dev/null
    echo "$UPDATED" | jq '{id, allowed_exact, allowed_suffixes}'
    ;;

  revoke-host)
    USER="${1:-}"
    TARGET="${2:-}"
    [[ -z "$USER" || -z "$TARGET" ]] && { echo "Error: username and target required"; usage; }
    USER=$(normalize_user "$USER")
    TARGET="${TARGET,,}"
    TARGET="${TARGET%.}"
    KEY="user:${USER}"

    RAW=$(read_acl "$USER")

    UPDATED=$(echo "$RAW" | jq --arg t "$TARGET" '.allowed_exact -= [$t] | .allowed_suffixes -= [$t, ($t | ltrimstr(".")), ("." + ($t | ltrimstr(".")))]')
    npx --no-install wrangler kv key put "$KEY" "$UPDATED" "${TARGET_ARGS[@]}" > /dev/null
    echo "$UPDATED" | jq '{id, allowed_exact, allowed_suffixes}'
    ;;

  show-user)
    USER="${1:-}"
    [[ -z "$USER" ]] && { echo "Error: username required"; usage; }
    USER=$(normalize_user "$USER")
    read_acl "$USER" | jq '{id, allowed_exact, allowed_suffixes}'
    ;;

  list-users)
    USERS=$(npx --no-install wrangler kv key list --prefix="user:" "${TARGET_ARGS[@]}" | jq -r '.[].name | ltrimstr("user:")')
    ENROLLED=$(d1 "SELECT username FROM onboarding WHERE secret_hash IS NOT NULL" | jq -r '.[].username')
    printf '%s\n%s\n' "$USERS" "$ENROLLED" | sed '/^$/d' | sort -u
    ;;

  list-invites)
    d1 "SELECT username, expires_at, attempts FROM onboarding WHERE pin IS NOT NULL AND expires_at > $(date +%s)000 ORDER BY username"
    ;;

  audit)
    LIMIT="${1:-10}"
    [[ "$LIMIT" =~ ^[1-9][0-9]{0,3}$ ]] || { echo "Invalid audit limit." >&2; exit 2; }
    KEYS=$(npx --no-install wrangler kv key list --prefix="audit:" "${TARGET_ARGS[@]}" | jq -r "sort_by(.name) | reverse | .[:${LIMIT}][].name")
    for k in $KEYS; do
      npx --no-install wrangler kv key get "$k" --text "${TARGET_ARGS[@]}" | jq -c .
    done
    ;;

  *)
    usage
    ;;
esac