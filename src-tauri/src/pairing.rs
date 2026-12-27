//! Local only. Never include this database in workspace backups or exports.
use crate::{db, locked, plugin_store, AppState};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

const OWNERS: [&str; 2] = ["notible.sync", "notible.sync.simple"];
const ERROR: &str = "Protected pairing storage unavailable";

#[derive(Default)]
pub struct Access(Mutex<Option<[String; 2]>>);

pub fn reset(view: &tauri::Webview, load: &tauri::webview::PageLoadPayload<'_>) {
    if view.label() == "main" && matches!(load.event(), tauri::webview::PageLoadEvent::Started) {
        *locked(&view.state::<Access>().0) = None;
    }
}

// Core claims once during module initialization, before loading plugin code.
#[tauri::command]
pub fn sync_pairing_claim(
    view: tauri::Webview,
    access: State<Access>,
) -> Result<[String; 2], String> {
    let mut slot = locked(&access.0);
    if view.label() != "main" || slot.is_some() {
        return Err(ERROR.into());
    }
    let tokens = OWNERS.map(|_| Uuid::new_v4().to_string());
    *slot = Some(tokens.clone());
    Ok(tokens)
}

#[tauri::command]
pub fn sync_pairing(
    app: AppHandle,
    state: State<AppState>,
    access: State<Access>,
    capability: String,
    op: String,
    record: Option<String>,
) -> Result<Option<String>, String> {
    if op == "uninstall" {
        return Err(ERROR.into());
    }
    let slot = locked(&access.0);
    let index = slot
        .as_ref()
        .and_then(|tokens| tokens.iter().position(|v| v == &capability))
        .ok_or(ERROR)?;
    let owner = OWNERS[index];
    let conn = locked(&state.conn);
    if !plugin_store::is_registered(&conn, owner).map_err(|_| ERROR)? {
        return Err(ERROR.into());
    }
    operate(&app, &conn, owner, &op, record).map_err(|_| ERROR.into())
}

pub fn uninstall(app: &AppHandle, conn: &Connection, owner: &str) -> Result<(), String> {
    if OWNERS.contains(&owner)
        && db::get_sync_state(conn, "device_id")
            .map_err(|_| ERROR)?
            .is_some()
    {
        operate(app, conn, owner, "uninstall", None).map_err(|_| ERROR)?;
    }
    Ok(())
}

fn scope(profile: &std::path::Path, owner: &str) -> Result<[u8; 32], serde_json::Error> {
    Ok(Sha256::digest(serde_json::to_vec(&(profile, owner))?).into())
}

// Both plugins share one device. The profile path distinguishes a copied
// directory on this PC. A local nonce distinguishes matching paths on two
// PCs when only the roaming workspace travels. Neither is a credential.
fn bind_profile(
    conn: &Connection,
    local: &Connection,
    profile: &std::path::Path,
) -> Result<String, Box<dyn std::error::Error>> {
    local.execute_batch("CREATE TABLE IF NOT EXISTS installation(id INTEGER PRIMARY KEY CHECK(id=1), nonce TEXT NOT NULL);")?;
    local.execute(
        "INSERT OR IGNORE INTO installation VALUES(1, ?1)",
        [Uuid::new_v4().to_string()],
    )?;
    let nonce: String = local.query_row("SELECT nonce FROM installation WHERE id=1", [], |r| {
        r.get(0)
    })?;
    let binding = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(profile, nonce))?)
    );
    let prior = db::get_sync_state(conn, "profile_binding")?;
    let current = db::get_sync_state(conn, "device_id")?;
    if prior.as_ref() == Some(&binding) {
        if let Some(id) = &current {
            return Ok(id.clone());
        }
    }
    // No prior marker is the ordinary upgrade path. Never rotate on upgrade.
    let copied = prior.is_some() && current.is_some();
    let tx = conn.unchecked_transaction()?;
    let id = match current {
        Some(id) if !copied => id,
        _ => Uuid::new_v4().to_string(),
    };
    db::set_sync_state(&tx, "profile_binding", &binding)?;
    db::set_sync_state(&tx, "device_id", &id)?;
    if copied {
        db::set_sync_state(&tx, "copied_device", &id)?;
    }
    tx.commit()?;
    Ok(id)
}

// NO-474: a profile copied before it was first bound looks like an ordinary
// upgrade to bind_profile. The plugin sees two installations behind one device
// at the sync place, and this one continues as a copy.
fn split_copy(conn: &Connection) -> Result<String, Box<dyn std::error::Error>> {
    let id = Uuid::new_v4().to_string();
    let tx = conn.unchecked_transaction()?;
    db::set_sync_state(&tx, "device_id", &id)?;
    db::set_sync_state(&tx, "copied_device", &id)?;
    tx.commit()?;
    Ok(id)
}

fn operate(
    app: &AppHandle,
    conn: &Connection,
    owner: &str,
    op: &str,
    record: Option<String>,
) -> Result<Option<String>, Box<dyn std::error::Error>> {
    let profile = crate::app_data_dir(app)?;
    let dir = if crate::sandbox::is_test_instance() {
        profile.clone()
    } else {
        app.path().app_local_data_dir()?
    };
    let scope = scope(&profile, owner)?;
    std::fs::create_dir_all(&dir)?;
    let local = Connection::open(dir.join("sync-pairing.db"))?;
    let mut device = bind_profile(conn, &local, &profile)?;
    if op == "copied" {
        device = split_copy(conn)?;
    }
    let result = access_record(&local, &scope, &device, op, record)?;
    if op == "read"
        && result.is_none()
        && db::get_sync_state(conn, "copied_device")?.as_ref() == Some(&device)
    {
        return Ok(Some(r#"{"restoredBeforeSetup":true,"copied":true}"#.into()));
    }
    if op == "read" && result.is_none() && db::get_sync_state(conn, "restored")?.is_some() {
        // An older plugin may still have its only pairing in WebView storage.
        return Ok(Some(r#"{"restoredBeforeSetup":true}"#.into()));
    }
    Ok(result)
}

#[test]
fn profile_changes_rotate_once_and_upgrades_preserve_identity() {
    use std::path::Path;
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE sync_state(key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        .unwrap();
    db::set_sync_state(&db, "device_id", "original").unwrap();
    let local = Connection::open_in_memory().unwrap();
    let bind = |local, path| bind_profile(&db, local, Path::new(path)).unwrap();
    assert_eq!(bind(&local, "A"), "original");
    assert_eq!(bind(&local, "A"), "original");
    let copy = bind(&local, "B");
    assert_ne!(copy, "original");
    assert_eq!(bind(&local, "B"), copy);
    let other = Connection::open_in_memory().unwrap();
    assert_ne!(bind(&other, "B"), copy);
}

fn access_record(
    local: &Connection,
    scope: &[u8],
    device: &str,
    op: &str,
    record: Option<String>,
) -> Result<Option<String>, Box<dyn std::error::Error>> {
    local.execute_batch("PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS pairing(scope BLOB PRIMARY KEY, value BLOB NOT NULL);")?;
    use rusqlite::OptionalExtension;
    let read = || -> Result<Option<(String, String)>, Box<dyn std::error::Error>> {
        let bytes: Option<Vec<u8>> = local
            .query_row(
                "SELECT value FROM pairing WHERE scope=?1",
                [&scope[..]],
                |r| r.get(0),
            )
            .optional()?;
        bytes
            .map(|b| Ok(serde_json::from_slice(&protect(&b, scope, false)?)?))
            .transpose()
    };
    // The profile and owner determine who can recover a key. The encrypted
    // workspace identity determines whether credentials may be used for sync.
    let saved = match op {
        "clear" | "uninstall" => read().ok().flatten(),
        _ => read()?,
    };
    let changed = saved.as_ref().is_some_and(|(id, _)| id != device);
    if let Some((_, previous)) = saved.as_ref().filter(|_| changed) {
        let data: serde_json::Value = serde_json::from_str(previous)?;
        let paired = ["key", "syncServer", "syncFolder", "refreshToken"]
            .iter()
            .any(|k| !data[*k].is_null());
        if paired && op == "read" {
            return Ok(Some(
                serde_json::json!({"workspaceChanged": true, "key": data["key"]}).to_string(),
            ));
        }
        // Reinstalling into the restored workspace must still offer recovery.
        if paired && op == "uninstall" {
            return Ok(None);
        }
        if paired && op == "replace" {
            let next: serde_json::Value = serde_json::from_str(record.as_deref().ok_or(ERROR)?)?;
            if !next["cacheId"].is_string()
                || next
                    .as_object()
                    .ok_or(ERROR)?
                    .keys()
                    .any(|k| k != "key" && k != "cacheId")
            {
                return Err(ERROR.into());
            }
        }
        if !paired && op == "read" {
            return Ok(Some("{}".into()));
        }
    }
    let value = match op {
        "read" => return Ok(saved.map(|(_, record)| record)),
        "clear" | "uninstall" => "{}".to_owned(), // tombstone masks stale WebView writes
        "copied" => {
            // Keep the key for the user, drop the place. The other copy may use
            // the same server token in this account, so it is not forgotten.
            let old: serde_json::Value = saved
                .as_ref()
                .and_then(|(_, old)| serde_json::from_str(old).ok())
                .unwrap_or_default();
            serde_json::json!({"workspaceChanged": true, "key": old["key"]}).to_string()
        }
        "replace" => record
            .filter(|s| {
                s.len() <= 65536
                    && serde_json::from_str::<serde_json::Value>(s).is_ok_and(|v| v.is_object())
            })
            .ok_or(ERROR)?,
        _ => return Err(ERROR.into()),
    };
    let encrypted = protect(&serde_json::to_vec(&(device, value))?, scope, true)?;
    local.execute(
        "INSERT OR REPLACE INTO pairing VALUES (?1,?2)",
        rusqlite::params![&scope[..], encrypted],
    )?;
    if let Some((_, old)) = saved.filter(|_| op != "copied") {
        let data: serde_json::Value = serde_json::from_str(&old).unwrap_or_default();
        if !changed && op != "uninstall" && data["workspaceChanged"] != true {
            return Ok(None);
        }
        if let Some(id) = data.pointer("/syncServer/id").and_then(|v| v.as_str()) {
            let _ = crate::sync_http::forget_token(id);
        }
    }
    Ok(None)
}

#[cfg(not(windows))]
fn protect(_: &[u8], _: &[u8], _: bool) -> Result<Vec<u8>, &'static str> {
    Err(ERROR)
}

#[cfg(windows)]
fn protect(input: &[u8], scope: &[u8], encrypt: bool) -> Result<Vec<u8>, &'static str> {
    use std::ptr::null;
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};
    let blob = |b: &[u8]| CRYPT_INTEGER_BLOB {
        cbData: b.len() as u32,
        pbData: b.as_ptr().cast_mut(),
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    // DPAPI reads both buffers synchronously and allocates output with LocalAlloc.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &blob(input),
                null(),
                &blob(scope),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &blob(input),
                std::ptr::null_mut(),
                &blob(scope),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(ERROR);
        }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData.cast());
        Ok(bytes)
    }
}

#[cfg(all(test, windows))]
#[test]
fn protected_pairing_is_local_to_owner_workspace_and_profile() {
    use std::path::Path;
    let a = Path::new("sandbox-a");
    let own = scope(a, OWNERS[0]).unwrap();
    let data = b"fixture only";
    let encrypted = protect(data, &own, true).unwrap();
    assert_ne!(encrypted, data);
    assert_eq!(protect(&encrypted, &own, false).unwrap(), data);
    for other in [
        scope(a, OWNERS[1]).unwrap(),
        scope(Path::new("sandbox-b"), OWNERS[0]).unwrap(),
    ] {
        assert!(protect(&encrypted, &other, false).is_err());
    }
}

#[cfg(all(test, windows))]
#[test]
fn a_copy_found_while_running_pauses_and_keeps_its_key() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE sync_state(key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        .unwrap();
    db::set_sync_state(&db, "device_id", "shared").unwrap();
    let local = Connection::open_in_memory().unwrap();
    let scope = b"fixture";
    let paired = r#"{"key":"k","syncFolder":{"id":"f"}}"#;
    access_record(&local, scope, "shared", "replace", Some(paired.into())).unwrap();
    let device = split_copy(&db).unwrap();
    assert_ne!(device, "shared");
    assert_eq!(db::get_sync_state(&db, "device_id").unwrap(), Some(device.clone()));
    access_record(&local, scope, &device, "copied", None).unwrap();
    let read = || access_record(&local, scope, &device, "read", None).unwrap().unwrap();
    let saved: serde_json::Value = serde_json::from_str(&read()).unwrap();
    assert_eq!(saved, serde_json::json!({"workspaceChanged": true, "key": "k"}));
    let fresh = r#"{"cacheId":"c","key":"k"}"#;
    access_record(&local, scope, &device, "replace", Some(fresh.into())).unwrap();
    assert_eq!(read(), fresh);
}

#[cfg(all(test, windows))]
#[test]
fn unreadable_pairing_survives_retry_and_can_be_removed() {
    let local = Connection::open_in_memory().unwrap();
    let scope = b"fixture";
    for action in ["clear", "uninstall"] {
        access_record(&local, scope, "one", "replace", Some("{}".into())).unwrap();
        local
            .execute("UPDATE pairing SET value=x'010203'", [])
            .unwrap();
        for _ in 0..2 {
            assert!(access_record(&local, scope, "one", "read", None).is_err());
        }
        access_record(&local, scope, "one", action, None).unwrap();
        assert_eq!(
            access_record(&local, scope, "one", "read", None)
                .unwrap()
                .as_deref(),
            Some("{}")
        );
    }
}

#[cfg(all(test, windows))]
#[test]
fn restored_workspace_can_recover_key_but_not_credential() {
    let local = Connection::open_in_memory().unwrap();
    let access = |device, op, record| access_record(&local, b"profile", device, op, record);
    let original = r#"{"key":"fixture","syncServer":{"id":"private"},"refreshToken":"private"}"#;
    access("one", "replace", Some(original.into())).unwrap();
    assert_eq!(
        access("one", "read", None).unwrap().as_deref(),
        Some(original)
    );
    access("two", "uninstall", None).unwrap();
    let recovery: serde_json::Value =
        serde_json::from_str(&access("two", "read", None).unwrap().unwrap()).unwrap();
    assert_eq!(
        recovery,
        serde_json::json!({"workspaceChanged":true,"key":"fixture"})
    );
    assert!(access("two", "replace", Some(original.into())).is_err());
    let fresh = r#"{"cacheId":"fresh","key":"fixture"}"#;
    access("two", "replace", Some(fresh.into())).unwrap();
    assert_eq!(access("two", "read", None).unwrap().as_deref(), Some(fresh));
}
