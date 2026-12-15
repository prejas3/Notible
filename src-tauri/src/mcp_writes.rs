use crate::{db, mcp_cleanup};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

type Props = Map<String, Value>;

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
enum Request {
    Update {
        id: String,
        expected_updated_at: i64,
        title: String,
        content: String,
        props: Props,
    },
    Create {
        id: Option<String>,
        r#type: String,
        title: String,
        content: String,
        props: Props,
        parent_id: Option<String>,
    },
    Undo {
        id: String,
        history_id: i64,
        expected_updated_at: Option<i64>,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteEvent {
    id: String,
    r#type: String,
    event: String,
    previous_props: Option<String>,
}

fn protected_key(key: &str) -> bool {
    key.starts_with('_')
        || matches!(
            key,
            "baseCurrency"
                | "plannedBudget"
                | "approvedBudget"
                | "openingCash"
                | "budgetAlertThreshold"
                | "financeVisibility"
        )
}

fn editable_object(conn: &Connection, id: &str) -> Result<(db::Object, Props), String> {
    let object = db::get_object(conn, id)
        .map_err(crate::err_to_string)?
        .filter(|row| row.archived_at.is_none() && row.trashed_at.is_none())
        .ok_or("Object not found.")?;
    if matches!(
        object.r#type.as_str(),
        "financial_entry" | "time_entry" | "vendor"
    ) {
        return Err("Object not found.".into());
    }
    if !matches!(
        object.r#type.as_str(),
        "task" | "issue" | "note" | "todo" | "ticket" | "knowledge_article" | "bookmark"
    ) {
        return Err(format!(
            "Objects of type \"{}\" cannot be changed through MCP.",
            object.r#type
        ));
    }
    let props = serde_json::from_str::<Props>(&object.props)
        .map_err(|_| "This item is protected from AI in Notible.".to_string())?;
    if props
        .get("_protected")
        .is_some_and(|value| value != &Value::Bool(false))
    {
        return Err("This item is protected from AI in Notible.".into());
    }
    Ok((object, props))
}

fn normalize_status(conn: &Connection, kind: &str, props: &mut Props) -> Result<(), String> {
    let Some(status) = props.get("status") else {
        return Ok(());
    };
    if status.is_null()
        || status
            .as_str()
            .is_some_and(|status| status.trim().is_empty())
    {
        props.remove("status");
        return Ok(());
    }
    let schema: Option<String> = conn
        .query_row("SELECT schema FROM types WHERE name = ?1", [kind], |row| {
            row.get(0)
        })
        .optional()
        .map_err(crate::err_to_string)?;
    let schema: Value = schema
        .and_then(|schema| serde_json::from_str(&schema).ok())
        .unwrap_or_default();
    let field = schema["fields"]
        .get("status")
        .ok_or_else(|| format!("Type \"{kind}\" has no status field."))?;
    let raw = status.as_str().ok_or("Status must be text.")?.trim();
    let normalized = raw.to_ascii_lowercase();
    let alias = match normalized.as_str() {
        "in review" | "in-review" | "in_review" => "review",
        "in progress" | "in_progress" => "in-progress",
        "to do" | "to-do" | "to_do" => "todo",
        _ => normalized.as_str(),
    };
    let selected = match field["options"].as_array() {
        Some(options) => {
            let allowed: Vec<_> = options.iter().filter_map(Value::as_str).collect();
            allowed
                .iter()
                .find(|value| value.eq_ignore_ascii_case(raw))
                .or_else(|| {
                    allowed
                        .iter()
                        .find(|value| value.eq_ignore_ascii_case(alias))
                })
                .map(|value| (*value).to_owned())
                .ok_or_else(|| {
                    format!(
                        "Invalid status \"{raw}\" for {kind}. Allowed statuses: {}.",
                        allowed.join(", ")
                    )
                })?
        }
        None => raw.to_owned(),
    };
    props.insert("status".into(), Value::String(selected));
    Ok(())
}

fn keep_owned_props(current: Props, mut next: Props) -> Props {
    next.retain(|key, _| !protected_key(key));
    next.extend(current.into_iter().filter(|(key, _)| protected_key(key)));
    next
}

fn apply(conn: &Connection, request: Request) -> Result<(Value, WriteEvent), String> {
    if !mcp_cleanup::get_settings(conn)
        .map_err(crate::err_to_string)?
        .allow_edits
    {
        return Err("Edits through MCP are turned off in Notible.".into());
    }
    let (object, previous_props, history_id) = match request {
        Request::Update {
            id,
            expected_updated_at,
            title,
            content,
            mut props,
        } => {
            let (before, current_props) = editable_object(conn, &id)?;
            if before.updated_at != expected_updated_at {
                return Err("Conflict: the object changed after the proposal was prepared.".into());
            }
            if title.trim().is_empty() {
                return Err("Title cannot be empty.".into());
            }
            if props.get("status") != current_props.get("status") {
                normalize_status(conn, &before.r#type, &mut props)?;
            }
            let props = Value::Object(keep_owned_props(current_props, props)).to_string();
            let previous =
                json!({"title": before.title, "content": before.content, "props": before.props})
                    .to_string();
            let history_head: i64 = conn
                .query_row("SELECT COALESCE(MAX(id), 0) FROM history", [], |row| {
                    row.get(0)
                })
                .map_err(crate::err_to_string)?;
            let object = db::update_object_in_transaction(
                conn,
                &id,
                Some(title.trim()),
                (content != before.content).then_some(content.as_str()),
                Some(&props),
                Some(expected_updated_at),
                Some("mcp"),
                db::HistorySource::Local,
            )
            .map_err(crate::err_to_string)?;
            let history_id: Option<i64> = conn.query_row(
                "SELECT id FROM history WHERE id > ?1 AND object_id = ?2 AND writer = 'mcp' ORDER BY id DESC LIMIT 1",
                params![history_head, id], |row| row.get(0),
            ).optional().map_err(crate::err_to_string)?;
            let history_id = history_id.filter(|_| previous.len() <= db::HISTORY_SNAPSHOT_MAX);
            if let Some(history_id) = history_id {
                conn.execute("INSERT INTO mcp_write_undo (history_id, updated_at, patch) VALUES (?1, ?2, ?3)",
                    params![history_id, object.updated_at, previous]).map_err(crate::err_to_string)?;
            }
            (object, Some(before.props), history_id)
        }
        Request::Create {
            id,
            r#type,
            title,
            content,
            mut props,
            parent_id,
        } => {
            if !matches!(r#type.as_str(), "task" | "issue" | "note") {
                return Err(format!(
                    "Type \"{type_name}\" cannot be created through MCP.",
                    type_name = r#type
                ));
            }
            if title.trim().is_empty() {
                return Err("Title cannot be empty.".into());
            }
            crate::require_known_type(conn, &r#type)?;
            serde_json::from_str::<Value>(&content).map_err(crate::err_to_string)?;
            if props.keys().any(|key| protected_key(key)) {
                return Err("Protected properties cannot be set through MCP.".into());
            }
            if let Some(id) = &parent_id {
                let parent = db::get_object(conn, id).map_err(crate::err_to_string)?;
                let valid = parent.is_some_and(|parent| {
                    parent.archived_at.is_none()
                        && parent.trashed_at.is_none()
                        && matches!(parent.r#type.as_str(), "project" | "folder" | "space")
                        && serde_json::from_str::<Props>(&parent.props).is_ok_and(|props| {
                            props
                                .get("_protected")
                                .is_none_or(|value| value == &Value::Bool(false))
                        })
                });
                if !valid {
                    return Err(
                        "parentId must reference an active project, folder, or space.".into(),
                    );
                }
            }
            normalize_status(conn, &r#type, &mut props)?;
            let id = id
                .map(|id| uuid::Uuid::parse_str(&id))
                .transpose()
                .map_err(crate::err_to_string)?
                .unwrap_or_else(uuid::Uuid::new_v4)
                .to_string();
            let object = db::create_object_with_id(
                conn,
                &id,
                &r#type,
                title.trim(),
                Some(&content),
                Some(&Value::Object(props).to_string()),
                parent_id.as_deref(),
            )
            .map_err(crate::err_to_string)?;
            db::sync_content_links(conn, &id, &content).map_err(crate::err_to_string)?;
            (object, None, None)
        }
        Request::Undo {
            id,
            history_id,
            expected_updated_at,
        } => {
            let (before, current_props) = editable_object(conn, &id)?;
            if expected_updated_at.is_some_and(|stamp| stamp != before.updated_at) {
                return Err("Conflict: the object changed after the MCP update.".into());
            }
            let (previous, receipt_stamp): (String, Option<i64>) = conn
                .query_row(
                    "SELECT COALESCE(u.patch, h.patch), u.updated_at FROM history h
                     LEFT JOIN mcp_write_undo u ON u.history_id = h.id
                     WHERE h.id = ?1 AND h.object_id = ?2 AND (u.history_id IS NOT NULL OR h.writer IS NULL)",
                    params![history_id, id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()
                .map_err(crate::err_to_string)?
                .ok_or("History entry not found.")?;
            if receipt_stamp.is_some_and(|stamp| stamp != before.updated_at) {
                return Err("Conflict: the object changed after the MCP update.".into());
            }
            let previous: Value = serde_json::from_str(&previous).map_err(crate::err_to_string)?;
            let props = previous["props"]
                .as_str()
                .and_then(|props| serde_json::from_str(props).ok())
                .unwrap_or_default();
            let props = Value::Object(keep_owned_props(current_props, props)).to_string();
            let object = db::update_object_in_transaction(
                conn,
                &id,
                previous["title"].as_str(),
                previous["content"].as_str(),
                Some(&props),
                Some(before.updated_at),
                Some("mcp"),
                db::HistorySource::Restore,
            )
            .map_err(crate::err_to_string)?;
            (object, Some(before.props), None)
        }
    };
    let event = if previous_props.is_some() {
        "object.updated"
    } else {
        "object.created"
    };
    Ok((
        json!({"id": object.id, "historyId": history_id}),
        WriteEvent {
            id: object.id,
            r#type: object.r#type,
            event: event.into(),
            previous_props,
        },
    ))
}

/// CCS/1 RULE: request, mutation, and response share one transaction; failed mutations roll back to their savepoint.
pub fn drain(conn: &Connection, now: i64) -> rusqlite::Result<Vec<WriteEvent>> {
    if !conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM mcp_write_requests WHERE response IS NULL
         OR expires_at < ?1 - CASE durable WHEN 1 THEN 604800000 ELSE 60000 END)",
        [now],
        |row| row.get::<_, bool>(0),
    )? {
        return Ok(Vec::new());
    }
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    tx.execute(
        "DELETE FROM mcp_write_requests WHERE durable = 0 AND expires_at <= ?1 AND response IS NULL",
        [now],
    )?;
    mcp_cleanup::ensure_schema(&tx)?;
    let expired =
        "Queued MCP write expired before Notible could process it. Prepare the change again.";
    tx.execute(
        "INSERT INTO mcp_cleanup_audit (at, event, request_id, client, reason, items, outcome)
         SELECT ?1, 'write_failed', id, '', '', '[]', ?2 FROM mcp_write_requests
         WHERE durable = 1 AND expires_at <= ?1 AND response IS NULL",
        params![now, expired],
    )?;
    tx.execute(
        "UPDATE mcp_write_requests SET response = json_object('error', ?2)
        WHERE durable = 1 AND expires_at <= ?1 AND response IS NULL",
        params![now, expired],
    )?;
    tx.execute(
        "DELETE FROM mcp_write_requests WHERE expires_at < ?1 - CASE durable WHEN 1 THEN 604800000 ELSE 60000 END
         AND response IS NOT NULL", [now],
    )?;
    let pending = {
        let mut stmt = tx.prepare("SELECT id, request, durable FROM mcp_write_requests WHERE response IS NULL ORDER BY rowid LIMIT 20")?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, bool>(2)?,
            ))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let mut events = Vec::new();
    for (id, request, durable) in pending {
        tx.execute_batch("SAVEPOINT mcp_write")?;
        let response = match serde_json::from_str(&request)
            .map_err(crate::err_to_string)
            .and_then(|request| apply(&tx, request))
        {
            Ok((response, event)) => {
                tx.execute(
                    "INSERT INTO mcp_write_events (payload) VALUES (?1)",
                    [serde_json::to_string(&event).expect("serializable MCP event")],
                )?;
                events.push(event);
                response
            }
            Err(error) => {
                tx.execute_batch("ROLLBACK TO mcp_write")?;
                if durable {
                    tx.execute("INSERT INTO mcp_cleanup_audit (at, event, request_id, client, reason, items, outcome)
                        VALUES (?1, 'write_failed', ?2, '', '', '[]', ?3)", params![now, id, error])?;
                }
                json!({"error": error})
            }
        };
        tx.execute_batch("RELEASE mcp_write")?;
        tx.execute(
            "UPDATE mcp_write_requests SET response = ?2 WHERE id = ?1",
            params![id, response.to_string()],
        )?;
    }
    tx.commit()?;
    Ok(events)
}

fn advertise(conn: &Connection, session_id: &str, now: i64) -> rusqlite::Result<()> {
    mcp_cleanup::ensure_schema(conn)?;
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let favourite = mcp_cleanup::favourite(&tx, session_id)?;
    mcp_cleanup::heartbeat(&tx, session_id, favourite.as_deref())?;
    tx.execute("INSERT INTO mcp_write_session VALUES (1, ?1, ?2)
        ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id, heartbeat_at = excluded.heartbeat_at",
        params![session_id, now])?;
    tx.commit()
}

pub fn pending_write_count(conn: &Connection) -> rusqlite::Result<u64> {
    conn.query_row(
        "SELECT COUNT(*) FROM mcp_write_requests WHERE response IS NULL",
        [],
        |row| row.get(0),
    )
}

pub fn clear_after_restore(conn: &Connection, dropped: u64) -> rusqlite::Result<()> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    tx.execute_batch(
        "DELETE FROM mcp_write_requests; DELETE FROM mcp_write_events; DELETE FROM mcp_write_session;",
    )?;
    if dropped > 0 {
        mcp_cleanup::ensure_schema(&tx)?;
        tx.execute(
            "INSERT INTO mcp_cleanup_audit (at, event, request_id, client, reason, items, outcome)
             VALUES (?1, 'write_failed', '', '', '', '[]', ?2)",
            params![
                mcp_cleanup::now(),
                format!("Backup restore dropped {dropped} queued MCP write(s).")
            ],
        )?;
    }
    tx.commit()
}

/// CCS/1 RULE: Native polling keeps writes and cleanup heartbeats live while the WebView is hidden.
pub fn start_worker(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut last_heartbeat: Option<(String, Instant)> = None;
        loop {
            let result = {
                let state = app.state::<crate::AppState>();
                let conn = crate::locked(&state.conn);
                let now = mcp_cleanup::now();
                let session = app.state::<mcp_cleanup::McpCleanupState>().current();
                if last_heartbeat.as_ref().is_none_or(|(last_session, last)| {
                    last_session != &session || last.elapsed() >= Duration::from_secs(5)
                }) {
                    if advertise(&conn, &session, now).is_ok() {
                        last_heartbeat = Some((session, Instant::now()));
                    }
                }
                drain(&conn, now)
            };
            match result {
                Ok(events) if !events.is_empty() => {
                    let _ = app.emit("notible-mcp-writes", ());
                }
                Err(error) => eprintln!("MCP write queue: {error}"),
                _ => {}
            }
            std::thread::sleep(Duration::from_millis(400));
        }
    });
}

/// Consume committed changes after the webview is listening, including writes applied during startup.
#[tauri::command]
pub fn mcp_take_write_events(
    state: tauri::State<crate::AppState>,
) -> Result<Vec<WriteEvent>, String> {
    let conn = crate::locked(&state.conn);
    let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)
        .map_err(crate::err_to_string)?;
    let events = {
        let mut stmt = tx
            .prepare("SELECT payload FROM mcp_write_events ORDER BY rowid")
            .map_err(crate::err_to_string)?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(crate::err_to_string)?;
        rows.map(|row| {
            serde_json::from_str(&row.map_err(crate::err_to_string)?).map_err(crate::err_to_string)
        })
        .collect::<Result<Vec<WriteEvent>, String>>()?
    };
    tx.execute("DELETE FROM mcp_write_events", [])
        .map_err(crate::err_to_string)?;
    tx.commit().map_err(crate::err_to_string)?;
    Ok(events)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restore_audits_pending_live_writes_once_and_clears_the_restored_queue() {
        let live = db::open_in_memory().unwrap();
        let restored = db::open_in_memory().unwrap();
        live.execute_batch(
            "INSERT INTO mcp_write_requests (id, expires_at, request, response) VALUES
             ('one', 25000, '{}', NULL), ('two', 25000, '{}', NULL), ('done', 25000, '{}', '{}');",
        ).unwrap();
        restored.execute_batch(
            "INSERT INTO mcp_write_requests (id, expires_at, request) VALUES ('old', 25000, '{}');
             INSERT INTO mcp_write_events VALUES ('{}');
             INSERT INTO mcp_write_session VALUES (1, 'stale', 1000);",
        ).unwrap();

        clear_after_restore(&restored, pending_write_count(&live).unwrap()).unwrap();

        let queue_rows: u64 = restored.query_row(
            "SELECT (SELECT COUNT(*) FROM mcp_write_requests)
                  + (SELECT COUNT(*) FROM mcp_write_events)
                  + (SELECT COUNT(*) FROM mcp_write_session)",
            [], |row| row.get(0),
        ).unwrap();
        assert_eq!(queue_rows, 0);
        let log = mcp_cleanup::list_audit(&restored, 50).unwrap();
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].event, "write_failed");
        assert_eq!(log[0].outcome, "Backup restore dropped 2 queued MCP write(s).");
    }

    fn write(conn: &Connection, request: Value) -> (Value, Vec<WriteEvent>) {
        conn.execute(
            "INSERT INTO mcp_write_requests (id, expires_at, request) VALUES ('test', 25000, ?1)",
            [request.to_string()],
        )
        .unwrap();
        let events = drain(conn, 1000).unwrap();
        let response: String = conn
            .query_row(
                "SELECT response FROM mcp_write_requests WHERE id = 'test'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(drain(conn, 1000).unwrap().is_empty());
        conn.execute("DELETE FROM mcp_write_requests WHERE id = 'test'", [])
            .unwrap();
        (serde_json::from_str(&response).unwrap(), events)
    }

    #[test]
    fn writes_use_backend_recurrence_and_schema_and_allow_folder_parents() {
        let conn = db::open_in_memory().unwrap();
        let folder = db::create_object(&conn, "folder", "Inbox", None, None, None).unwrap();
        let (created, events) = write(
            &conn,
            json!({"action":"create", "type":"task", "title":"Weekly",
            "content":"{}", "parentId":folder.id, "props":{"status":" IN REVIEW ", "due":"2026-07-16", "recurrence":"weekly"}}),
        );
        let task = db::get_object(&conn, created["id"].as_str().unwrap())
            .unwrap()
            .unwrap();
        assert_eq!(events[0].event, "object.created");
        assert_eq!(
            serde_json::from_str::<Value>(&task.props).unwrap()["status"],
            "review"
        );
        let update = |status| {
            json!({"action":"update", "id":task.id, "expectedUpdatedAt":task.updated_at,
            "title":task.title, "content":task.content, "props":{"status":status,"due":"2026-07-16","recurrence":"weekly"}})
        };
        let (invalid, events) = write(&conn, update("alien"));
        let error = invalid["error"].as_str().unwrap();
        assert!(
            error.contains("Allowed statuses:")
                && error.contains("review")
                && error.contains("merged")
        );
        assert!(events.is_empty());
        assert_eq!(
            db::get_object(&conn, &task.id).unwrap().unwrap().updated_at,
            task.updated_at
        );

        let (updated, events) = write(&conn, update(" MERGED "));
        assert_eq!(
            events[0].previous_props.as_deref(),
            Some(task.props.as_str())
        );
        let children =
            db::query_objects(&conn, Some(&folder.id), Some("task"), None, false, 10).unwrap();
        assert_eq!(children.len(), 2);
        let next = children.iter().find(|row| row.id != task.id).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&next.props).unwrap()["due"],
            "2026-07-23"
        );
        let completed = children.iter().find(|row| row.id == task.id).unwrap();
        assert!(completed.updated_at > task.updated_at);
        assert_eq!(
            serde_json::from_str::<Value>(&completed.props).unwrap()["status"],
            "merged"
        );
        assert!(updated["historyId"].as_i64().is_some());
        let (note, _) = write(
            &conn,
            json!({"action":"create", "type":"note", "title":"In folder",
                "content":r#"{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"- [[Weekly]]"}]}]}"#,
                "props":{}, "parentId":folder.id}),
        );
        assert_eq!(db::get_backlinks(&conn, &task.id).unwrap().len(), 1);
        assert_eq!(
            db::get_object(&conn, note["id"].as_str().unwrap())
                .unwrap()
                .unwrap()
                .parent_id
                .as_deref(),
            Some(folder.id.as_str())
        );
    }

    #[test]
    fn edits_recheck_device_settings_and_preserve_owned_props_on_update_and_undo() {
        let conn = db::open_in_memory().unwrap();
        let note = db::create_object(
            &conn,
            "note",
            "Original",
            None,
            Some(r#"{"_views":[1],"approvedBudget":9}"#),
            None,
        )
        .unwrap();
        let update = json!({"action":"update", "id":note.id, "expectedUpdatedAt":note.updated_at,
            "title":"New", "content":"{}", "props":{"_views":[2], "approvedBudget":10, "title":"custom"}});
        mcp_cleanup::set_setting(&conn, mcp_cleanup::SETTING_ALLOW_EDITS, false).unwrap();
        let (denied, _) = write(&conn, update.clone());
        assert!(denied["error"].as_str().unwrap().contains("turned off"));
        mcp_cleanup::set_setting(&conn, mcp_cleanup::SETTING_ALLOW_EDITS, true).unwrap();
        let (response, _) = write(&conn, update);
        let changed = db::get_object(&conn, &note.id).unwrap().unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&changed.props).unwrap(),
            json!({"_views":[1], "approvedBudget":9, "title":"custom"})
        );
        let undo = json!({"action":"undo","id":note.id,"historyId":response["historyId"],"expectedUpdatedAt":changed.updated_at});
        let (_, events) = write(&conn, undo);
        assert_eq!(events.len(), 1);
        let restored = db::get_object(&conn, &note.id).unwrap().unwrap();
        assert_eq!(restored.title, "Original");
        assert_eq!(
            serde_json::from_str::<Value>(&restored.props).unwrap(),
            json!({"_views":[1], "approvedBudget":9})
        );
    }

    #[test]
    fn durable_expired_requests_are_logged_without_a_mutation() {
        let conn = db::open_in_memory().unwrap();
        conn.execute("INSERT INTO mcp_write_requests (id, expires_at, durable, request) VALUES ('old', 999, 1, '{}')", []).unwrap();
        assert!(drain(&conn, 1000).unwrap().is_empty());
        assert!(drain(&conn, 1000).unwrap().is_empty());
        let log = mcp_cleanup::list_audit(&conn, 10).unwrap();
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].event, "write_failed");
        let response: String = conn
            .query_row(
                "SELECT response FROM mcp_write_requests WHERE id = 'old'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(response.contains("expired"));
    }
}
