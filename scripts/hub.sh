#!/usr/bin/env bash
set -euo pipefail

SERVER="${HUB_URL:-http://localhost:3738}"
TOKEN="${HUB_TOKEN:-}"

usage() {
  cat <<EOF
Agent Hub CLI — Manage your opencode agent hub

Usage: hub.sh <command> [options]

Commands:
  health                  Check server health
  agents                  List online agents
  tasks [limit]           List recent tasks
  task <id>               Get task details
  deploy                  Deploy to remote server

Options:
  --server <url>    Server URL (default: \$HUB_URL or http://localhost:3738)
  --token <token>   Auth token (default: \$HUB_TOKEN)

Examples:
  hub.sh agents --server http://ailab:3738 --token mytoken
  hub.sh tasks
  hub.sh health
EOF
  exit 1
}

[ $# -eq 0 ] && usage

CMD="$1"
shift

while [ $# -gt 0 ]; do
  case "$1" in
    --server) SERVER="$2"; shift 2 ;;
    --token) TOKEN="$2"; shift 2 ;;
    *) break ;;
  esac
done

api() {
  local method="$1" path="$2"
  local args=(-s -X "$method" "$SERVER$path")
  if [ -n "$TOKEN" ]; then
    args+=(-H "Authorization: Bearer $TOKEN")
  fi
  curl "${args[@]}"
}

case "$CMD" in
  health)
    api GET /health
    echo ""
    ;;
  agents)
    api GET /agents | python3 -c "
import sys,json
d=json.load(sys.stdin)
for a in d.get('agents', []):
    caps = ', '.join(c['name'] for c in a.get('capabilities', []))
    print(f\"  {a['name']:20} {a['status']:8} tasks={a.get('active_tasks',0)}  [{caps}]\")
print(f\"\n{len(d.get('agents', []))} agents online\")
" 2>/dev/null || api GET /agents
    ;;
  tasks)
    query=""
    if [ $# -gt 0 ] && [[ "$1" != --* ]]; then
      query="?limit=$1"
    fi
    api GET "/tasks${query}" | python3 -c "
import sys,json
d=json.load(sys.stdin)
for t in d.get('tasks', []):
    print(f\"  [{t['status']:10}] {t['id'][:8]} {t['title'][:60]}\")
print(f\"\n{len(d.get('tasks', []))} tasks\")
" 2>/dev/null || api GET "/tasks${query}"
    ;;
  task)
    [ $# -lt 1 ] && echo "Usage: hub.sh task <id>" && exit 1
    api GET "/tasks/$1" | python3 -m json.tool 2>/dev/null || api GET "/tasks/$1"
    ;;
  *)
    usage
    ;;
esac
