#!/bin/bash
DIR="$(cd "$(dirname "$0")" && pwd)"

[ -f "$DIR/baileys.pid" ] && kill $(cat "$DIR/baileys.pid") 2>/dev/null && rm "$DIR/baileys.pid" && echo "✓ Baileys server detenido"
[ -f "$DIR/cloudflared.pid" ] && kill $(cat "$DIR/cloudflared.pid") 2>/dev/null && rm "$DIR/cloudflared.pid" && echo "✓ Túnel Cloudflare detenido"
pkill -f "cloudflared tunnel" 2>/dev/null
pkill -f "node src/index.js" 2>/dev/null
echo "Todo detenido."
