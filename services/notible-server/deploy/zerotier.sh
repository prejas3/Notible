#!/bin/sh
set -eu
id=${ZT_NETWORK_ID:?set ZT_NETWORK_ID}
case "$id" in *[!0-9A-Fa-f]*) exit 2;; esac
test "${#id}" = 16
zerotier-cli join "$id"
zerotier-cli set "$id" allowDefault=0
zerotier-cli set "$id" allowGlobal=0
zerotier-cli set "$id" allowDNS=0
zerotier-cli listnetworks
