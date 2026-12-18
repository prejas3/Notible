# HTTP API v1

Use HTTPS and send `X-Notible-Protocol: 1` and `User-Agent: Notible/<version>`. The major version is in the path. An omitted protocol header defaults to 1. An incompatible header returns 426 with an upgrade instruction. Metadata is UTF-8 JSON. Blobs are binary. Responses are marked no-store. All timestamps are Unix milliseconds.

Discovery returns the independent server package version. An onboarded server behind a TLS proxy may return

```json
{"name":"Home","version":"1.0.0","protocol":{"min":1,"max":1},"features":["device-invite"],"fingerprint":null,"onboarded":true}
```

Baseline v1 includes admin-issued pairing, vault sync, changes and leaving. Only enable `POST /v1/devices/me/pair` when `device-invite` is advertised. Treat a missing feature list as empty, ignore unrecognized entries and refresh discovery after upgrades or downgrades. An incompatible protocol receives HTTP 426 with `version`, `protocol` and `error`. Show upgrade guidance only for disjoint ranges. A malformed protocol header is HTTP 400. See [server releases](releases.md).

Health and info are available during setup. The remaining routes require onboarding. See [accounts](accounts.md) for management endpoints. Paths beginning with `/v1/vaults/{vault}` are abbreviated below as `V`. Use the exact vault ID in the authenticated device record. Every device request needs `Authorization: Bearer <token>`. Wrong vault paths return 404.

| Method | Path | Authorization and result |
|---|---|---|
| GET | /health | Public. 200 with `{"ready":true}` if a SQLite write succeeds and the disk floor is met, otherwise 503 |
| GET | /v1/info | Public. name, version, protocol with min and max, features, SHA-256 fingerprint or null, onboarded |
| POST | /v1/pair | `{"code":"…"}`, optional name, one-time code, ten attempts per IP per ten minutes |
| GET | /v1/devices/me | Device. `{"id":"A","vault":"demo","name":"Device 2"}` |
| DELETE | /v1/devices/me | Device. Removes this device, as the app's Disconnect does. Every credential of the device stops working at once |
| POST | /v1/devices/me/pair | Device. 201 with `{code,vault,expires}`: a one-time pairing code for this vault, for "Add a device". Five per minute per device |
| POST | /v1/devices/me/rotate | Device. Returns a replacement token with five minutes of overlap |
| GET | V/blobs | Paged metadata for live names |
| GET | V/blobs/{name} | Download a current encrypted object |
| PUT | V/blobs/{name} | Conditional create or replace |
| DELETE | V/blobs/{name} | Conditional soft delete of the caller's snapshot |
| GET | V/changes | Ordered changes after a cursor |
| POST | V/leases | Request an exclusive name lease |
| DELETE | V/leases/{id} | Release your lease |

### Names and mutations

Names are case-sensitive ASCII with 1–200 letters, digits, dots, underscores, slashes or hyphens. Leading slashes and consecutive dots are rejected. The complete name may be percent-encoded once. Names never become filesystem paths. Each device owns `device-<id>.json`. Media uses `media/<lowercase-hyphenated-uuid>` with an optional 1–16 character alphanumeric extension. Any device in the vault can create media once. Media cannot be overwritten or deleted by a device.

For PUT send the encrypted bytes, an exact `Content-Length` and **one** condition. Use `If-None-Match: *` for creation or `If-Match: "<revision>"` for replacement. DELETE requires If-Match. Use the revision UUID from a listing or ETag. Bare UUIDs are accepted. Reread after 412. A successful write returns 200 with e.g.

```json
{"seq":12,"name":"device-A.json","revision":"12345678-9abc-4def-8123-456789abcdef","size":8192,"mtime":1797500000000,"deleted":0}
```

`deleted` is 0 or 1. Deletes report zero bytes. The sequence belongs to the vault. Each committed change advances it exactly once.

- Optional `X-Content-SHA256` is the lowercase 64-digit hex SHA-256 of the uploaded ciphertext. A mismatch fails before indexing.
- Optional `Idempotency-Key` is 1–128 printable non-space ASCII characters. Generate a fresh random value per operation. For 24 hours a retry by that device with the same method, name, condition, length and declared hash gets the original success result. Reusing the key with different metadata returns 409. On replay the body is not compared. Send the digest to bind retries to specific bytes.
- PUT and JSON bodies require Content-Length. Pairing and lease JSON is limited to 4096 bytes.

### Download and discovery

GET returns 200, `ETag: "<revision>"`, Content-Length and `application/octet-stream`. One inclusive byte range is supported, including `bytes=0-63`, `bytes=100-` and `bytes=-4096`. Expect 206 with Content-Range, or 416 with `bytes */<size>`. Compare the ETag when resuming.

`GET V/blobs?prefix=media%2F&cursor=&limit=100` returns `{items,cursor,seq}`. Items contain name, revision, size and mtime in binary name order. The cursor is the last returned name, exclusive, or null when done. URL-encode it for the next page. Limit is 1–1000, default 100. Save the **first** page's seq and replay changes since that point after the last page to cover concurrent writes.

`GET V/changes?since=12&wait=25` returns `{items,cursor}` with up to 500 change objects in sequence order. Since defaults to zero. Wait defaults to zero and is capped at 30 seconds. On timeout the items array is empty and the cursor is unchanged. Drain pages without waiting until caught up. A future cursor is invalid. If the server has pruned part of the requested feed it returns 410. Rebuild the listing, including removal of local index entries no longer listed, and resume from its seq.

### Leases

POST `{"name":"sync","ttl":30}` to obtain 201 with `{id,expires}`. TTL is 1–60 whole seconds and defaults to 30. A competing acquisition returns 409. Only the cooperative lock **sync** is accepted. It grants no write permission. Snapshot names, media names and other lock names are refused with 403. DELETE the returned ID to release early and receive `{"ok":true}`. Missing, foreign and expired IDs return 404.

### Example

With a paired device, set BASE to the verified HTTPS vault URL ending in `/v1/vaults/VAULT_ID`, DEVICE to the returned device ID, and TOKEN to its bearer credential. Use an already encrypted file. The example assumes a trusted certificate.

```sh
auth="Authorization: Bearer $TOKEN"
curl -f -H "$auth" -H 'If-None-Match: *' -T encrypted.bin "$BASE/blobs/device-$DEVICE.json"
curl -f -H "$auth" "$BASE/changes?since=0"
curl -f -H "$auth" "$BASE/blobs/device-$DEVICE.json" -o received.bin
cmp encrypted.bin received.bin
```

### Errors

Most failures return `{"error":"…"}`. Invalid requests use 400, invalid tokens 401, denied operations 403, missing resources 404, unsupported blob methods 405, lease or retry conflicts 409, expired feed 410, missing length 411, precondition failure 412, oversized upload 413, unsatisfiable range 416, digest mismatch 422, version mismatch 426, missing precondition 428, rate or poll limit 429, unavailable service 503 and quota or free-space refusal 507. On an interrupted response retry with the original idempotency key. Back off after 429 or transient server errors. Do not retry a rejected write unconditionally.
