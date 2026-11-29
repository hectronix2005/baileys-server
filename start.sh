#!/bin/bash
# Arranca Baileys server + túnel Cloudflare
# Actualiza automáticamente el Worker de Cloudflare con la nueva URL del túnel
# Uso: ./start.sh
# Para detener: ./stop.sh

DIR="$(cd "$(dirname "$0")" && pwd)"
LOG_DIR="$DIR/logs"
mkdir -p "$LOG_DIR"

CF_ACCOUNT_ID="06eedf42d3a92e879980958706d55fb8"
CF_WORKER_NAME="baileys-proxy"
# Crea un API token en https://dash.cloudflare.com/profile/api-tokens
# con permiso "Workers Scripts:Edit" y ponlo aquí:
CF_API_TOKEN="${CF_API_TOKEN:-}"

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
# El servicio cloudflared se instala vía: sudo cloudflared service install <token>
# Arranca automáticamente con el Mac. Si no está corriendo, inícialo manualmente.
if pgrep -f "cloudflared" > /dev/null 2>&1; then
  echo "✓ Túnel Cloudflare activo"
else
  echo "⚠  cloudflared no está corriendo."
  echo "   Ejecuta en Terminal: sudo launchctl start com.cloudflare.cloudflared"
  exit 1
fi

# ── Obtener URL del túnel temporal ───────────────────────────────
sleep 5
TUNNEL_URL=$(curl -s --max-time 5 http://localhost:20241/metrics 2>/dev/null \
  | grep -oE 'https://[a-z0-9\-]+\.trycloudflare\.com' | head -1)

if [ -z "$TUNNEL_URL" ]; then
  echo "⚠  No se pudo obtener la URL del túnel desde métricas"
  TUNNEL_URL=$(grep -oE 'https://[a-z0-9\-]+\.trycloudflare\.com' "$LOG_DIR/cloudflared.log" 2>/dev/null | tail -1)
fi

# ── Actualizar Worker de Cloudflare ──────────────────────────────
if [ -n "$TUNNEL_URL" ] && [ -n "$CF_API_TOKEN" ]; then
  echo "▶ Actualizando Worker con nueva URL: $TUNNEL_URL"
  SCRIPT=$(cat /tmp/worker.js 2>/dev/null || echo 'export default { async fetch(r,e){ const t=e.BAILEYS_TUNNEL_URL; if(!t) return new Response("sin URL",{status:503}); const u=new URL(r.url); const x=t.replace(/\/$/,"")+u.pathname+u.search; const i={method:r.method,headers:r.headers}; if(r.method!=="GET"&&r.method!=="HEAD") i.body=r.body; const s=await fetch(x,i); return new Response(s.body,{status:s.status,headers:s.headers}); } };')

  curl -s -X PUT \
    "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/workers/scripts/$CF_WORKER_NAME/settings" \
    -H "Authorization: Bearer $CF_API_TOKEN" \
    -H "Content-Type: application/json" \
    -d "{\"bindings\":[{\"type\":\"plain_text\",\"name\":\"BAILEYS_TUNNEL_URL\",\"text\":\"$TUNNEL_URL\"}]}" \
    | python3 -c "import sys,json; r=json.load(sys.stdin); print('✓ Worker actualizado' if r.get('success') else '✗ Error: '+str(r))"
else
  [ -z "$CF_API_TOKEN" ] && echo "⚠  CF_API_TOKEN no configurado — actualiza BAILEYS_TUNNEL_URL manualmente en Cloudflare"
  [ -z "$TUNNEL_URL" ]  && echo "⚠  No se detectó URL del túnel"
fi

echo ""
echo "════════════════════════════════════════════"
echo "  Baileys server:    http://localhost:3001"
echo "  Túnel temporal:    ${TUNNEL_URL:-desconocida}"
echo "  Proxy permanente:  https://baileys-proxy.hectorn.workers.dev"
echo "════════════════════════════════════════════"
echo ""
echo "  BAILEYS_URL en Render → https://baileys-proxy.hectorn.workers.dev"
echo "  (esta URL nunca cambia)"
echo ""
echo "Para detener: bash $DIR/stop.sh"
