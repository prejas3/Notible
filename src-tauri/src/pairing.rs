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

fn scope(
    profile: &std::path::Path,
    device: &str,
    owner: &str,
) -> Result<[u8; 32], serde_json::Error> {
    Ok(Sha256::digest(serde_json::to_vec(&(profile, device, owner))?).into())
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
    let device = match db::get_sync_state(conn, "device_id")? {
        Some(id) => id,
        None => {
            let id = Uuid::new_v4().to_string();
            db::set_sync_state(conn, "device_id", &id)?;
            id
        }
    };
    let scope = scope(&profile, &device, owner)?;
    std::fs::create_dir_all(&dir)?;
    let local = Connection::open(dir.join("sync-pairing.db"))?;
    access_record(&local, &scope, op, record)
}

fn access_record(
    local: &Connection,
    scope: &[u8],
    op: &str,
    record: Option<String>,
) -> Result<Option<String>, Box<dyn std::error::Error>> {
    local.execute_batch("PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS pairing(scope BLOB PRIMARY KEY, value BLOB NOT NULL);")?;
    use rusqlite::OptionalExtension;
    let read = || -> Result<Option<String>, Box<dyn std::error::Error>> {
        let bytes: Option<Vec<u8>> = local
            .query_row(
                "SELECT value FROM pairing WHERE scope=?1",
                [&scope[..]],
                |r| r.get(0),
            )
            .optional()?;
        bytes
            .map(|b| Ok(String::from_utf8(protect(&b, scope, false)?)?))
            .transpose()
    };
    let value = match op {
        "read" => return read(),
        "clear" | "uninstall" => "{}".to_owned(), // tombstone masks stale WebView writes
        "replace" => record
            .filter(|s| {
                s.len() <= 65536
                    && serde_json::from_str::<serde_json::Value>(s).is_ok_and(|v| v.is_object())
            })
            .ok_or(ERROR)?,
        _ => return Err(ERROR.into()),
    };
    // Credential cleanup needs the decrypted handle, but a damaged record
    // must never prevent removal. The write still propagates database errors.
    let old = if op == "uninstall" {
        read().ok().flatten()
    } else {
        None
    };
    let encrypted = protect(value.as_bytes(), scope, true)?;
    local.execute(
        "INSERT OR REPLACE INTO pairing VALUES (?1,?2)",
        rusqlite::params![&scope[..], encrypted],
    )?;
    if let Some(old) = old {
        let data: serde_json::Value = serde_json::from_str(&old).unwrap_or_default();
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
    let own = scope(a, "one", OWNERS[0]).unwrap();
    let data = b"fixture only";
    let encrypted = protect(data, &own, true).unwrap();
    assert_ne!(encrypted, data);
    assert_eq!(protect(&encrypted, &own, false).unwrap(), data);
    for other in [
        scope(a, "two", OWNERS[0]).unwrap(),
        scope(a, "one", OWNERS[1]).unwrap(),
        scope(Path::new("sandbox-b"), "one", OWNERS[0]).unwrap(),
    ] {
        assert!(protect(&encrypted, &other, false).is_err());
    }
}

#[cfg(all(test, windows))]
#[test]
fn unreadable_pairing_survives_retry_and_can_be_removed() {
    let local = Connection::open_in_memory().unwrap();
    let scope = b"fixture";
    for action in ["clear", "uninstall"] {
        access_record(&local, scope, "replace", Some("{}".into())).unwrap();
        local
            .execute("UPDATE pairing SET value=x'010203'", [])
            .unwrap();
        for _ in 0..2 {
            assert!(access_record(&local, scope, "read", None).is_err());
        }
        access_record(&local, scope, action, None).unwrap();
        assert_eq!(
            access_record(&local, scope, "read", None)
                .unwrap()
                .as_deref(),
            Some("{}")
        );
    }
}
