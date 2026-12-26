#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
export DDNS_ENV=staging DDNS_WRANGLER_CONFIG="$PWD/wrangler.deploy.jsonc"
[[ $(jq -r '.vars.DDNS_ENVIRONMENT' "$DDNS_WRANGLER_CONFIG") == staging ]]
: "${CF_API_TOKEN:?staging DNS token required}"
DOMAIN=$(jq -er '.zone_map | keys_unsorted[0]' config.deploy.json)
ZONE=$(jq -er --arg name "$DOMAIN" '.zone_map[$name]' config.deploy.json)
USER="ci-$(od -An -N8 -tx1 /dev/urandom | tr -d '[:space:]')"
HOST="$USER.$DOMAIN"
URL="https://ddns.$DOMAIN/nic/update"
ONBOARD="https://onboard-ddns.$DOMAIN"
API="https://api.cloudflare.com/client/v4/zones/$ZONE/dns_records"
KV_ID=$(jq -er '.kv_namespaces[0].id' "$DDNS_WRANGLER_CONFIG")
TMP=$(mktemp -d)
DNS() { curl -fsS --max-time 20 -H "Authorization: Bearer $CF_API_TOKEN" "$@"; }
records() { DNS "$API?name.exact=$HOST"; }
cleanup() {
  local exit_code=$? clean=0 ids
  ids=$(records | jq -r --arg host "$HOST" 'if .success then .result[] | select(.name == $host and (.type == "A" or .type == "AAAA")) | .id else error("lookup failed") end') || clean=1
  for record in $ids; do DNS -X DELETE "$API/$record" | jq -e '.success == true' >/dev/null || clean=1; done
  npx --no-install wrangler kv key delete "user:$USER" --namespace-id="$KV_ID" --remote --config="$DDNS_WRANGLER_CONFIG" >/dev/null || clean=1
  npx --no-install wrangler d1 execute ONBOARD_DB --config="$DDNS_WRANGLER_CONFIG" --remote \
    --command="DELETE FROM onboarding WHERE username = '$USER'" >/dev/null || clean=1
  rm -f -- "$TMP/body"; rmdir -- "$TMP"
  if (( clean )); then echo 'Staging fixture cleanup failed.' >&2; fi
  if (( exit_code )); then exit "$exit_code"; fi
  exit "$clean"
}
trap cleanup EXIT

PIN=$(bash scripts/ddns-admin.sh invite "$USER" 1 | awk '/^PIN:/ {print $2}')
[[ "$PIN" =~ ^[0-9]{8}$ ]]
RETRY=$(od -An -N32 -tx1 /dev/urandom | tr -d '[:space:]')
BODY=$(jq -nc --arg u "$USER" --arg p "$PIN" --arg r "$RETRY" '{username:$u,pin:$p,mode:"token",retryKey:$r}')
# Allow time for new custom domains, Worker deployment, and certificate provisioning.
for ((i=0; i<24; i++)); do
  code=$(curl -sS --max-time 10 -o "$TMP/body" -w '%{http_code}' "$ONBOARD/" || true)
  [[ "$code" == 200 ]] && break
  sleep 5
done
[[ "$code" == 200 ]]
code=$(curl -sS --max-time 20 -o "$TMP/body" -w '%{http_code}' -H 'Content-Type: application/json' -d "$BODY" "$ONBOARD/onboard")
[[ "$code" == 200 ]]
TOKEN=$(jq -er '.secret | select(test("^[A-Za-z0-9]{16}$"))' "$TMP/body")
printf '::add-mask::%s\n' "$TOKEN"
# A new registration attempt cannot redeem the same invitation again.
code=$(curl -sS --max-time 20 -o "$TMP/body" -w '%{http_code}' -H 'Content-Type: application/json' \
  -d "$(jq -c 'del(.retryKey)' <<<"$BODY")" "$ONBOARD/onboard")
[[ "$code" == 403 ]]
bash scripts/ddns-admin.sh allow-exact "$USER" "$HOST" >/dev/null

update() { curl -fsS --max-time 20 -u "$USER:$TOKEN" "$URL?hostname=$HOST&$1"; }
assert_records() {
  records | jq -e --arg host "$HOST" --arg a "$1" --arg aaaa "$2" '
    .success == true and ([.result[] | select(.name == $host) | [.type,.content]] | sort) ==
    ([(if $a == "" then empty else ["A",$a] end), (if $aaaa == "" then empty else ["AAAA",$aaaa] end)] | sort)' >/dev/null
}
# KV ACL propagation may lag the control-plane write. Retry the same idempotent desired state.
for ((i=0; i<18; i++)); do
  answer=$(update 'ip=192.0.2.10&ipv6=2001:db8::10' 2>/dev/null || true)
  [[ "$answer" == 'good 192.0.2.10 2001:db8::10' || "$answer" == 'nochg 192.0.2.10 2001:db8::10' ]] && break
  sleep 5
done
[[ "$answer" == 'good 192.0.2.10 2001:db8::10' || "$answer" == 'nochg 192.0.2.10 2001:db8::10' ]]
assert_records '192.0.2.10' '2001:db8::10'
[[ $(update 'myip=192.0.2.11') == 'good 192.0.2.11' ]]
assert_records '192.0.2.11' '2001:db8::10'
[[ $(update 'myip=192.0.2.11') == 'nochg 192.0.2.11' ]]
[[ $(update 'ip=&ipv6=') == good ]]
assert_records '' ''
echo 'Staging onboarding and DNS create/update/preserve/delete verified.'
