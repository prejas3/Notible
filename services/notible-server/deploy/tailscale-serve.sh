#!/bin/sh
set -eu
# Local hop only. Never change this to a remote URL with verification disabled.
exec tailscale serve --bg --https=443 https+insecure://localhost:7443
