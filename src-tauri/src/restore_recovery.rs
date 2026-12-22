//! Finishes or undoes a restore that a crash or power cut interrupted (NO-494).
//!
//! `db::restore_db_copy` moves `notible.db` to `.previous`, then the prepared
//! `.staging` file into its place. This runs before the database is opened,
//! because opening a missing file creates an empty workspace.
//! CCS/1 RULE: never delete a file that might be the only whole copy.
use rusqlite::{Connection, OpenFlags};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    /// Nothing to tell the user.
    Clean,
    /// The restore didn't happen: this is the workspace from before it.
    Undone,
    /// Only the restored copy was usable, so the restore was completed.
    Finished,
    /// An earlier workspace of unknown standing now sits among the backups.
    Kept,
}

/// What this start found, until the window asks once.
pub struct Notice(pub Mutex<Outcome>);

#[tauri::command]
pub fn take_restore_notice(notice: tauri::State<Notice>) -> Outcome {
    std::mem::replace(&mut *crate::locked(&notice.0), Outcome::Clean)
}

pub fn paths(live: &Path, nonce: &str) -> (PathBuf, PathBuf) {
    let name = live.file_name().and_then(|v| v.to_str()).unwrap_or("notible.db");
    let file = |kind| live.with_file_name(format!(".{name}.restore-{nonce}.{kind}"));
    (file("staging"), file("previous"))
}

/// Windows refuses a rename while a virus scanner or indexer holds the file.
pub fn rename(from: &Path, to: &Path) -> std::io::Result<()> {
    for _ in 0..10 {
        match std::fs::rename(from, to) {
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(32) => {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            other => return other,
        }
    }
    std::fs::rename(from, to)
}

/// A complete Notible workspace. An empty file is also a valid SQLite
/// database, hence the check for the notes table.
fn open_whole(path: &Path) -> Option<Connection> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE).ok()?;
    let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
    let ok: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).ok()?;
    let notes: bool = conn
        .query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='objects')", [], |r| r.get(0))
        .ok()?;
    (ok == "ok" && notes).then_some(conn)
}

struct Leftover {
    path: PathBuf,
    nonce: String,
}

/// Leftovers of one kind, newest first.
fn leftovers(live: &Path, kind: &str) -> Result<Vec<Leftover>, String> {
    let name = live.file_name().and_then(|v| v.to_str()).ok_or("database path is not UTF-8")?;
    let (prefix, suffix) = (format!(".{name}.restore-"), format!(".{kind}"));
    let mut found = Vec::new();
    for entry in std::fs::read_dir(live.parent().ok_or("database has no folder")?).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let file = entry.file_name().to_string_lossy().into_owned();
        if let Some(nonce) = file.strip_prefix(&prefix).and_then(|rest| rest.strip_suffix(&suffix)) {
            let modified = entry.metadata().and_then(|m| m.modified()).ok();
            found.push((modified, Leftover { path: entry.path(), nonce: nonce.to_owned() }));
        }
    }
    found.sort_by_key(|(modified, _)| std::cmp::Reverse(*modified));
    Ok(found.into_iter().map(|(_, leftover)| leftover).collect())
}

/// `Err` means there are notes on disk that could not be opened: the caller
/// must not open `live`, which would create an empty workspace over them.
pub fn recover(live: &Path, backups: &Path) -> Result<Outcome, String> {
    let staging = leftovers(live, "staging")?;
    let previous = leftovers(live, "previous")?;
    let mut outcome = Outcome::Clean;

    if !live.exists() {
        if staging.is_empty() && previous.is_empty() {
            return Ok(outcome);
        }
        if let Some(old) = previous.iter().find(|p| open_whole(&p.path).is_some()) {
            rename(&old.path, live).map_err(|e| format!("bring the previous workspace back: {e}"))?;
            outcome = Outcome::Undone;
        } else if let Some((new, conn)) = staging.iter().find_map(|s| Some((s, open_whole(&s.path)?))) {
            // The stop may have come before the new identity was written.
            crate::db::mark_restored(&conn, &new.nonce)?;
            drop(conn);
            rename(&new.path, live).map_err(|e| format!("finish the restore: {e}"))?;
            outcome = Outcome::Finished;
        } else if let Some(old) = previous.first() {
            return Err(format!("the workspace could not be read: {}", old.path.display()));
        } else {
            // A first restore into an empty profile stopped while copying. The
            // backup it came from is untouched.
            return Ok(outcome);
        }
    }

    let staging = leftovers(live, "staging")?;
    let previous = leftovers(live, "previous")?;
    if staging.is_empty() && previous.is_empty() {
        return Ok(outcome);
    }
    // A damaged workspace is not a reason to throw its alternatives away.
    let Some(conn) = open_whole(live) else { return Ok(outcome) };
    let restored = crate::db::restored_by(&conn);
    drop(conn);
    for old in previous {
        // CCS/1 RULE: only the restore that put `live` in place may drop its
        // `.previous`. Notible up to 1.3.0 opened an empty workspace after the
        // same crash, and then `.previous` holds the user's only notes.
        // After `Finished` it could not be read, perhaps only for the moment.
        if outcome != Outcome::Finished && restored.as_deref() == Some(old.nonce.as_str()) {
            let _ = std::fs::remove_file(&old.path);
            continue;
        }
        let kept = backups.join(format!("{}{}.db", crate::db::BEFORE_RESTORE, old.nonce));
        match std::fs::create_dir_all(backups).and_then(|_| rename(&old.path, &kept)) {
            Ok(()) if outcome == Outcome::Clean => outcome = Outcome::Kept,
            Ok(()) => {}
            Err(e) => eprintln!("could not move {} to the backups: {e}", old.path.display()),
        }
    }
    for left in staging {
        // The swap never happened, and the backup this was copied from remains.
        if std::fs::remove_file(&left.path).is_ok() && outcome == Outcome::Clean {
            outcome = Outcome::Undone;
        }
        let mut journal = left.path.into_os_string();
        journal.push("-journal");
        let _ = std::fs::remove_file(journal);
    }
    Ok(outcome)
}

/// Shown before any window exists, so before the chosen language is known.
pub fn refuse_start(error: &str) -> ! {
    eprintln!("restore recovery failed: {error}");
    #[cfg(windows)]
    if !crate::sandbox::is_test_instance() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let text = wide(&format!(
            "Restoring a backup was interrupted, and Notible can't open your workspace. Your files have not been deleted. Close other programs that may be using them and start Notible again.\n\nPrzywracanie kopii zapasowej zostało przerwane i Notible nie może otworzyć Twojej przestrzeni. Pliki nie zostały usunięte. Zamknij inne programy, które mogą ich używać, i uruchom Notible ponownie.\n\n{error}"
        ));
        let title = wide("Notible");
        unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_OK | MB_ICONERROR) };
    }
    std::process::exit(1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use std::fs;

    const N: &str = "11111111-2222-4333-8444-555555555555";

    struct Dir(PathBuf);
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    impl Dir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("notible-recover-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&dir).unwrap();
            Dir(dir)
        }
        fn live(&self) -> PathBuf { self.0.join("notible.db") }
        fn backups(&self) -> PathBuf { self.0.join("backups") }
        fn staging(&self) -> PathBuf { paths(&self.live(), N).0 }
        fn previous(&self) -> PathBuf { paths(&self.live(), N).1 }
        fn run(&self) -> Result<Outcome, String> { recover(&self.live(), &self.backups()) }
        fn left(&self) -> usize {
            fs::read_dir(&self.0).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().contains(".restore-")).count()
        }
    }
    fn workspace(path: &Path, title: &str) {
        let conn = db::open(path.to_str().unwrap()).unwrap();
        db::create_object(&conn, "note", title, None, None, None).unwrap();
        db::set_sync_state(&conn, "device_id", "original").unwrap();
    }
    fn titles(path: &Path) -> Vec<String> {
        let conn = Connection::open(path).unwrap();
        let mut stmt = conn.prepare("SELECT title FROM objects WHERE type='note'").unwrap();
        let rows = stmt.query_map([], |r| r.get(0)).unwrap();
        rows.map(Result::unwrap).collect()
    }
    fn state(path: &Path, key: &str) -> Option<String> {
        db::get_sync_state(&Connection::open(path).unwrap(), key).unwrap()
    }

    #[test]
    fn nothing_left_changes_nothing() {
        let d = Dir::new();
        assert_eq!(d.run(), Ok(Outcome::Clean));
        assert!(!d.live().exists());
        workspace(&d.live(), "mine");
        assert_eq!(d.run(), Ok(Outcome::Clean));
        assert_eq!(titles(&d.live()), ["mine"]);
    }

    #[test]
    fn only_previous_comes_back_with_its_identity() {
        let d = Dir::new();
        workspace(&d.previous(), "mine");
        assert_eq!(d.run(), Ok(Outcome::Undone));
        assert_eq!(titles(&d.live()), ["mine"]);
        assert_eq!(state(&d.live(), "device_id").as_deref(), Some("original"));
        assert_eq!(state(&d.live(), "restored"), None);
        assert_eq!((d.left(), d.run()), (0, Ok(Outcome::Clean)));
    }

    #[test]
    fn previous_wins_over_staging() {
        let d = Dir::new();
        workspace(&d.previous(), "mine");
        workspace(&d.staging(), "backup");
        assert_eq!(d.run(), Ok(Outcome::Undone));
        assert_eq!((titles(&d.live()), d.left()), (vec!["mine".to_string()], 0));
    }

    #[test]
    fn unreadable_previous_uses_staging_paused() {
        let d = Dir::new();
        fs::write(d.previous(), b"broken").unwrap();
        workspace(&d.staging(), "backup");
        assert_eq!(d.run(), Ok(Outcome::Finished));
        assert_eq!(titles(&d.live()), ["backup"]);
        assert_ne!(state(&d.live(), "device_id").as_deref(), Some("original"));
        assert_eq!(state(&d.live(), "restored").as_deref(), Some(N));
        assert_eq!(fs::read(d.backups().join(format!("{}{N}.db", db::BEFORE_RESTORE))).unwrap(), b"broken");
    }

    #[test]
    fn only_unreadable_previous_never_becomes_empty() {
        let d = Dir::new();
        fs::write(d.previous(), b"").unwrap();
        fs::write(d.staging(), b"half").unwrap();
        assert!(d.run().is_err());
        assert_eq!((d.live().exists(), d.left()), (false, 2));
    }

    #[test]
    fn only_staging() {
        let d = Dir::new();
        workspace(&d.staging(), "backup");
        assert_eq!(d.run(), Ok(Outcome::Finished));
        assert_eq!((titles(&d.live()), d.left()), (vec!["backup".to_string()], 0));

        let d = Dir::new();
        fs::write(d.staging(), b"half").unwrap();
        assert_eq!((d.run(), d.left()), (Ok(Outcome::Clean), 1));
    }

    #[test]
    fn staging_beside_a_whole_workspace_is_removed() {
        let d = Dir::new();
        workspace(&d.live(), "mine");
        fs::write(d.staging(), b"half").unwrap();
        fs::write(format!("{}-journal", d.staging().display()), b"x").unwrap();
        assert_eq!(d.run(), Ok(Outcome::Undone));
        assert_eq!((titles(&d.live()), d.left()), (vec!["mine".to_string()], 0));
    }

    #[test]
    fn all_three_after_the_swap_drop_the_leftovers() {
        let d = Dir::new();
        workspace(&d.live(), "backup");
        db::mark_restored(&Connection::open(d.live()).unwrap(), N).unwrap();
        workspace(&d.previous(), "mine");
        workspace(&d.staging(), "backup");
        d.run().unwrap();
        assert_eq!((titles(&d.live()), d.left(), d.backups().exists()), (vec!["backup".to_string()], 0, false));
    }

    // 1.3.0 opened an empty workspace after the crash.
    #[test]
    fn all_three_after_an_empty_start_keep_the_notes_as_a_backup() {
        let d = Dir::new();
        drop(db::open(d.live().to_str().unwrap()).unwrap());
        workspace(&d.previous(), "mine");
        workspace(&d.staging(), "backup");
        assert_eq!(d.run(), Ok(Outcome::Kept));
        assert_eq!(d.left(), 0);
        let conn = db::open(d.live().to_str().unwrap()).unwrap();
        for _ in 0..3 {
            db::backup_db(&conn, &d.backups(), 1).unwrap();
        }
        let kept = db::list_backups(&d.backups()).unwrap().into_iter().find(|b| b.filename.starts_with(db::BEFORE_RESTORE)).unwrap();
        assert_eq!(titles(Path::new(&kept.path)), ["mine"]);
    }

    #[test]
    fn a_damaged_workspace_keeps_every_leftover() {
        let d = Dir::new();
        fs::write(d.live(), b"broken").unwrap();
        workspace(&d.previous(), "mine");
        workspace(&d.staging(), "backup");
        assert_eq!((d.run(), d.left()), (Ok(Outcome::Clean), 2));
    }

    #[test]
    fn a_finished_restore_leaves_nothing() {
        let d = Dir::new();
        let source = d.0.join("source.db");
        workspace(&source, "backup");
        workspace(&d.live(), "mine");
        db::restore_db_copy(&source, &d.live()).unwrap();
        assert_eq!((titles(&d.live()), d.left(), d.run()), (vec!["backup".to_string()], 0, Ok(Outcome::Clean)));
    }
}
