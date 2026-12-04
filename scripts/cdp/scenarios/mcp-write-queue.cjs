// Run on Windows with NODE_PATH pointing to playwright-core and a fresh debug sandbox build.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium } = require("playwright-core");
const { enablePlugin } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const server = path.join(repo, "mcp-server");
const name = `codex-mcp-write-queue-${process.pid}`;
const sandbox = (...args) => execFileSync(process.execPath, [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const load = (file) => import(pathToFileURL(path.join(server, file)));

async function connectMcp(dbPath) {
  const { Client } = await load("node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { StdioClientTransport } = await load("node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js");
  const client = new Client({ name: "write-queue-scenario", version: "1.0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [path.join(server, "index.js")],
    env: { ...process.env, NOTIBLE_DB_PATH: dbPath }, stderr: "ignore",
  }));
  return client;
}

async function call(client, tool, args) {
  const response = await client.callTool({ name: tool, arguments: args });
  const text = response.content[0].text;
  return response.isError ? { error: text } : JSON.parse(text);
}

async function checkLiveBoard(page, client, task) {
  await page.locator(".core-object-row", { hasText: "MCP live board" }).click();
  const board = page.getByRole("region", { name: "Board", exact: true });
  const column = (status) => board.locator(`[data-kanban-col="${status}"]`);
  const card = (status, title) => column(status).locator(".plugin-view-kanban-card", { hasText: title });
  await card("todo", "Live task").waitFor();

  const proposal = await call(client, "propose_object_update", {
    id: task.id, title: "Renamed by MCP", propsPatch: { status: "in-progress" },
  });
  assert.ok(proposal.proposalId, JSON.stringify(proposal));
  const updated = await call(client, "apply_object_update", { proposalId: proposal.proposalId });
  assert.ok(updated.historyId > 0, JSON.stringify(updated));
  const source = card("in-progress", "Renamed by MCP");
  await source.waitFor({ timeout: 2000 });

  const box = await source.boundingBox();
  assert.ok(box);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x + 12, y);
    const target = column("todo").locator(".plugin-view-kanban-head");
    await target.scrollIntoViewIfNeeded();
    const targetBox = await target.boundingBox();
    assert.ok(targetBox);
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 6 });
    await board.locator('[data-kanban-col="todo"].is-drop-target').waitFor();
  } finally {
    await page.mouse.up();
  }
  await card("todo", "Renamed by MCP").waitFor({ timeout: 2000 });
  assert.equal(await page.locator(".plugin-view-error").count(), 0);
  if (process.env.MCP_BOARD_SHOT) await page.screenshot({ path: process.env.MCP_BOARD_SHOT });
  console.log(`PASS ${name}: open board reflects a native MCP rename and status change within two seconds, then drag saves`);
}

function closeToTray(pid) {
  assert.ok(Number.isInteger(pid) && pid > 0);
  const command = `
    Add-Type 'using System; using System.Runtime.InteropServices; public class SandboxWindow {
      [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
      [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    }'
    $handle = (Get-Process -Id ${pid} -ErrorAction Stop).MainWindowHandle
    if ($handle -eq 0 -or -not [SandboxWindow]::PostMessage($handle, 16, [IntPtr]::Zero, [IntPtr]::Zero)) { exit 1 }
    for ($i = 0; $i -lt 40 -and [SandboxWindow]::IsWindowVisible($handle); $i++) { Start-Sleep -Milliseconds 100 }
    if ([SandboxWindow]::IsWindowVisible($handle)) { exit 1 }
  `;
  execFileSync("powershell.exe", ["-NoProfile", "-EncodedCommand", Buffer.from(command, "utf16le").toString("base64")], { windowsHide: true });
}

async function run() {
  let info = JSON.parse(sandbox("start", name, "--size", "1440x850"));
  let browser, client;
  const dbPath = path.join(info.dir, "data/notible.db");
  try {
    const { openDb } = await load("lib.js");
    browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    const ready = page.getByRole("button", { name: /Create a note, folder or project|Utwórz notatkę, folder lub projekt/ }).first();
    await ready.waitFor();
    await page.evaluate(() => localStorage.setItem("notible-language", "en"));
    // Simulate intensive throttling by disabling the webview heartbeat interval.
    await page.addInitScript(() => {
      const interval = window.setInterval.bind(window);
      window.setInterval = (callback, ms, ...args) => ms === 10_000 && String(callback).includes("mcp_cleanup_heartbeat") ? 0 : interval(callback, ms, ...args);
    });
    await page.reload();
    await ready.waitFor();
    await enablePlugin({ page }, "Automations");
    const seed = await page.evaluate(async () => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const project = await invoke("create_object", { type: "project", title: "MCP project", props: JSON.stringify({ _automations: [{
        id: "queue-check", version: 2, name: "MCP status changed", enabled: true,
        trigger: { type: "property_changed", field: "status", value: "merged" },
        actions: [{ id: "history", type: "history_note", value: "MCP update fired" }],
      }] }) });
      const folder = await invoke("create_object", { type: "folder", title: "MCP folder", parentId: project.id });
      const task = await invoke("create_object", { type: "task", title: "Weekly", parentId: project.id, props: JSON.stringify({
        status: "review", due: "2026-07-16", recurrence: "weekly",
      }) });
      const board = await invoke("create_object", { type: "project", title: "MCP live board" });
      const boardTask = await invoke("create_object", { type: "task", title: "Live task", parentId: board.id, props: '{"status":"todo"}' });
      return { project, folder, task, boardTask };
    });
    await page.reload();
    await ready.waitFor();
    client = await connectMcp(dbPath);
    await checkLiveBoard(page, client, seed.boardTask);
    closeToTray(info.pid);
    await delay(26_000); // Longer than the old heartbeat's maximum age.
    const proposal = await call(client, "propose_object_update", { id: seed.task.id, propsPatch: { status: " MERGED " } });
    const start = Date.now();
    const completed = await call(client, "apply_object_update", { proposalId: proposal.proposalId });
    assert.equal(completed.props?.status, "merged", JSON.stringify(completed));
    assert.ok(Date.now() - start < 5000 && completed.historyId > 0, "native worker replies within five seconds");
    const liveDb = openDb(dbPath);
    try {
      const children = liveDb.prepare("SELECT o.id, o.props FROM objects o JOIN relations r ON r.from_id = o.id WHERE r.to_id = ? AND r.kind = 'in' AND o.type = 'task'").all(seed.project.id);
      assert.equal(children.length, 2);
      assert.equal(JSON.parse(children.find(({ id }) => id !== seed.task.id).props).due, "2026-07-23");
      for (let attempt = 0; attempt < 30; attempt++) {
        const { props } = liveDb.prepare("SELECT props FROM objects WHERE id = ?").get(seed.project.id);
        if (JSON.parse(props)._automationLog?.some((entry) => entry.ruleId === "queue-check" && entry.status === "success")) break;
        if (attempt === 29) {
          const events = liveDb.prepare("SELECT COUNT(*) AS n FROM mcp_write_events").get().n;
          assert.fail(`the hidden webview did not acknowledge the automation event (${events} pending events)`);
        }
        await delay(200);
      }
    } finally { liveDb.close(); }
    await client.close(); client = undefined;
    await browser.close(); browser = undefined;
    sandbox("stop", name, "--pid", String(info.pid), "--keep");

    const offlineDb = openDb(dbPath, { readonly: false });
    try { offlineDb.prepare("UPDATE mcp_write_session SET heartbeat_at = ?").run(Date.now() - 26_000); }
    finally { offlineDb.close(); }
    client = await connectMcp(dbPath);
    const queued = await call(client, "create_object", { type: "note", title: "Deferred note", parentId: seed.folder.id, confirmation: "CREATE" });
    assert.equal(queued.queued, true, JSON.stringify(queued));
    assert.ok((await call(client, "get_note", { id: queued.id })).error, "reserved ID is invisible while offline");
    const rejected = await call(client, "create_object", { type: "task", title: "Invalid task", props: { status: "alien" }, confirmation: "CREATE" });
    assert.equal(rejected.queued, true);

    info = JSON.parse(sandbox("start", name, "--reuse"));
    for (let attempt = 0; attempt < 50; attempt++) {
      const [ok, bad] = await Promise.all([queued, rejected].map(({ requestId }) => call(client, "get_write_status", { requestId })));
      if (ok.status === "applied" && bad.status === "failed") {
        assert.match(bad.error, /Allowed statuses:.*review.*merged/);
        const note = await call(client, "get_note", { id: queued.id });
        assert.ok(note.relations.outgoing.some((relation) => relation.kind === "in" && relation.id === seed.folder.id));
        const db = openDb(dbPath);
        try { assert.equal(db.prepare("SELECT event FROM mcp_cleanup_audit WHERE request_id = ?").get(rejected.requestId).event, "write_failed"); }
        finally { db.close(); }
        break;
      }
      if (attempt === 49) assert.fail(`Offline outcomes: ${JSON.stringify([ok, bad])}`);
      await delay(100);
    }
    console.log(`PASS ${name}: hidden-window polling and automation, recurring completion, durable offline create, and queued failure status`);
  } finally {
    await client?.close().catch(() => {});
    await browser?.close().catch(() => {});
    sandbox("stop", name, "--pid", String(info.pid));
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
