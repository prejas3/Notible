use crate::sandbox::SharedDir;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

fn grant(app: &tauri::AppHandle, id: &str) -> Result<PathBuf, String> {
    let id = Uuid::parse_str(id).map_err(|e| e.to_string())?;
    Ok(crate::app_data_dir(app)?
        .join("sync-grants")
        .join(id.to_string()))
}

#[tauri::command]
pub async fn sync_pick(app: tauri::AppHandle, simple: bool) -> Result<Value, String> {
    let chosen = crate::sandbox::picked_path().unwrap_or_else(|| {
        app.dialog()
            .file()
            .set_title(if simple {
                "Notible Sync Simple"
            } else {
                "Notible Sync"
            })
            .blocking_pick_folder()
            .map(|p| p.to_string())
    });
    let Some(path) = chosen else {
        return Ok(Value::Null);
    };
    let root = PathBuf::from(&path)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    SharedDir::granted(&root, simple, true)?;
    let id = Uuid::new_v4().to_string();
    let file = grant(&app, &id)?;
    std::fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(file, json!([root, simple]).to_string()).map_err(|e| e.to_string())?;
    Ok(json!({"id": id, "path":path}))
}

#[tauri::command]
pub async fn sync_folder(
    app: tauri::AppHandle,
    id: String,
    op: String,
    name: Option<String>,
    data: Option<String>,
    absent: Option<bool>,
    repair_size: Option<u64>,
) -> Result<Value, String> {
    let file = grant(&app, &id)?;
    if op == "forget" {
        return std::fs::remove_file(file)
            .map(|_| Value::Null)
            .map_err(|e| e.to_string());
    }
    let (root, simple): (PathBuf, bool) =
        serde_json::from_slice(&std::fs::read(file).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    let dir = SharedDir::granted(&root, simple, false)?;
    let name = name.unwrap_or_default();
    match op.as_str() {
        #[cfg(windows)]
        "watch" => tauri::async_runtime::spawn_blocking(move || json!(dir.wait_for_change(&id, 15_000)))
            .await
            .map_err(|e| e.to_string()),
        "list" => Ok(json!(dir.list()?)),
        "read" => Ok(json!(STANDARD.encode(dir.read(&name)?))),
        "write" => {
            let encoded = data
                .filter(|d| d.len() <= 89_478_488)
                .ok_or("Missing or oversized snapshot")?;
            Ok(json!(dir.write_checked(
                &name,
                &STANDARD.decode(encoded).map_err(|e| e.to_string())?,
                absent.unwrap_or(false)
                    || name == "workspace-key.txt"
                    || (name.starts_with("media.") && repair_size.is_none()),
                repair_size,
            )?))
        }
        "delete" if name != "workspace-key.txt" => dir.delete(&name).map(|_| Value::Null),
        _ => Err("Invalid sync operation".into()),
    }
}
