//! Finishes or undoes a restore that a crash or power cut interrupted (NO-494).
//!
//! `db::restore_db_copy` moves `notible.db` to `.previous`, then the prepared
//! `.staging` file into its place. This runs before the database is opened,
//! because opening a missing or empty file creates an empty workspace.
//! CCS/1 RULE: never delete a file that might be the only whole copy.
use rusqlite::{Connection, OpenFlags};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    /// Nothing to tell the user.
    Clean,
    /// The restore didn't happen: this is the workspace from before it.
    Undone,
    /// Only the restored copy was usable, so the restore was completed.
    Finished,
    /// The workspace file was damaged. A whole copy from a restore took its
    /// place, and the damaged file stays beside it.
    Replaced,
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
                std::thread::sleep(Duration::from_millis(50));
            }
            other => return other,
        }
    }
    std::fs::rename(from, to)
}

/// What a database file turned out to be.
enum State {
    Whole(Connection),
    /// Empty, cut short, broken, or without the notes table.
    Damaged,
    /// Another program holds it, or the disk didn't answer: nothing is known.
    Unknown(String),
}

/// How long a file may stay locked before we give up on it.
const PATIENCE: Duration = Duration::from_millis(if cfg!(test) { 1500 } else { 5000 });

fn read(path: &Path) -> rusqlite::Result<State> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    conn.busy_timeout(PATIENCE / 5)?;
    let ok: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    let notes: bool =
        conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='objects')", [], |r| r.get(0))?;
    Ok(if ok == "ok" && notes { State::Whole(conn) } else { State::Damaged })
}

/// CCS/1 RULE: only an answer about the content makes a file damaged. A lock
/// or a disk error says nothing about the notes in it.
fn says_damaged(error: &rusqlite::Error) -> bool {
    use rusqlite::ErrorCode::*;
    let rusqlite::Error::SqliteFailure(e, _) = error else { return true };
    e.extended_code == rusqlite::ffi::SQLITE_IOERR_SHORT_READ
        || !matches!(
            e.code,
            DatabaseBusy | DatabaseLocked | CannotOpen | SystemIoFailure | PermissionDenied | ReadOnly
                | OutOfMemory | DiskFull | FileLockingProtocolFailed | OperationInterrupted
        )
}

fn inspect(path: &Path) -> State {
    // SQLite takes a file without one full page (512 bytes at least) for a new,
    // empty database and throws away the journal beside it. Don't open it.
    if std::fs::metadata(path).is_ok_and(|m| m.len() < 512) {
        return State::Damaged;
    }
    let give_up = Instant::now() + PATIENCE;
    loop {
        match read(path) {
            Ok(state) => return state,
            Err(e) if says_damaged(&e) => return State::Damaged,
            Err(e) if Instant::now() >= give_up => return State::Unknown(e.to_string()),
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
}

fn open_whole(path: &Path) -> Option<Connection> {
    match inspect(path) {
        State::Whole(conn) => Some(conn),
        _ => None,
    }
}

/// The first whole one. `Err` when one before it can't be read now: it may be
/// the better copy, so nothing after it is chosen (NO-500).
fn first_whole(files: &[Leftover]) -> Result<Option<(&Leftover, Connection)>, String> {
    for file in files {
        match inspect(&file.path) {
            State::Whole(conn) => return Ok(Some((file, conn))),
            State::Damaged => {}
            State::Unknown(e) => return Err(format!("the workspace is in use or can't be read now: {} ({e})", file.path.display())),
        }
    }
    Ok(None)
}

/// Whether nothing ran since this restore stopped between its two renames.
/// Notible 1.3.1 and later write the nonce into `.staging` before the first
/// rename and clear the pair up at the next start. Older versions wrote no
/// nonce and could run on with the pair beside them.
fn stopped_midway(live: &Path, nonce: &str) -> bool {
    open_whole(&paths(live, nonce).0).is_some_and(|conn| crate::db::restored_by(&conn).as_deref() == Some(nonce))
}

/// Moves a damaged workspace out of the way, with SQLite's files beside it: a
/// journal left there would be applied to the workspace that comes back.
fn set_aside(live: &Path) -> Result<(), String> {
    let with = |path: &Path, suffix: &str| {
        let mut name = path.to_path_buf().into_os_string();
        name.push(suffix);
        PathBuf::from(name)
    };
    let kept = with(live, &format!(".damaged-{}", uuid::Uuid::new_v4()));
    for suffix in ["", "-journal", "-wal", "-shm"] {
        let from = with(live, suffix);
        if from.try_exists().map_err(|e| e.to_string())? {
            rename(&from, &with(&kept, suffix)).map_err(|e| format!("set the damaged workspace aside: {e}"))?;
        }
    }
    Ok(())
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
    if staging.is_empty() && previous.is_empty() {
        return Ok(outcome);
    }

    let damaged = if live.try_exists().map_err(|e| e.to_string())? {
        match inspect(live) {
            State::Whole(_) => None,
            State::Damaged => Some(true),
            State::Unknown(e) => return Err(format!("the workspace is in use or can't be read now: {} ({e})", live.display())),
        }
    } else {
        Some(false)
    };
    let mut finished = false;
    if let Some(damaged) = damaged {
        if let Some((old, conn)) = first_whole(&previous)? {
            // CCS/1 RULE: with its old sync identity this workspace overwrites
            // what this device sent since. Unless it is surely the newest one,
            // it starts like a restored backup: Sync pauses and keeps the key.
            if damaged || !stopped_midway(live, &old.nonce) {
                crate::db::mark_restored(&conn, &old.nonce)?;
            }
            drop(conn);
            set_aside(live)?;
            rename(&old.path, live).map_err(|e| format!("bring the previous workspace back: {e}"))?;
            outcome = Outcome::Undone;
        } else if let Some((new, conn)) = first_whole(&staging)? {
            // The stop may have come before the new identity was written.
            crate::db::mark_restored(&conn, &new.nonce)?;
            drop(conn);
            set_aside(live)?;
            rename(&new.path, live).map_err(|e| format!("finish the restore: {e}"))?;
            outcome = Outcome::Finished;
            finished = true;
        } else if damaged {
            return Err(format!("the workspace could not be read: {}", live.display()));
        } else if let Some(old) = previous.first() {
            return Err(format!("the workspace could not be read: {}", old.path.display()));
        } else {
            // A first restore into an empty profile stopped while copying. The
            // backup it came from is untouched.
            return Ok(outcome);
        }
        if damaged {
            outcome = Outcome::Replaced;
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
        // After a finished restore it could not be read, perhaps only for the moment.
        if !finished && restored.as_deref() == Some(old.nonce.as_str()) {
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

    // NO-500: a workspace that comes back keeps its sync identity only when no
    // Notible ran since. Otherwise it may be older than what was sent.
    #[test]
    fn previous_comes_back_paused_unless_the_restore_just_stopped() {
        type Setup = fn(&Dir);
        let marked: Setup = |d| {
            workspace(&d.staging(), "backup");
            db::mark_restored(&Connection::open(d.staging()).unwrap(), N).unwrap();
        };
        let cases: [(&str, bool, Setup); 6] = [
            ("stopped between the renames", true, marked),
            ("no staging", false, |_| {}),
            ("staging of 1.3.0", false, |d| workspace(&d.staging(), "backup")),
            ("staging of another restore", false, |d| {
                workspace(&d.staging(), "backup");
                db::mark_restored(&Connection::open(d.staging()).unwrap(), "another").unwrap();
            }),
            ("damaged staging", false, |d| fs::write(d.staging(), b"half").unwrap()),
            ("a damaged workspace was in use since", false, |d| {
                workspace(&d.staging(), "backup");
                db::mark_restored(&Connection::open(d.staging()).unwrap(), N).unwrap();
                fs::write(d.live(), b"").unwrap();
            }),
        ];
        for (case, fresh, setup) in cases {
            let d = Dir::new();
            workspace(&d.previous(), "mine");
            setup(&d);
            let outcome = if d.live().exists() { Outcome::Replaced } else { Outcome::Undone };
            assert_eq!(d.run(), Ok(outcome), "{case}");
            assert_eq!(titles(&d.live()), ["mine"], "{case}");
            assert_eq!(state(&d.live(), "device_id").as_deref() == Some("original"), fresh, "{case}");
            assert_eq!(state(&d.live(), "restored").is_none(), fresh, "{case}");
            assert_eq!((d.left(), d.run()), (0, Ok(Outcome::Clean)), "{case}");
        }
    }

    // NO-500: a copy that can't be read now is never passed over.
    #[cfg(windows)]
    #[test]
    fn a_locked_copy_is_waited_for_and_never_passed_over() {
        let other = "99999999-2222-4333-8444-555555555555";
        let locked = |path: &Path| {
            let conn = Connection::open(path).unwrap();
            conn.execute_batch("BEGIN EXCLUSIVE").unwrap();
            conn
        };
        std::thread::scope(|all| {
            for live_damaged in [false, true] {
                for case in ["only staging", "previous before staging", "newer previous before older", "damaged previous, staging"] {
                    for briefly in [true, false] {
                        all.spawn(move || {
                            let name = format!("{case}, live damaged {live_damaged}, briefly {briefly}");
                            let d = Dir::new();
                            if live_damaged {
                                fs::write(d.live(), b"").unwrap();
                            }
                            let (held, title) = match case {
                                "only staging" => { workspace(&d.staging(), "backup"); (d.staging(), "backup") }
                                "previous before staging" => {
                                    workspace(&d.staging(), "backup");
                                    workspace(&d.previous(), "mine");
                                    (d.previous(), "mine")
                                }
                                "newer previous before older" => {
                                    workspace(&paths(&d.live(), other).1, "older");
                                    std::thread::sleep(Duration::from_millis(50));
                                    workspace(&d.previous(), "mine");
                                    (d.previous(), "mine")
                                }
                                _ => {
                                    fs::write(d.previous(), b"broken").unwrap();
                                    workspace(&d.staging(), "backup");
                                    (d.staging(), "backup")
                                }
                            };
                            let lock = locked(&held);
                            if briefly {
                                let release = std::thread::spawn(move || {
                                    std::thread::sleep(Duration::from_millis(300));
                                    drop(lock);
                                });
                                assert!(d.run().is_ok(), "{name}");
                                release.join().unwrap();
                            } else {
                                let before = d.left();
                                assert!(d.run().is_err(), "{name}: refuses to start");
                                drop(lock);
                                assert_eq!((d.left(), d.live().exists()), (before, live_damaged), "{name}: and moves nothing");
                                assert!(d.run().is_ok(), "{name}");
                            }
                            assert_eq!(titles(&d.live()), [title], "{name}");
                        });
                    }
                }
            }
        });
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

    fn damaged(d: &Dir) -> Vec<PathBuf> {
        fs::read_dir(&d.0).unwrap().map(|e| e.unwrap().path())
            .filter(|p| p.file_name().unwrap().to_string_lossy().starts_with("notible.db.damaged-")).collect()
    }

    /// Every file in the folder and the backups, with its content.
    fn everything(dir: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
        let mut all = std::collections::BTreeMap::new();
        for path in fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()) {
            if path.is_dir() { all.extend(everything(&path)); } else { all.insert(path.clone(), fs::read(&path).unwrap()); }
        }
        all
    }

    // NO-498: every damaged live file beside every mix of leftovers.
    #[test]
    fn a_damaged_workspace_never_opens_empty_beside_a_whole_copy() {
        let sample = Dir::new();
        workspace(&sample.live(), "lost");
        let whole = fs::read(sample.live()).unwrap();
        let bare = sample.0.join("bare.db");
        Connection::open(&bare).unwrap().execute_batch("CREATE TABLE other(x); INSERT INTO other VALUES(1);").unwrap();
        let lives = [
            ("zero-byte", Vec::new()),
            ("cut in the header", whole[..60].to_vec()),
            ("cut after a page", whole[..4096].to_vec()),
            ("cut in half", whole[..whole.len() / 2 + 7].to_vec()),
            ("not a database", vec![b'x'; 5000]),
            ("no notes table", fs::read(&bare).unwrap()),
        ];
        let copies = ["mine", "backup"].map(|title| {
            let path = sample.0.join(title);
            workspace(&path, title);
            fs::read(path).unwrap()
        });
        // None = absent, Some(false) = damaged, Some(true) = whole.
        let options = [None, Some(false), Some(true)];
        for (name, bytes) in &lives {
            for previous in options {
                for staging in options {
                    let case = format!("{name}, previous {previous:?}, staging {staging:?}");
                    let d = Dir::new();
                    fs::write(d.live(), bytes).unwrap();
                    for (path, state, title) in [(d.previous(), previous, "mine"), (d.staging(), staging, "backup")] {
                        match state {
                            Some(true) => fs::write(&path, &copies[usize::from(title == "backup")]).unwrap(),
                            Some(false) => fs::write(&path, &whole[..whole.len() / 2]).unwrap(),
                            None => {}
                        }
                    }
                    let before = everything(&d.0);
                    let result = d.run();
                    let expected = if previous == Some(true) { Some("mine") } else if staging == Some(true) { Some("backup") } else { None };
                    match expected {
                        Some(title) => {
                            assert_eq!(result, Ok(Outcome::Replaced), "{case}");
                            assert_eq!(titles(&d.live()), [title], "{case}");
                            let kept = damaged(&d);
                            assert_eq!(kept.len(), 1, "{case}");
                            assert!(fs::read(&kept[0]).unwrap() == *bytes, "{case}: the damaged file is kept as it was");
                            assert!(state(&d.live(), "restored").is_some(), "{case}: Sync pauses");
                            assert_eq!((d.left(), d.run()), (0, Ok(Outcome::Clean)), "{case}");
                            if previous == Some(false) {
                                assert!(d.backups().join(format!("{}{N}.db", db::BEFORE_RESTORE)).exists(), "{case}");
                            }
                        }
                        None if previous.is_none() && staging.is_none() => {
                            assert_eq!(result, Ok(Outcome::Clean), "{case}");
                            assert_eq!(everything(&d.0), before, "{case}");
                        }
                        None => {
                            assert!(result.is_err(), "{case}: refuses to start");
                            assert_eq!(everything(&d.0), before, "{case}: and touches nothing");
                        }
                    }
                }
            }
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_locked_workspace_is_not_a_damaged_one() {
        use std::os::windows::fs::OpenOptionsExt;
        let hold = |path: &Path, by_sqlite: bool| -> Box<dyn std::any::Any + Send> {
            if by_sqlite {
                let conn = Connection::open(path).unwrap();
                conn.execute_batch("BEGIN EXCLUSIVE").unwrap();
                Box::new(conn)
            } else {
                Box::new(fs::OpenOptions::new().read(true).share_mode(0).open(path).unwrap())
            }
        };
        let options = [None, Some(false), Some(true)];
        std::thread::scope(|all| {
            for by_sqlite in [true, false] {
                for previous in options {
                    for staging in options {
                        for briefly in [true, false] {
                            all.spawn(move || {
                                let case = format!("sqlite {by_sqlite}, previous {previous:?}, staging {staging:?}, briefly {briefly}");
                                let d = Dir::new();
                                workspace(&d.live(), "newest");
                                for (path, state, title) in [(d.previous(), previous, "mine"), (d.staging(), staging, "backup")] {
                                    match state {
                                        Some(true) => workspace(&path, title),
                                        Some(false) => fs::write(&path, b"broken").unwrap(),
                                        None => {}
                                    }
                                }
                                let left = d.left();
                                let before = everything(&d.0);
                                let lock = hold(&d.live(), by_sqlite);
                                if briefly {
                                    let release = std::thread::spawn(move || {
                                        std::thread::sleep(Duration::from_millis(300));
                                        drop(lock);
                                    });
                                    let result = d.run();
                                    release.join().unwrap();
                                    assert!(result.is_ok(), "{case}");
                                    if previous.is_some() {
                                        assert_eq!(fs::read_dir(d.backups()).unwrap().count(), 1, "{case}: the other copy is kept");
                                    }
                                } else {
                                    let result = d.run();
                                    drop(lock);
                                    assert_eq!(result.is_err(), left > 0, "{case}");
                                    assert_eq!(everything(&d.0), before, "{case}: nothing moved");
                                }
                                assert_eq!(titles(&d.live()), ["newest"], "{case}");
                                assert!(damaged(&d).is_empty(), "{case}");
                            });
                        }
                    }
                }
            }
        });
    }

    // A journal of the file that is gone or damaged must not be applied to the one that comes back.
    #[test]
    fn a_stale_journal_does_not_touch_the_workspace_that_comes_back() {
        for (live, outcome, kept) in [(None, Outcome::Undone, 1), (Some(b""), Outcome::Replaced, 2)] {
            let d = Dir::new();
            workspace(&d.previous(), "mine");
            if let Some(bytes) = live {
                fs::write(d.live(), bytes).unwrap();
            }
            let journal = PathBuf::from(format!("{}-journal", d.live().display()));
            fs::write(&journal, b"stale").unwrap();
            assert_eq!(d.run(), Ok(outcome));
            assert!(!journal.exists());
            assert_eq!((titles(&d.live()), damaged(&d).len()), (vec!["mine".to_string()], kept));
        }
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
