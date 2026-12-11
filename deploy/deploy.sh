#!/usr/bin/env bash
# Runs ON the VPS, called by CI over SSH after `docker load` of seo-manager:latest.
# Touches only /opt/seo-manager, the seo-manager container and images labelled with this repo.
set -euo pipefail
cd /opt/seo-manager
if docker compose version >/dev/null 2>&1; then DC="docker compose"; else DC="docker-compose"; fi
$DC up -d
docker image prune -f --filter "label=org.opencontainers.image.source=https://github.com/haipham1893-source/seo-manager" >/dev/null
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3010/api/health; then echo; break; fi
  sleep 2
done
docker logs seo-manager 2>&1 | grep "SETUP CODE" | tail -1 || true
