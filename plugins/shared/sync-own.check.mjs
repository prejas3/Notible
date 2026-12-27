// NO-474: a place put back to an older backup gets this device's notes again on
// the next sync, and two copies of one Notible folder never overwrite each other.
import assert from "node:assert/strict";

const note = (id, title, at) => ({ id, type: "note", title, content: title, props: "{}", parent_id: null, archived_at: null, trashed_at: null, created_at: 1, updated_at: at });
const json = (value) => btoa(JSON.stringify(value));

/** One place behind the real folder class, a Drive shape, or the real server class. */
function place(kind, plugin) {
  const files = new Map();
  let clock = 0;
  const get = (name, gone) => { if (!files.has(name)) throw new Error(gone); return files.get(name).bytes; };
  const where = {
    kind, files, uploads: 0, before: null, order: (all) => all,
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
        list: async () => where.order([...files]).map(([name, file]) => ({ name, modified: file.at })),
        read: async (name) => Buffer.from(get(name, "The system cannot find the file specified. (os error 2)")).toString("base64"),
        write: async (name, data) => { await where.write(name, new Uint8Array(Buffer.from(data, "base64"))); return true; },
        remove: async (name) => { await where.beforeDelete?.(); files.delete(name); },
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
        list: async (prefix = "") => where.order([...files]).filter(([name]) => prefix ? name.startsWith(prefix) : !name.startsWith("media.")).map(([name, file]) => ({ id: name, name: name.slice(prefix.length), modifiedTime: file.at })),
        download: async (id) => get(id, "Drive returned 404: not found"),
        delete: async (id) => { await where.beforeDelete?.(); files.delete(id); },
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

/** `released` can be the real code of an older version; by default a device without a mark stands in for it. */
export async function checkOwn(plugin, simple, released = plugin) {
  const { encodeKey, seal, unseal, readPauses } = plugin;
  readPauses.splice(0, readPauses.length, 1, 1);
  const key = crypto.getRandomValues(new Uint8Array(32));
  let time = Date.now() - 1_000_000;

  const device = (id, where, { mark, server = id, rows = new Map(), gone = new Map(), store = new Map(), code = plugin } = {}) => {
    const kept = new Map([["key", encodeKey(key)]]);
    const d = { rows, gone, kept, store, split: 0, file: mark && where.kind !== "server" ? `device-${id}-${mark}.json` : `device-${server}.json` };
    const context = {
      storage: { get: (k) => kept.get(k), set: (k, v) => { kept.set(k, structuredClone(v)); }, delete: (k) => { kept.delete(k); } },
      store: {
        get: async (k) => store.get(k) ?? null, getMany: async (all) => all.map((k) => store.get(k) ?? null),
        setMany: async (entries) => { for (const [k, v] of entries) store.set(k, v); }, deleteMany: async (all) => { for (const k of all) store.delete(k); },
        keys: async (prefix = "") => [...store.keys()].filter((k) => k.startsWith(prefix)),
        deletePrefix: async (prefix) => { for (const k of [...store.keys()]) if (k.startsWith(prefix)) store.delete(k); return 0; },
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
    };
    d.restart = () => { d.sync = new code.Sync(context); d.sync.remote = where.remote(server); };
    d.restart();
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

    const devices = (where) => [...where.files.keys()].filter((name) => name.startsWith("device-"));
    const inPlace = async (where) => (await Promise.all(devices(where).map(async (name) => (await unseal(key, where.files.get(name).bytes)).objects.map((row) => row.title)))).flat();
    const titles = (d) => [...d.rows.values()].map((row) => row.title).sort();
    // A copied profile takes the plugin's merge history (plugin-store.db) along.
    const copy = (d) => ({ rows: new Map(d.rows), gone: new Map(d.gone), store: structuredClone(d.store) });

    // A folder copied under 1.3.0, then both computers updated.
    for (const marks of [["m-1", "m-2"], ["m-2", "m-1"]]) {
      const where = setup(kind);
      const old = device("desk", where);
      old.edit("n1", "shared");
      await old.run();
      const one = device("desk", where, { mark: marks[0], ...copy(old) });
      const two = device("desk", where, { mark: marks[1], ...copy(old) });
      one.edit("mine", "from one"); two.edit("yours", "from two");
      await one.run();
      assert.equal(one.split, 0, "a file without a mark is not a copy");
      const held = where.files.get(one.file);
      // One server file: whoever finds the other's pauses. Two files: the marks decide.
      const [loser, winner] = kind === "server" || marks[1] === "m-2" ? [two, one] : [one, two];
      if (loser === one) await two.run();
      await assert.rejects(loser.run(), (error) => error.copied === true);
      assert.equal(loser.split, 1);
      assert.equal(loser.sync.status.state, "error");
      assert.equal(where.files.get(one.file), held, `${kind}: nothing overwritten`);
      assert.equal(await loser.run(), null, "stays paused");
      winner.edit("more", "again");
      await winner.run(); await winner.run();
      assert.equal(winner.split, 0, "the other one goes on");
      assert.equal(winner.sync.status.state, "ok");

      // The copy connects as a new device: both get everything.
      const fresh = device("desk-2", where, { mark: loser === one ? marks[0] : marks[1], ...copy(loser) });
      for (const d of [fresh, winner, fresh]) await d.run();
      for (const d of [fresh, winner]) assert.deepEqual([...d.rows.keys()].sort(), ["mine", "more", "n1", "yours"]);
      const before = where.uploads;
      for (const d of [fresh, winner]) await d.run();
      assert.equal(where.uploads, before);
    }

    // NO-499: both write at the same moment, after both have looked.
    for (const marks of [["m-1", "m-2"], ["m-2", "m-1"]]) {
      const where = setup(kind);
      const old = device("desk", where);
      old.edit("n1", "shared");
      await old.run();
      const one = device("desk", where, { mark: marks[0], ...copy(old) });
      const two = device("desk", where, { mark: marks[1], ...copy(old) });
      one.edit("a", "from one"); two.edit("b", "from two");
      where.before = async () => { await one.run(); };
      if (kind === "server") {
        await assert.rejects(two.run(), (error) => error.copied === true);
        assert.equal((await one.sent()).installation, marks[0], "the server refuses the blind write");
        continue;
      }
      await two.run();
      const both = await inPlace(where);
      assert(both.includes("from one") && both.includes("from two"), `${kind}: both edits are in the place`);

      // Others get both, once, before anybody does anything. The released version too, in either order.
      const c = device("other", where, { mark: "m-c" });
      const o = device("older", where, { code: released });
      for (const d of [c, o, c, o]) await d.run();
      assert.deepEqual(titles(c), ["from one", "from two", "shared"]);
      assert.deepEqual([c.sync.status.state, o.sync.status.state], ["ok", "ok"]);
      assert.deepEqual(titles(o), ["from one", "from two", "shared"], "through the third device at the latest");

      const [loser, winner] = marks[0] === "m-2" ? [one, two] : [two, one];
      await winner.run();
      await assert.rejects(loser.run(), (error) => error.copied === true);
      assert.deepEqual([winner.split, loser.split], [0, 1], "exactly one pauses");
      const fresh = device("desk-2", where, { mark: "m-2", ...copy(loser) });
      for (let i = 0; i < 2; i++) for (const d of [fresh, winner, c, o]) await d.run();
      for (const d of [fresh, winner, c, o]) assert.deepEqual(titles(d), ["from one", "from two", "shared"]);
      const before = where.uploads;
      for (const d of [fresh, winner, c, o]) await d.run();
      assert.equal(where.uploads, before, `${kind}: and it settles`);

      // The files under the old names stay, and bring nothing back at the next start.
      assert(where.files.has("device-desk.json") && where.files.has(loser.file));
      winner.edit("n1", "changed since"); winner.remove("a");
      for (const d of [winner, c, o, fresh]) await d.run();
      const late = device("late", where, { mark: "m-l" });
      const lateOld = device("late-old", where, { code: released });
      const all = [late, lateOld, fresh, winner, c, o];
      for (const order of [(files) => files, (files) => files.reverse()]) {
        where.order = order;
        for (const d of all) d.restart();
        for (let i = 0; i < 2; i++) for (const d of all) await d.run();
        for (const d of all) { assert.deepEqual(titles(d), ["changed since", "from two"], `${kind}: ${d.file}`); assert.equal(d.sync.status.state, "ok"); }
      }
    }

    if (kind !== "server") {
      // The unmarked file stays, and nobody who joins gets an old note from it, whichever is listed first.
      for (const order of [(files) => files, (files) => files.reverse()]) {
        const where = setup(kind);
        where.order = order;
        const old = device("desk", where, { code: released });
        old.edit("n1", "old text"); old.edit("n2", "to delete");
        await old.run();
        const a = device("desk", where, { mark: "m-a", ...copy(old) });
        a.edit("n1", "new text"); a.remove("n2");
        // A device on the released version reads the change of name without a copy or an error.
        const o = device("older", where, { code: released });
        await o.run();
        await a.run();
        assert.deepEqual(devices(where).sort(), [a.file, old.file, o.file].sort());
        for (const d of [o, a, o]) await d.run();
        const late = device("late", where, { mark: "m-l" });
        const lateOld = device("late-old", where, { code: released });
        for (const d of [late, lateOld, a, o]) { await d.run(); assert.equal(d.sync.status.state, "ok"); }
        for (const d of [a, o, late, lateOld]) assert.deepEqual(titles(d), ["new text"]);
        for (const d of [a, o, late, lateOld]) d.restart();
        for (const d of [a, o, late, lateOld]) { await d.run(); assert.deepEqual(titles(d), ["new text"]); }
        for (const d of [o, late]) assert.deepEqual(Object.keys(d.kept.get("peers")).filter((id) => id.startsWith("desk")), ["desk"], "one device, not two");
      }
      // NO-500: a copy on the released version sends while the updated one cleans up.
      for (const what of ["whole", "unreadable"]) for (const order of [(files) => files, (files) => files.reverse()]) {
        const where = setup(kind);
        where.order = order;
        const twin = device("desk", where, { code: released });
        twin.edit("n1", "one");
        await twin.run();
        const a = device("desk", where, { mark: "m-a", ...copy(twin) });
        a.edit("a", "from a");
        if (what === "unreadable") where.put(twin.file, new Uint8Array(60));
        const send = async () => { where.beforeDelete = null; twin.edit("n2", "two"); await new Promise((done) => setTimeout(done, 2)); await twin.run(); };
        where.beforeDelete = send;
        await a.run();
        if (where.beforeDelete) await send(); // nothing was deleted
        assert(where.files.has(twin.file) && (await inPlace(where)).includes("two"), `${kind}, ${what}: the newer upload is still in the place`);
        const joined = device("joined", where, { mark: "m-j" });
        await joined.run();
        assert.deepEqual(titles(joined), ["from a", "one", "two"], `${kind}: who joins gets both`);
      }
      // A full clone has the same mark. Restored, it is another device, and neither removes the other's file.
      {
        const where = setup(kind);
        const a = device("desk", where, { mark: "m-a" });
        a.edit("n1", "shared");
        await a.run();
        const clone = device("desk-2", where, { mark: "m-a", ...copy(a) });
        for (const d of [clone, a, clone, a]) await d.run();
        assert.deepEqual(devices(where).sort(), [a.file, clone.file].sort(), `${kind}: a clone's file is not ours`);
        const before = where.uploads;
        for (const d of [clone, a]) await d.run();
        assert.equal(where.uploads, before);
      }
      // A copy on the released version still writes the unmarked file.
      {
        const where = setup(kind);
        const twin = device("desk", where, { code: released });
        twin.edit("n1", "shared");
        await twin.run();
        const a = device("desk", where, { mark: "m-a", ...copy(twin) });
        twin.edit("t", "only on the twin");
        await twin.run();
        const theirs = where.files.get(twin.file);
        a.edit("a", "only on a");
        await a.run(); await a.run();
        assert.equal(where.files.get(twin.file), theirs);
        assert.equal(a.split, 0);
        const c = device("other", where, { mark: "m-c" });
        await c.run();
        assert.deepEqual(titles(c), ["only on a", "only on the twin", "shared"]);
      }
      {
        const where = setup(kind);
        const twin = device("desk", where, { code: released });
        twin.edit("n1", "shared");
        await twin.run();
        const a = device("desk", where, { mark: "m-a", ...copy(twin) });
        for (let i = 0; i < 3; i++) { await a.run(); await new Promise((done) => setTimeout(done, 2)); await twin.run(); }
        const before = where.uploads;
        for (let i = 0; i < 3; i++) { await a.run(); await twin.run(); }
        assert.equal(where.uploads, before, `${kind}: the two versions don't push each other round`);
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
