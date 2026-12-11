#!/usr/bin/env bash
# Runs ON the VPS after deploy.sh. Wires seo.duan-batdongsan.com into the Caddy that already serves n8n
# (sếp approved 11/12/2026). Idempotent and guarded:
# - only appends ONE site block, only if it is not there yet; backup first;
# - Caddy validates the new config before a graceful reload (n8n is never restarted);
# - on any failure the original Caddyfile is put back.
set -euo pipefail
DOMAIN="seo.duan-batdongsan.com"
APP="seo-manager"

CADDY=$(docker ps --format '{{.Names}} {{.Ports}}' | awk '/caddy/ && /:443->/ {print $1; exit}')
[ -n "$CADDY" ] || { echo "proxy: no Caddy container publishing 443, skipping"; exit 0; }

# The app must be reachable from Caddy by container name: join Caddy's network (idempotent).
NET=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$CADDY" | awk '{print $1}')
docker network connect "$NET" "$APP" 2>/dev/null || true

# Host path of the Caddyfile (mounted as a file, or as the /etc/caddy directory).
SRC=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/etc/caddy/Caddyfile"}}{{.Source}}{{end}}{{end}}' "$CADDY")
if [ -z "$SRC" ]; then
  DIR=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/etc/caddy"}}{{.Source}}{{end}}{{end}}' "$CADDY")
  [ -n "$DIR" ] && SRC="$DIR/Caddyfile"
fi
[ -n "$SRC" ] && [ -f "$SRC" ] || { echo "proxy: Caddyfile is not a host file, not touching it"; exit 1; }

if grep -q "^$DOMAIN" "$SRC"; then
  echo "proxy: $DOMAIN already configured"
else
  BAK="$SRC.bak-seo-$(date +%Y%m%d%H%M%S)"
  cp -p "$SRC" "$BAK"
  restore() { cat "$BAK" > "$SRC"; docker exec "$CADDY" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || true; echo "proxy: restored original Caddyfile"; }
  # Append in place (keeps the inode, so a single-file bind mount still sees it).
  printf '\n# seo-manager (added by its deploy script)\n%s {\n\treverse_proxy %s:3000\n}\n' "$DOMAIN" "$APP" >> "$SRC"
  if ! docker exec "$CADDY" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
    echo "proxy: new config invalid"; restore; exit 1
  fi
  if ! docker exec "$CADDY" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile; then
    echo "proxy: reload failed"; restore; exit 1
  fi
  echo "proxy: added $DOMAIN (backup $BAK)"
fi

for i in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/api/health" || true)
  [ "$code" = "200" ] && { echo "proxy: https://$DOMAIN is up"; exit 0; }
  sleep 3
done
echo "proxy: https://$DOMAIN not answering yet (DNS or certificate still pending?)"
