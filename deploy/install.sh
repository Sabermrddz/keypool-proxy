#!/usr/bin/env bash
# keypool-proxy VPS installer — ngrok-only deployment.
# Run from the repo root as root:   sudo bash deploy/install.sh
# Safe to re-run: it skips anything already installed and refreshes the
# systemd units (useful after changing NGROK_DOMAIN in .env).
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$DEPLOY_DIR/.." && pwd)"
cd "$APP_DIR"

say()  { printf '\n\033[1;32m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[error]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root:  sudo bash deploy/install.sh"
[ -f src/server.js ] || die "run from the repo root (folder containing src/); found: $APP_DIR"
RUN_USER="${SUDO_USER:-root}"

# --- 1. Node.js >= 18 ---------------------------------------------------------
say "checking Node.js"
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$NODE_MAJOR" -ge 18 ] || die "Node $(node -v) found but >= 18 is required"
else
  command -v apt-get >/dev/null 2>&1 \
    || die "Node missing and apt-get not found - install Node.js >= 18 manually, then re-run"
  say "installing Node.js 20 (NodeSource)"
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates >/dev/null
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
say "Node $(node -v) OK"

# --- 2. .env -------------------------------------------------------------------
if [ ! -f .env ]; then
  say "creating .env from deploy/env.example"
  cp deploy/env.example .env
  GEN_KEY="$(node -p 'require("crypto").randomBytes(24).toString("hex")')"
  sed -i "s|^PROXY_API_KEY=$|PROXY_API_KEY=$GEN_KEY|" .env
  chmod 600 .env
  chown "$RUN_USER" .env 2>/dev/null || true
  warn "generated PROXY_API_KEY=$GEN_KEY"
  warn "this is your static API key - save it; clients send it as the Bearer token"
fi

if ! grep -qE '^OPENCODE_API_KEY=.+' .env && ! grep -qE '^OPENCODE_API_KEYS=.+' .env; then
  die ".env has no OpenCode key yet.
       nano .env  then set  OPENCODE_API_KEY=oc_sk_...  (opencode.ai -> API keys)
       and re-run:  sudo bash deploy/install.sh"
fi

# --- 3. ngrok -------------------------------------------------------------------
NGROK_BIN="/usr/local/bin/ngrok"
if [ ! -x "$NGROK_BIN" ]; then
  say "installing ngrok"
  case "$(uname -m)" in
    x86_64)        NARCH=amd64 ;;
    aarch64|arm64) NARCH=arm64 ;;
    *) die "unsupported CPU architecture: $(uname -m)" ;;
  esac
  apt-get install -y -qq curl unzip >/dev/null
  curl -fsSL "https://bin.ngrok.com/ngrok-v3-stable-linux-${NARCH}.zip" -o /tmp/ngrok.zip \
    || die "ngrok download failed - check internet/DNS on the VPS"
  unzip -o -q -d /usr/local/bin /tmp/ngrok.zip ngrok
  rm -f /tmp/ngrok.zip
fi
say "ngrok OK: $("$NGROK_BIN" version | head -n1)"

TOKEN="$(sed -n 's/^NGROK_AUTHTOKEN=//p' .env | head -n1)"
if [ -n "$TOKEN" ]; then
  say "registering NGROK_AUTHTOKEN from .env"
  sudo -u "$RUN_USER" -H "$NGROK_BIN" config add-authtoken "$TOKEN" >/dev/null
elif sudo -u "$RUN_USER" -H "$NGROK_BIN" config check >/dev/null 2>&1; then
  say "using existing ngrok authtoken"
else
  die "ngrok has no authtoken for user $RUN_USER.
       Put  NGROK_AUTHTOKEN=your_token  in .env
       (https://dashboard.ngrok.com/get-started/your-authtoken) and re-run."
fi

# --- 4. systemd services ----------------------------------------------------------
install_unit() { # $1=template file  $2=service name  $3=extra ExecStart args
  sed -e "s|__RUN_USER__|$RUN_USER|g" \
      -e "s|__APP_DIR__|$APP_DIR|g" \
      -e "s|__NGROK_BIN__|$NGROK_BIN|g" \
      -e "s|__NGROK_URL_ARGS__|$3|g" \
      "$DEPLOY_DIR/$1" > "/etc/systemd/system/$2"
}

install_unit keypool-proxy.service keypool-proxy ""

NGROK_DOMAIN_VAL="$(sed -n 's/^NGROK_DOMAIN=//p' .env | head -n1)"
if [ -n "$NGROK_DOMAIN_VAL" ]; then
  say "static domain configured - tunnel URL will be https://$NGROK_DOMAIN_VAL"
  install_unit keypool-proxy-ngrok.service keypool-proxy-ngrok "--url https://$NGROK_DOMAIN_VAL"
else
  warn "NGROK_DOMAIN is empty - the tunnel URL will change on every restart."
  warn "Claim a free static domain (dashboard.ngrok.com -> Cloud Edge -> Domains),"
  warn "put it in .env, then re-run this installer to make the URL permanent."
  install_unit keypool-proxy-ngrok.service keypool-proxy-ngrok ""
fi

systemctl daemon-reload
systemctl enable --now keypool-proxy keypool-proxy-ngrok >/dev/null 2>&1 \
  || systemctl enable keypool-proxy keypool-proxy-ngrok >/dev/null

sleep 2
systemctl is-active --quiet keypool-proxy \
  && say "keypool-proxy service is running" \
  || { systemctl status keypool-proxy --no-pager -l | tail -n 15; \
       die "keypool-proxy failed to start - logs above (journalctl -u keypool-proxy -n 50)"; }

# --- 5. verify ----------------------------------------------------------------------
PORT_VAL="$(sed -n 's/^PORT=//p' .env | head -n1)"; PORT_VAL="${PORT_VAL:-8787}"
if command -v curl >/dev/null 2>&1 && curl -fsS "http://127.0.0.1:$PORT_VAL/health" >/dev/null 2>&1; then
  say "local health check passed: http://127.0.0.1:$PORT_VAL/health"
else
  warn "local health check did not respond yet - check: journalctl -u keypool-proxy -n 50"
fi

say "ALL DONE"
echo "  service status : systemctl status keypool-proxy keypool-proxy-ngrok"
echo "  live logs      : journalctl -u keypool-proxy -f"
echo "  tunnel URL     : journalctl -u keypool-proxy-ngrok -f   (or dashboard.ngrok.com)"
echo "  public endpoint: <tunnel-URL>/v1   with  Authorization: Bearer <PROXY_API_KEY>"
echo "  next steps     : deploy/README.md"