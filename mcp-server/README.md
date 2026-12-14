# Notible MCP Server

An MCP server (stdio) that gives compatible models safe access to the local
Notible database (`%APPDATA%\com.notible.app\notible.db`). Reads never change
data. Edits to regular objects are two-step and recorded in history.

## Installation and configuration

Run `npm install` in the `mcp-server` folder, then add the server to your MCP
client configuration:

```json
{
  "mcpServers": {
    "notible": {
      "command": "node",
      "args": ["<path to Notible>\\mcp-server\\index.js"]
    }
  }
}
```

The optional `NOTIBLE_DB_PATH` environment variable points to a different database.
Notible shows a ready-made configuration for Claude Code, Codex, Claude
Desktop, Cursor, VS Code, Windsurf, LM Studio, Combwork and other clients in
Settings → AI assistants → Connection. For the clients with a configuration file
(all but Claude Code and Codex) an "Add to …" button shows the change, asks
once more, backs the file up and sets only its `notible` entry; for Combwork
it writes `<workspace>\.combwork\mcp\notible.json`. Cursor and VS Code also
get their own install links.

## Protocol, annotations and instructions (version 1.5.0)

The server uses `@modelcontextprotocol/sdk` 1.32 over stdio and answers the
current MCP protocol revision (2025-11-25), with the older revisions still
accepted. On `initialize` it sends short `instructions`: the propose → apply
flow, the `CREATE` confirmation, the app-drained write queue, Protect from AI,
hidden finance, and that Settings → AI assistants decides what it may do.

Every tool has a `title` and annotations (`openWorldHint: false` for all):

- `readOnlyHint: true`: the reads, `propose_object_update` (it writes
  nothing), `get_write_status`, `preview_trash_notes` and
  `get_trash_request_status`;
- `readOnlyHint: false, destructiveHint: false`: `apply_object_update`,
  `create_object`, `undo_mcp_update` and `request_trash_notes` (the user
  still approves each note in the app).

Annotations are hints for clients; the rules below are enforced by the server
and the app whatever a client does with them.

## Settings

What an AI may do beyond reading is set in Notible, Settings → AI assistants,
and stored in the app's `mcp_settings` table on this device only (not synced).
The server reads it on every call; no MCP tool can change it, and the app
accepts changes only from its separate MCP settings window, which plugins
cannot reach.

- **Allow edits** (on by default, as before 1.3.0): `apply_object_update`,
  `create_object`, `undo_mcp_update` and `append_to_note`. Turned off, those calls are refused
  at once, and the tools are no longer listed after the client restarts.
  `propose_object_update` always works because it writes nothing.
- **Include finance data** (off by default): `financial_entry`, `time_entry`
  and `vendor` objects appear in reads. They can never be edited through MCP.

Environment variables can only narrow these: `NOTIBLE_MCP_APPROVAL_MODE=propose-only`
turns edits off (the in-app AI always sets it) and `NOTIBLE_INCLUDE_FINANCE=0`
hides finance. `NOTIBLE_INCLUDE_FINANCE=1` no longer turns finance on; use the switch.

## What the server hides and refuses (since 1.4.0)

One readability rule backs `get_note`, `list_changes`, the cleanup preview,
paths, edits and parents:

- **Trashed and archived items** are not returned by id, not listed in
  another item's relations or in `list_changes`, and answer "Object not found."
  to edits, applies and undos, exactly like a missing id. `preview_trash_notes`
  treats them as missing, and a cleanup path shows a hidden ancestor as "…".
- **Finance, while Include finance data is off:** finance objects behave like
  missing ids everywhere, including the cleanup preview, and a project's
  budget settings (`baseCurrency`, `plannedBudget`, `approvedBudget`,
  `openingCash`, `budgetAlertThreshold`, `financeVisibility`) are left out of
  `get_note`, `list_changes` and proposals. Those keys are never written over
  MCP, whatever the switch says.
- **Protect from AI** (`_protected`): a protected item is readable but not
  editable. `propose_object_update`, `apply_object_update` (also with a proposal
  made earlier or by hand) and `undo_mcp_update` refuse it, and an item whose
  properties cannot be read is treated as protected. Archived items are not
  editable either.
- `create_object` refuses a protected, archived or trashed parent container with
  the same message as a missing one.

In Hive the server is defined in `../.hive/mcp/notible.json` (using the bundled
`runtime/node.exe`), and the agent instructions live in the skill
`../.hive/skills/notible-worklog/SKILL.md`. Both are enabled in Hive.

`content` on write is plain Markdown. The server stores it in the app's format
(one paragraph per line, like `documentFromText` in Core).

## Tools

Read: `search_notes`, `list_notes`, `get_note`, `list_types`, `list_changes`.

`get_note(id, format)` takes an optional `format` (since 1.5.0):

- `markdown` (default): the content as Markdown in `text`, exactly as before;
- `plain`: `text` without markup: no heading, list or quote markers,
  emphasis or code fences; links as `text (url)`, images as their alt text,
  tables as tab-separated rows, task items as `[ ]` / `[x]`, code as it is;
- `json`: the stored TipTap document in `content` (`contentType: "tiptap"`),
  or the stored string of an old plain-text body (`contentType: "text"`).

Every format hides the same things: trashed, archived and (with finance off)
finance items, their relations, and budget settings.

Notible 0.99 applies writes through its backend while running, including in
the tray. The backend handles history, recurring work, and automation events.
On an installation that has run a queue-capable version, closing the app
queues writes for up to seven days. A queued write returns `queued: true`,
the target or reserved object `id`, and `requestId`. Reads will see the change
only after it is applied. Use `get_write_status(requestId)` to check it, and
look in the MCP log for queued failures. Older installations continue to
apply writes directly. Reads and update previews work in either case.

- `propose_object_update` prepares a `before/after` preview without writing;
- `append_to_note(id, markdown)` (since 1.5.0) prepares the same kind of
  proposal for a note: its body plus one blank line and the new Markdown, so
  the body is not sent back. Everything already stored stays byte for byte;
  only the new paragraphs are added, in the app's format. It writes nothing;
  apply it with `apply_object_update` (lock, queue and undo as for any edit).
  Notes only; refused for protected, trashed, archived and finance items, and
  when edits are off;
- `apply_object_update` applies an unexpired proposal and returns a `historyId`;
- `undo_mcp_update` restores the previous version, as long as the object has not changed since;
- `create_object` creates a task, issue or note after the `CREATE` confirmation,
  optionally under a project, folder, or space.

Status writes are checked against the object's type. Select statuses match
case-insensitively. Task statuses include `review` (also `in review`) and
`merged`. Invalid values list the allowed statuses for the type.

Cleanup (move to Trash, approved by the user in Notible):

- `preview_trash_notes(ids, scopeId)` is read-only: for up to 20 exact note ids
  it returns titles, paths, versions, incoming links and why a note is
  excluded, plus a `previewId`. Only active notes without children qualify;
  notes marked "Protect from AI" and the note that opens on start never do.
- `request_trash_notes(previewId, reason)` sends the eligible notes to the
  running app as one request. Nothing is trashed by this call. With Notible
  closed it fails with `app_not_running` and queues nothing. One request can
  wait at a time, and there are at most 5 per hour across all MCP clients.
- `get_trash_request_status(requestId)` reports `pending`, `rejected`,
  `expired`, `conflict` or `applied`.

The user turns cleanup on per workspace or project in Settings → AI assistants,
then approves or rejects each note there. Notible re-checks every note, makes
a backup, moves the approved ones to the Trash, and logs it. The user can
undo it for 24 hours. Requests expire after 15 minutes, or when the app quits
or a backup is restored. There is no tool to approve a request, delete
permanently or empty the Trash.

MCP does not edit projects, automations, team members or finance objects. It
offers no permanent deletion. Updates use optimistic locking, so they never
overwrite a newer change made in the app.

## Tests

Run `npm test` in the `mcp-server` folder. It also starts `index.js` over
stdio and checks the protocol version, the instructions and every tool's
title and annotations, with edits on and off.
