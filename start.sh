#!/bin/bash
# Arranca Baileys server + túnel Cloudflare
# Uso: ./start.sh
# Para detener: ./stop.sh

DIR="$(cd "$(dirname "$0")" && pwd)"
LOG_DIR="$DIR/logs"
mkdir -p "$LOG_DIR"

# ── Baileys server ────────────────────────────────────────────────
if lsof -ti:3001 > /dev/null 2>&1; then
  echo "✓ Baileys server ya corre en :3001"
else
  echo "▶ Iniciando Baileys server..."
  node "$DIR/src/index.js" >> "$LOG_DIR/baileys.log" 2>&1 &
  echo $! > "$DIR/baileys.pid"
  sleep 4
fi

# ── Cloudflare Tunnel ─────────────────────────────────────────────
if pgrep -f "cloudflared tunnel" > /dev/null 2>&1; then
  echo "✓ Túnel Cloudflare ya activo"
else
  echo "▶ Iniciando túnel Cloudflare..."
  cloudflared tunnel --url http://localhost:3001 --no-autoupdate >> "$LOG_DIR/cloudflared.log" 2>&1 &
  echo $! > "$DIR/cloudflared.pid"
  sleep 8
fi

# ── URL pública ───────────────────────────────────────────────────
TUNNEL_URL=$(grep -oE 'https://[a-z0-9\-]+\.trycloudflare\.com' "$LOG_DIR/cloudflared.log" | tail -1)

echo ""
echo "════════════════════════════════════════════"
echo "  Baileys server:  http://localhost:3001"
echo "  URL pública:     $TUNNEL_URL"
echo "════════════════════════════════════════════"
echo ""
echo "⚠  Copia esta URL y ponla en Render:"
echo "   BAILEYS_URL = $TUNNEL_URL"
echo ""
echo "Para detener todo: bash $DIR/stop.sh"
