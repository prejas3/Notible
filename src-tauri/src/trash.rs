use crate::{db, err_to_string, mcp_cleanup, AppState};
use rusqlite::{params, Connection, OptionalExtension, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

// Local provenance only. Never infer a batch from coincident timestamps.
fn schema(c: &Connection) -> Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS trash_origin(
        id TEXT PRIMARY KEY, batch TEXT NOT NULL, path TEXT NOT NULL, ai INTEGER NOT NULL);
        CREATE TRIGGER IF NOT EXISTS clear_origin AFTER UPDATE OF trashed_at ON objects
        WHEN NEW.trashed_at IS NOT OLD.trashed_at BEGIN DELETE FROM trash_origin WHERE id=OLD.id; END;
        CREATE TRIGGER IF NOT EXISTS drop_origin AFTER DELETE ON objects BEGIN
        DELETE FROM trash_origin WHERE id=OLD.id; END;")
}

fn location(c: &Connection, mut parent: Option<String>) -> Result<(Vec<String>, bool)> {
    let mut path = vec![];
    let mut seen = HashSet::new();
    let mut missing = false;
    while let Some(id) = parent {
        if !seen.insert(id.clone()) {
            missing = true;
            break;
        }
        let Some(p) = db::get_object(c, &id)? else {
            missing = true;
            break;
        };
        missing |= p.trashed_at.is_some() || p.archived_at.is_some();
        path.push(p.title);
        parent = p.parent_id;
    }
    path.reverse();
    Ok((path, missing))
}

pub(crate) fn remember(c: &Connection, id: &str, batch: &str, ai: bool) -> Result<()> {
    schema(c)?;
    let obj = db::get_object(c, id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    let (path, _) = location(c, obj.parent_id)?;
    c.execute(
        "INSERT OR REPLACE INTO trash_origin VALUES(?1,?2,?3,?4)",
        params![id, batch, serde_json::json!(path).to_string(), ai],
    )?;
    Ok(())
}

#[tauri::command]
pub fn move_to_trash(
    state: tauri::State<AppState>,
    ids: Vec<String>,
) -> Result<Vec<db::Object>, String> {
    let mut c = state.conn.lock().unwrap_or_else(|p| p.into_inner());
    move_batch(&mut c, &ids).map_err(err_to_string)
}

fn move_batch(c: &mut Connection, ids: &[String]) -> Result<Vec<db::Object>> {
    let tx = c.transaction()?;
    let batch = uuid::Uuid::new_v4().to_string();
    let mut moved = vec![];
    for id in ids {
        if !db::get_object(&tx, id)?.is_some_and(|o| o.trashed_at.is_none()) {
            return Err(rusqlite::Error::InvalidQuery);
        }
        moved.push(db::trash_object(&tx, id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?);
        remember(&tx, id, &batch, false)?;
    }
    tx.commit()?;
    Ok(moved)
}

#[derive(Serialize, Deserialize, PartialEq, Debug)]
pub struct Row {
    id: String,
    title: String,
    r#type: String,
    parent_id: Option<String>,
    trashed_at: i64,
    updated_at: i64,
    batch: Option<String>,
    path: Vec<String>,
    missing: bool,
    ai: bool,
    until: Option<i64>,
}

fn snapshot(c: &Connection) -> Result<Vec<Row>> {
    let holds = mcp_cleanup::hold_deadlines(c)?;
    schema(c)?;
    let mut rows = vec![];
    for o in db::list_trash(c)? {
        let origin: Option<(String, String, bool)> = c
            .query_row(
                "SELECT batch,path,ai FROM trash_origin WHERE id=?1",
                [&o.id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let (mut path, mut missing) = location(c, o.parent_id.clone())?;
        let mut batch = None;
        let mut ai = false;
        if let Some((b, json, source)) = origin {
            let original: Vec<String> =
                serde_json::from_str(&json).map_err(|_| rusqlite::Error::InvalidQuery)?;
            missing |= original != path;
            path = original;
            batch = Some(b);
            ai = source;
        }
        let until = holds.get(&o.id).copied();
        rows.push(Row {
            id: o.id,
            title: o.title,
            r#type: o.r#type,
            parent_id: o.parent_id,
            trashed_at: o.trashed_at.unwrap(),
            updated_at: o.updated_at,
            batch,
            path,
            missing,
            ai,
            until,
        });
    }
    rows.sort_by(|a, b| b.trashed_at.cmp(&a.trashed_at).then(a.id.cmp(&b.id)));
    Ok(rows)
}

#[tauri::command]
pub fn trash_snapshot(state: tauri::State<AppState>) -> Result<Vec<Row>, String> {
    let c = state.conn.lock().unwrap_or_else(|p| p.into_inner());
    snapshot(&c).map_err(err_to_string)
}

fn apply(
    c: &mut Connection,
    expected: &[Row],
    ids: &[String],
    restore: bool,
) -> Result<Option<Vec<String>>> {
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let rows = snapshot(&tx)?;
    if rows != expected {
        return Ok(None);
    }
    let mut files = vec![];
    for id in ids {
        let Some(row) = rows.iter().find(|r| &r.id == id) else {
            return Ok(None);
        };
        if restore {
            db::restore_object(&tx, id)?;
        } else {
            if row.until.is_some() {
                return Ok(None);
            }
            files.extend(db::media_filenames_of_object(&tx, id)?);
            db::delete_in_transaction(&tx, id)?;
        }
    }
    let orphans = db::unreferenced_media(&tx, &files)?;
    tx.commit()?;
    Ok(Some(orphans))
}

#[tauri::command]
pub fn apply_trash(
    app: tauri::AppHandle,
    state: tauri::State<AppState>,
    expected: Vec<Row>,
    ids: Vec<String>,
    restore: bool,
) -> Result<bool, String> {
    let mut c = state.conn.lock().unwrap_or_else(|p| p.into_inner());
    let Some(files) = apply(&mut c, &expected, &ids, restore).map_err(err_to_string)? else {
        return Ok(false);
    };
    if !files.is_empty() {
        crate::remove_media_files(&app, &files);
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn trash_batch_and_stale_preview() {
        let mut c = db::open_in_memory().unwrap();
        let a = db::create_object(&c, "folder", "London", None, None, None).unwrap();
        let b = db::create_object(&c, "note", "Hotel", None, None, Some(&a.id)).unwrap();
        let ids = vec![a.id, b.id];
        move_batch(&mut c, &ids).unwrap();
        let rows = snapshot(&c).unwrap();
        assert_eq!(rows[0].batch, rows[1].batch);
        assert!(rows.iter().any(|r| r.path == ["London"]));
        db::restore_object(&c, &ids[1]).unwrap();
        assert!(apply(&mut c, &rows, &ids, false).unwrap().is_none());
        assert_eq!(snapshot(&c).unwrap().len(), 1);
    }

    #[test]
    fn trash_hold_refuses_whole_selection_and_malformed_log() {
        let mut c = db::open_in_memory().unwrap();
        let ids: Vec<_> = ["one", "two"]
            .iter()
            .map(|name| {
                db::create_object(&c, "note", name, None, None, None)
                    .unwrap()
                    .id
            })
            .collect();
        move_batch(&mut c, &ids).unwrap();
        let before = snapshot(&c).unwrap();
        c.execute(
            "INSERT INTO mcp_cleanup_undo VALUES('a','b',0,?1,?2,NULL)",
            params![
                mcp_cleanup::now() + 60000,
                serde_json::json!([{"id":ids[1]}]).to_string()
            ],
        )
        .unwrap();
        assert!(apply(&mut c, &before, &ids, false).unwrap().is_none());
        let held = snapshot(&c).unwrap();
        assert!(apply(&mut c, &held, &ids, false).unwrap().is_none());
        assert_eq!(snapshot(&c).unwrap(), held);
        assert!(apply(&mut c, &held, &ids[..1], false).unwrap().is_some());
        assert_eq!(snapshot(&c).unwrap()[0].id, ids[1]);
        c.execute("UPDATE mcp_cleanup_undo SET items='bad'", [])
            .unwrap();
        assert!(snapshot(&c).is_err());
    }

    #[test]
    fn trash_independent_child_keeps_original_location() {
        let mut c = db::open_in_memory().unwrap();
        let p = db::create_object(&c, "folder", "London", None, None, None).unwrap();
        let child = db::create_object(&c, "note", "Hotel", None, None, Some(&p.id)).unwrap();
        move_batch(&mut c, &[child.id]).unwrap();
        move_batch(&mut c, std::slice::from_ref(&p.id)).unwrap();
        let rows = snapshot(&c).unwrap();
        assert_ne!(rows[0].batch, rows[1].batch);
        assert!(apply(&mut c, &rows, &[p.id], false).unwrap().is_some());
        let remaining = snapshot(&c).unwrap();
        assert_eq!(remaining[0].path, ["London"]);
        assert!(remaining[0].missing);
    }
}
