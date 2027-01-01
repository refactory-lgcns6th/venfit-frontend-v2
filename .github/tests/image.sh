#!/usr/bin/env bash
# 이미지를 클러스터와 같은 조건(UID 10001, 읽기 전용, /tmp만 쓰기)으로 띄워 확인함. 실행: bash .github/tests/image.sh <이미지>
set -euo pipefail
id=$(docker run -d --user 10001:10001 --read-only --tmpfs /tmp --cap-drop ALL -p 127.0.0.1::8080 "$1")
trap 'docker logs "$id"; docker rm -f "$id" >/dev/null' EXIT
url="http://$(docker port "$id" 8080)"
curl -fsS --retry 10 --retry-all-errors --retry-delay 1 -o /dev/null "$url/readyz"

expect() { # 경로, 기대 상태 코드, 본문에 있어야 할 글(선택)
  local code body
  body=$(curl -sS -w '\n%{http_code}' "$url$1"); code=${body##*$'\n'}
  if [ "$code" != "$2" ] || [[ "$body" != *"${3-}"* ]]; then echo "실패: $1 → $code (기대 $2 ${3-})"; exit 1; fi
}
expect /healthz 200
expect / 200 'id="root"'
expect '/chat/1?token=secret' 200 'id="root"'
expect /assets/none.js 404
# 본문이 너무 큰 요청은 nginx 오류 로그에 요청 줄이 남기 쉬움
head -c 2000000 /dev/zero | curl -sS -o /dev/null --data-binary @- "$url/chat/1?token=secret" || true
curl -fsSI "$url/" | grep -qi '^content-security-policy:' || { echo '실패: 보안 헤더 없음'; exit 1; }

logs=$(docker logs "$id" 2>/dev/null)
echo "$logs" | jq -es 'length > 0 and all(.[]; .service == "frontend" and (.status | type) == "number")' >/dev/null || { echo '실패: 로그가 JSON 한 줄이 아님'; exit 1; }
if docker logs "$id" 2>&1 | grep secret; then echo '실패: 검색어가 로그에 남음'; exit 1; fi
echo 통과
