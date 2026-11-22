#!/usr/bin/env bash
# Purpose: check that a running deployment works.
# Bottom line: run from the project directory. Set BASE_URL to test a remote host.
# Example: BASE_URL=http://127.0.0.1:3000 bash scripts/smoke.sh

set -u

BASE_URL="${BASE_URL:-http://127.0.0.1:${APP_PORT:-3000}}"
PASS=0
FAIL=0

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

ok() {
  PASS=$((PASS + 1))
  printf 'PASS: %s\n' "$1"
}

fail() {
  FAIL=$((FAIL + 1))
  printf 'FAIL: %s\n' "$1"
}

printf 'Smoke test against %s\n' "$BASE_URL"

# 1. Health check.
if curl -fsS "$BASE_URL/health" -o "$TMP/health.json" 2>/dev/null && grep -q '"status":"ok"' "$TMP/health.json"; then
  ok "health endpoint"
else
  fail "health endpoint (is the app running?)"
fi

# 2. Room page and static assets.
if curl -fsS "$BASE_URL/room?room=smoke" -o "$TMP/room.html" 2>/dev/null && grep -q "Shared text" "$TMP/room.html"; then
  ok "room page"
else
  fail "room page"
fi

for asset in styles.css app.js; do
  if curl -fsS -o /dev/null "$BASE_URL/$asset" 2>/dev/null; then
    ok "static asset $asset"
  else
    fail "static asset $asset"
  fi
done

# 3. Session and avatar.
SESSION_JSON="$(curl -fsS "$BASE_URL/api/session" 2>/dev/null)"
SESSION_ID="$(printf '%s' "$SESSION_JSON" | sed -n 's/.*"sessionId":"\([^"]*\)".*/\1/p')"
AVATAR_URL="$(printf '%s' "$SESSION_JSON" | sed -n 's/.*"avatarUrl":"\([^"]*\)".*/\1/p')"

if printf '%s' "$SESSION_ID" | grep -qiE '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; then
  ok "session created"
else
  fail "session created"
fi

AVATAR_STATUS="$(curl -s -o "$TMP/avatar.svg" -w '%{http_code}' "$BASE_URL$AVATAR_URL" 2>/dev/null)"
if [ "$AVATAR_STATUS" = "200" ] && grep -q "<svg" "$TMP/avatar.svg"; then
  ok "avatar served"
else
  fail "avatar served"
fi

# Same cookie returns the same session.
SECOND_JSON="$(curl -fsS -H "Cookie: ste_session=$SESSION_ID" "$BASE_URL/api/session" 2>/dev/null)"
SECOND_ID="$(printf '%s' "$SECOND_JSON" | sed -n 's/.*"sessionId":"\([^"]*\)".*/\1/p')"
if [ -n "$SECOND_ID" ] && [ "$SECOND_ID" = "$SESSION_ID" ]; then
  ok "session cookie reuse"
else
  fail "session cookie reuse"
fi

# A malformed cookie is replaced with a fresh UUID session.
BAD_JSON="$(curl -fsS -H "Cookie: ste_session=not-a-uuid" "$BASE_URL/api/session" 2>/dev/null)"
BAD_ID="$(printf '%s' "$BAD_JSON" | sed -n 's/.*"sessionId":"\([^"]*\)".*/\1/p')"
if printf '%s' "$BAD_ID" | grep -qiE '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' && [ "$BAD_ID" != "$SESSION_ID" ]; then
  ok "malformed cookie replaced"
else
  fail "malformed cookie replaced"
fi

# 4. File upload, download, and delete round trip.
printf 'smoke payload\n' > "$TMP/payload.txt"
UPLOADED="$(curl -fsS -X POST "$BASE_URL/upload/smoke-room?tz=UTC" -F "file=@$TMP/payload.txt" 2>/dev/null)"
FILE_ID="$(printf '%s' "$UPLOADED" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')"

if [ -n "$FILE_ID" ]; then
  ok "file upload"
else
  fail "file upload"
fi

if printf '%s' "$FILE_ID" | grep -qE '^[0-9]{4}_[0-9]{2}_[0-9]{2}-[0-9]{6}-[0-9]{3}[A-Za-z0-9]+_payload\.txt$'; then
  ok "upload name has a user local time stamp"
else
  fail "upload name has a user local time stamp"
fi

DOWNLOADED="$(curl -fsS "$BASE_URL/uploads/$FILE_ID" 2>/dev/null)"
if [ "$DOWNLOADED" = "smoke payload" ]; then
  ok "file download"
else
  fail "file download"
fi

DELETE_STATUS="$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$BASE_URL/delete/smoke-room/$FILE_ID" 2>/dev/null)"
if [ "$DELETE_STATUS" = "200" ]; then
  ok "file delete"
else
  fail "file delete"
fi

printf 'Result: %d passed, %d failed.\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
