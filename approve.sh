#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
cd "$(dirname "$0")"
if [[ ! -f .env ]]; then
  echo ".env not found. Run ./setup.sh first."
  exit 1
fi
exec node --env-file=.env src/approve.js "${@:-list}"
