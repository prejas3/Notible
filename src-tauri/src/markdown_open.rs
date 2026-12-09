use crate::{db, AppState};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
#[cfg(windows)]
use tauri::{Emitter, Manager};

pub const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS markdown_open_imports (
    path_key TEXT PRIMARY KEY NOT NULL,
    note_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE
);";

const MAX_BYTES: u64 = 5 * 1024 * 1024;
#[cfg(windows)]
const OPEN_EVENT: &str = "markdown-open-pending";

#[derive(Default)]
pub struct Pending {
    paths: Mutex<Vec<PathBuf>>,
    reimports: Mutex<Vec<ReimportOffer>>,
}

struct ReimportOffer {
    token: String,
    path: PathBuf,
    note_id: String,
}

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
}

#[cfg(any(windows, test))]
fn markdown_arg(arg: &str, cwd: &Path) -> Option<PathBuf> {
    let path = Path::new(arg);
    if arg.starts_with('-') || !is_markdown(path) {
        return None;
    }
    let resolved = cwd.join(path);
    #[cfg(windows)]
    if !is_filesystem_path(&resolved) {
        return None;
    }
    resolved.is_absolute().then_some(resolved)
}

#[cfg(windows)]
fn is_filesystem_path(path: &Path) -> bool {
    use std::path::{Component, Prefix};

    path.components().all(|component| match component {
        Component::Prefix(prefix) => matches!(
            prefix.kind(),
            Prefix::Disk(_) | Prefix::VerbatimDisk(_) | Prefix::UNC(..) | Prefix::VerbatimUNC(..)
        ),
        Component::Normal(segment) => !segment.as_encoded_bytes().contains(&b':'),
        _ => true,
    })
}

#[cfg(windows)]
impl Pending {
    pub fn enqueue(&self, args: impl Iterator<Item = String>, cwd: &Path) {
        self.paths
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .extend(args.filter_map(|arg| markdown_arg(&arg, cwd)));
    }
}

#[cfg(windows)]
pub fn forward(app: &tauri::AppHandle, args: Vec<String>, cwd: String) {
    app.state::<Pending>()
        .enqueue(args.into_iter().skip(1), Path::new(&cwd));
    crate::show_main_window(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit(OPEN_EVENT, ());
    }
}

#[derive(Debug)]
pub enum ReadError {
    TooLarge,
    InvalidUtf8,
    Other(String),
}

impl From<String> for ReadError {
    fn from(message: String) -> Self {
        Self::Other(message)
    }
}

impl std::fmt::Display for ReadError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(match self {
            Self::TooLarge => "file too large (max 5 MB)",
            Self::InvalidUtf8 => "stream did not contain valid UTF-8",
            Self::Other(message) => message,
        })
    }
}

pub struct MarkdownImport {
    pub kind: String,
    pub title: String,
    pub content: String,
    pub props: String,
}

impl MarkdownImport {
    /// CCS/1 RULE: Match the in-app importer’s schema validation for work metadata.
    pub fn validated_props(&self, conn: &Connection) -> rusqlite::Result<String> {
        if self.kind == "note" {
            return Ok(self.props.clone());
        }
        let schema: Option<String> = conn
            .query_row(
                "SELECT schema FROM types WHERE name = ?1",
                [&self.kind],
                |row| row.get(0),
            )
            .optional()?;
        let schema: serde_json::Value = schema
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        let mut props: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&self.props).unwrap_or_default();
        for key in ["status", "priority"] {
            let Some(value) = props.remove(key) else {
                continue;
            };
            let Some(value) = value
                .as_str()
                .map(str::trim)
                .filter(|value| !value.is_empty())
            else {
                continue;
            };
            let field = &schema["fields"][key];
            let allowed = if let Some(options) = field["options"].as_array() {
                options
                    .iter()
                    .filter_map(serde_json::Value::as_str)
                    .find(|option| option.to_lowercase() == value.to_lowercase())
            } else if field["type"] == "text" {
                Some(value)
            } else {
                None
            };
            if let Some(allowed) = allowed {
                props.insert(key.into(), allowed.into());
            }
        }
        Ok(serde_json::Value::Object(props).to_string())
    }
}

/// CCS/1 RULE: Match the Notible YAML subset emitted by coreMarkdownTransfer.ts.
fn parse_import(raw: &str, fallback_title: String) -> MarkdownImport {
    let raw = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let normalized = raw.replace("\r\n", "\n");
    let mut body = normalized.as_str();
    let mut kind = "note".to_owned();
    let mut props = serde_json::Map::new();
    let lines: Vec<_> = body.split('\n').take(7).collect();
    if lines.starts_with(&["---", "notible: 1"]) {
        if let Some(end) = (2..lines.len()).find(|&index| lines[index] == "---") {
            let metadata: std::collections::BTreeMap<_, _> = lines[2..end]
                .iter()
                .filter_map(|line| line.split_once(": "))
                .filter_map(|(key, value)| {
                    serde_json::from_str::<String>(value)
                        .ok()
                        .map(|value| (key, value))
                })
                .collect();
            if let Some(value) = metadata
                .get("type")
                .filter(|value| matches!(value.as_str(), "task" | "issue"))
            {
                kind.clone_from(value);
                for key in ["status", "due", "priority"] {
                    if let Some(value) = metadata.get(key) {
                        props.insert(key.into(), serde_json::Value::String(value.clone()));
                    }
                }
            }
            body = body.splitn(end + 2, '\n').nth(end + 1).unwrap_or("").trim_start_matches('\n');
        }
    }
    let (first, rest) = body.split_once('\n').unwrap_or((body, ""));
    let title = if let Some(title) = first.strip_prefix("# ") {
        body = rest.strip_prefix('\n').unwrap_or(rest);
        title.trim().to_owned()
    } else {
        fallback_title
    };
    MarkdownImport {
        kind,
        title,
        content: db::markdown_to_tiptap(body).to_string(),
        props: serde_json::Value::Object(props).to_string(),
    }
}

pub fn read_note(path: &Path) -> Result<MarkdownImport, ReadError> {
    Ok(parse_file(path, &read_source(path)?))
}

fn read_source(path: &Path) -> Result<String, ReadError> {
    let meta = path.metadata().map_err(crate::err_to_string)?;
    if !meta.is_file() {
        return Err(ReadError::Other("not a regular file".into()));
    }
    if meta.len() > MAX_BYTES {
        return Err(ReadError::TooLarge);
    }
    let mut raw = Vec::new();
    std::fs::File::open(path)
        .map_err(crate::err_to_string)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut raw)
        .map_err(crate::err_to_string)?;
    if raw.len() as u64 > MAX_BYTES {
        return Err(ReadError::TooLarge);
    }
    String::from_utf8(raw).map_err(|_| ReadError::InvalidUtf8)
}

fn parse_file(path: &Path, raw: &str) -> MarkdownImport {
    parse_import(
        raw,
        path.file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
    )
}

fn open_note(
    conn: &mut Connection,
    path: &Path,
    reimport_of: Option<&str>,
) -> Result<(db::Object, SourceStatus), ReadError> {
    let resolved = path.canonicalize().map_err(crate::err_to_string)?;
    #[cfg(windows)]
    if !is_filesystem_path(&resolved) {
        return Err(ReadError::Other("not a filesystem path".into()));
    }
    if !is_markdown(path) || !is_markdown(&resolved) {
        return Err(ReadError::Other("only Markdown files can be opened".into()));
    }
    let raw = read_source(&resolved)?;
    let source_hash = format!("{:x}", <sha2::Sha256 as sha2::Digest>::digest(raw.as_bytes()));
    // CCS/1 RULE:canonical path -> one live note in this workspace | SEC:source path stays local
    let path_key = format!(
        "{:x}",
        <sha2::Sha256 as sha2::Digest>::digest(resolved.as_os_str().as_encoded_bytes())
    );
    let tx = conn.transaction().map_err(crate::err_to_string)?;
    let existing: Option<(String, Option<String>, bool)> = tx
        .query_row(
            "SELECT note_id, source_hash, legacy_notice_seen FROM markdown_open_imports WHERE path_key = ?1",
            [&path_key],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(crate::err_to_string)?;
    if let Some(expected_id) = reimport_of {
        if existing.as_ref().map(|(id, _, _)| id.as_str()) != Some(expected_id) {
            return Err(ReadError::Other("Markdown import has changed. Open the file again.".into()));
        }
    } else if let Some((id, previous_hash, legacy_notice_seen)) = existing {
        if let Some(note) = db::get_object(&tx, &id).map_err(crate::err_to_string)? {
            if note.trashed_at.is_none() && note.archived_at.is_none() {
                let source = match previous_hash {
                    Some(hash) if hash == source_hash => SourceStatus::NoNotice,
                    Some(_) => SourceStatus::Changed,
                    None if legacy_notice_seen => SourceStatus::NoNotice,
                    None => {
                        tx.execute(
                            "UPDATE markdown_open_imports SET legacy_notice_seen = 1 WHERE path_key = ?1",
                            [&path_key],
                        )
                        .map_err(crate::err_to_string)?;
                        tx.commit().map_err(crate::err_to_string)?;
                        SourceStatus::Unknown
                    }
                };
                return Ok((note, source));
            }
        }
    }
    let imported = parse_file(&resolved, &raw);
    let props = imported
        .validated_props(&tx)
        .map_err(crate::err_to_string)?;
    let note = db::create_object(
        &tx,
        &imported.kind,
        &imported.title,
        Some(&imported.content),
        Some(&props),
        None,
    )
    .map_err(crate::err_to_string)?;
    tx.execute(
        "INSERT OR REPLACE INTO markdown_open_imports (path_key, note_id, source_hash) VALUES (?1, ?2, ?3)",
        params![path_key, note.id, source_hash],
    )
    .map_err(crate::err_to_string)?;
    tx.commit().map_err(crate::err_to_string)?;
    Ok((note, SourceStatus::NoNotice))
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceStatus {
    NoNotice,
    Changed,
    Unknown,
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureReason {
    TooLarge,
    InvalidUtf8,
    Other,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum OpenResult {
    Opened {
        note: db::Object,
        source: SourceStatus,
        reimport_token: Option<String>,
    },
    Failed { name: String, reason: FailureReason },
}

// CCS/1 SEC:IPC drains OS launch arguments only | IO:no caller-supplied path
#[tauri::command]
pub fn drain_markdown_opens(
    window: tauri::WebviewWindow,
    pending: tauri::State<Pending>,
    state: tauri::State<AppState>,
) -> Vec<OpenResult> {
    if window.label() != "main" {
        return Vec::new();
    }
    let paths = std::mem::take(
        &mut *pending
            .paths
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()),
    );
    let mut conn = state
        .conn
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    paths
        .into_iter()
        .map(|path| match open_note(&mut conn, &path, None) {
            Ok((note, source)) => {
                let reimport_token = (source != SourceStatus::NoNotice).then(|| {
                    let token = uuid::Uuid::new_v4().to_string();
                    let mut offers = pending
                        .reimports
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                    if offers.len() >= 64 {
                        offers.remove(0);
                    }
                    offers.push(ReimportOffer {
                        token: token.clone(),
                        path: path.clone(),
                        note_id: note.id.clone(),
                    });
                    token
                });
                OpenResult::Opened {
                    note,
                    source,
                    reimport_token,
                }
            }
            Err(error) => OpenResult::Failed {
                name: path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                reason: match error {
                    ReadError::TooLarge => FailureReason::TooLarge,
                    ReadError::InvalidUtf8 => FailureReason::InvalidUtf8,
                    ReadError::Other(_) => FailureReason::Other,
                },
            },
        })
        .collect()
}

// CCS/1 SEC: Accept only a one-use token for an OS-supplied path. The current mapping must match the offer.
#[tauri::command]
pub fn reimport_markdown_open(
    window: tauri::WebviewWindow,
    pending: tauri::State<Pending>,
    state: tauri::State<AppState>,
    token: String,
) -> Result<db::Object, String> {
    if window.label() != "main" {
        return Err("Markdown reimport is only available in the main window.".into());
    }
    let offer = {
        let mut offers = pending
            .reimports
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let index = offers
            .iter()
            .position(|offer| offer.token == token)
            .ok_or("Markdown reimport offer expired. Open the file again.")?;
        offers.remove(index)
    };
    let mut conn = state
        .conn
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    open_note(&mut conn, &offer.path, Some(&offer.note_id))
        .map(|(note, _)| note)
        .map_err(crate::err_to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leading_title_becomes_metadata_and_the_body_stays_stable_on_reopen() {
        let body = "First paragraph.\n\n# Body heading\n\n- [x] One\n- [ ] Two\n\n";
        let downloaded = format!("# Note title\n\n{body}");
        let opened = parse_import(&downloaded.replace('\n', "\r\n"), "Filename".into());
        assert_eq!(opened.title, "Note title");
        assert_eq!(opened.content, db::markdown_to_tiptap(body).to_string());
        let opened_again = parse_import(&downloaded, "Another filename".into());
        assert_eq!(opened_again.content, opened.content);

        let no_title = parse_import(body, "Filename".into());
        assert_eq!(no_title.title, "Filename");
        assert_eq!(no_title.content, opened.content);
    }

    #[test]
    fn edited_explorer_note_matches_reopened_markdown_download() {
        let body = "Start\n\n- first\n- second\n\n\\*literal\\*\n\nEnd\n\n";
        let imported = parse_import(&format!("# Explorer\n\n{body}"), "Filename".into());
        let conn = db::open_in_memory().unwrap();
        let note = db::create_object(
            &conn, "note", &imported.title, Some(&imported.content), Some("{}"), None,
        ).unwrap();
        let edited = imported.content.replace("\"End\"", "\"End!\"");
        let saved = db::update_object(&conn, &note.id, None, Some(&edited), None, Some(note.updated_at)).unwrap();
        assert_eq!(saved.content, edited);

        // The desktop scenario checks these exact Download semantics in the JS renderer.
        let downloaded = format!("# {}\n\n{}", saved.title, body.replace("End", "End!"));
        let reopened = parse_import(&downloaded, "Downloaded filename".into());
        assert_eq!(reopened.title, saved.title);
        assert_eq!(reopened.content, saved.content);
    }

    #[test]
    fn markdown_import_drops_unknown_status_and_normalizes_allowed_priority() {
        let conn = db::open_in_memory().unwrap();
        let imported = parse_import("---\nnotible: 1\ntype: \"issue\"\nstatus: \"merged\"\ndue: \"2026-12-05\"\npriority: \" HIGH \"\n---\n# Import\n", "File".into());
        let props: serde_json::Value =
            serde_json::from_str(&imported.validated_props(&conn).unwrap()).unwrap();
        assert_eq!(
            props,
            serde_json::json!({"due":"2026-12-05","priority":"high"})
        );
    }

    #[test]
    fn notible_frontmatter_keeps_work_metadata_and_checkbox_state() {
        let imported = parse_import(
            "---\r\nnotible: 1\r\ntype: \"issue\"\r\nstatus: \"resolved\"\r\ndue: \"2026-12-05\"\r\npriority: \"high\"\r\n---\r\n\r\n# Release\r\n\r\n- [x] Reviewed\r\n- [ ] Ship\r\n",
            "Ignored filename".into(),
        );
        assert_eq!((&*imported.kind, &*imported.title), ("issue", "Release"));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&imported.props).unwrap(),
            serde_json::json!({"status":"resolved","due":"2026-12-05","priority":"high"})
        );
        let checks = db::index_content("test", &imported.content);
        assert_eq!(
            checks
                .iter()
                .map(|entry| (entry.value.as_str(), entry.checked))
                .collect::<Vec<_>>(),
            vec![("Reviewed", Some(true)), ("Ship", Some(false))]
        );
    }

    #[test]
    fn resolves_markdown_arguments_against_the_launch_directory() {
        let cwd = std::env::temp_dir();
        let absolute = cwd.join("Absolute.markdown");
        assert_eq!(
            markdown_arg("My notes.MD", &cwd),
            Some(cwd.join("My notes.MD"))
        );
        assert_eq!(
            markdown_arg(absolute.to_str().unwrap(), &cwd),
            Some(absolute)
        );
        for arg in [
            "--background.md",
            "notes.txt",
            "notes.md.exe",
            "notes.md:stream",
        ] {
            assert_eq!(markdown_arg(arg, &cwd), None);
        }
    }

    #[test]
    #[cfg(windows)]
    fn ignores_device_paths_and_alternate_data_streams() {
        let cwd = std::env::temp_dir();
        for arg in [
            "notes.txt:stream.md",
            r"\\.\device.md",
            r"\\?\GLOBALROOT\device.md",
        ] {
            assert_eq!(markdown_arg(arg, &cwd), None);
        }
    }

    #[test]
    #[cfg(windows)]
    fn accepts_unc_and_verbatim_markdown_paths() {
        let cwd = std::env::temp_dir();
        for arg in [
            r"\\server\share\note.md",
            r"\\?\UNC\server\share\note.markdown",
            r"\\?\C:\notes\note.md",
        ] {
            assert_eq!(markdown_arg(arg, &cwd), Some(PathBuf::from(arg)));
        }
    }

    #[test]
    fn rejects_markdown_over_five_megabytes() {
        let path = std::env::temp_dir().join(format!("{}.md", uuid::Uuid::new_v4()));
        std::fs::File::create(&path)
            .unwrap()
            .set_len(MAX_BYTES + 1)
            .unwrap();
        let result = open_note(&mut db::open_in_memory().unwrap(), &path, None);
        std::fs::remove_file(path).unwrap();
        assert!(matches!(result, Err(ReadError::TooLarge)));
    }

    #[test]
    fn repeated_opens_reuse_the_import_and_report_missing_or_invalid_files() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("Notatka Ł.MARKDOWN");
        std::fs::write(&file, "# Original\n\nBody").unwrap();
        let mut conn = db::open_in_memory().unwrap();
        let (note, source) = open_note(&mut conn, &file, None).unwrap();
        assert_eq!(source, SourceStatus::NoNotice);
        assert_eq!(open_note(&mut conn, &file, None).unwrap().1, SourceStatus::NoNotice);
        assert_eq!(note.title, "Original");
        assert!(note.content.contains("Body"));
        let alias = dir.join(".").join(file.file_name().unwrap());
        std::fs::write(&file, "# Changed").unwrap();
        let (reopened, source) = open_note(&mut conn, &alias, None).unwrap();
        assert_eq!(source, SourceStatus::Changed);
        assert_eq!(note.id, reopened.id);
        assert_eq!(reopened.title, "Original");
        conn.execute("UPDATE markdown_open_imports SET source_hash = NULL", []).unwrap();
        assert_eq!(open_note(&mut conn, &file, None).unwrap().1, SourceStatus::Unknown);
        assert_eq!(open_note(&mut conn, &file, None).unwrap().1, SourceStatus::NoNotice);
        let (reimported, source) = open_note(&mut conn, &file, Some(&note.id)).unwrap();
        assert_eq!(source, SourceStatus::NoNotice);
        assert_eq!(reimported.title, "Changed");
        assert_ne!(reimported.id, note.id);
        assert_eq!(db::get_object(&conn, &note.id).unwrap().unwrap().title, "Original");
        let (reopened, source) = open_note(&mut conn, &alias, None).unwrap();
        assert_eq!(reopened.id, reimported.id);
        assert_eq!(source, SourceStatus::NoNotice);
        assert!(open_note(&mut conn, &file, Some(&note.id)).is_err(), "a stale offer cannot replace the new mapping");
        let unsupported = dir.join("other.txt");
        std::fs::write(&unsupported, "not Markdown").unwrap();
        assert!(open_note(&mut conn, &unsupported, None).is_err());
        std::fs::write(&file, [0xff]).unwrap();
        assert!(matches!(
            open_note(&mut conn, &file, None),
            Err(ReadError::InvalidUtf8)
        ));
        std::fs::remove_file(&file).unwrap();
        assert!(open_note(&mut conn, &file, None).is_err());
        std::fs::remove_file(unsupported).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
