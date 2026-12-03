#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
cd "$(dirname "$0")"

if [[ ! -f .env ]]; then
  echo ".env not found. Run ./setup.sh first."
  exit 1
fi

mkdir -p logs .run
PIDS=()

cleanup() {
  trap - INT TERM EXIT
  echo
  echo "Stopping bridge services..."
  # Stop restart loops first so they cannot respawn children during cleanup.
  for pid in "${PIDS[@]:-}"; do kill "$pid" 2>/dev/null || true; done
  # Then stop the actual supervised service processes.
  for pidfile in .run/*.pid; do
    [[ -f "$pidfile" ]] || continue
    pid="$(cat "$pidfile" 2>/dev/null || true)"
    [[ -n "$pid" ]] && kill "$pid" 2>/dev/null || true
  done
  sleep 1
  for pidfile in .run/*.pid; do
    [[ -f "$pidfile" ]] || continue
    pid="$(cat "$pidfile" 2>/dev/null || true)"
    [[ -n "$pid" ]] && kill -9 "$pid" 2>/dev/null || true
  done
  rm -f .run/*.pid
  exit 0
}
trap cleanup INT TERM EXIT

run_guarded() {
  local name="$1"
  shift
  while true; do
    echo "[$(date '+%F %T')] Starting $name" >> "logs/$name.log"
    "$@" >> "logs/$name.log" 2>&1 &
    local child=$!
    echo "$child" > ".run/$name.pid"
    wait "$child" || true
    rm -f ".run/$name.pid"
    echo "[$(date '+%F %T')] $name exited; retrying in 3 seconds" | tee -a "logs/$name.log"
    sleep 3
  done
}

run_guarded mcp node --env-file=.env src/server.js &
PIDS+=("$!")
sleep 2
run_guarded gateway node src/public-gateway.js &
PIDS+=("$!")
sleep 2

if command -v cloudflared >/dev/null 2>&1; then
  run_guarded tunnel cloudflared tunnel --protocol http2 --url http://127.0.0.1:3334 &
  PIDS+=("$!")
  echo "Cloudflare Quick Tunnel supervisor started."
else
  echo "cloudflared not found; starting local MCP only."
  echo "Install cloudflared and restart this script for remote Claude access."
fi

echo
echo "Termux Claude Bridge supervisor is running."
echo "Local MCP: http://127.0.0.1:3333/mcp"
echo "Public tunnel URL (if enabled): logs/tunnel.log"
echo "Execution mode: automatic (no local approval queue)."
echo "View logs: tail -f logs/mcp.log logs/gateway.log logs/tunnel.log"
echo "Press Ctrl+C to stop supervised services."
wait
