// NO-293: why does Properties show a field a type doesn't have? READ-ONLY.
//
//   node scripts/diagnose-type-fields.mjs [path\to\notible.db]
//
// Default: %APPDATA%\com.notible.app\notible.db. The database is opened
// read-only (SQLite refuses any write on this connection), so it is safe to
// run while Notible is open. It prints, per Core type:
//   A. fields in the type's schema that are not the type's own (from migration
//      007, which merged old per-object `_customFields` into the type, or from a
//      plugin, MCP client or synced device that rewrote the schema), with how
//      many items hold a value in each;
//   B. items whose own props define ad-hoc fields (`_customFields`), old object
//      form and current list form, with their keys and a few titles.
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import path from "node:path";
import { CORE_TYPE_FIELDS, hasFilledValue } from "../plugins/builtin/core-type-fields.ts";

const file = process.argv[2] || path.join(process.env.APPDATA || "", "com.notible.app", "notible.db");
if (!existsSync(file)) { console.error(`No database at ${file}`); process.exit(2); }
const db = new DatabaseSync(file, { readOnly: true });
const parse = (text) => { try { const value = JSON.parse(text); return value && typeof value === "object" ? value : {}; } catch { return {}; } };

console.log(`Database (read-only): ${file}\n`);
let found = 0;
for (const { name, schema } of db.prepare("SELECT name, schema FROM types ORDER BY name").all()) {
  const own = CORE_TYPE_FIELDS[name];
  if (!own) continue;
  const fields = parse(schema).fields;
  const foreign = fields && !Array.isArray(fields) ? Object.keys(fields).filter((key) => !own.includes(key)) : [];
  const rows = db.prepare("SELECT title, props FROM objects WHERE type = ? AND trashed_at IS NULL").all(name);
  const legacy = new Map();
  const listed = new Map();
  for (const row of rows) {
    const props = parse(row.props);
    const custom = props._customFields;
    if (!custom) continue;
    const keys = Array.isArray(custom) ? custom.map((entry) => entry?.key).filter((key) => typeof key === "string") : Object.keys(custom);
    for (const key of keys) {
      const into = Array.isArray(custom) ? listed : legacy;
      const seen = into.get(key) ?? { count: 0, titles: [] };
      seen.count += 1;
      if (seen.titles.length < 3) seen.titles.push(row.title || "(untitled)");
      into.set(key, seen);
    }
  }
  if (!foreign.length && !legacy.size && !listed.size) continue;
  found += 1;
  console.log(`== ${name} (${rows.length} items)`);
  for (const key of foreign) {
    const filled = rows.filter((row) => hasFilledValue(parse(row.props)[key])).length;
    console.log(`  A. schema field "${key}" is not a ${name} field; ${filled} item(s) hold a value${legacy.has(key) ? " (also in old _customFields: migration 007)" : ""}`);
  }
  for (const [key, seen] of legacy) console.log(`  B. old-form _customFields "${key}" on ${seen.count} item(s), e.g. ${seen.titles.join("; ")}`);
  for (const [key, seen] of listed) console.log(`  B. ad-hoc field "${key}" on ${seen.count} item(s), e.g. ${seen.titles.join("; ")}`);
  console.log("");
}
if (!found) console.log("Every Core type's schema has only its own fields, and no item defines ad-hoc fields.");
db.close();
