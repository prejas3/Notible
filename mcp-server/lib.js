// Query layer + TipTap-to-text conversion for the Notible MCP server.
// Kept separate from index.js so it can be unit-tested without starting the server.

import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';

const FINANCE_TYPES = new Set(['financial_entry', 'time_entry', 'vendor']);
// NO-71: a project's budget settings (migration 013 in db.rs, the finance
// dashboard in plugins/builtin/project-dashboard-ui.tsx) are finance data too:
// hidden from every MCP read while finance is off, never written over MCP.
const FINANCE_PROP_KEYS = new Set(['baseCurrency', 'plannedBudget', 'approvedBudget', 'openingCash', 'budgetAlertThreshold', 'financeVisibility']);

/**
 * MCP-SETTINGS (Hive #29): the user's switches in Settings → MCP server, read
 * from the app's device-local `mcp_settings` table on every call, so a change
 * applies without restarting the client. Defaults match the behaviour before
 * the switches existed (edits on, finance off). The env vars come from the
 * client's config, so they can only narrow: `NOTIBLE_MCP_APPROVAL_MODE=propose-only`
 * turns edits off (the in-app AI always sets it), `NOTIBLE_INCLUDE_FINANCE=0`
 * hides finance. Nothing here writes the table.
 */
export function mcpSettings(db, env = process.env) {
  const stored = (key) => {
    try { return db.prepare('SELECT value FROM mcp_settings WHERE key = ?').get(key)?.value ?? null; }
    catch (err) {
      // Table not created yet (app not opened since the update): defaults. Any
      // other error fails the call, so a busy DB never turns edits back on.
      if (/no such table/.test(err.message)) return null;
      throw err;
    }
  };
  const edits = stored('allow_edits');
  return {
    allowEdits: (edits ?? '1') === '1' && env.NOTIBLE_MCP_APPROVAL_MODE !== 'propose-only',
    includeFinance: stored('include_finance') === '1' && env.NOTIBLE_INCLUDE_FINANCE !== '0',
  };
}

const includeFinance = (db) => mcpSettings(db).includeFinance;

function assertEditsAllowed(db) {
  if (!mcpSettings(db).allowEdits) throw new Error('Edits through MCP are turned off in Notible (Settings → MCP server → Allow edits). Use propose_object_update and let the user make the change.');
}

// ---------------------------------------------------------------------------
// TipTap JSON -> plain text / markdown-ish conversion
// ---------------------------------------------------------------------------

const EMPTY_EDITOR_PARAGRAPH = '\u200b';
const LITERAL_PARAGRAPH_PREFIX = '\u200b\u200b';
const escapeLiteralParagraph = (text) => text.replace(/[!-/:-@\[-`{-~]/gu, '\\$&');
const unescapeLiteralParagraph = (text) => text.replace(/\\([!-/:-@\[-`{-~])/gu, '$1');

function inlineText(node) {
  if (!node) return '';
  if (node.type === 'text') {
    let t = node.text ?? '';
    const marks = (node.marks ?? []).map((m) => m.type);
    if (marks.includes('code')) t = '`' + t + '`';
    if (marks.includes('bold')) t = '**' + t + '**';
    if (marks.includes('italic')) t = '*' + t + '*';
    const link = (node.marks ?? []).find((m) => m.type === 'link');
    if (link?.attrs?.href) t = `[${t}](${link.attrs.href})`;
    return t;
  }
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention') return '@' + (node.attrs?.label ?? node.attrs?.id ?? '');
  if (Array.isArray(node.content)) return node.content.map(inlineText).join('');
  return '';
}

function renderNode(node, ctx = { indent: 0, listType: null, index: 0 }) {
  if (!node || typeof node !== 'object') return '';
  const pad = '  '.repeat(ctx.indent);
  const children = Array.isArray(node.content) ? node.content : [];

  switch (node.type) {
    case 'doc':
      // Same as the app's textFromDocument: one paragraph per line, empties kept,
      // so read → edit → write round-trips without doubling blank lines.
      return children.map((c) => renderNode(c, ctx)).join('\n');
    case 'paragraph': {
      const text = inlineText(node);
      if (node.attrs?.notibleLayout === 'literal') return pad + escapeLiteralParagraph(text);
      if (text.startsWith(LITERAL_PARAGRAPH_PREFIX)) {
        return pad + escapeLiteralParagraph(unescapeLiteralParagraph(text.slice(LITERAL_PARAGRAPH_PREFIX.length)));
      }
      return text === EMPTY_EDITOR_PARAGRAPH ? '' : pad + text;
    }
    case 'heading': {
      const level = node.attrs?.level ?? 1;
      return '#'.repeat(Math.min(level, 6)) + ' ' + inlineText(node);
    }
    case 'bulletList':
      return children
        .map((li) => renderNode(li, { ...ctx, listType: 'bullet' }))
        .join('\n');
    case 'orderedList':
      return children
        .map((li, i) => renderNode(li, { ...ctx, listType: 'ordered', index: i + 1 }))
        .join('\n');
    case 'taskList':
      return children
        .map((li) => renderNode(li, { ...ctx, listType: 'task' }))
        .join('\n');
    case 'listItem':
    case 'taskItem': {
      let marker = '- ';
      if (ctx.listType === 'ordered') marker = `${ctx.index}. `;
      if (node.type === 'taskItem' || ctx.listType === 'task') {
        marker = node.attrs?.checked ? '- [x] ' : '- [ ] ';
      }
      const inner = children
        .map((c, i) => {
          const rendered = renderNode(c, { ...ctx, indent: 0 });
          return rendered;
        })
        .filter(Boolean)
        .join('\n' + pad + '  ');
      return pad + marker + inner.trimStart();
    }
    case 'codeBlock': {
      const lang = node.attrs?.language ?? '';
      return '```' + lang + '\n' + inlineText(node) + '\n```';
    }
    case 'blockquote':
      return children
        .map((c) => renderNode(c, ctx))
        .join('\n')
        .split('\n')
        .map((l) => '> ' + l)
        .join('\n');
    case 'horizontalRule':
      return '---';
    case 'image':
      return `![${node.attrs?.alt ?? ''}](${node.attrs?.src ?? ''})`;
    case 'table': {
      const rows = children.map((row) =>
        (row.content ?? [])
          .map((cell) =>
            (cell.content ?? []).map((c) => renderNode(c, ctx)).join(' ').trim()
          )
          .join(' | ')
      );
      if (rows.length === 0) return '';
      const out = ['| ' + rows[0] + ' |'];
      const cols = (children[0]?.content ?? []).length;
      out.push('|' + ' --- |'.repeat(Math.max(cols, 1)));
      for (const r of rows.slice(1)) out.push('| ' + r + ' |');
      return out.join('\n');
    }
    default:
      // Unknown block: try inline text, then recurse.
      if (children.length) {
        return children.map((c) => renderNode(c, ctx)).filter(Boolean).join('\n');
      }
      return inlineText(node);
  }
}

/**
 * Convert a stored `content` value (TipTap JSON string) to readable text.
 * Falls back to returning the raw string if it is not valid TipTap JSON.
 */
export function tiptapToText(content) {
  if (content == null || content === '') return '';
  let doc = content;
  if (typeof content === 'string') {
    try {
      doc = JSON.parse(content);
    } catch {
      return content; // not JSON -> return raw text as-is
    }
  }
  if (!doc || typeof doc !== 'object') return String(content);
  try {
    return renderNode(doc).trimEnd();
  } catch {
    return typeof content === 'string' ? content : JSON.stringify(content);
  }
}

// ---------------------------------------------------------------------------
// Query layer
// ---------------------------------------------------------------------------

export function openDb(dbPath, { readonly = true } = {}) {
  const db = new Database(dbPath, { readonly, fileMustExist: true });
  if (!readonly) db.pragma('busy_timeout = 5000');
  return db;
}

const MCP_EDITABLE_TYPES = new Set(['task', 'issue', 'note', 'todo', 'ticket', 'knowledge_article', 'bookmark']);
const MCP_CREATABLE_TYPES = new Set(['task', 'issue', 'note']);

/**
 * NO-71: the user's "Protect from AI" mark (`_protected`, set in the app).
 * Same rule as the cleanup check below and `item_problem` in mcp_cleanup.rs,
 * except that an item with no props yet is not protected. Props that cannot
 * be read mean unknown protection, which fails closed.
 */
function isProtected(row) {
  if (row.props == null || row.props === '') return false;
  let props;
  try { props = JSON.parse(row.props); } catch { return true; }
  if (!props || typeof props !== 'object' || Array.isArray(props)) return true;
  return '_protected' in props && props._protected !== false;
}

/**
 * NO-71: whether an MCP read may see this row at all. Trashed and archived
 * items are hidden, and finance ones while finance is off. Every tool treats
 * a hidden row exactly like a missing one, errors included, so a known id
 * does not reveal that the item exists or what kind it is.
 */
function isReadable(db, row) {
  if (!row || row.trashed_at != null || row.archived_at != null) return false;
  return includeFinance(db) || !FINANCE_TYPES.has(row.type);
}

function assertEditable(db, row) {
  if (!isReadable(db, row)) throw new Error('Object not found.');
  if (FINANCE_TYPES.has(row.type)) throw new Error('Finance objects are private and cannot be changed through MCP.');
  if (!MCP_EDITABLE_TYPES.has(row.type)) throw new Error(`Objects of type "${row.type}" cannot be changed through MCP.`);
  if (isProtected(row)) throw new Error('This item is protected from AI in Notible: it can be read but not changed through MCP.');
}

function cleanPropsPatch(patch) {
  if (patch == null) return null;
  if (typeof patch !== 'object' || Array.isArray(patch)) throw new Error('propsPatch must be an object.');
  for (const key of Object.keys(patch)) {
    if (key.startsWith('_')) throw new Error(`Protected property "${key}" cannot be changed through MCP.`);
    if (FINANCE_PROP_KEYS.has(key)) throw new Error(`"${key}" is finance data and cannot be changed through MCP.`);
  }
  return patch;
}

/** CCS/1 RULE: Match Core's documentFromText, including existing legacy markers. */
export function documentFromText(text, encodeEditorLayout = false, previousContent) {
  const legacyMarkers = new Map();
  if (encodeEditorLayout && previousContent?.includes(EMPTY_EDITOR_PARAGRAPH)) {
    const previous = parseJsonSafe(previousContent);
    for (const paragraph of Array.isArray(previous?.content) ? previous.content : []) {
      const line = inlineText(paragraph);
      if (line === EMPTY_EDITOR_PARAGRAPH || line.startsWith(LITERAL_PARAGRAPH_PREFIX)) {
        legacyMarkers.set(line, (legacyMarkers.get(line) ?? 0) + 1);
      }
    }
  }
  const content = String(text).split('\n').map((line) => {
    const legacyCount = legacyMarkers.get(line) ?? 0;
    if (legacyCount) legacyMarkers.set(line, legacyCount - 1);
    if (encodeEditorLayout && !legacyCount && line === EMPTY_EDITOR_PARAGRAPH) {
      return { type: 'paragraph', attrs: { notibleLayout: 'empty' } };
    }
    if (encodeEditorLayout && !legacyCount && line.startsWith(LITERAL_PARAGRAPH_PREFIX)) {
      return {
        type: 'paragraph',
        attrs: { notibleLayout: 'literal' },
        content: [{ type: 'text', text: unescapeLiteralParagraph(line.slice(LITERAL_PARAGRAPH_PREFIX.length)) }],
      };
    }
    return line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' };
  });
  return JSON.stringify({ type: 'doc', content });
}

function documentFromMcpText(text, previousContent) {
  if (previousContent !== undefined && text === tiptapToText(previousContent)) return previousContent;

  const lines = text.split('\n');
  let fence;
  const editorText = lines.map((line) => {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line);
    if (fence) {
      if (delimiter && delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length && !delimiter[2].trim()) fence = undefined;
      return line;
    }
    if (delimiter) {
      fence = delimiter[1];
      return line;
    }
    const literal = unescapeLiteralParagraph(line);
    return line !== literal && escapeLiteralParagraph(literal) === line ? LITERAL_PARAGRAPH_PREFIX + line : line;
  }).join('\n');
  const serialized = documentFromText(editorText, true, text.includes(EMPTY_EDITOR_PARAGRAPH) ? previousContent : undefined);
  const previous = parseJsonSafe(previousContent);
  if (previous?.type !== 'doc' || !Array.isArray(previous.content)
    || !previous.content.every((node) => node?.type === 'paragraph')) return serialized;

  // CCS/1 RULE: Keep original flat paragraphs outside the changed span, including invisible layout and legacy markers.
  const next = JSON.parse(serialized);
  let oldLines;
  try {
    oldLines = previous.content.map((node) => renderNode(node));
  } catch {
    return serialized;
  }
  if (oldLines.some((line) => line.includes('\n'))) return serialized;
  const oldVisibleLines = oldLines.join('\n').trimEnd().split('\n');
  const comparedLines = text === text.trimEnd() ? oldVisibleLines : oldLines;
  let first = 0;
  while (first < lines.length && first < comparedLines.length && lines[first] === comparedLines[first]) {
    next.content[first] = previous.content[first];
    first += 1;
  }
  let oldEnd = comparedLines.length;
  let newEnd = lines.length;
  while (oldEnd > first && newEnd > first && comparedLines[oldEnd - 1] === lines[newEnd - 1]) {
    next.content[--newEnd] = previous.content[--oldEnd];
  }
  if (comparedLines === oldVisibleLines && (first > 0 || newEnd < lines.length)) {
    next.content = next.content.concat(previous.content.slice(oldVisibleLines.length));
  }
  return JSON.stringify(next);
}

const notWritable = (key) => key.startsWith('_') || FINANCE_PROP_KEYS.has(key);

function propsObject(raw) {
  const value = parseJsonSafe(raw);
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/**
 * MCP-CLEANUP (Hive #22): `_` properties are app-owned (e.g. `_protected`).
 * Every MCP write keeps the row's current ones and drops any in `nextProps`,
 * so neither an edit nor an undo of one can remove a protection the user set.
 * NO-71: the same holds for a project's budget settings (FINANCE_PROP_KEYS),
 * which a proposal may not even show.
 */
export function keepAppOwnedProps(currentProps, nextProps) {
  const merged = Object.fromEntries(Object.entries(propsObject(nextProps)).filter(([key]) => !notWritable(key)));
  for (const [key, value] of Object.entries(propsObject(currentProps))) if (notWritable(key)) merged[key] = value;
  return JSON.stringify(merged);
}

/** NO-71: props as an MCP read may see them; budget settings only with finance on. */
function readableProps(db, props) {
  if (includeFinance(db) || !props || typeof props !== 'object' || Array.isArray(props)) return props;
  return Object.fromEntries(Object.entries(props).filter(([key]) => !FINANCE_PROP_KEYS.has(key)));
}

function readablePropsText(db, raw) {
  if (includeFinance(db)) return raw;
  const value = parseJsonSafe(raw);
  return value && typeof value === 'object' && !Array.isArray(value) ? JSON.stringify(readableProps(db, value)) : raw;
}

function snapshot(row) {
  return { title: row.title ?? '', content: row.content ?? '', props: row.props ?? '{}' };
}

function historyAvailable(db) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='history'").get());
}

const QUEUE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const LIVE_WRITE_WAIT_MS = 5_000;
const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

function writeMode(db, now = Date.now()) {
  if (!hasTable(db, 'mcp_write_session')) return 'legacy';
  const capable = db.prepare('SELECT session_id, heartbeat_at FROM mcp_write_session WHERE id = 1').get();
  if (!capable) return 'legacy';
  const current = db.prepare('SELECT session_id, heartbeat_at FROM mcp_cleanup_session WHERE id = 1').get();
  if (current && current.session_id !== capable.session_id && current.heartbeat_at >= capable.heartbeat_at) return 'legacy';
  return now - capable.heartbeat_at <= CLEANUP_HEARTBEAT_STALE_MS ? 'live' : 'queued';
}

/** CCS/1 RULE: claims, responses, and timeouts serialize with the app worker. */
export async function submitWrite(db, request, mode, {
  now = Date.now, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const id = randomUUID();
  const durable = mode === 'queued';
  const expiresAt = now() + (durable ? QUEUE_RETENTION_MS : LIVE_WRITE_WAIT_MS);
  db.prepare('INSERT INTO mcp_write_requests (id, expires_at, durable, request) VALUES (?, ?, ?, ?)')
    .run(id, expiresAt, Number(durable), JSON.stringify(request));
  if (durable) return { queued: true, id: request.id, requestId: id };

  const read = db.prepare('SELECT response FROM mcp_write_requests WHERE id = ?');
  while (now() < expiresAt && !read.get(id)?.response) await pause(125);
  const response = db.transaction(() => {
    const row = read.get(id);
    if (!row?.response && writeMode(db, now()) !== 'legacy') {
      const { heartbeat_at: heartbeat } = db.prepare('SELECT heartbeat_at FROM mcp_write_session WHERE id = 1').get();
      if (now() - heartbeat >= LIVE_WRITE_WAIT_MS) {
        db.prepare(`INSERT INTO mcp_write_requests (id, expires_at, durable, request) VALUES (?, ?, 1, ?)
          ON CONFLICT(id) DO UPDATE SET expires_at = excluded.expires_at, durable = 1`)
          .run(id, now() + QUEUE_RETENTION_MS, JSON.stringify(request));
        return { queued: true, id: request.id, requestId: id };
      }
    }
    db.prepare('DELETE FROM mcp_write_requests WHERE id = ?').run(id);
    return row?.response ? JSON.parse(row.response) : null;
  }).immediate();
  if (!response) throw new Error('Notible did not process the write in time. Nothing was written. Reopen Notible or retry after it responds.');
  if (response.error) throw new Error(response.error);
  return response;
}

export function getWriteStatus(db, requestId) {
  if (!hasTable(db, 'mcp_write_requests')) throw new Error('This Notible installation does not support queued write status.');
  const row = db.prepare('SELECT expires_at, request, response FROM mcp_write_requests WHERE id = ? AND durable = 1').get(requestId);
  if (!row) throw new Error('Queued write not found. It may have expired.');
  const { id } = JSON.parse(row.request);
  const result = row.response ? JSON.parse(row.response) : null;
  if (result?.error) return { requestId, id, status: 'failed', error: result.error };
  if (result) return { requestId, id, status: 'applied', ...result };
  return { requestId, id, status: row.expires_at <= Date.now() ? 'expired' : 'queued' };
}

// Old installations need the existing direct write path until their app updates.
function normalizeLegacyStatus(db, type, props) {
  if (!('status' in props)) return props;
  const { status, ...other } = props;
  if (status == null || (typeof status === 'string' && !status.trim())) return other;
  const schema = db.prepare('SELECT schema FROM types WHERE name = ?').get(type)?.schema;
  const field = parseJsonSafe(schema)?.fields?.status;
  if (!field) throw new Error(`Type "${type}" has no status field.`);
  if (typeof status !== 'string') throw new Error('Status must be text.');
  const trimmed = status.trim();
  if (!Array.isArray(field.options)) return { ...other, status: trimmed };
  const allowed = field.options.filter((option) => typeof option === 'string');
  if (type === 'task') {
    for (const option of ['review', 'merged']) if (!allowed.some((value) => value.toLowerCase() === option)) allowed.push(option);
  }
  const normalized = trimmed.toLowerCase();
  const aliases = new Map([
    ['in review', 'review'], ['in-review', 'review'], ['in_review', 'review'],
    ['in progress', 'in-progress'], ['in_progress', 'in-progress'],
    ['to do', 'todo'], ['to-do', 'todo'], ['to_do', 'todo'],
  ]);
  const found = allowed.find((option) => option.toLowerCase() === normalized)
    ?? allowed.find((option) => option.toLowerCase() === aliases.get(normalized));
  if (!found) throw new Error(`Invalid status "${trimmed}" for ${type}. Allowed statuses: ${allowed.join(', ')}.`);
  return { ...other, status: found };
}

/** Build a side-effect-free update proposal. The caller must explicitly apply it. */
export function proposeObjectUpdate(db, { id, title, content, propsPatch, expectedUpdatedAt }) {
  const row = db.prepare('SELECT * FROM objects WHERE id = ?').get(id);
  assertEditable(db, row);
  if (expectedUpdatedAt != null && String(row.updated_at) !== String(expectedUpdatedAt)) {
    throw new Error('Conflict: the object changed since it was read. Fetch it again before proposing changes.');
  }
  const beforeProps = parseJsonSafe(row.props) ?? {};
  const patch = cleanPropsPatch(propsPatch);
  const afterProps = patch ? { ...beforeProps, ...patch } : beforeProps;
  for (const [key, value] of Object.entries(afterProps)) if (value === null) delete afterProps[key];
  const before = snapshot(row);
  const after = {
    title: title === undefined ? before.title : String(title).trim(),
    content: content === undefined ? before.content : documentFromMcpText(String(content), before.content),
    props: JSON.stringify(afterProps),
  };
  if (!after.title) throw new Error('Title cannot be empty.');
  const changes = Object.keys(after).filter((key) => after[key] !== before[key]);
  if (changes.length === 0) throw new Error('The proposal does not change anything.');
  // Hidden props are left out of what the client sees; applying keeps them (keepAppOwnedProps).
  const shown = (side) => ({ ...side, props: readablePropsText(db, side.props) });
  return { objectId: row.id, objectType: row.type, expectedUpdatedAt: row.updated_at, before: shown(before), after: shown(after), changes };
}

/**
 * MCP-APPEND (NO-192): a proposal that adds Markdown to the end of a note,
 * applied like any other (apply_object_update: lock, app queue, history,
 * undo). Nothing is written here. Every stored byte before the new block
 * stays as it is: the new paragraphs are added to the stored document, and
 * only they go through the app-parity conversion (documentFromMcpText).
 */
export function appendToNote(db, { id, markdown, expectedUpdatedAt }) {
  assertEditsAllowed(db);
  const row = db.prepare('SELECT * FROM objects WHERE id = ?').get(id);
  assertEditable(db, row);
  if (row.type !== 'note') throw new Error(`append_to_note works on notes only, not "${row.type}". Use propose_object_update.`);
  if (expectedUpdatedAt != null && String(row.updated_at) !== String(expectedUpdatedAt)) {
    throw new Error('Conflict: the object changed since it was read. Fetch it again before proposing changes.');
  }
  const addition = String(markdown ?? '').replace(/^\s*\n/, '').trimEnd();
  if (!addition.trim()) throw new Error('Nothing to append.');

  const before = snapshot(row);
  const stored = before.content;
  const doc = parseJsonSafe(stored);
  const added = JSON.parse(documentFromMcpText(addition)).content;
  let content;
  if (!stored || stored === '{}') {
    content = documentFromMcpText(addition); // an empty body: the addition is the whole note
  } else if (doc?.type === 'doc' && Array.isArray(doc.content) && JSON.stringify(doc) === stored) {
    // The new block goes after the last visible block, one blank line below
    // it; blank paragraphs the note ends with stay after it, as in the app.
    const blank = (node) => node?.type === 'paragraph' && renderNode(node).trim() === '';
    let end = doc.content.length;
    while (end > 0 && blank(doc.content[end - 1])) end -= 1;
    const kept = doc.content.slice(0, end);
    const next = { ...doc, content: [...kept, ...(end ? [{ type: 'paragraph' }] : []), ...added, ...doc.content.slice(end)] };
    content = JSON.stringify(next);
    // Safety net: the stored bytes up to the last kept block are unchanged.
    const head = `"content":${JSON.stringify(kept).slice(0, -1)}`;
    const at = stored.indexOf(head);
    if (at < 0 || content.slice(0, at + head.length) !== stored.slice(0, at + head.length)) {
      throw new Error('Append would change existing content. Nothing was proposed.');
    }
  } else {
    // An old plain-text body (or a non-canonical one) is rewritten as the app
    // would when it is next edited; the conversion keeps the text the same.
    content = documentFromMcpText(`${tiptapToText(stored)}\n\n${addition}`, stored);
  }
  const after = { ...before, content };
  const shown = (side) => ({ ...side, props: readablePropsText(db, side.props) });
  return { objectId: row.id, objectType: row.type, expectedUpdatedAt: row.updated_at, before: shown(before), after: shown(after), changes: ['content'], appended: addition };
}

/** Apply a previously returned proposal with optimistic locking and history. */
export function applyObjectUpdate(db, proposal) {
  assertEditsAllowed(db);
  const readCurrent = () => {
    const row = db.prepare('SELECT * FROM objects WHERE id = ?').get(proposal.objectId);
    assertEditable(db, row);
    if (String(row.updated_at) !== String(proposal.expectedUpdatedAt)) {
      throw new Error('Conflict: the object changed after the proposal was prepared. Nothing was written.');
    }
    return row;
  };
  const mode = writeMode(db);
  if (mode !== 'legacy') {
    const row = readCurrent();
    return submitWrite(db, {
      action: 'update', id: row.id, expectedUpdatedAt: Number(row.updated_at),
      title: proposal.after.title, content: proposal.after.content, props: propsObject(proposal.after.props),
    }, mode).then((response) => response.queued ? response : { ...getNote(db, response.id), historyId: response.historyId });
  }
  return db.transaction(() => {
    const row = readCurrent();
    const next = propsObject(proposal.after.props);
    const nextProps = next.status === propsObject(row.props).status ? next : normalizeLegacyStatus(db, row.type, next);
    let historyId = null;
    if (historyAvailable(db)) {
      const result = db.prepare('INSERT INTO history (object_id, ts, patch) VALUES (?, ?, ?)')
        .run(row.id, Date.now(), JSON.stringify(snapshot(row)));
      historyId = Number(result.lastInsertRowid);
    }
    const updatedAt = Date.now();
    db.prepare('UPDATE objects SET title = ?, content = ?, props = ?, updated_at = ? WHERE id = ?')
      .run(proposal.after.title, proposal.after.content, keepAppOwnedProps(row.props, JSON.stringify(nextProps)), updatedAt, row.id);
    return { ...getNote(db, row.id), historyId };
  })();
}

export function createObjectViaMcp(db, { type, title, content = '', props = {}, parentId }) {
  assertEditsAllowed(db);
  if (!MCP_CREATABLE_TYPES.has(type)) throw new Error(`Type "${type}" cannot be created through MCP.`);
  const cleanTitle = String(title ?? '').trim();
  if (!cleanTitle) throw new Error('Title cannot be empty.');
  cleanPropsPatch(props);
  const validateParent = () => {
    if (parentId) {
      const parent = db.prepare('SELECT * FROM objects WHERE id = ?').get(parentId);
      if (!isReadable(db, parent) || !['project', 'folder', 'space'].includes(parent.type) || isProtected(parent)) {
        throw new Error('parentId must reference an active project, folder, or space.');
      }
    }
  };
  const id = randomUUID();
  const storedContent = documentFromMcpText(String(content));
  const mode = writeMode(db);
  if (mode !== 'legacy') {
    validateParent();
    return submitWrite(db, { action: 'create', id, type, title: cleanTitle, content: storedContent, props, parentId }, mode)
      .then((response) => response.queued ? response : getNote(db, response.id));
  }
  return db.transaction(() => {
    validateParent();
    const nextProps = normalizeLegacyStatus(db, type, props);
    const now = Date.now();
    db.prepare(`INSERT INTO objects (id,type,title,content,props,created_at,updated_at,archived_at,trashed_at)
                VALUES (?,?,?,?,?,?,?,NULL,NULL)`)
      .run(id, type, cleanTitle, storedContent, JSON.stringify(nextProps), now, now);
    if (parentId) db.prepare('INSERT INTO relations (from_id,to_id,kind) VALUES (?,?,?)').run(id, parentId, 'in');
    return getNote(db, id);
  })();
}

export function restoreMcpChange(db, { objectId, historyId, expectedUpdatedAt }) {
  assertEditsAllowed(db);
  const readCurrent = () => {
    const row = db.prepare('SELECT * FROM objects WHERE id = ?').get(objectId);
    assertEditable(db, row);
    if (expectedUpdatedAt != null && String(row.updated_at) !== String(expectedUpdatedAt)) {
      throw new Error('Conflict: the object changed after the MCP update. Nothing was restored.');
    }
    return row;
  };
  const mode = writeMode(db);
  if (mode !== 'legacy') {
    const row = readCurrent();
    return submitWrite(db, { action: 'undo', id: objectId, historyId, expectedUpdatedAt: Number(row.updated_at) }, mode)
      .then((response) => response.queued ? response : getNote(db, response.id));
  }
  return db.transaction(() => {
    const row = readCurrent();
    if (!historyAvailable(db)) throw new Error('History is not available in this database.');
    const entry = db.prepare('SELECT patch FROM history WHERE id = ? AND object_id = ?').get(historyId, objectId);
    if (!entry) throw new Error('History entry not found.');
    const previous = JSON.parse(entry.patch);
    db.prepare('INSERT INTO history (object_id, ts, patch) VALUES (?, ?, ?)')
      .run(objectId, Date.now(), JSON.stringify(snapshot(row)));
    db.prepare('UPDATE objects SET title=?, content=?, props=?, updated_at=? WHERE id=?')
      .run(previous.title, previous.content, keepAppOwnedProps(row.props, previous.props), Date.now(), objectId);
    return getNote(db, objectId);
  })();
}

// ---------------------------------------------------------------------------
// MCP-CLEANUP (Hive #13): AI-proposed move-to-trash, approved in the app.
// This side can only preview and submit. Approving and trashing happen in
// Notible (src-tauri/src/mcp_cleanup.rs) behind a native confirm; there is
// deliberately no approve, apply, purge or empty-trash function here.
// ---------------------------------------------------------------------------

export const CLEANUP_MAX_ITEMS = 20;
export const CLEANUP_REQUEST_TTL_MS = 15 * 60_000;
export const CLEANUP_HEARTBEAT_STALE_MS = 25_000;
export const CLEANUP_MAX_PER_HOUR = 5;
export const CLEANUP_REASON_MAX = 1000;

/** Same as `fingerprint_of` in mcp_cleanup.rs: length-prefixed fields, sha256. */
export function fingerprintOf(fields) {
  const hash = createHash('sha256');
  for (const field of fields) {
    if (field == null) hash.update('N');
    else {
      const text = String(field);
      hash.update(`S${Buffer.byteLength(text)}:`);
      hash.update(text);
    }
  }
  return hash.digest('hex');
}

export function noteFingerprint(db, id) {
  const row = db.prepare('SELECT id, type, title, content, props, updated_at, archived_at, trashed_at FROM objects WHERE id = ?').get(id);
  if (!row) return null;
  const parents = db.prepare("SELECT to_id FROM relations WHERE from_id = ? AND kind = 'in'").all(id).map((r) => r.to_id).sort();
  return fingerprintOf([row.id, row.type, row.title, row.content, row.props, row.updated_at, row.archived_at, row.trashed_at, parents.join(',')]);
}

function cleanupTablesExist(db) {
  return db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('mcp_cleanup_session','mcp_cleanup_scopes','mcp_cleanup_requests')").get().n === 3;
}

/** The running app's session, or null when Notible is closed (stale heartbeat). */
function liveSession(db, now) {
  if (!cleanupTablesExist(db)) return null;
  const row = db.prepare('SELECT session_id, heartbeat_at, favourite_id FROM mcp_cleanup_session WHERE id = 1').get();
  return row && now - Number(row.heartbeat_at) <= CLEANUP_HEARTBEAT_STALE_MS ? row : null;
}

function parentOf(db, id) {
  return db.prepare("SELECT to_id FROM relations WHERE from_id = ? AND kind = 'in' LIMIT 1").get(id)?.to_id ?? null;
}

/** Parent titles; a hidden ancestor (NO-71: trashed, archived, finance while off) shows as "…". */
function pathOf(db, id) {
  const titles = [];
  const seen = new Set([id]);
  for (let current = parentOf(db, id); current && !seen.has(current) && titles.length < 64; current = parentOf(db, current)) {
    seen.add(current);
    const row = db.prepare('SELECT * FROM objects WHERE id = ?').get(current);
    titles.unshift(!row ? '?' : isReadable(db, row) ? row.title : '…');
  }
  return titles.join(' / ');
}

function scopeEnabled(db, scopeId) {
  return cleanupTablesExist(db) && Boolean(db.prepare('SELECT 1 FROM mcp_cleanup_scopes WHERE scope_id = ?').get(scopeId));
}

function inScope(db, id, scopeId) {
  if (scopeId === 'workspace') return true;
  const seen = new Set([id]);
  for (let current = parentOf(db, id); current && !seen.has(current) && seen.size <= 64; current = parentOf(db, current)) {
    if (current === scopeId) return true;
    seen.add(current);
  }
  return false;
}

function cleanIds(ids) {
  if (!Array.isArray(ids) || ids.length === 0) throw new Error('Give between 1 and 20 note ids.');
  const unique = [...new Set(ids.map(String))];
  if (unique.length > CLEANUP_MAX_ITEMS) throw new Error(`At most ${CLEANUP_MAX_ITEMS} notes per request. Split the cleanup; each batch is reviewed separately.`);
  return unique;
}

/** Why one note cannot be part of a cleanup, or null. Mirrors `item_problem` in Rust. */
function exclusion(db, row, scopeId, session) {
  if (!row) return 'not found';
  if (row.type !== 'note') return 'not a note (only notes can be cleaned up)';
  if (row.trashed_at != null || row.archived_at != null) return 'already trashed or archived';
  // Unreadable props mean unknown protection, which fails closed (same in Rust).
  let props;
  try { props = JSON.parse(row.props ?? ''); } catch { props = null; }
  if (!props || typeof props !== 'object' || Array.isArray(props)) return 'protected';
  if ('_protected' in props && props._protected !== false) return 'protected';
  if (session?.favourite_id === row.id) return 'protected (opens on start)';
  if (db.prepare("SELECT 1 FROM relations WHERE to_id = ? AND kind = 'in' LIMIT 1").get(row.id)) return 'contains other items';
  if (!scopeEnabled(db, scopeId)) return 'the user has not allowed AI cleanup in this scope';
  if (!inScope(db, row.id, scopeId)) return 'outside the requested scope';
  return null;
}

/**
 * Read-only: what a cleanup of these exact ids would contain. No queries or
 * wildcards. With the app closed, the startup favourite cannot be checked,
 * so protection reads "unknown" (and submitting fails anyway).
 */
export function previewTrashNotes(db, { ids, scopeId = 'workspace' }, now = Date.now()) {
  const unique = cleanIds(ids);
  const session = liveSession(db, now);
  const items = unique.map((id) => {
    const found = db.prepare('SELECT * FROM objects WHERE id = ?').get(id);
    // NO-71: a trashed, archived or (finance off) finance id reads exactly like a missing one.
    const row = isReadable(db, found) ? found : undefined;
    const excluded = exclusion(db, row, scopeId, session);
    return {
      id,
      title: row?.title ?? null,
      path: row ? pathOf(db, id) : null,
      version: row ? noteFingerprint(db, id) : null,
      incomingLinks: row ? db.prepare("SELECT COUNT(*) AS n FROM relations WHERE to_id = ? AND kind != 'in'").get(id).n : 0,
      protection: excluded?.startsWith('protected') ? 'protected' : session ? 'none' : 'unknown',
      eligible: excluded == null,
      ...(excluded ? { excluded } : {}),
    };
  });
  return { scopeId, appRunning: Boolean(session), items };
}

/**
 * Submit a preview to the running app for the user to review. Returns the
 * request id; nothing is trashed here or ever by this server. Limits: one
 * pending request per workspace, five per hour across every MCP client.
 */
export function requestTrashNotes(db, { preview, reason, client = '' }, now = Date.now()) {
  const text = String(reason ?? '').trim();
  if (!text) throw new Error('Give a short reason the user can read.');
  if (text.length > CLEANUP_REASON_MAX) throw new Error(`The reason is limited to ${CLEANUP_REASON_MAX} characters.`);
  return db.transaction(() => {
    const session = liveSession(db, now);
    if (!session) throw Object.assign(new Error('app_not_running: Notible is closed. Nothing was queued; ask the user to open Notible and try again.'), { code: 'app_not_running' });
    const pending = db.prepare("SELECT COUNT(*) AS n FROM mcp_cleanup_requests WHERE status = 'pending' AND session_id = ? AND expires_at > ?").get(session.session_id, now).n;
    if (pending > 0) throw new Error('pending_exists: a cleanup request is already waiting for the user. Wait until it is decided.');
    const recent = db.prepare('SELECT COUNT(*) AS n FROM mcp_cleanup_requests WHERE created_at > ?').get(now - 3_600_000).n;
    if (recent >= CLEANUP_MAX_PER_HOUR) throw new Error(`rate_limited: at most ${CLEANUP_MAX_PER_HOUR} cleanup requests per hour.`);
    // Fresh checks: the preview is only a promise about the moment it was made.
    const items = [];
    for (const item of preview.items.filter((entry) => entry.eligible).slice(0, CLEANUP_MAX_ITEMS)) {
      const row = db.prepare('SELECT * FROM objects WHERE id = ?').get(item.id);
      const excluded = exclusion(db, row, preview.scopeId, session);
      if (excluded) throw new Error(`"${item.title}" can no longer be included (${excluded}). Preview again.`);
      if (noteFingerprint(db, item.id) !== item.version) throw new Error(`"${item.title}" changed since the preview. Preview again.`);
      items.push({ id: item.id, title: item.title, version: item.version });
    }
    if (items.length === 0) throw new Error('None of the previewed notes can be cleaned up.');
    const id = randomUUID();
    db.prepare(`INSERT INTO mcp_cleanup_requests (id, session_id, client, reason, scope_id, items, status, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`)
      .run(id, session.session_id, String(client).slice(0, 100), text, preview.scopeId, JSON.stringify(items), now, now + CLEANUP_REQUEST_TTL_MS);
    return { requestId: id, status: 'pending', items: items.length, expiresAt: new Date(now + CLEANUP_REQUEST_TTL_MS).toISOString(),
      next: 'The user reviews each note in Notible (Settings → MCP server). Check get_trash_request_status later.' };
  }).immediate();
}

/** Read-only status: pending, rejected, expired, conflict or applied. */
export function trashRequestStatus(db, { requestId }, now = Date.now()) {
  if (!cleanupTablesExist(db)) throw new Error('Request not found.');
  const row = db.prepare('SELECT id, status, created_at, expires_at, decided_at, detail, session_id FROM mcp_cleanup_requests WHERE id = ?').get(requestId);
  if (!row) throw new Error('Request not found.');
  let status = row.status;
  if (status === 'pending' && (row.expires_at <= now || liveSession(db, now)?.session_id !== row.session_id)) status = 'expired';
  return { requestId: row.id, status, createdAt: row.created_at, decidedAt: row.decided_at ?? null, detail: status === 'applied' ? null : row.detail ?? null };
}

/** Escape user input for an FTS5 MATCH by quoting each token. */
function ftsQuery(query) {
  const tokens = String(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return '""';
  return tokens.map((t) => '"' + t.replace(/"/g, '""') + '"').join(' ');
}

function parseJsonSafe(s) {
  if (s == null) return null;
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

export function searchNotes(db, { query, type, limit = 20 }) {
  const sql = `
    SELECT o.id, o.type, o.title,
           snippet(objects_fts, 1, '>>', '<<', ' ... ', 20) AS snippet,
           o.updated_at
    FROM objects_fts f
    JOIN objects o ON o.rowid = f.rowid
    WHERE objects_fts MATCH ?
      AND o.trashed_at IS NULL
      AND o.archived_at IS NULL
      ${includeFinance(db) ? '' : "AND o.type NOT IN ('financial_entry','time_entry','vendor')"}
      ${type ? 'AND o.type = ?' : ''}
    ORDER BY rank
    LIMIT ?`;
  const params = type ? [ftsQuery(query), type, limit] : [ftsQuery(query), limit];
  return db.prepare(sql).all(...params);
}

export function listNotes(db, { type, limit = 50 } = {}) {
  const sql = `
    SELECT id, type, title, created_at, updated_at
    FROM objects
    WHERE trashed_at IS NULL AND archived_at IS NULL
      ${includeFinance(db) ? '' : "AND type NOT IN ('financial_entry','time_entry','vendor')"}
      ${type ? 'AND type = ?' : ''}
    ORDER BY updated_at DESC
    LIMIT ?`;
  return type ? db.prepare(sql).all(type, limit) : db.prepare(sql).all(limit);
}

// MCP-NOTE-FORMAT (NO-191): get_note's `plain` text. It strips the Markdown
// that tiptapToText writes (and that app notes keep in their paragraphs), so
// both stored shapes read the same. Backslash escapes and code spans are set
// aside first, so their characters are never taken for markup.
const PLAIN_HOLD = /(\d+)/g;

function plainInline(line, held) {
  const hold = (text) => `${held.push(text) - 1}`;
  let s = line
    .replace(/\\([!-/:-@\[-`{-~])/g, (_, ch) => hold(ch))
    .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _ticks, code) => hold(code.trim() || code));
  s = s
    .replace(/!\[([^\]]*)\]\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => label ?? target)
    .replace(/\[([^\]]*)\]\(((?:[^()\s]|\([^()]*\))*)(?:\s+"[^"]*")?\)/g, (_, text, url) =>
      !url ? text : !text || text === url ? url : `${text} (${url})`)
    .replace(/<((?:https?|mailto|notible):[^>\s]+)>/g, '$1');
  for (const [re, to] of [
    [/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, '$1'],
    [/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '$1'],
    [/__(?=\S)([\s\S]*?\S)__/g, '$1'],
    [/~~(?=\S)([\s\S]*?\S)~~/g, '$1'],
    [/==(?=\S)([\s\S]*?\S)==/g, '$1'],
    [/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/g, '$1$2'],
    [/(^|[^\w_])_(?=\S)([^_]*?\S)_(?![\w_])/g, '$1$2'],
  ]) s = s.replace(re, to);
  return s;
}

function splitTableRow(line) {
  const cells = [];
  let cell = '';
  const body = line.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1');
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === '\\' && body[i + 1] === '|') { cell += '\\|'; i += 1; continue; }
    if (body[i] === '|') { cells.push(cell); cell = ''; continue; }
    cell += body[i];
  }
  cells.push(cell);
  return cells.map((c) => c.trim());
}

export function markdownToPlain(markdown) {
  const held = [];
  const out = [];
  let fence = null;
  for (const line of markdown.split('\n')) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length && !line.trim().slice(fenceMatch[1].length).trim()) fence = null;
      else out.push(line);
      continue;
    }
    if (fenceMatch) { fence = fenceMatch[1]; continue; }
    if (line.includes('|') && line.includes('---') && /^[\s|:-]+$/.test(line)) continue; // a table's separator row
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push(''); continue; } // horizontal rule
    if (/^\s*\|.*\|\s*$/.test(line)) {
      out.push(splitTableRow(line).map((c) => plainInline(c, held)).join('\t'));
      continue;
    }
    let s = line.replace(/^(\s*>\s?)+/, '');
    const indent = /^\s*/.exec(s)[0];
    let rest = s.slice(indent.length);
    rest = rest.replace(/^#{1,6}\s+/, '');
    const task = /^(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s?/.exec(rest);
    if (task) rest = (task[1] === ' ' ? '[ ] ' : '[x] ') + rest.slice(task[0].length);
    else rest = rest.replace(/^(?:[-*+]|\d+[.)])\s+/, '');
    out.push(indent + plainInline(rest, held));
  }
  return out.join('\n').replace(PLAIN_HOLD, (_, i) => held[Number(i)]);
}

export const NOTE_FORMATS = ['markdown', 'plain', 'json'];

/** `format`: markdown (default, unchanged), plain, or json (stored TipTap). */
export function getNote(db, id, { format = 'markdown' } = {}) {
  if (!NOTE_FORMATS.includes(format)) throw new Error(`Unknown format "${format}". Use markdown, plain or json.`);
  const row = db.prepare('SELECT * FROM objects WHERE id = ?').get(id);
  // NO-71: trashed and archived items are left out of every read, as the
  // panel says, also when the id is known; finance ones while finance is off.
  if (!isReadable(db, row)) return null;

  // MCP-SETTINGS (Hive #29, Codex review): a hidden object must not leak
  // through a readable note's relations either, in or out. A relation whose
  // other end no longer exists (id NULL) stays, as before.
  const hidden = `AND (o.id IS NULL OR (o.trashed_at IS NULL AND o.archived_at IS NULL
    ${includeFinance(db) ? '' : "AND o.type NOT IN ('financial_entry','time_entry','vendor')"}))`;
  const relationsOut = db
    .prepare(
      `SELECT r.kind, r.to_id AS id, o.title, o.type
       FROM relations r LEFT JOIN objects o ON o.id = r.to_id
       WHERE r.from_id = ? ${hidden}`
    )
    .all(id);
  const relationsIn = db
    .prepare(
      `SELECT r.kind, r.from_id AS id, o.title, o.type
       FROM relations r LEFT JOIN objects o ON o.id = r.from_id
       WHERE r.to_id = ? ${hidden}`
    )
    .all(id);

  // The default keeps the exact shape it had before formats existed.
  let body = { text: tiptapToText(row.content) };
  if (format === 'plain') body = { format, text: markdownToPlain(body.text) };
  if (format === 'json') {
    const stored = parseJsonSafe(row.content);
    // A body that is not TipTap JSON (old plain-text notes) comes back as it is stored.
    body = stored && typeof stored === 'object'
      ? { format, contentType: 'tiptap', content: stored }
      : { format, contentType: 'text', content: row.content ?? '' };
  }

  return {
    id: row.id,
    type: row.type,
    title: row.title,
    ...body,
    props: readableProps(db, parseJsonSafe(row.props)),
    created_at: row.created_at,
    updated_at: row.updated_at,
    archived_at: row.archived_at,
    trashed_at: row.trashed_at,
    relations: { outgoing: relationsOut, incoming: relationsIn },
  };
}

export function listTypes(db) {
  return db
    .prepare(
      `SELECT type, COUNT(*) AS count
       FROM objects
       WHERE trashed_at IS NULL AND archived_at IS NULL
         ${includeFinance(db) ? '' : "AND type NOT IN ('financial_entry','time_entry','vendor')"}
       GROUP BY type ORDER BY count DESC`
    )
    .all();
}

export function listChanges(db, { after = 0, limit = 100 } = {}) {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'integration_events'").get();
  if (!exists) return [];
  // NO-71: events of an item that is now trashed, archived or (finance off) a
  // finance item are left out, judged by the item as it is now. An event whose
  // item no longer exists (purged) stays, as before.
  const finance = includeFinance(db) ? '' : "AND e.object_type NOT IN ('financial_entry','time_entry','vendor')";
  const financeNow = includeFinance(db) ? '' : "AND o.type NOT IN ('financial_entry','time_entry','vendor')";
  return db.prepare(
    `SELECT e.id, e.event, e.object_id, e.object_type, e.occurred_at, e.payload
     FROM integration_events e LEFT JOIN objects o ON o.id = e.object_id
     WHERE e.id > ? ${finance}
       AND (o.id IS NULL OR (o.trashed_at IS NULL AND o.archived_at IS NULL ${financeNow}))
     ORDER BY e.id ASC LIMIT ?`
  ).all(after, Math.min(Math.max(limit, 1), 1000)).map((row) => {
    const payload = parseJsonSafe(row.payload);
    if (payload && typeof payload === 'object' && payload.props) payload.props = readableProps(db, payload.props);
    return { ...row, payload };
  });
}
