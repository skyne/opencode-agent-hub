#!/bin/bash
set -euo pipefail

SERVER="ailab"
REMOTE_DIR="~/opencode-agent-hub"
AUTH_TOKEN="${AUTH_TOKEN:-change-me-to-a-secret}"

echo "=== Deploying agent-hub to $SERVER ==="

tar czf - . --exclude=node_modules --exclude=data --exclude=.git | ssh "$SERVER" "mkdir -p $REMOTE_DIR && tar xzf - -C $REMOTE_DIR"
echo "  Files copied"

ssh "$SERVER" "cd $REMOTE_DIR && npm install 2>&1 | tail -1"
echo "  Dependencies installed"

ssh "$SERVER" "sudo systemctl restart agent-hub" 2>/dev/null || ssh "$SERVER" "nohup bun run $REMOTE_DIR/src/index.ts > $REMOTE_DIR/hub.log 2>&1 &"
echo "  Server started"

sleep 2
ssh "$SERVER" "curl -s http://localhost:3738/health"
echo ""
echo "=== Deploy complete ==="
