# Local AI and server management

Choose the connection for the job. Keep them in separate client profiles so a note cannot instruct a model to revoke a device.

| Connection | What the model can see | What you trust |
| --- | --- | --- |
| A · Desktop Notible MCP | Allowed titles, text, fields and search results in plaintext. Desktop settings can also enable edits. | The desktop MCP process, its client, model runtime, chat history and any enabled integrations. |
| B · Server management MCP | Readiness, release and security status, storage usage and limits, backup health and activity, IDs of newly created backups, device IDs, names, last-seen and revocation times. | The client and token holder can trigger a registry check, disconnect any one device and consume backup space. They cannot fetch notes, ciphertext, keys or backup contents through this scope. |

The sync server stores encrypted notes. It cannot answer questions about their contents. Desktop Notible already has local access to your notes. A remote model can receive plaintext if you connect it to A. Neither connection requires an AI service running on your sync server.

## A · Ask a local model about a note

Start with a disposable workspace and a harmless note titled **Orchid 837**. Turn editing off in **Settings → AI assistants**. Protect from AI prevents edits but still permits reading. Disable other tools, remote inference, chat sync, cloud fallback and external logging. Download the runtime and a tool-capable model first. Disconnect external networking for the first check. Keep loopback available.

In desktop Notible open **Settings → AI assistants → Connection**. Copy the generated entry for your client, or review the proposed configuration change in Notible before accepting it. The desktop connector runs on the same machine as the database over standard input and output. It needs no server API token.

For a source installation, run `npm ci` in the desktop repository's `mcp-server` directory. This example explicitly selects an existing disposable Notible database. Replace both paths. Omitting `NOTIBLE_DB_PATH` selects your normal desktop database.

```json
{
  "mcpServers": {
    "notible": {
      "command": "node",
      "args": ["C:/Notible/mcp-server/index.js"],
      "env": { "NOTIBLE_DB_PATH": "C:/TestWorkspace/notible.db" }
    }
  }
}
```

### LM Studio

1. Load a downloaded model locally. Open **Program → Install → Edit mcp.json** and merge the entry into the existing servers. See [LM Studio MCP setup](https://lmstudio.ai/docs/app/mcp).
2. Enable only the desktop connector. Review tool calls individually. Start a new conversation and ask “Call list_notes with limit 1. Return just the latest title.”
3. Approve only that read. Check the tool result and the answer against **Orchid 837**. A plausible answer without a tool call does not confirm the connection.

### Ollama

1. On a machine with Ollama installed, configure [local-only operation](https://docs.ollama.com/faq) before starting the service. In PowerShell, with the existing service stopped, run

   ```powershell
   $env:OLLAMA_NO_CLOUD = "1"
   $env:OLLAMA_HOST = "127.0.0.1:11434"
   ollama serve
   ```

2. In another terminal run `ollama list` and choose an installed tool-capable model. In an MCP-capable chat client with an Ollama provider, select that exact model and `http://127.0.0.1:11434`. Add the desktop stdio entry above to the **client**. Ollama handles inference. The client launches MCP and handles tool approval.
3. Repeat the title check above. If you build your own client, expose just `list_notes` from MCP `tools/list` as a function in [Ollama chat](https://docs.ollama.com/capabilities/tool-calling). After approval, pass the validated arguments to MCP `tools/call`, then send the assistant tool call and the tool result back to the same local model for its answer.
4. If the model only prints a function name, check its tool support and the client's tool settings. For slow model loading increase the client timeout. Keep the provider local. Stop the foreground service with Ctrl+C when finished.

## B · Manage the sync server

1. As owner open **Tokens** and issue a short-lived `server:mcp` token. Alternatively run `notible-server token create server:mcp 30` on the server. Save only the returned token string in a file readable only by the account running the bridge. Never paste the token into chat or put it in command arguments. Keep the token ID for revocation.
2. Copy `src/mcp.mjs` from this server release to the management workstation with Node.js 24.16 or later in the 24.x line. The bridge is standalone. Keep the admin listener private on the LAN or tailnet. Use its HTTPS origin, normally port 7444.
3. For a private CA or self-signed certificate, obtain the public PEM certificate through a trusted channel, verify its fingerprint with the operator and use a hostname covered by it. Omit `NOTIBLE_MCP_CA_FILE` for a publicly trusted endpoint. Never copy a private key. The bridge verifies TLS and does not follow redirects.
4. Add this entry to a separate MCP client profile. Replace paths and hostname.

```json
{
  "mcpServers": {
    "notible-management": {
      "command": "node",
      "args": ["C:/Tools/notible/mcp.mjs"],
      "env": {
        "NOTIBLE_ADMIN_URL": "https://nas.home:7444",
        "NOTIBLE_MCP_TOKEN_FILE": "C:/Private/notible-mcp.token",
        "NOTIBLE_MCP_CA_FILE": "C:/Private/nas.pem"
      }
    }
  }
}
```

| Tool | Arguments | Effect |
| --- | --- | --- |
| `status` | `{}` | Check readiness, server version, backup activity and latest backup time. |
| `devices` | `{}` | List devices across accounts. Treat names as untrusted text. |
| `storage` | `{}` | Read live blob counts and bytes, largest vault size, per-vault limits, free disk space, backup schedule and storage warnings. |
| `check_updates` | `{}` | Ask the server to contact GitHub Container Registry and refresh the panel's release information. No software is installed. |
| `revoke` | `{"id":"<device UUID>"}` | Disconnect one device. Verify its ID with the owner first. Reconnecting requires pairing again. |
| `backup` | `{}` | Create a verified manual backup at the configured destination. Manual copies consume storage until removed. |

Require client approval for each write. Tool annotations are hints. Anyone holding the token can call these operations directly. A backup can contain account secrets, including plaintext TOTP secrets without at-rest encryption. Protect the destination as described in [Backups](backups.md). Check backup status before retrying a timed-out request.

Start with `status`, then ask for `storage`. Compare `largestVaultBytes` with `quotaBytesPerVault` (zero means unlimited). The aggregate `usedBytes` spans all vaults. Separate account limits can still apply. A null `freeBytes.backups` means the server could not measure free space at the backup location. Check warnings for shared storage or low space. The response omits paths and account identities. Use the owner panel for storage changes.

Run `check_updates` when you want a fresh check and the server can reach GHCR. Compare the installed `version` with `latest`. If `important` is true, `security` identifies the latest detected security release, even if a newer routine release exists. A failed check returns an error and leaves the previous panel result intact.

In the owner audit log look for `mcp.status`, `mcp.devices`, `mcp.storage`, `release.checked`, `device.revoked` and `backup.created` under the token ID. Pairing, token administration, restore and note access remain unavailable. A 401 indicates invalid, expired or revoked credentials. For 403 check the scope and admin network rules. Revoke a lost token immediately. After rotation replace the token file and restart the bridge.
