#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail

cd "$(dirname "$0")"
PROJECT_DIR="$PWD"

if ! command -v pkg >/dev/null 2>&1; then
  echo "This installer is intended for Termux. Open it inside Termux."
  exit 1
fi

echo "[1/5] Installing required Termux packages..."
pkg update -y
pkg install -y nodejs-lts git openssl curl

command -v node >/dev/null 2>&1 || {
  echo "Node.js installation failed. Try: pkg install nodejs"
  exit 1
}
command -v openssl >/dev/null 2>&1 || {
  echo "OpenSSL installation failed."
  exit 1
}

echo "[2/5] Installing Node dependencies..."
npm ci

echo "[3/5] Creating private credentials..."
if [[ ! -f .env ]]; then
  MCP_TOKEN="$(openssl rand -hex 32)"
  ADMIN_TOKEN="$(openssl rand -hex 32)"
  umask 077
  {
    printf 'MCP_TOKEN=%s\n' "$MCP_TOKEN"
    printf 'ADMIN_TOKEN=%s\n' "$ADMIN_TOKEN"
  } > .env
  chmod 600 .env
  echo "Created .env with fresh random credentials."
else
  chmod 600 .env
  echo "Existing .env preserved; credentials were not rotated."
fi

echo "[4/5] Creating workspace and runtime folders..."
mkdir -p workspace logs .run
chmod 700 workspace .run

echo "[5/5] Checking optional Cloudflare Tunnel..."
if command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared found: $(cloudflared --version 2>&1 | head -n 1)"
else
  echo "cloudflared is not installed."
  echo "Install it using the current Termux package instructions if you want remote Claude access."
  echo "The local MCP server can still be used without a tunnel."
fi

echo
echo "Setup complete."
echo "Start everything with: ./start.sh"
echo "Approve requests in another Termux session with: ./approve.sh list"
