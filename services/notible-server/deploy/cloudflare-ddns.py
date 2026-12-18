"""Update one DNS-only record from an explicit address or a trusted WAN hook."""
import ipaddress
import json
import os
import pathlib
import re
import sys
import urllib.request

zone = os.environ["DNS_ZONE"]
record = os.environ["DNS_RECORD_ID"]
if not all(re.fullmatch("[a-fA-F0-9]{32}", value) for value in (zone, record)):
    sys.exit("Invalid zone or record ID")
addr = ipaddress.ip_address(sys.argv[1])
if not addr.is_global or addr.is_multicast or getattr(addr, "scope_id", None):
    sys.exit("Expected a global unicast address")
kind = "AAAA" if addr.version == 6 else "A"
token = pathlib.Path(os.environ["DNS_TOKEN_FILE"]).read_text().strip()
url = f"https://api.cloudflare.com/client/v4/zones/{zone}/dns_records/{record}"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def call(method, body=None):
    request = urllib.request.Request(url, body, {
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
    }, method=method)
    with client.open(request, timeout=20) as response:
        payload = json.load(response)
    if not payload.get("success"):
        sys.exit("DNS request failed")
    return payload["result"]


current = call("GET")
if (current["name"] != os.environ["PUBLIC_DOMAIN"] or
        current["type"] != kind or current["proxied"]):
    sys.exit("Expected a matching DNS-only record")
if ipaddress.ip_address(current["content"]) != addr:
    updated = call("PATCH", json.dumps({"content": str(addr)}).encode())
    if ipaddress.ip_address(updated["content"]) != addr:
        sys.exit("Unexpected update response")
