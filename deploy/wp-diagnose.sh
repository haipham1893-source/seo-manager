#!/usr/bin/env bash
# Read-only: for each website in the app, check where its REST API lives and whether an Authorization
# header reaches WordPress (sent with a fake user, so WordPress should answer invalid_username).
# Prints recent "wordpress connect failed" reasons. Never reads or prints a password.
set -u
sleep 5
URLS=$(docker exec seo-manager node -e "
const D=require('/app/node_modules/better-sqlite3');const d=new D('/data/app.db',{readonly:true});
for(const r of d.prepare('SELECT url FROM websites WHERE deleted_at IS NULL').all())console.log(r.url)" 2>/dev/null)
for u in $URLS; do
  echo "=== $u"
  final=$(curl -sSL -o /dev/null -w '%{http_code} %{url_effective}' --max-time 20 "${u}wp-json/")
  echo "wp-json: $final"
  base=$(echo "$final" | awk '{print $2}' | sed 's#wp-json/\?$##')
  echo "headers:"; curl -sSI --max-time 20 "${base}wp-json/" | grep -iE "^(server|x-powered-by|x-litespeed|cf-ray|x-turbo|platform|x-cache)" | head
  echo -n "fake-auth users/me: "
  curl -sS --max-time 20 -u "seo-manager-probe:xxxx xxxx xxxx xxxx" "${base}wp-json/wp/v2/users/me" | head -c 300; echo
  echo -n "auth index: "
  curl -sS --max-time 20 "${base}wp-json/" | grep -o '"authentication":{[^}]*}' | head -c 200; echo
done
echo "--- recent connect failures"
docker logs seo-manager --since 72h 2>&1 | grep -E '"wordpress connect' | tail -10 | sed -E 's/"(password|appPassword)":"[^"]*"/"\1":"***"/g'
