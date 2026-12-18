#!/bin/sh
set -eu
# Public sync on 8443, separate from private Serve on 443.
exec tailscale funnel --bg --https=8443 https+insecure://localhost:7443
