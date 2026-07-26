#!/usr/bin/env bash
# End-to-end smoke test for the OAuth-user MCP route (server/api/mcp).
# Drives the full flow against a running `pnpm dev`: dev auto-login ->
# dynamic client registration -> consent -> token exchange -> MCP
# initialize (capturing Mcp-Session-Id) -> notifications/initialized ->
# tools/list -> tools/call (read + destructive-without-confirmToken) ->
# prompts/list -> resources/list.
set -u
BASE=${BASE:-http://localhost:9999}
RESOURCE="$BASE/api/mcp"
RURI="http://localhost:5599/callback"
jar=$(mktemp)
trap 'rm -f "$jar"' EXIT

VERIFIER=$(python3 -c "import secrets,base64;print(base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b'=').decode())")
CHALLENGE=$(python3 -c "import hashlib,base64,sys;v=sys.argv[1].encode();print(base64.urlsafe_b64encode(hashlib.sha256(v).digest()).rstrip(b'=').decode())" "$VERIFIER")

echo "=== 1. dev auto-login ==="
curl -s -c "$jar" -X POST "$BASE/api/dev/auto-login" -w " [%{http_code}]\n"

echo "=== 2. DCR ==="
REG=$(curl -s -X POST "$BASE/api/oauth/register" -H 'content-type: application/json' \
  -d '{"client_name":"e2e","redirect_uris":["http://localhost:5599/callback"]}')
CID=$(printf '%s' "$REG" | python3 -c "import sys,json;print(json.load(sys.stdin)['client_id'])")
SCOPE_REG=$(printf '%s' "$REG" | python3 -c "import sys,json;print(json.load(sys.stdin)['scope'])")
echo "client_id=$CID"
echo "registered scope=$SCOPE_REG"

echo "=== 3. consent approve -> auth code ==="
CONSENT=$(curl -s -i -b "$jar" -X POST "$BASE/api/oauth/consent" \
  -H 'content-type: application/json' -H "origin: $BASE" \
  -d "{\"response_type\":\"code\",\"client_id\":\"$CID\",\"redirect_uri\":\"$RURI\",\"code_challenge\":\"$CHALLENGE\",\"code_challenge_method\":\"S256\",\"state\":\"xyz\",\"scope\":\"$SCOPE_REG\",\"resource\":\"$RESOURCE\",\"decision\":\"approve\"}")
CODE=$(printf '%s' "$CONSENT" | tr -d '\r' | grep -i '^location:' | sed -E 's/.*[?&]code=([^&]+).*/\1/')
echo "auth code=${CODE:0:16}..."

echo "=== 4. token exchange (authorization_code + PKCE) ==="
TOKENRES=$(curl -s -X POST "$BASE/api/oauth/token" -H 'content-type: application/json' \
  -d "{\"grant_type\":\"authorization_code\",\"code\":\"$CODE\",\"redirect_uri\":\"$RURI\",\"client_id\":\"$CID\",\"code_verifier\":\"$VERIFIER\",\"resource\":\"$RESOURCE\"}")
AT=$(printf '%s' "$TOKENRES" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d.get('access_token',''))")
echo "token scope=$(printf '%s' "$TOKENRES" | python3 -c "import sys,json;print(json.load(sys.stdin).get('scope','ERR'))")"
echo "access_token len=${#AT}"

# All subsequent calls carry the session id captured from `initialize`
# (below) via the `mcp-session-id` header — the route provisions a brand
# new session for any request that omits it (server/utils/mcp/user/session.ts).
SID=""
mcp() {
  local hdr=()
  if [ -n "$SID" ]; then
    hdr=(-H "mcp-session-id: $SID")
  fi
  curl -s -X POST "$BASE/api/mcp" -H "authorization: Bearer $AT" "${hdr[@]}" \
    -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
    -w "\n[http %{http_code}]\n" -d "$1"
}

echo "=== 5. MCP initialize (capture Mcp-Session-Id) ==="
INIT_HEADERS=$(curl -s -D - -o /tmp/mcp-e2e-init-body.json -X POST "$BASE/api/mcp" \
  -H "authorization: Bearer $AT" -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"e2e","version":"0"}}}')
SID=$(printf '%s' "$INIT_HEADERS" | tr -d '\r' | awk 'tolower($1)=="mcp-session-id:"{print $2}')
echo "session=$SID"
cat /tmp/mcp-e2e-init-body.json
echo

if [ -z "$SID" ]; then
  echo "FATAL: no Mcp-Session-Id returned from initialize" >&2
  exit 1
fi

echo "=== 6. MCP notifications/initialized (expect 202 no body) ==="
mcp '{"jsonrpc":"2.0","method":"notifications/initialized"}'

echo "=== 7. MCP tools/list (expect 10 tools) ==="
mcp '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

echo "=== 8. MCP tools/call rankheld_list_projects ==="
mcp '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"rankheld_list_projects","arguments":{"limit":5}}}'

echo "=== 9. MCP tools/call rankheld_create_annotation WITHOUT confirmToken (expect requiresConfirmation envelope) ==="
mcp '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"rankheld_create_annotation","arguments":{"project_cuid":"does-not-exist","date":"2026-01-01","note":"e2e probe"}}}'

echo "=== 10. MCP prompts/list ==="
mcp '{"jsonrpc":"2.0","id":5,"method":"prompts/list"}'

echo "=== 11. MCP resources/templates/list ==="
mcp '{"jsonrpc":"2.0","id":6,"method":"resources/templates/list"}'

echo "=== 12. unknown tool (expect error) ==="
mcp '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"nope","arguments":{}}}'
