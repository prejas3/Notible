// MCP-CLIENT-SETUP (NO-189): Settings → AI assistants → Connection. One tab per
// AI client with what to paste, and for clients with a configuration file an
// "Add to …" button. Rust (src-tauri/src/mcp_clients.rs) decides the path and
// the content; this screen names the client, shows the change first, and
// reports what happened. Rust asks once more natively before it writes.

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Copy } from "lucide-react";
import type { McpInfo } from "../../lib/api.ts";
import { useCoreI18n } from "./core-i18n.ts";

type FileClient = "claude-desktop" | "cursor" | "vscode" | "windsurf" | "lm-studio" | "combwork";
type ClientKind = "claude" | "codex" | FileClient | "other";

interface ClientStatus { client: FileClient; path: string | null; available: boolean; exists: boolean; installLink: string | null; snippet: string }
interface Preview { client: FileClient; path: string; exists: boolean; before: string | null; after: string | null; fingerprint: string; error: string | null }
interface Written { path: string; backup: string | null }

const CLIENTS: [ClientKind, string][] = [
  ["claude", "Claude Code"], ["codex", "Codex"], ["claude-desktop", "Claude Desktop"], ["cursor", "Cursor"], ["vscode", "VS Code"],
  ["windsurf", "Windsurf"], ["lm-studio", "LM Studio"], ["combwork", "Combwork"], ["other", ""],
];
const isFileClient = (kind: ClientKind): kind is FileClient => !["claude", "codex", "other"].includes(kind);

/** What to paste into the clients without a file Notible writes. Codex TOML uses literal '...' strings, so Windows paths need no escaping. */
function manualSnippet(kind: "claude" | "codex" | "other", info: McpInfo): string {
  if (kind === "claude") return `claude mcp add notible --scope user -e NOTIBLE_DB_PATH="${info.databasePath}" -- "${info.command}" "${info.serverScript}"`;
  if (kind === "codex") return `[mcp_servers.notible]\ncommand = '${info.command}'\nargs = ['${info.serverScript}']\nenv = { NOTIBLE_DB_PATH = '${info.databasePath}' }`;
  return info.clientConfig;
}

interface Props {
  info: McpInfo | null;
  onError: (value: unknown, key: string) => void;
  onSuccess: (key: string) => void;
  onNotice: (text: string) => void;
}

export function McpClientSetup({ info, onError, onSuccess, onNotice }: Props) {
  const { t } = useCoreI18n();
  const [client, setClient] = useState<ClientKind>("claude");
  const [statuses, setStatuses] = useState<ClientStatus[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadStatuses() {
    try { setStatuses(await invoke<ClientStatus[]>("mcp_clients_status")); }
    catch { setStatuses([]); } // Outside Tauri (browser preview): snippets only.
  }
  useEffect(() => { void loadStatuses(); }, []);

  const name = (kind: ClientKind) => CLIENTS.find(([k]) => k === kind)?.[1] || t("Other clients");
  const status = isFileClient(client) ? statuses.find((s) => s.client === client) : undefined;
  const snippet = isFileClient(client) ? status?.snippet ?? "" : info ? manualSnippet(client, info) : "";

  function choose(kind: ClientKind) {
    setClient(kind);
    setPreview(null);
  }

  async function copySnippet() {
    if (!snippet) return;
    try {
      await navigator.clipboard.writeText(snippet);
      onNotice(t("Copied."));
      onSuccess("copy-snippet");
    } catch (value) { onError(value, "copy-snippet"); }
  }

  async function showChange(kind: FileClient) {
    setBusy(true);
    try { setPreview(await invoke<Preview>("mcp_client_preview", { client: kind })); onSuccess(`preview:${kind}`); }
    catch (value) { onError(value, `preview:${kind}`); }
    finally { setBusy(false); }
  }

  async function pickWorkspace() {
    setBusy(true);
    try {
      const picked = await invoke<string | null>("mcp_client_pick_combwork");
      await loadStatuses();
      if (picked) setPreview(await invoke<Preview>("mcp_client_preview", { client: "combwork" }));
      if (picked) onSuccess("workspace");
    } catch (value) { onError(value, "workspace"); }
    finally { setBusy(false); }
  }

  async function write(current: Preview) {
    setBusy(true);
    try {
      const written = await invoke<Written>("mcp_client_install", { client: current.client, fingerprint: current.fingerprint });
      setPreview(null);
      await loadStatuses();
      const restart = current.client === "combwork"
        ? t("In Combwork, turn on the notible server for this workspace or its projects.")
        : t("Restart {client} to use it.", { client: name(current.client) });
      const backup = written.backup?.split(/[\\/]/).pop();
      onNotice(`${backup ? t("Added Notible to {client}. Backup: {backup}.", { client: name(current.client), backup }) : t("Added Notible to {client}.", { client: name(current.client) })} ${restart}`);
      onSuccess(`install-client:${current.client}`);
    } catch (value) {
      if (String(value) !== "Cancelled.") onError(value, `install-client:${current.client}`);
    } finally { setBusy(false); }
  }

  async function openLink(kind: FileClient) {
    try { await invoke("mcp_client_open_link", { client: kind }); onSuccess(`client-link:${kind}`); }
    catch (value) { onError(value, `client-link:${kind}`); }
  }

  const where = (): string => {
    if (client === "claude") return t("Run this in a terminal.");
    if (client === "codex") return t("Add this to ~/.codex/config.toml.");
    if (client === "other") return t("Add this to the client's MCP configuration.");
    if (client === "combwork") return t("Combwork reads one file per server from the workspace's .combwork folder. Choose the workspace folder, then turn the server on in Combwork.");
    if (!status?.path) return "";
    return status.available
      ? t("{client} keeps its MCP servers in {path}.", { client: name(client), path: status.path })
      : t("{client} was not found on this computer ({path}). Add this to its MCP configuration by hand.", { client: name(client), path: status.path });
  };

  return <div className="core-mcp-config">
    <div className="core-mcp-tabs" role="tablist" aria-label={t("Client")}>
      {CLIENTS.map(([kind]) => <button key={kind} type="button" role="tab" aria-selected={client === kind} className={client === kind ? "is-active" : ""} onClick={() => choose(kind)}>{name(kind)}</button>)}
      <button type="button" className="core-secondary-action core-mcp-copy" onClick={() => void copySnippet()} disabled={!snippet}><Copy size={14} /> {t("Copy")}</button>
    </div>
    <pre className="core-mcp-snippet" role="tabpanel">{snippet || "…"}</pre>
    <small className="core-mcp-where">{where()}</small>
    {isFileClient(client) && <div className="core-mcp-install">
      {client === "combwork" && <button type="button" className="core-button core-button-secondary" disabled={busy} onClick={() => void pickWorkspace()}>{status?.path ? t("Choose another workspace…") : t("Choose workspace folder…")}</button>}
      {status?.available && <button type="button" className="core-button" disabled={busy} onClick={() => void showChange(client)}>{t("Add to {client}", { client: name(client) })}</button>}
      {status?.installLink && <button type="button" className="core-secondary-action" disabled={busy} onClick={() => void openLink(client)}>{t("Open in {client}", { client: name(client) })}</button>}
    </div>}
    {preview && preview.client === client && <section className="core-mcp-preview" aria-label={t("Change to {path}", { path: preview.path })}>
      <strong>{preview.exists ? t("Notible will change {path}", { path: preview.path }) : t("Notible will create {path}", { path: preview.path })}</strong>
      {preview.error
        ? <p className="core-mcp-preview-error">{preview.error}</p>
        : <>
          <small>{preview.exists ? t("Only the \"notible\" entry changes; other servers and settings stay. A backup is made first.") : t("The file does not exist yet.")}</small>
          {preview.before != null && <><small className="core-mcp-preview-label">{t("Current file")}</small><pre className="core-mcp-snippet">{preview.before}</pre></>}
          <small className="core-mcp-preview-label">{t("After the change")}</small>
          <pre className="core-mcp-snippet">{preview.after}</pre>
        </>}
      <footer>
        <button type="button" className="core-button core-button-secondary" disabled={busy} onClick={() => setPreview(null)}>{t("Cancel")}</button>
        {!preview.error && <button type="button" className="core-button core-button-primary" disabled={busy} onClick={() => void write(preview)}>{t("Write file")}</button>}
      </footer>
    </section>}
  </div>;
}
