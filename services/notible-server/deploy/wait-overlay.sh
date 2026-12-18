#!/bin/sh
set -eu
# Read the actual address Compose will bind. No shell evaluation of .env.
address=$(docker compose -f compose.overlay.yaml config --format json |
  python3 -c 'import json,sys,ipaddress
ports=json.load(sys.stdin)["services"]["notible-server"]["ports"]
print(ipaddress.IPv4Address(next(p["host_ip"] for p in ports if p["target"] == 7443)))')
until ip -o -4 addr show dev "${1:?pass interface name}" 2>/dev/null |
  awk -v want="$address" '{split($4,a,"/"); if (a[1]==want) found=1} END{exit !found}'
do
  sleep 2
done
