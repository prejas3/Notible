// NO-487: a run that couldn't read another device never ends as synced, and no
// place gets a second key. Real sealed files, on a folder and on Drive (a fake).
import assert from "node:assert/strict";

const note = (id, title, at = 10) => ({ id, type: "note", title, content: title, props: "{}", parent_id: null, archived_at: null, trashed_at: null, created_at: 1, updated_at: at });

/** The place: the same files behind the folder and the Drive shape. */
function place(kind) {
  const files = new Map();
  let clock = 0;
  return {
    kind, files,
    put(name, bytes) { files.set(name, { bytes, at: String(++clock) }); },
    remote() {
      return {
        kind, signedIn: () => true,
        folderId: async () => "", mediaFolderId: async () => "media.",
        list: async (prefix = "") => [...files].filter(([name]) => prefix ? name.startsWith(prefix) : !name.startsWith("media."))
          .map(([name, file]) => ({ id: name, name: name.slice(prefix.length), modifiedTime: file.at })),
        download: async (id) => {
          const file = files.get(id);
          if (file?.down) throw new Error(file.down);
          if (!file) throw new Error("Drive returned 404: not found");
          file.reads = (file.reads ?? 0) + 1;
          if (file.half && file.reads <= file.half) return file.bytes.slice(0, 40 + file.reads);
          return file.bytes;
        },
        upload: async (name, bytes, id, prefix = "", options) => {
          const target = id ?? prefix + name;
          if (options?.ifAbsent && files.has(target)) return target;
          files.set(target, { bytes, at: String(++clock) });
          return target;
        },
      };
    },
  };
}

const PICTURE = "11111111-2222-4333-8444-555555555555.png";
const withPicture = (id) => ({ ...note(id, id), content: `![](media/${PICTURE})` });

export async function checkUnread(plugin, simple) {
  const { Sync, encodeKey, unseal, readPauses } = plugin;
  readPauses.splice(0, readPauses.length, 1, 1);
  const newKey = () => crypto.getRandomValues(new Uint8Array(32));

  const device = (id, where, key) => {
    const rows = new Map();
    const kept = new Map(key ? [["key", encodeKey(key)]] : []);
    const batch = new Map();
    const notices = [];
    const context = {
      storage: { get: (k) => kept.get(k), set: (k, v) => { kept.set(k, structuredClone(v)); }, delete: (k) => { kept.delete(k); } },
      store: {
        get: async (k) => batch.get(k), set: async (k, v) => { batch.set(k, v); }, delete: async (k) => { batch.delete(k); },
        keys: async (prefix = "") => [...batch.keys()].filter((k) => k.startsWith(prefix)),
        list: async (prefix = "") => [...batch].filter(([k]) => k.startsWith(prefix)).map(([k, value]) => ({ key: k, value })),
        batch: async (ops) => { for (const op of ops) op.op === "delete" || op.value === undefined ? batch.delete(op.key) : batch.set(op.key, op.value); },
      },
      i18n: { t: (k) => k },
      ui: { notice: (message) => notices.push(message), confirm: async () => true },
      data: {
        types: { list: async () => [{ name: "note" }] },
        sync: {
          export: async () => ({ v: 1, deviceId: id, cursor: 1, objects: [...rows.values()], relations: [], tombstones: [], relationTombstones: [] }),
          apply: async ({ objects = [] }) => { for (const row of objects) rows.set(row.id, row); return { applied: objects.length, skipped: [], pluginDataRejected: [] }; },
          media: { missing: async () => [], read: async () => "cGljdHVyZQ==", write: async () => {} },
        },
      },
    };
    const sync = new Sync(context);
    sync.remote = where.remote();
    return { sync, rows, kept, notices, run: () => sync.run(), file: `device-${id}.json` };
  };
  const fails = (run) => assert.rejects(run, (error) => Boolean(error.keyProblem));

  // The granted folder returns lengths for pictures. Count actual reads on
  // both sides so a no-op run cannot silently fetch the entire media library.
  {
    const key = newKey();
    const source = device("desktop", place("folder"), key);
    source.rows.set("note", withPicture("note"));
    const files = new Map();
    const picture = `media.${PICTURE}.bin`;
    let remoteReads = 0, localReads = 0, writes = 0;
    const folder = {
      list: async () => [...files].map(([name, bytes]) => ({ name, modified: "size:" + bytes.length })),
      read: async name => {
        if (name === picture) remoteReads++;
        return Buffer.from(files.get(name)).toString("base64");
      },
      write: async (name, data, options) => {
        if (name === picture && files.has(name)) assert.equal(options?.repairSize, files.get(name).length);
        files.set(name, new Uint8Array(Buffer.from(data, "base64")));
        writes++;
        return true;
      },
    };
    source.sync.remote = new plugin.SharedFolder(folder);
    source.sync.context.data.sync.media.read = async () => { localReads++; return "cGljdHVyZQ=="; };
    await source.run();
    const before = writes;
    await source.run();
    assert.deepEqual([remoteReads, localReads, writes], [0, 1, before]);
    files.set(picture, files.get(picture).slice(0, -1));
    source.sync.remote = new plugin.SharedFolder(folder);
    await source.run();
    assert.equal(await unseal(key, files.get(picture)), "cGljdHVyZQ==");
    assert.deepEqual([remoteReads, localReads], [1, 2]);
    files.delete(picture);
    await source.run();
    assert.equal(await unseal(key, files.get(picture)), "cGljdHVyZQ==");
    await source.run();
    assert.deepEqual([remoteReads, localReads, writes], [1, 3, before + 2]);
  }

  for (const kind of ["folder", "google-drive"]) {
    const key = newKey();
    const setup = async (names = ["desk", "lap"]) => {
      const where = place(kind);
      if (simple) where.put("workspace-key.txt", new TextEncoder().encode(encodeKey(key)));
      const all = names.map((id) => device(id, where, key));
      for (const d of all) { d.kept.set("deviceName", d.file.slice(7, -5).toUpperCase()); d.rows.set(d.file, note(d.file, d.file)); }
      for (const d of [...all, ...all]) await d.run();
      for (const d of all) assert.equal(d.sync.status.state, "ok", `${kind}: ${d.sync.status.text}`);
      assert.equal(all[0].rows.size, names.length);
      return [where, ...all];
    };

    // Damaged: read before, broken now. The third device still syncs; the file is left alone.
    {
      const [where, desk, lap, tab] = await setup(["desk", "lap", "tab"]);
      const good = where.files.get(lap.file).bytes;
      const broken = good.slice(); broken[30] ^= 1;
      where.put(lap.file, broken);
      tab.rows.set("n2", note("n2", "from tab"));
      await tab.run();
      desk.rows.set("n3", note("n3", "from desk"));
      await desk.run();
      assert.equal(desk.sync.status.state, "error");
      assert.deepEqual(desk.sync.unread, [{ name: "LAP", reason: "damaged" }]);
      assert(desk.rows.has("n2"), "the others sync as usual");
      assert((await unseal(key, where.files.get(desk.file).bytes)).objects.some((row) => row.id === "n3"), "and our changes go out");
      assert.equal(where.files.get(lap.file).bytes, broken, "nothing unreadable is overwritten");
      // It stays until that device is read again.
      await desk.run();
      assert.equal(desk.sync.status.state, "error");
      where.put(lap.file, good);
      await desk.run();
      assert.equal(desk.sync.status.state, "ok");
      assert.deepEqual(desk.sync.unread, []);
    }

    // Missing: listed, but the place can't give it. Not a leftover, so it can't be hidden for good.
    {
      const [where, desk, lap] = await setup();
      where.put(lap.file, where.files.get(lap.file).bytes);
      where.files.get(lap.file).down = "Drive returned 404: not found";
      await desk.run();
      assert.deepEqual(desk.sync.unread, [{ name: "LAP", reason: "missing" }]);
      assert.equal(desk.sync.status.state, "error");
      desk.sync.ignoreUnread();
      await desk.run();
      assert.equal(desk.sync.unread.length, 1);
      where.files.get(lap.file).down = null;
      await desk.run();
      assert.equal(desk.sync.status.state, "ok");
    }

    // A device that left between the list and the read is no problem.
    {
      const [where, desk, lap] = await setup();
      where.put(lap.file, new Uint8Array(50));
      const list = desk.sync.remote.list;
      desk.sync.remote.list = async (prefix) => { const out = await list(prefix); where.files.delete(lap.file); return out; };
      await desk.run();
      assert.equal(desk.sync.status.state, "ok", desk.sync.status.text);
    }

    // Another key, or damage: never read here. A leftover can be dropped, in that version only.
    {
      const [where, desk] = await setup();
      const sealed = async () => plugin.seal(newKey(), { v: 1, deviceId: "old", objects: [] });
      where.put("device-old.json", await sealed());
      await desk.run();
      assert.deepEqual(desk.sync.unread, [{ name: "", reason: "key" }]);
      assert.equal(desk.sync.status.state, "error");
      desk.sync.ignoreUnread();
      await desk.run();
      assert.equal(desk.sync.status.state, "ok", "a dropped leftover is quiet");
      where.put("device-old.json", await sealed());
      await desk.run();
      assert.equal(desk.sync.status.state, "error", "a file that changes again isn't a leftover");
    }

    // The network or the sign-in, not one file: the run fails as before and blames no device.
    {
      const [where, desk, lap] = await setup();
      where.put(lap.file, where.files.get(lap.file).bytes);
      where.files.get(lap.file).down = "Drive returned 401: expired";
      await assert.rejects(desk.run());
      assert.deepEqual(desk.sync.unread, []);
    }

    // A file still being copied into a folder: read again, no alarm. Drive never shows half a file.
    if (kind === "folder") {
      const [where, desk, lap] = await setup();
      lap.rows.set("late", note("late", "late"));
      await lap.run();
      where.files.get(lap.file).half = 4;
      await desk.run();
      assert.equal(desk.sync.status.state, "ok", desk.sync.status.text);
      assert(desk.rows.has("late"));
    }

    if (!simple) {
      // The key is checked against what is there, before it is saved.
      const [where, desk] = await setup();
      const fresh = device("new", where);
      await assert.rejects(fresh.sync.createKey(), (error) => error.keyProblem === "not-empty");
      await assert.rejects(fresh.sync.usePairingKey(encodeKey(newKey())), (error) => error.keyProblem === "wrong-key");
      assert.equal(fresh.kept.get("key"), undefined);
      await fresh.sync.usePairingKey(encodeKey(key));
      await fresh.run();
      assert.equal(fresh.rows.size, 2);
      await device("one", place(kind)).sync.createKey();
      // A key saved before the place was known: the run stops before sending anything.
      const other = device("other", where, newKey());
      other.rows.set("x", note("x", "x"));
      await assert.rejects(other.run(), (error) => error.keyProblem === "wrong-key");
      assert(!where.files.has(other.file));
      // Two devices that already have a key each here (made by an older version): both say so, then one takes the other's key.
      const apart = place(kind);
      const one = device("one", apart, key);
      const two = device("two", apart, newKey());
      one.rows.set("a", note("a", "a")); two.rows.set("b", withPicture("b"));
      apart.put(`media.${PICTURE}.bin`, await plugin.seal(plugin.decodeKey(two.kept.get("key")), "old"));
      await one.run();
      apart.put(two.file, await plugin.seal(plugin.decodeKey(two.kept.get("key")), { v: 1, deviceId: "two", objects: [...two.rows.values()] }));
      for (const d of [one, two]) { await d.run(); assert.equal(d.sync.status.state, "error"); assert.equal(d.sync.unread[0].reason, "key"); }
      await two.sync.usePairingKey(encodeKey(key));
      for (const d of [two, one, two]) await d.run();
      for (const d of [one, two]) { assert.equal(d.sync.status.state, "ok", d.sync.status.text); assert.equal(d.rows.size, 2); }
      assert.equal(await unseal(key, apart.files.get(`media.${PICTURE}.bin`).bytes), "cGljdHVyZQ==", "a picture sent under the old key goes out again");
      void desk;
    } else {
      // The notes arrive before the key file: wait, make no second key.
      const [where] = await setup();
      const file = where.files.get("workspace-key.txt");
      where.files.delete("workspace-key.txt");
      const fresh = device("new", where);
      await fails(fresh.run());
      assert.equal(fresh.sync.keyProblem, "key-missing");
      assert(!where.files.has("workspace-key.txt") && !where.files.has(fresh.file) && !fresh.kept.get("key"));
      // Half a key file is still being copied.
      where.put("workspace-key.txt", file.bytes.slice(0, 20));
      await fails(fresh.run());
      where.put("workspace-key.txt", file.bytes);
      await fresh.run();
      assert.equal(fresh.sync.status.state, "ok");
      assert.equal(fresh.rows.size, 2);
      // A device that has the key puts a lost key file back.
      where.files.delete("workspace-key.txt");
      await fresh.run();
      assert.equal(new TextDecoder().decode(where.files.get("workspace-key.txt").bytes), encodeKey(key));

      // Two keys met: the device whose key isn't the file's moves to it, says so, and nothing is lost.
      const other = device("other", where, newKey());
      other.rows.set("mine", withPicture("mine"));
      where.put(`media.${PICTURE}.bin`, await plugin.seal(plugin.decodeKey(other.kept.get("key")), "old"));
      where.put(other.file, await plugin.seal(plugin.decodeKey(other.kept.get("key")), { v: 1, deviceId: "other", objects: [] }));
      await other.run();
      assert.equal(other.kept.get("key"), encodeKey(key));
      assert.equal(other.notices.length, 1);
      assert.equal(other.rows.size, 3);
      assert.equal(await unseal(key, where.files.get(`media.${PICTURE}.bin`).bytes), "cGljdHVyZQ==", "a picture sent under the old key goes out again");
      await fresh.run();
      assert(fresh.rows.has("mine"));
      assert.equal(fresh.sync.status.state, "ok");

      // A key file that opens nothing never locks this device out, and is said.
      where.put("workspace-key.txt", new TextEncoder().encode(encodeKey(newKey())));
      await fresh.run();
      assert.equal(fresh.kept.get("key"), encodeKey(key));
      assert.equal(fresh.sync.status.state, "error");
    }
  }
}
