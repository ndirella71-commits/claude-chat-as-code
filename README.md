# Termux Claude Bridge

Connect Claude to **your own Android phone** through Termux and the Model Context Protocol (MCP).

The bridge runs on your phone. GitHub is only used to download and update the project; it does **not** host your MCP server or execute your commands.

## What it provides

| Tool | What it does |
|---|---|
| `list_files` | List files inside the bridge workspace |
| `read_file` | Read UTF-8 text files (up to 256 KB) |
| `write_file` | Create or replace workspace text files (up to 256 KB) |
| `run_command` | Request a shell command; requires local approval |
| `start_process` | Start a persistent process; requires local approval |
| `process_output` | Read persistent-process output and status |
| `write_stdin` | Send input to a process; requires local approval |
| `stop_process` | Stop a process; requires local approval |

File tools are restricted to the bridge workspace. Shell commands run as the Termux app user, with that user's Android/Termux permissions. **This is not an operating-system sandbox.** Approval is a confirmation step, not a security boundary against malicious commands after approval.

## Requirements

- Android phone with [Termux](https://github.com/termux/termux-app) installed. Prefer the current F-Droid or GitHub release; avoid mixing Termux and add-on apps from different sources.
- Internet access.
- A current Node.js version supported by the MCP SDK (Node.js 18 or newer; Node.js LTS recommended).
- `cloudflared` installed for remote access through a Cloudflare Quick Tunnel.
- A Claude account/client that supports remote MCP connectors.

## Install

Open Termux and run:

```bash
pkg update -y
pkg install -y git nodejs-lts openssl curl
git clone https://github.com/OWNER/REPOSITORY.git termux-claude-bridge
cd termux-claude-bridge
chmod +x setup.sh start.sh approve.sh status.sh termux-boot/start-bridge
./setup.sh
```

Replace `OWNER/REPOSITORY` with the actual public GitHub repository path.

The setup script installs Node dependencies, creates a private `.env` containing two independent random 256-bit tokens, and creates the workspace/log directories. It preserves an existing `.env` during recovery.

### Install Cloudflare Tunnel

The bridge uses a Cloudflare Quick Tunnel, so you do not need to own a domain. First try `pkg install cloudflared`. If your Termux repository does not provide it for your device, use the official Cloudflare `cloudflared` release/build instructions for Android ARM64. Verify:

```bash
cloudflared --version
```

Cloudflare controls Quick Tunnel availability and URL assignment. Quick Tunnel URLs are temporary and can change when the tunnel process restarts.

## Start

```bash
./start.sh
```

This supervises and restarts the MCP server, local gateway, and Cloudflare Tunnel if one exits. Keep this Termux session alive while using the bridge.

The public tunnel URL is printed into:

```bash
tail -f logs/tunnel.log
```

Your Claude MCP endpoint is:

```text
https://YOUR-QUICK-TUNNEL.trycloudflare.com/mcp
```

Use the actual URL printed by `cloudflared`.

**Important:** If Cloudflare assigns a new URL after a tunnel restart, update the endpoint in your Claude connector. This project does not promise a permanent Quick Tunnel URL.

## Connect Claude

In Claude, add a remote MCP/custom connector using:

- **Transport:** Streamable HTTP (if the client asks)
- **URL:** your Quick Tunnel URL ending in `/mcp`
- **Authentication header:** `x-api-key`
- **Header value:** the `MCP_TOKEN` value from your private `.env`

Do not paste `ADMIN_TOKEN` into Claude. It is only for local approval operations.

Keep `.env` private. Do not post tokens in issues, screenshots, logs, or chat.

## Approve commands locally

Open a second Termux session (or split session) and run:

```bash
cd ~/termux-claude-bridge
./approve.sh list
./approve.sh approve REQUEST_ID
```

To reject:

```bash
./approve.sh reject REQUEST_ID
```

Each command, persistent process start, process input, and process stop request requires approval. Requests expire after two minutes.

## Check status and logs

```bash
./status.sh
tail -f logs/mcp.log
tail -f logs/gateway.log
tail -f logs/tunnel.log
```

The gateway listens only on `127.0.0.1:3334` and forwards only `POST /mcp` to the MCP server. It does not forward `/admin` or `/health`.

## Keep Android from killing Termux

Android vendors may aggressively stop background processes.

1. Android Settings → Apps → Termux → Battery → set to **Unrestricted** (wording varies by Android version).
2. Allow background activity if your device offers that option.
3. Keep Termux's notification visible if your Android build provides a persistent-session notification.
4. While the bridge is running, you can use `termux-wake-lock` to reduce sleep-related interruptions. This increases battery use; release it with `termux-wake-unlock` when finished.

### Optional: start after reboot

Install the matching Termux:Boot add-on from the same source as Termux. Open Termux:Boot once after installation.

Then:

```bash
mkdir -p ~/.termux/boot
cp ~/termux-claude-bridge/termux-boot/start-bridge ~/.termux/boot/99-claude-bridge
chmod +x ~/.termux/boot/99-claude-bridge
```

This starts the supervisor after boot. Android battery policies may still stop it. Check logs after reboot.

## Recovery and updates

From the project directory:

```bash
git pull --ff-only
./setup.sh
```

`setup.sh` uses `npm ci` and preserves your existing `.env`. It does not overwrite your workspace. Stop the running supervisor with Ctrl+C before updating.

If the project directory is missing, clone it again and run setup. Restore your own `.env` backup if you have one; otherwise setup will generate new tokens, and you must update the Claude connector with the new `MCP_TOKEN`.

Back up private configuration securely:

```bash
cp .env ~/bridge-env-backup
chmod 600 ~/bridge-env-backup
```

Do not upload that backup to GitHub.

## Tests

Local MCP test (requires the server running):

```bash
npm run test:local
```

Persistent process test (requires approval in another Termux session):

```bash
npm run test:process
```

Public endpoint test:

```bash
MCP_URL="https://YOUR-QUICK-TUNNEL.trycloudflare.com/mcp" \
MCP_TOKEN="$(grep '^MCP_TOKEN=' .env | cut -d= -f2-)" \
node test-public-mcp.js
```

## Security notes

- The MCP server and gateway bind to loopback (`127.0.0.1`).
- The public gateway forwards only `POST /mcp`; admin and health routes are not exposed through it.
- MCP and admin credentials are separate and compared using a timing-safe comparison.
- Keep your `MCP_TOKEN` private. Anyone who obtains it can use the MCP tools exposed by your server.
- Shell commands execute with the permissions of your Termux app user. Approval does not make arbitrary shell commands safe.
- Do not run this on a device containing sensitive data unless you understand and accept the risks.
- This project is provided as-is. Review code before running it.

## Troubleshooting

**`MCP_TOKEN missing or invalid` / `ADMIN_TOKEN missing or invalid`**

Run `./setup.sh`. Check that `.env` exists and has both tokens. Do not share the file.

**Claude reports unauthorized / 401**

Check the Claude connector URL ends with `/mcp`, the header is exactly `x-api-key`, and the value is your `MCP_TOKEN` (not `ADMIN_TOKEN`).

**Claude cannot connect**

Check `./status.sh`, then inspect `logs/mcp.log`, `logs/gateway.log`, and `logs/tunnel.log`. Confirm the public tunnel URL is current. If it changed, update Claude's connector.

**Approval requests do not appear**

Run `./approve.sh list` from the project directory. Confirm the MCP server is running and that `.env` has not been replaced.

**Processes stop when the screen turns off**

Review Android battery/background restrictions. Use `termux-wake-lock` only when needed and remember its battery impact.

## Architecture

```text
Claude
  |
  | HTTPS + x-api-key (MCP_TOKEN)
  v
Cloudflare Quick Tunnel
  |
  v
127.0.0.1:3334  Public Gateway
  |  Allows only POST /mcp
  v
127.0.0.1:3333  MCP Server
  |-- MCP tools
  |-- workspace file access
  |-- command/process approval queue
  `-- local /admin endpoints (ADMIN_TOKEN; not forwarded)
```

## Contributing

Issues and pull requests are welcome. Please do not include personal tokens, tunnel URLs, private files, or device identifiers in reports.

## License

No license has been added yet. Until a license is selected and included, standard copyright restrictions apply; public visibility alone does not grant permission to reuse or redistribute the code.
