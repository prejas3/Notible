#!/usr/bin/env bash
# Run only on a disposable Linux Docker host with a local notible-server:test image.
set -euo pipefail
cd "$(dirname "$0")/../deploy"
LAB=$(mktemp -d)
export LAB
touch "$LAB/empty.env"
project=notible-check-${LAB##*.}
project=${project,,}
export HOST_IP=127.0.0.1 NOTIBLE_DOMAIN=127.0.0.1 PUBLIC_DOMAIN=notes.example.com
export NOTIBLE_IMAGE=notible-server:test BACKUP_PATH="$LAB/backups" ACME_EMAIL=ops@example.com
export CERT_DIR="$LAB/certs" LE_DIR="$LAB/le" ACME_WEBROOT="$LAB/webroot"
export DNS_ZONE=00000000000000000000000000000000 DNS_TOKEN_FILE="$LAB/token" ACME_AGREE=true
export OVERLAY_IP=10.77.0.1 TS_DOMAIN=notible.example-tailnet.ts.net PUBLIC_IPV6=2001:db8::10
export TUNNEL_TOKEN=unused TUNNEL_FILE="$LAB/tunnel" TS_AUTHKEY_FILE="$LAB/token"
printf %s placeholder > "$LAB/token"
unset SMOKE_SERVER_NAME SMOKE_CLIENT_CERT SMOKE_CLIENT_KEY SMOKE_CA
files=()
dc() { docker compose --env-file "$LAB/empty.env" -p "$project" "${files[@]}" "$@"; }
finish() {
  if (( ${#files[@]} )); then dc down -v --remove-orphans; fi
  files=()
}
cleanup() {
  finish
  rm -rf -- "${LAB:?}"
}
trap cleanup EXIT
mkdir -p "$BACKUP_PATH" "$CERT_DIR" "$LE_DIR/live/$PUBLIC_DOMAIN" "$ACME_WEBROOT"
chmod 0777 "$BACKUP_PATH"
openssl rand -hex 24 > "$LAB/password"
chmod 0644 "$LAB/password"
cat > "$LAB/owner.yaml" <<'EOF'
services:
  notible-server:
    environment:
      NOTIBLE_ADMIN_PASSWORD_FILE: /run/lab/password
    volumes:
      - ${LAB}/password:/run/lab/password:ro
EOF

# Render account-dependent examples without opening sockets or requesting certificates.
for stack in "acme" "acme acme-dns" "own ipv6" "private" "overlay" "host-network" "tailscale" "tailscale enroll" \
             "cloudflared" "cloudflared cloudflared-secret access" "caddy" "caddy caddy-dns" \
             "proxy traefik" "proxy npm"; do
  options=()
  for variant in $stack; do options+=(-f "compose.$variant.yaml"); done
  dc "${options[@]}" config --quiet
done
dc -f compose.caddy.yaml -f compose.caddy-dns.yaml build caddy
dc -f compose.caddy.yaml -f compose.caddy-dns.yaml run --rm --no-deps --entrypoint caddy caddy \
  adapt --adapter caddyfile --config /etc/caddy/Caddyfile >/dev/null
dc -f compose.caddy.yaml -f compose.caddy-dns.yaml down -v
(
  cd "$LAB"
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=Lab-CA -addext basicConstraints=critical,CA:TRUE -keyout ca.key -out ca.pem
  for use in server client; do
    openssl req -new -newkey rsa:2048 -nodes -subj "/CN=$use" -keyout "$use.key" -out "$use.csr"
    echo "extendedKeyUsage=${use}Auth" > ext
    if [[ $use == server ]]; then echo "subjectAltName=DNS:$PUBLIC_DOMAIN" >> ext; fi
    openssl x509 -req -in "$use.csr" -CA ca.pem -CAkey ca.key -CAcreateserial -days 1 -extfile ext -out "$use.pem"
  done
  cp ca.pem certs/clients.pem
  cp ca.pem certs/origin-ca.pem
  cp server.key certs/key.pem
  cp server.pem certs/fullchain.pem
  chmod 0644 certs/key.pem
  cp server.key "$LE_DIR/live/$PUBLIC_DOMAIN/privkey.pem"
  cp server.pem "$LE_DIR/live/$PUBLIC_DOMAIN/fullchain.pem"
)
smoke() {
  node ../test/smoke.ts "https://127.0.0.1:$1" -- docker exec "$(dc ps -q notible-server)"
}
start() {
  files=("$@" -f "$LAB/owner.yaml")
  dc config --quiet
  dc up -d --wait --wait-timeout 120
}
start -f compose.yaml
smoke 7443
finish
export SMOKE_SERVER_NAME="$PUBLIC_DOMAIN" SMOKE_CA="$LAB/ca.pem"
start -f compose.own.yaml
smoke 7443
finish
for proxy in caddy nginx; do
  cat > "$LAB/ports.yaml" <<EOF
services:
  $proxy:
    ports: !override ["127.0.0.1:18443:443"]
EOF
  if [[ $proxy == caddy ]]; then
    start -f compose.caddy.yaml -f compose.caddy-local.yaml -f "$LAB/ports.yaml"
    dc exec -T caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
    dc exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > "$LAB/root.pem"
    SMOKE_CA="$LAB/root.pem" smoke 18443
  else
    start -f compose.proxy.yaml -f compose.nginx.yaml -f "$LAB/ports.yaml"
    dc exec -T nginx nginx -t
    smoke 18443
  fi
  finish
done
start -f compose.mtls.yaml
SMOKE_CLIENT_CERT="$LAB/client.pem" SMOKE_CLIENT_KEY="$LAB/client.key" smoke 443
if curl --noproxy '*' --resolve "$PUBLIC_DOMAIN:443:127.0.0.1" --cacert "$LAB/ca.pem" -fsS "https://$PUBLIC_DOMAIN/v1/info"; then
  echo "Missing client certificate accepted" >&2
  exit 1
fi
finish

# The lab requires a WireGuard-enabled Linux kernel. Generate disposable peers only.
wgkeys() {
  docker run --rm "$project-wg" sh -ec 'wg genkey | tee /tmp/key | wg pubkey; cat /tmp/key'
}
docker build -q -f ../test/Dockerfile.wg-lab -t "$project-wg" ../test
wgkeys > "$LAB/hub"
wgkeys > "$LAB/phone"
sed -e "s|SERVER_PRIVATE_KEY|$(tail -1 "$LAB/hub")|" -e "s|PHONE_PUBLIC_KEY|$(head -1 "$LAB/phone")|" wg-server.conf > "$LAB/wg-server.conf"
sed -e "s|PHONE_PRIVATE_KEY|$(tail -1 "$LAB/phone")|" -e "s|SERVER_PUBLIC_KEY|$(head -1 "$LAB/hub")|" -e 's/vpn.example.com/notible-server/' wg-phone.conf > "$LAB/wg-phone.conf"
chmod 0600 "$LAB"/wg-*.conf
start -f ../test/wg-lab.yaml
dc exec -T phone curl --retry 5 --retry-all-errors --max-time 10 -kfsS https://10.77.0.1:7443/v1/info | grep '"onboarded":true'
dc exec -T phone wg show wg0 latest-handshakes | awk '$2 > 0 {ok=1} END {exit !ok}'
finish
docker image rm "$project-wg"
