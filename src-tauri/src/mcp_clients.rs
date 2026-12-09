//! MCP-CLIENT-SETUP (NO-189): Settings → MCP server → Connection can add
//! Notible to an AI client's MCP configuration file.
//!
//! Everything that decides what is written lives here: the target path is
//! derived from the client alone (or, for Combwork, from a folder the user
//! picked in the native picker), and the content from the installed app's own
//! paths. The webview only names the client, so a plugin sharing its realm
//! cannot point a write anywhere else or put anything else in it. Writing
//! still needs a native confirmation, like every other widening of AI access.
//!
//! A write backs the file up first, changes only the `notible` entry (other
//! servers and settings stay), and refuses a file it cannot parse. Test
//! instances use `<test data>/client-home` instead of the real home folder,
//! so no test ever touches a real client configuration.

use serde_json::{json, Map, Value};
use sha2::Digest;
use std::path::{Path, PathBuf};

pub(crate) const ENTRY: &str = "notible";

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Client {
    ClaudeDesktop,
    Cursor,
    Vscode,
    Windsurf,
    LmStudio,
    Combwork,
}

impl Client {
    pub const ALL: [Client; 6] = [Client::ClaudeDesktop, Client::Cursor, Client::Vscode, Client::Windsurf, Client::LmStudio, Client::Combwork];

    pub fn name(self) -> &'static str {
        match self {
            Client::ClaudeDesktop => "Claude Desktop",
            Client::Cursor => "Cursor",
            Client::Vscode => "VS Code",
            Client::Windsurf => "Windsurf",
            Client::LmStudio => "LM Studio",
            Client::Combwork => "Combwork",
        }
    }

    /// The key that holds the servers; Combwork's file is the entry itself.
    fn servers_key(self) -> Option<&'static str> {
        match self {
            Client::Vscode => Some("servers"),
            Client::Combwork => None,
            _ => Some("mcpServers"),
        }
    }
}

/// The installed app's server: what every client entry starts.
#[derive(Debug, Clone)]
pub struct ServerPaths {
    pub command: String,
    pub script: String,
    pub database: String,
}

/// Folders the client paths hang off. Real ones come from the environment;
/// a test instance gets a throwaway tree.
#[derive(Debug, Clone)]
pub struct Roots {
    pub home: PathBuf,
    pub appdata: PathBuf,
    pub local_appdata: PathBuf,
}

impl Roots {
    pub fn current() -> Result<Roots, String> {
        if let Some(data) = crate::sandbox::test_data_dir() {
            return Ok(Roots::under(&data.join("client-home")));
        }
        let var = |key: &str| std::env::var_os(key).filter(|v| !v.is_empty()).map(PathBuf::from);
        let home = var("USERPROFILE").or_else(|| var("HOME")).ok_or("Your home folder could not be found.")?;
        let appdata = var("APPDATA").unwrap_or_else(|| home.join("AppData").join("Roaming"));
        let local_appdata = var("LOCALAPPDATA").unwrap_or_else(|| home.join("AppData").join("Local"));
        Ok(Roots { home, appdata, local_appdata })
    }

    pub fn under(home: &Path) -> Roots {
        Roots { home: home.to_path_buf(), appdata: home.join("AppData").join("Roaming"), local_appdata: home.join("AppData").join("Local") }
    }
}

/// Where a client keeps its MCP servers. `None` for Combwork until a
/// workspace is picked.
pub fn config_path(client: Client, roots: &Roots, workspace: Option<&Path>) -> Option<PathBuf> {
    Some(match client {
        Client::ClaudeDesktop => {
            // The Microsoft Store build keeps its roaming data inside its package.
            let store = roots.local_appdata.join("Packages").join("Claude_pzs8sxrjxfjjc").join("LocalCache").join("Roaming").join("Claude");
            let folder = if store.is_dir() { store } else { roots.appdata.join("Claude") };
            folder.join("claude_desktop_config.json")
        }
        Client::Cursor => roots.home.join(".cursor").join("mcp.json"),
        Client::Vscode => roots.appdata.join("Code").join("User").join("mcp.json"),
        Client::Windsurf => roots.home.join(".codeium").join("windsurf").join("mcp_config.json"),
        Client::LmStudio => roots.home.join(".lmstudio").join("mcp.json"),
        Client::Combwork => workspace?.join(".combwork").join("mcp").join("notible.json"),
    })
}

/// Whether the client looks installed: its configuration folder exists.
/// Combwork's `mcp` folder may be new, so its `.combwork` folder counts.
pub fn available(client: Client, path: &Path) -> bool {
    let folder = path.parent();
    match client {
        Client::Combwork => folder.and_then(Path::parent).is_some_and(Path::is_dir),
        _ => folder.is_some_and(Path::is_dir),
    }
}

/// The `notible` entry in the client's own format.
pub fn entry(client: Client, server: &ServerPaths) -> Value {
    let env = json!({ "NOTIBLE_DB_PATH": server.database });
    match client {
        Client::Vscode => json!({ "type": "stdio", "command": server.command, "args": [server.script], "env": env }),
        Client::Combwork => json!({
            "description": "Notible notes app (local SQLite): search and read notes, tasks and issues; reviewed edits with undo.",
            "command": server.command,
            "args": [server.script],
            "env": env,
        }),
        _ => json!({ "command": server.command, "args": [server.script], "env": env }),
    }
}

/// The file's content with only the `notible` entry set. `existing` is the
/// file as read (None: no file). Errors name what is wrong; nothing is
/// written then.
pub fn merged(client: Client, existing: Option<&str>, server: &ServerPaths) -> Result<String, String> {
    let entry = entry(client, server);
    let Some(key) = client.servers_key() else {
        // Combwork: one file per server; this one is Notible's own.
        return pretty(&entry);
    };
    let text = existing.map(|t| t.trim_start_matches('\u{feff}')).unwrap_or("");
    let mut root: Map<String, Value> = if text.trim().is_empty() {
        Map::new()
    } else {
        match serde_json::from_str::<Value>(text) {
            Ok(Value::Object(map)) => map,
            Ok(_) => return Err("The file is not a JSON object, so Notible did not change it.".into()),
            Err(err) => return Err(format!("The file is not valid JSON (line {}, column {}), so Notible did not change it. Fix it or add the snippet by hand.", err.line(), err.column())),
        }
    };
    match root.entry(key.to_string()).or_insert_with(|| Value::Object(Map::new())) {
        Value::Object(servers) => { servers.insert(ENTRY.to_string(), entry); }
        _ => return Err(format!("\"{key}\" in the file is not an object, so Notible did not change it.")),
    }
    pretty(&Value::Object(root))
}

fn pretty(value: &Value) -> Result<String, String> {
    serde_json::to_string_pretty(value).map(|text| text + "\n").map_err(|e| e.to_string())
}

/// Identifies the file as previewed, so a write refuses a file changed since.
pub fn fingerprint(existing: Option<&[u8]>) -> String {
    match existing {
        None => "none".into(),
        Some(bytes) => format!("{:x}", sha2::Sha256::digest(bytes)),
    }
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub client: Client,
    pub path: String,
    pub exists: bool,
    pub before: Option<String>,
    pub after: Option<String>,
    pub fingerprint: String,
    pub error: Option<String>,
}

fn read_existing(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("{} could not be read: {err}", path.display())),
    }
}

pub fn preview_at(client: Client, path: &Path, server: &ServerPaths) -> Result<Preview, String> {
    let existing = read_existing(path)?;
    let before = existing.as_deref().map(|bytes| String::from_utf8_lossy(bytes).into_owned());
    let (after, error) = match merged(client, before.as_deref(), server) {
        Ok(text) => (Some(text), None),
        Err(err) => (None, Some(err)),
    };
    Ok(Preview {
        client,
        path: path.display().to_string(),
        exists: existing.is_some(),
        fingerprint: fingerprint(existing.as_deref()),
        before,
        after,
        error,
    })
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Written {
    pub path: String,
    pub backup: Option<String>,
}

/// Back the file up, then write the merged content through a temporary file.
/// `previewed` is the fingerprint the user saw; a file changed since is refused.
pub fn write_at(client: Client, path: &Path, server: &ServerPaths, previewed: &str, now_ms: u128) -> Result<Written, String> {
    let existing = read_existing(path)?;
    if fingerprint(existing.as_deref()) != previewed {
        return Err(format!("{} changed since the preview. Nothing was written; review it again.", path.display()));
    }
    let before = existing.as_deref().map(|bytes| String::from_utf8_lossy(bytes).into_owned());
    let after = merged(client, before.as_deref(), server)?;
    let folder = path.parent().ok_or("The configuration path has no folder.")?;
    std::fs::create_dir_all(folder).map_err(|e| format!("{} could not be created: {e}", folder.display()))?;
    let file_name = path.file_name().ok_or("The configuration path has no file name.")?.to_string_lossy().into_owned();
    let backup = match &existing {
        Some(bytes) => {
            let backup = folder.join(format!("{file_name}.notible-backup-{now_ms}"));
            std::fs::write(&backup, bytes).map_err(|e| format!("The backup {} could not be written, so nothing was changed: {e}", backup.display()))?;
            Some(backup.display().to_string())
        }
        None => None,
    };
    let temp = folder.join(format!("{file_name}.notible-tmp"));
    std::fs::write(&temp, after.as_bytes()).map_err(|e| format!("{} could not be written: {e}", temp.display()))?;
    if let Err(err) = std::fs::rename(&temp, path) {
        let _ = std::fs::remove_file(&temp);
        return Err(format!("{} could not be written: {err}", path.display()));
    }
    Ok(Written { path: path.display().to_string(), backup })
}

fn percent_encode(text: &str) -> String {
    text.bytes().map(|b| match b {
        b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
        _ => format!("%{b:02X}"),
    }).collect()
}

/// A one-click install link the client itself confirms, where it has one.
pub fn install_link(client: Client, server: &ServerPaths) -> Option<String> {
    match client {
        Client::Cursor => {
            use base64::Engine;
            let config = serde_json::to_string(&entry(client, server)).ok()?;
            let encoded = base64::engine::general_purpose::STANDARD.encode(config);
            Some(format!("cursor://anysphere.cursor-deeplink/mcp/install?name={ENTRY}&config={}", percent_encode(&encoded)))
        }
        Client::Vscode => {
            let mut config = entry(client, server);
            let object = config.as_object_mut()?;
            object.remove("type");
            object.insert("name".into(), json!(ENTRY));
            Some(format!("vscode:mcp/install?{}", percent_encode(&serde_json::to_string(&config).ok()?)))
        }
        _ => None,
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// The Combwork workspace the user picked in this session (Rust-held, so a
/// write never takes a folder from the webview).
#[derive(Default)]
pub struct CombworkWorkspace(pub std::sync::Mutex<Option<PathBuf>>);

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientStatus {
    pub client: Client,
    pub path: Option<String>,
    pub available: bool,
    pub exists: bool,
    pub install_link: Option<String>,
    /// What the button writes for Notible, to copy by hand instead.
    pub snippet: String,
}

fn target(client: Client, workspace: &CombworkWorkspace) -> Result<PathBuf, String> {
    let roots = Roots::current()?;
    let picked = crate::locked(&workspace.0).clone();
    config_path(client, &roots, picked.as_deref()).ok_or_else(|| "Choose the Combwork workspace folder first.".to_string())
}

fn server(app: &tauri::AppHandle) -> Result<ServerPaths, String> {
    let info = crate::mcp_server_paths(app)?;
    if !info.bundled && !crate::sandbox::is_test_instance() {
        return Err("This build has no bundled MCP server, so there is nothing to add.".into());
    }
    Ok(ServerPaths { command: info.command, script: info.server_script, database: info.database_path })
}

#[tauri::command]
pub fn mcp_clients_status(app: tauri::AppHandle, workspace: tauri::State<CombworkWorkspace>) -> Result<Vec<ClientStatus>, String> {
    let roots = Roots::current()?;
    let picked = crate::locked(&workspace.0).clone();
    let paths = crate::mcp_server_paths(&app)?;
    let server = ServerPaths { command: paths.command, script: paths.server_script, database: paths.database_path };
    Ok(Client::ALL.iter().map(|&client| {
        let path = config_path(client, &roots, picked.as_deref());
        ClientStatus {
            client,
            available: path.as_deref().is_some_and(|p| available(client, p)),
            exists: path.as_deref().is_some_and(Path::is_file),
            path: path.map(|p| p.display().to_string()),
            install_link: install_link(client, &server),
            snippet: merged(client, None, &server).unwrap_or_default(),
        }
    }).collect())
}

/// Native folder picker for the Combwork workspace (the folder that holds `.combwork`).
#[tauri::command]
pub async fn mcp_client_pick_combwork(app: tauri::AppHandle, workspace: tauri::State<'_, CombworkWorkspace>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = crate::sandbox::picked_path().unwrap_or_else(|| app.dialog().file().blocking_pick_folder().map(|f| f.to_string()));
    let Some(chosen) = picked else { return Ok(None) };
    let mut folder = PathBuf::from(chosen);
    if folder.file_name().is_some_and(|name| name == ".combwork") {
        folder.pop();
    }
    if !folder.join(".combwork").is_dir() {
        return Err(format!("{} has no .combwork folder. Choose the folder of a Combwork workspace.", folder.display()));
    }
    *crate::locked(&workspace.0) = Some(folder.clone());
    Ok(Some(folder.display().to_string()))
}

#[tauri::command]
pub fn mcp_client_preview(app: tauri::AppHandle, workspace: tauri::State<CombworkWorkspace>, client: Client) -> Result<Preview, String> {
    preview_at(client, &target(client, &workspace)?, &server(&app)?)
}

#[tauri::command]
pub fn mcp_client_install(app: tauri::AppHandle, workspace: tauri::State<CombworkWorkspace>, client: Client, fingerprint: String) -> Result<Written, String> {
    let path = target(client, &workspace)?;
    let server = server(&app)?;
    if client != Client::Combwork && !available(client, &path) {
        return Err(format!("{} was not found on this computer ({} is missing).", client.name(), path.parent().map(|p| p.display().to_string()).unwrap_or_default()));
    }
    let title = format!("Add Notible to {}?", client.name());
    let body = format!(
        "Notible will back up and change {}. Only its \"notible\" entry is set; other servers stay. {} will then be able to use Notible as Settings → MCP server allows.",
        crate::dialog_safe(&path.display().to_string(), 240),
        client.name(),
    );
    crate::mcp_cleanup::confirm_access_widening(&app, &title, &body, "Add")?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or_default();
    write_at(client, &path, &server, &fingerprint, now)
}

#[tauri::command]
pub fn mcp_client_open_link(app: tauri::AppHandle, client: Client) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let link = install_link(client, &server(&app)?).ok_or("This client has no install link.")?;
    app.opener().open_url(link, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server() -> ServerPaths {
        ServerPaths {
            command: r"C:\Program Files\Notible\mcp-server\runtime\node.exe".into(),
            script: r"C:\Program Files\Notible\mcp-server\index.js".into(),
            database: r"C:\Users\Ann\AppData\Roaming\com.notible.app\notible.db".into(),
        }
    }

    struct Temp(PathBuf);
    impl Temp {
        fn new(tag: &str) -> Temp {
            let dir = std::env::temp_dir().join(format!("notible-mcp-clients-{tag}-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
            std::fs::create_dir_all(&dir).unwrap();
            Temp(dir)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
    }

    fn parse(text: &str) -> Value { serde_json::from_str(text).unwrap() }

    #[test]
    fn paths_follow_each_clients_docs() {
        let roots = Roots::under(Path::new(r"C:\h"));
        let p = |c| config_path(c, &roots, Some(Path::new(r"C:\ws"))).unwrap();
        assert_eq!(p(Client::ClaudeDesktop), Path::new(r"C:\h\AppData\Roaming\Claude\claude_desktop_config.json"));
        assert_eq!(p(Client::Cursor), Path::new(r"C:\h\.cursor\mcp.json"));
        assert_eq!(p(Client::Vscode), Path::new(r"C:\h\AppData\Roaming\Code\User\mcp.json"));
        assert_eq!(p(Client::Windsurf), Path::new(r"C:\h\.codeium\windsurf\mcp_config.json"));
        assert_eq!(p(Client::LmStudio), Path::new(r"C:\h\.lmstudio\mcp.json"));
        assert_eq!(p(Client::Combwork), Path::new(r"C:\ws\.combwork\mcp\notible.json"));
        assert_eq!(config_path(Client::Combwork, &roots, None), None, "Combwork needs a picked workspace");
    }

    #[test]
    fn claude_desktop_store_build_is_preferred_when_present() {
        let home = Temp::new("store");
        let roots = Roots::under(&home.0);
        let store = roots.local_appdata.join(r"Packages\Claude_pzs8sxrjxfjjc\LocalCache\Roaming\Claude");
        std::fs::create_dir_all(&store).unwrap();
        assert_eq!(config_path(Client::ClaudeDesktop, &roots, None).unwrap(), store.join("claude_desktop_config.json"));
    }

    #[test]
    fn entries_use_each_clients_format() {
        let s = server();
        let plain = entry(Client::Cursor, &s);
        assert_eq!(plain, json!({ "command": s.command, "args": [s.script], "env": { "NOTIBLE_DB_PATH": s.database } }));
        assert_eq!(parse(&merged(Client::Vscode, None, &s).unwrap())["servers"]["notible"]["type"], "stdio");
        for client in [Client::ClaudeDesktop, Client::Cursor, Client::Windsurf, Client::LmStudio] {
            assert_eq!(parse(&merged(client, None, &s).unwrap()), json!({ "mcpServers": { "notible": plain } }));
        }
        let combwork = parse(&merged(Client::Combwork, Some("{\"old\":1}"), &s).unwrap());
        assert!(combwork["description"].as_str().unwrap().contains("Notible"));
        assert_eq!(combwork["command"], s.command.as_str(), "absolute installed paths, not ${{CW_MCP_DIR}}");
        assert_eq!(combwork["args"], json!([s.script]));
        assert!(combwork.get("old").is_none(), "Combwork's notible.json is Notible's own");
    }

    #[test]
    fn merge_keeps_other_servers_and_settings() {
        let s = server();
        let existing = r#"{ "globalShortcut": "Ctrl+Space", "mcpServers": { "github": { "command": "gh", "args": ["mcp"] }, "notible": { "command": "old" } } }"#;
        let out = parse(&merged(Client::ClaudeDesktop, Some(existing), &s).unwrap());
        assert_eq!(out["globalShortcut"], "Ctrl+Space");
        assert_eq!(out["mcpServers"]["github"], json!({ "command": "gh", "args": ["mcp"] }));
        assert_eq!(out["mcpServers"]["notible"]["command"], s.command.as_str(), "an old notible entry is replaced");
        let vscode = parse(&merged(Client::Vscode, Some(r#"{"inputs":[{"id":"x"}],"servers":{"other":{"type":"http","url":"https://x"}}}"#), &s).unwrap());
        assert_eq!(vscode["inputs"], json!([{ "id": "x" }]));
        assert_eq!(vscode["servers"]["other"]["url"], "https://x");
        assert!(merged(Client::Cursor, Some("\u{feff}{}"), &s).is_ok(), "a byte-order mark is fine");
        assert!(merged(Client::Cursor, Some("  \n"), &s).is_ok(), "an empty file is fine");
    }

    #[test]
    fn malformed_files_are_refused() {
        let s = server();
        let err = merged(Client::Cursor, Some("{ \"mcpServers\": { ,"), &s).unwrap_err();
        assert!(err.contains("not valid JSON (line 1"), "{err}");
        assert!(merged(Client::Cursor, Some("[1]"), &s).unwrap_err().contains("not a JSON object"));
        assert!(merged(Client::Cursor, Some(r#"{"mcpServers":[]}"#), &s).unwrap_err().contains("\"mcpServers\""));
        assert!(merged(Client::Vscode, Some("// comment\n{}"), &s).is_err(), "comments are refused rather than lost");
    }

    #[test]
    fn write_backs_up_merges_and_refuses_changed_or_malformed_files() {
        let dir = Temp::new("write");
        let s = server();
        let path = dir.0.join(".cursor").join("mcp.json");
        // No file yet: created, no backup.
        let first = preview_at(Client::Cursor, &path, &s).unwrap();
        assert!(!first.exists && first.before.is_none() && first.error.is_none());
        let written = write_at(Client::Cursor, &path, &s, &first.fingerprint, 1).unwrap();
        assert!(written.backup.is_none());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), first.after.unwrap());
        // Another server added by hand: kept, and the old file is backed up byte for byte.
        let original = "{\"mcpServers\":{\"github\":{\"command\":\"gh\"}}}";
        std::fs::write(&path, original).unwrap();
        let preview = preview_at(Client::Cursor, &path, &s).unwrap();
        assert_eq!(preview.before.as_deref(), Some(original));
        let written = write_at(Client::Cursor, &path, &s, &preview.fingerprint, 2).unwrap();
        assert_eq!(std::fs::read_to_string(written.backup.unwrap()).unwrap(), original);
        let now = parse(&std::fs::read_to_string(&path).unwrap());
        assert_eq!(now["mcpServers"]["github"]["command"], "gh");
        assert_eq!(now["mcpServers"]["notible"]["args"][0], s.script.as_str());
        assert!(!dir.0.join(".cursor").join("mcp.json.notible-tmp").exists());
        // Changed since the preview: refused, untouched.
        let stale = preview_at(Client::Cursor, &path, &s).unwrap();
        std::fs::write(&path, "{\"mcpServers\":{}}").unwrap();
        assert!(write_at(Client::Cursor, &path, &s, &stale.fingerprint, 3).unwrap_err().contains("changed since the preview"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"mcpServers\":{}}");
        // Malformed: the preview says why, and a write changes nothing and backs nothing up.
        std::fs::write(&path, "{ broken").unwrap();
        let bad = preview_at(Client::Cursor, &path, &s).unwrap();
        assert!(bad.after.is_none() && bad.error.as_deref().unwrap().contains("not valid JSON"));
        assert!(write_at(Client::Cursor, &path, &s, &bad.fingerprint, 4).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ broken");
        assert!(!dir.0.join(".cursor").join("mcp.json.notible-backup-4").exists());
    }

    #[test]
    fn combwork_writes_into_the_workspace() {
        let dir = Temp::new("combwork");
        std::fs::create_dir_all(dir.0.join(".combwork")).unwrap();
        let path = config_path(Client::Combwork, &Roots::under(&dir.0), Some(&dir.0)).unwrap();
        assert!(available(Client::Combwork, &path), "the mcp folder may not exist yet");
        let preview = preview_at(Client::Combwork, &path, &server()).unwrap();
        write_at(Client::Combwork, &path, &server(), &preview.fingerprint, 1).unwrap();
        let written = parse(&std::fs::read_to_string(&path).unwrap());
        assert_eq!(written["args"][0], server().script.as_str());
        assert!(written["env"].as_object().unwrap().keys().all(|k| k == "NOTIBLE_DB_PATH"), "no secrets");
    }

    #[test]
    fn availability_needs_the_clients_folder() {
        let dir = Temp::new("avail");
        let roots = Roots::under(&dir.0);
        let cursor = config_path(Client::Cursor, &roots, None).unwrap();
        assert!(!available(Client::Cursor, &cursor), "Cursor not installed: snippet only");
        std::fs::create_dir_all(cursor.parent().unwrap()).unwrap();
        assert!(available(Client::Cursor, &cursor));
    }

    #[test]
    fn install_links_carry_the_entry() {
        use base64::Engine;
        let s = server();
        let cursor = install_link(Client::Cursor, &s).unwrap();
        let config = cursor.split("&config=").nth(1).unwrap().replace("%2B", "+").replace("%2F", "/").replace("%3D", "=");
        let decoded = base64::engine::general_purpose::STANDARD.decode(config).unwrap();
        assert_eq!(parse(std::str::from_utf8(&decoded).unwrap()), entry(Client::Cursor, &s));
        assert!(cursor.starts_with("cursor://anysphere.cursor-deeplink/mcp/install?name=notible&config="));
        let vscode = install_link(Client::Vscode, &s).unwrap();
        assert!(vscode.starts_with("vscode:mcp/install?%7B"));
        assert!(!vscode.contains(' ') && !vscode.contains('\\'));
        assert_eq!(install_link(Client::Windsurf, &s), None);
    }
}
