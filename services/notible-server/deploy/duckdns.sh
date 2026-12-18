#!/bin/sh
set -eu
# One DuckDNS label. The token stays out of argv and request logs.
label=${DUCK_LABEL:?set DUCK_LABEL}
case "$label" in *[!a-z0-9-]*) exit 2;; esac
token=$(cat "${DUCK_TOKEN_FILE:?set DUCK_TOKEN_FILE}")
case "$token" in ''|*[!0-9a-zA-Z-]*) exit 2;; esac
reply=$(printf 'url = "https://www.duckdns.org/update?domains=%s&token=%s&ip="\n' "$label" "$token" |
  curl -q --ipv4 --noproxy '*' --silent --fail --max-time 30 --config -)
test "$reply" = OK
