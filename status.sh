#!/data/data/com.termux/files/usr/bin/bash
set -u
cd "$(dirname "$0")"
echo "== Local health =="
curl -sS --max-time 3 http://127.0.0.1:3333/health || true
echo
echo
echo "== Processes =="
for name in mcp gateway tunnel; do
  pidfile=".run/$name.pid"
  if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
    echo "$name: running (PID $(cat "$pidfile"))"
  else
    echo "$name: not running"
  fi
done
echo
echo "== Recent tunnel output =="
tail -n 15 logs/tunnel.log 2>/dev/null || true
