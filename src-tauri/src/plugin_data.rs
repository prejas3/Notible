use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

const VALUE_LIMIT: usize = 256 * 1024;
const QUOTA_ERROR: &str = "pluginData quota";
const VALUE_ERROR: &str = "pluginData value limit";

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS plugin_data(
 plugin_id TEXT NOT NULL,key TEXT NOT NULL,value_json TEXT,version INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,deleted_at INTEGER,PRIMARY KEY(plugin_id,key));";

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
pub struct Record {
    pub plugin_id: String,
    pub key: String,
    pub value_json: Option<String>,
    pub updated_at: i64,
}
pub fn export(c: &Connection) -> rusqlite::Result<Vec<Record>> {
    let mut q = c.prepare(
        "SELECT plugin_id,key,value_json,updated_at FROM plugin_data ORDER BY plugin_id,key",
    )?;
    let rows = q.query_map([], |r| {
        Ok(Record {
            plugin_id: r.get(0)?,
            key: r.get(1)?,
            value_json: r.get(2)?,
            updated_at: r.get(3)?,
        })
    })?;
    rows.collect()
}
fn valid(id: &str, k: &str) -> bool {
    id.len() <= 256
        && crate::plugins::valid_plugin_id(id)
        && k.len() <= 128
        && k.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b":_-".contains(&b))
}
fn current(
    c: &Connection,
    id: &str,
    k: &str,
) -> rusqlite::Result<Option<(i64, i64, Option<String>)>> {
    c.query_row(
        "SELECT version,updated_at,value_json FROM plugin_data WHERE plugin_id=? AND key=?",
        [id, k],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .optional()
}
// Versions are local edit tokens. A peer replacing a value invalidates open editors.
fn write(c: &Connection, id: &str, k: &str, v: Option<&str>, ts: i64) -> Result<i64> {
    if let Some(s) = v {
        if s.len() > VALUE_LIMIT {
            return Err(VALUE_ERROR.into());
        }
        let used:usize=c.query_row("SELECT coalesce(sum(length(cast(value_json as blob))),0) FROM plugin_data WHERE plugin_id=? AND key<>?",[id,k],|r|r.get(0))?;
        if used + s.len() > 5 * 1024 * 1024 {
            return Err(QUOTA_ERROR.into());
        }
    }
    Ok(c.query_row(
        "INSERT INTO plugin_data VALUES(?1,?2,?3,1,?4,?5)
 ON CONFLICT(plugin_id,key) DO UPDATE SET value_json=excluded.value_json,version=version+1,
 updated_at=excluded.updated_at,deleted_at=excluded.deleted_at RETURNING version",
        params![id, k, v, ts, v.is_none().then_some(ts)],
        |r| r.get(0),
    )?)
}
#[derive(Debug, Clone, serde::Serialize)]
pub struct Rejection {
    plugin_id: String,
    key: String,
    reason: &'static str,
}

// Decode each row independently. Only an explicit JSON null denotes a
// tombstone. A missing value must never turn malformed input into deletion.
pub fn apply_batch(c: &Connection, batch: &Value) -> Vec<Rejection> {
    let rows = match batch {
        Value::Null => return vec![],
        Value::Array(rows) => rows.as_slice(),
        _ => {
            return vec![Rejection {
                plugin_id: String::new(),
                key: String::new(),
                reason: "invalid_batch",
            }]
        }
    };
    let mut rejected = Vec::new();
    // Free space before charging new keys. Never evict an existing record
    // simply because two offline workspaces together exceed the quota.
    for deleting in [true, false] {
        for raw in rows
            .iter()
            .filter(|v| (v.get("value_json") == Some(&Value::Null)) == deleting)
        {
            let reason = match Record::deserialize(raw) {
                Ok(row) if raw.get("value_json").is_some() => match merge(c, &row) {
                    Ok(()) => continue,
                    Err(error) if error.is::<rusqlite::Error>() => "storage",
                    Err(error) if error.is::<serde_json::Error>() => "invalid_json",
                    Err(error) => match error.to_string().as_str() {
                        QUOTA_ERROR => "quota",
                        VALUE_ERROR => "value_limit",
                        _ => "invalid_record",
                    },
                },
                _ => "invalid_record",
            };
            let field = |name: &str, max| {
                raw.get(name)
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .chars()
                    .take(max)
                    .collect()
            };
            rejected.push(Rejection {
                plugin_id: field("plugin_id", 256),
                key: field("key", 128),
                reason,
            });
        }
    }
    rejected
}

pub fn merge(c: &Connection, r: &Record) -> Result<()> {
    let (id, k) = (&r.plugin_id, &r.key);
    if !valid(id, k) || k.is_empty() || !(1..=8640000000000000).contains(&r.updated_at) {
        return Err("invalid pluginData record".into());
    }
    if let Some(s) = &r.value_json {
        if s.len() > VALUE_LIMIT {
            return Err(VALUE_ERROR.into());
        }
        serde_json::from_str::<Value>(s)?;
    }
    // Deletion wins a tie, then compare JSON bytes to converge across devices.
    if let Some((_, ts, v)) = current(c, id, k)? {
        if (ts, v.is_none(), &v) >= (r.updated_at, r.value_json.is_none(), &r.value_json) {
            return Ok(());
        }
    }
    write(c, id, k, r.value_json.as_deref(), r.updated_at)?;
    Ok(())
}
pub fn run(
    c: &Connection,
    id: &str,
    op: &str,
    k: &str,
    value: Option<Value>,
    expected: Option<i64>,
) -> Result<Value> {
    let tx = c.unchecked_transaction()?;
    let now = std::time::UNIX_EPOCH.elapsed()?.as_millis() as i64;
    if op == "owners" {
        let mut q=c.prepare("SELECT DISTINCT plugin_id FROM plugin_data WHERE deleted_at IS NULL ORDER BY plugin_id")?;
        let ids = q
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        return Ok(json!(ids));
    }
    if !valid(id, k) || (k.is_empty() && !matches!(op, "list" | "clear")) {
        return Err("invalid pluginData key".into());
    }
    let result = match op {
        "clear" => {
            c.execute("UPDATE plugin_data SET value_json=NULL,version=version+1,updated_at=max(updated_at+1,?1),deleted_at=max(updated_at+1,?1) WHERE plugin_id=?2 AND deleted_at IS NULL",params![now,id])?;
            Value::Null
        }
        "list" => {
            let mut q=c.prepare("SELECT key,version,updated_at,length(cast(value_json as blob)) FROM plugin_data WHERE plugin_id=? AND instr(key,?)=1 AND deleted_at IS NULL ORDER BY key")?;
            let rows=q.query_map([id,k],|r|Ok(json!({"key":r.get::<_,String>(0)?,"version":r.get::<_,i64>(1)?,"updatedAt":r.get::<_,i64>(2)?,"size":r.get::<_,usize>(3)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
            json!(rows)
        }
        "get" | "set" | "delete" => {
            let (ver, ts, old) = current(c, id, k)?.unwrap_or_default();
            if op == "get" {
                return Ok(match old {
                    Some(s) => {
                        json!({"version":ver,"updatedAt":ts,"value":serde_json::from_str::<Value>(&s)?})
                    }
                    None => Value::Null,
                });
            }
            if expected != Some(if old.is_some() { ver } else { 0 })
                || (op == "delete" && old.is_none())
            {
                return Err("pluginData conflict".into());
            }
            let v = (op == "set").then(|| value.unwrap_or(Value::Null).to_string());
            json!({"version":write(c,id,k,v.as_deref(),now.max(ts+1))?})
        }
        _ => return Err("invalid pluginData operation".into()),
    };
    tx.commit()?;
    Ok(result)
}
#[tauri::command]
pub fn plugin_data_request(
    state: tauri::State<crate::AppState>,
    plugin_id: String,
    op: String,
    key: String,
    value: Option<Value>,
    expected_version: Option<i64>,
) -> std::result::Result<Value, String> {
    run(
        &crate::locked(&state.conn),
        &plugin_id,
        &op,
        &key,
        value,
        expected_version,
    )
    .map_err(crate::err_to_string)
}

#[test]
fn plugin_data_roundtrip() {
    let a = crate::db::open_in_memory().unwrap();
    let b = crate::db::open_in_memory().unwrap();
    let call = |op, k, v, e| run(&a, "demo.one", op, k, v, Some(e));
    assert!(call("set", "BAD", None, 0).is_err());
    assert_eq!(
        call("set", "doc:a", Some(json!(42)), 0).unwrap()["version"],
        1
    );
    assert!(call("set", "doc:a", None, 0).is_err());
    assert_eq!(call("list", "doc:", None, 0).unwrap()[0]["size"], 2);
    assert_eq!(call("get", "doc:a", None, 0).unwrap()["value"], 42);
    let first = export(&a).unwrap().remove(0);
    merge(&b, &first).unwrap();
    assert_eq!(export(&b).unwrap()[0].value_json, first.value_json);
    call("delete", "doc:a", None, 1).unwrap();
    merge(&b, &export(&a).unwrap()[0]).unwrap();
    merge(&b, &first).unwrap();
    assert!(export(&b).unwrap()[0].value_json.is_none());
    assert!(call("get", "doc:a", None, 0).unwrap().is_null());
    assert!(call("set", "big", Some(json!("x".repeat(262144))), 0).is_err());
    for i in 0..20 {
        run(
            &a,
            "demo.one",
            "set",
            &format!("k{i}"),
            Some(json!("x".repeat(262142))),
            Some(0),
        )
        .unwrap();
    }
    assert!(call("set", "extra", None, 0).is_err());
}
