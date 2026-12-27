// NO-474: a place put back to an older backup gets this device's notes again on
// the next sync, and two copies of one Notible folder never overwrite each other.
import assert from "node:assert/strict";

const note = (id, title, at) => ({ id, type: "note", title, content: title, props: "{}", parent_id: null, archived_at: null, trashed_at: null, created_at: 1, updated_at: at });
const json = (value) => btoa(JSON.stringify(value));

/** One place behind the real folder class, a Drive shape, or the real server class. */
function place(kind, plugin) {
  const files = new Map();
  let clock = 0;
  const where = {
    files, uploads: 0, before: null,
    put(name, bytes) { files.set(name, { bytes, at: `v${++clock}` }); },
    // What a restored disk or server gives back: old content with its old version.
    backup: () => new Map([...files].map(([name, file]) => [name, { ...file }])),
    restore(copy) { files.clear(); for (const [name, file] of copy) files.set(name, { ...file }); },
    async write(name, bytes) {
      const hook = where.before;
      where.before = null;
      if (hook) await hook();
      if (name.startsWith("device-")) where.uploads += 1;
      where.put(name, bytes);
    },
    remote(server) {
      if (kind === "folder") return new plugin.SharedFolder({
        list: async () => [...files].map(([name, file]) => ({ name, modified: file.at })),
        read: async (name) => Buffer.from(files.get(name).bytes).toString("base64"),
        write: async (name, data) => { await where.write(name, new Uint8Array(Buffer.from(data, "base64"))); return true; },
        remove: async (name) => { files.delete(name); },
      });
      if (kind === "server") return new plugin.ServerRemote({
        async request(_, method, path, data, match) {
          if (path.startsWith("blobs?")) {
            const prefix = new URLSearchParams(path.slice(6)).get("prefix");
            return { status: 200, data: json({ seq: clock, items: [...files].filter(([name]) => name.startsWith(prefix)).map(([name, file]) => ({ name, revision: file.at })) }) };
          }
          const name = path.slice(6);
          if (method === "GET") {
            const file = files.get(name);
            return file ? { status: 200, data: Buffer.from(file.bytes).toString("base64"), revision: `"${file.at}"` } : { status: 404, data: json({ error: "Not found" }) };
          }
          const hook = where.before;
          where.before = null;
          if (hook) await hook();
          const old = files.get(name);
          if (match === "*" ? old : !old || match !== `"${old.at}"`) return { status: 412, data: json({ error: "Changed" }) };
          await where.write(name, new Uint8Array(Buffer.from(data, "base64")));
          return { status: 200, data: json({ revision: files.get(name).at }) };
        },
      }, { id: "s", device: server });
      const remote = {
        kind: "google-drive", signedIn: () => true, folderId: async () => "", mediaFolderId: async () => "media.",
        list: async (prefix = "") => [...files].filter(([name]) => prefix ? name.startsWith(prefix) : !name.startsWith("media.")).map(([name, file]) => ({ id: name, name: name.slice(prefix.length), modifiedTime: file.at })),
        download: async (id) => files.get(id).bytes,
        upload: async (name, bytes, id, prefix = "") => {
          const target = id ?? prefix + name;
          await where.write(target, bytes);
          remote.uploaded = { id: target, version: files.get(target).at };
          return target;
        },
      };
      return remote;
    },
  };
  return where;
}

export async function checkOwn(plugin, simple) {
  const { Sync, encodeKey, seal, unseal, readPauses } = plugin;
  readPauses.splice(0, readPauses.length, 1, 1);
  const key = crypto.getRandomValues(new Uint8Array(32));
  let time = Date.now() - 1_000_000;

  const device = (id, where, { mark, server = id, rows = new Map() } = {}) => {
    const kept = new Map([["key", encodeKey(key)]]);
    const store = new Map();
    const gone = new Map();
    const d = { rows, gone, kept, split: 0, file: `device-${server}.json` };
    d.sync = new Sync({
      storage: { get: (k) => kept.get(k), set: (k, v) => { kept.set(k, structuredClone(v)); }, delete: (k) => { kept.delete(k); } },
      store: {
        get: async (k) => store.get(k), set: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); },
        keys: async (prefix = "") => [...store.keys()].filter((k) => k.startsWith(prefix)),
        list: async (prefix = "") => [...store].filter(([k]) => k.startsWith(prefix)).map(([k, value]) => ({ key: k, value })),
        batch: async (ops) => { for (const op of ops) op.op === "delete" || op.value === undefined ? store.delete(op.key) : store.set(op.key, op.value); },
      },
      i18n: { t: (k) => k }, ui: { notice() {}, confirm: async () => true },
      data: {
        types: { list: async () => [{ name: "note" }] },
        sync: {
          pairing: { copied: async () => { d.split += 1; } },
          export: async () => ({
            v: 1, deviceId: id, ...(mark ? { installation: mark } : {}), cursor: 1, objects: [...rows.values()], relations: [], relationTombstones: [],
            tombstones: [...gone].map(([object_id, deleted_at]) => ({ object_id, deleted_at })),
          }),
          // As Core: a deletion and a change are settled by time, and an older row never replaces a newer one.
          apply: async ({ objects = [], tombstones = [] }) => {
            for (const { object_id, deleted_at } of tombstones) if (!((rows.get(object_id)?.updated_at ?? 0) > deleted_at)) { rows.delete(object_id); gone.set(object_id, deleted_at); }
            let applied = 0;
            for (const row of objects) if (!((gone.get(row.id) ?? 0) >= row.updated_at) && !(rows.get(row.id)?.updated_at >= row.updated_at)) { rows.set(row.id, row); applied += 1; }
            return { appliedObjects: applied, skipped: [], pluginDataRejected: [] };
          },
          media: { missing: async () => [], read: async () => "", write: async () => {} },
        },
      },
    });
    d.sync.remote = where.remote(server);
    d.run = () => d.sync.run();
    d.edit = (noteId, title) => rows.set(noteId, note(noteId, title, time += 1000));
    d.remove = (noteId) => { rows.delete(noteId); gone.set(noteId, time += 1000); };
    d.sent = async () => unseal(key, where.files.get(d.file).bytes);
    return d;
  };
  const setup = (kind) => {
    const where = place(kind, plugin);
    if (simple) where.put("workspace-key.txt", new TextEncoder().encode(encodeKey(key)));
    return where;
  };
  /** The file Sync 0.5.2 left: the same content without the mark. */
  const unmark = async (where, name) => {
    const { installation, ...old } = await unseal(key, where.files.get(name).bytes);
    where.put(name, await seal(key, old));
  };

  for (const kind of simple ? ["folder", "drive"] : ["folder", "drive", "server"]) {
    // The place goes back to an older backup.
    {
      const where = setup(kind);
      const a = device("desk", where, { mark: "m-a" });
      const b = device("lap", where, { mark: "m-b" });
      a.edit("n1", "old text"); a.edit("n2", "to delete");
      await a.run(); await b.run(); await a.run(); await b.run();
      assert.equal(b.rows.size, 2);
      const backup = where.backup();
      a.edit("n1", "new text"); a.edit("n3", "added"); a.remove("n2");
      await a.run(); await b.run(); await a.run(); await b.run();
      assert(!b.rows.has("n2"));

      let before = where.uploads;
      for (let i = 0; i < 3; i++) { assert.equal((await a.run()).pushed, false); assert.equal((await b.run()).pushed, false); }
      assert.equal(where.uploads, before, `${kind}: an unchanged workspace uploads nothing`);

      where.restore(backup);
      const c = device("late", where, { mark: "m-c" });
      await c.run(); // joins on the old files
      assert.equal(c.rows.get("n1").title, "old text");
      assert.equal((await a.run()).pushed, true, `${kind}: sent again without a restart`);
      const sent = await a.sent();
      assert.deepEqual(sent.objects.map((row) => row.title).sort(), ["added", "new text"]);
      assert(!a.rows.has("n2"), "another device's old file brings nothing deleted back");
      for (const d of [b, c, a, b, c, a]) await d.run();
      for (const d of [a, b, c]) assert.deepEqual([...d.rows.values()].map((row) => row.title).sort(), ["added", "new text"], `${kind}: everybody has the new state`);
      before = where.uploads;
      for (const d of [a, b, c]) await d.run();
      assert.equal(where.uploads, before, `${kind}: and it settles`);

      // Only touched (a new time or revision, the same file): nothing to send.
      where.put(a.file, where.files.get(a.file).bytes);
      assert.equal((await a.run()).pushed, false);
      // Damaged: replaced.
      where.put(a.file, new Uint8Array(60));
      assert.equal((await a.run()).pushed, true);
      assert.equal((await a.sent()).objects.length, 2);
    }

    // A folder copied under 1.3.0, then both computers updated.
    for (const first of [0, 1]) {
      const where = setup(kind);
      const marks = first ? ["m-1", "m-2"] : ["m-2", "m-1"];
      const old = device("desk", where);
      old.edit("n1", "shared");
      await old.run();
      const one = device("desk", where, { mark: marks[0], rows: new Map(old.rows) });
      const two = device("desk", where, { mark: marks[1], rows: new Map(old.rows) });
      one.edit("mine", "from one"); two.edit("yours", "from two");
      await one.run();
      assert.equal(one.split, 0, "a file without a mark is not a copy");
      const held = where.files.get(one.file);
      await assert.rejects(two.run(), (error) => error.copied === true);
      assert.equal(two.split, 1);
      assert.equal(two.sync.status.state, "error");
      assert.equal(where.files.get(one.file), held, `${kind}: nothing overwritten`);
      assert.equal(await two.run(), null, "stays paused");
      one.edit("mine", "again");
      await one.run(); await one.run();
      assert.equal(one.split, 0, "the other one goes on");
      assert.equal(one.sync.status.state, "ok");

      // The copy connects as a new device: both get everything.
      const fresh = device("desk-2", where, { mark: marks[1], rows: two.rows });
      for (const d of [fresh, one, fresh]) await d.run();
      for (const d of [fresh, one]) assert.deepEqual([...d.rows.keys()].sort(), ["mine", "n1", "yours"]);
    }

    // Both write at the same moment.
    {
      const where = setup(kind);
      const one = device("desk", where, { mark: "m-1" });
      const two = device("desk", where, { mark: "m-2" });
      one.edit("a", "a"); two.edit("b", "b");
      await one.run(); await unmark(where, one.file);
      where.before = async () => { one.edit("a", "a2"); await one.run(); };
      if (kind === "server") {
        await assert.rejects(two.run(), (error) => error.copied === true);
        assert.equal((await one.sent()).installation, "m-1", "the server refuses the blind write");
      } else {
        await two.run(); // the folder can't refuse: the one that finds the other's file pauses
        await assert.rejects(one.run(), (error) => error.copied === true);
        assert.equal((await two.sent()).installation, "m-2");
        await two.run();
        assert.equal(two.split, 0);
      }
    }

    // Files and Cores without a mark never pause, whatever comes back.
    {
      const where = setup(kind);
      const a = device("desk", where, { mark: "m-a" });
      a.edit("n", "one");
      await a.run(); await unmark(where, a.file);
      const old = where.backup();
      assert.equal((await a.run()).pushed, false, "the same upload");
      a.edit("n", "two");
      await a.run();
      where.restore(old);
      assert.equal((await a.run()).pushed, true);
      const older = device("desk", where, { rows: a.rows });
      await older.run();
      assert.equal(a.split + older.split, 0);
    }
  }

  if (!simple) {
    // Copied to another PC, each paired on its own: two files, one device id. One of them pauses.
    const where = setup("server");
    const one = device("desk", where, { mark: "m-1", server: "s1" });
    const two = device("desk", where, { mark: "m-2", server: "s2" });
    one.edit("a", "a"); two.edit("b", "b");
    await one.run();
    await assert.rejects(two.run(), (error) => error.copied === true);
    await one.run();
    assert.deepEqual([one.split, two.split], [0, 1]);
    const other = setup("server");
    const late = device("desk", other, { mark: "m-2", server: "s2" });
    const early = device("desk", other, { mark: "m-1", server: "s1" });
    await late.run(); await early.run();
    await assert.rejects(late.run(), (error) => error.copied === true);
    assert.deepEqual([early.split, late.split], [0, 1]);
  }
  console.log("own file checks passed");
}
