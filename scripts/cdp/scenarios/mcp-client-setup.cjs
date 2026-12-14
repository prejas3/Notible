// Scenario: Settings → AI assistants → Connection adds Notible to AI clients
// (NO-189, MCP-CLIENT-SETUP).
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/mcp-client-setup.cjs
//
// One sandbox. A sandbox resolves every client path under
// <sandbox data>/client-home, so no real client configuration is read or
// written. Checks: each tab's snippet; a client that is not installed gets
// the snippet only; Cursor with another server already configured keeps it,
// is backed up byte for byte and gets a valid `notible` entry; the native
// confirm's Cancel writes nothing; a file changed after the preview is
// refused; a malformed file is shown as an error and never written; VS Code
// uses `servers` + type stdio; Claude Desktop, Windsurf and LM Studio use
// `mcpServers`; Combwork needs a picked workspace with a .combwork folder and
// writes .combwork/mcp/notible.json with absolute paths; Polish UI strings.
// SETUP_SHOTS=<dir> takes screenshots in both themes at SETUP_SIZE (default
// 1024x700). Needs a fresh `npm run sandbox:build`. Exit 1 on failure.
const { execFileSync } = require("node:child_process");
const { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright-core");

const repo = path.resolve(__dirname, "../../..");
const ROOT = process.env.NOTIBLE_SANDBOX_ROOT || path.join(os.tmpdir(), "notible-sandboxes");
const NAME = `claude-clients-${process.pid.toString(36)}-${randomBytes(3).toString("hex")}`;
const SIZE = process.env.SETUP_SIZE || "1024x700";
const SHOTS = process.env.SETUP_SHOTS;
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const CREATE = { name: /^(Create a note, folder or project|Utwórz notatkę, folder lub projekt)$/ };
let pid = null;

const invoke = (page, command, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);
const json = (file) => JSON.parse(readFileSync(file, "utf8"));

async function connect(info) {
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  await page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
  return { browser, page };
}

async function openConnection(page) {
  await page.getByRole("button", { name: /^(Settings|Ustawienia)$/ }).last().click();
  await page.getByRole("button", { name: /^(AI assistants|Asystenci AI)/ }).first().click();
  await page.locator(".core-mcp-tabs").waitFor({ timeout: 10000 });
}

async function shoot(page, file) {
  if (!SHOTS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, `${SIZE}-${file}.png`) });
}

(async () => {
  let session;
  try {
    if (existsSync(path.join(ROOT, NAME))) throw new Error(`sandbox ${NAME} already exists; not this run's`);
    const info = JSON.parse(sandboxCli("start", NAME, "--size", SIZE));
    pid = info.pid;
    const data = path.join(info.dir, "data");
    const home = path.join(data, "client-home");
    const appdata = path.join(home, "AppData", "Roaming");
    // Installed clients: Cursor (with another server), VS Code (malformed), Claude Desktop (empty folder),
    // Windsurf (no folder: not installed). LM Studio is added later.
    mkdirSync(path.join(home, ".cursor"), { recursive: true });
    const cursorFile = path.join(home, ".cursor", "mcp.json");
    const cursorOriginal = JSON.stringify({ mcpServers: { github: { command: "gh", args: ["mcp"] } }, theme: "dark" }, null, 4);
    writeFileSync(cursorFile, cursorOriginal);
    mkdirSync(path.join(appdata, "Code", "User"), { recursive: true });
    const vscodeFile = path.join(appdata, "Code", "User", "mcp.json");
    writeFileSync(vscodeFile, "{\n  // my servers\n  \"servers\": {,\n}");
    mkdirSync(path.join(appdata, "Claude"), { recursive: true });

    session = await connect(info);
    const { page } = session;
    await openConnection(page);
    const snippet = () => page.locator(".core-mcp-config > .core-mcp-snippet").textContent();
    const tab = (name) => page.getByRole("tab", { name, exact: true });
    const where = () => page.locator(".core-mcp-where").textContent();
    const tabs = await page.getByRole("tab").allTextContents();
    check(["Claude Code", "Codex", "Claude Desktop", "Cursor", "VS Code", "Windsurf", "LM Studio", "Combwork", "Other clients"].every((name) => tabs.includes(name)), "a tab per client", tabs.join(", "));
    check((await snippet()).startsWith("claude mcp add notible"), "Claude Code keeps its command");
    await tab("Codex").click();
    check((await snippet()).startsWith("[mcp_servers.notible]"), "Codex keeps its TOML");
    check(await page.getByRole("button", { name: /^Add to/ }).count() === 0, "no Add button for Claude Code or Codex");

    // Windsurf: not installed -> snippet only.
    await tab("Windsurf").click();
    const windsurfSnippet = JSON.parse(await snippet());
    check(windsurfSnippet.mcpServers?.notible?.args?.[0]?.endsWith("index.js"), "Windsurf snippet uses mcpServers", JSON.stringify(windsurfSnippet));
    check(/was not found on this computer/.test(await where()) && await page.getByRole("button", { name: "Add to Windsurf" }).count() === 0, "a client that is not installed gets the snippet only", await where());

    // Cursor: another server kept, backup made, Cancel writes nothing, stale preview refused.
    await tab("Cursor").click();
    check(await page.getByRole("button", { name: "Open in Cursor" }).isVisible(), "Cursor offers its install link");
    const cursorStatus = (await invoke(page, "mcp_clients_status")).find((s) => s.client === "cursor");
    check(cursorStatus.installLink.startsWith("cursor://anysphere.cursor-deeplink/mcp/install?name=notible&config="), "the Cursor link has the documented form", cursorStatus.installLink);
    check(cursorStatus.path === cursorFile, "Cursor path is under the sandbox's client-home", cursorStatus.path);
    await page.getByRole("button", { name: "Add to Cursor" }).click();
    const previewBox = page.locator(".core-mcp-preview");
    await previewBox.waitFor();
    check((await previewBox.textContent()).includes("\"github\""), "the preview shows the current file and the result");
    await shoot(page, "day-cursor-preview");
    writeFileSync(info.dialogAnswer, "cancel");
    await page.getByRole("button", { name: "Write file" }).click();
    await page.waitForTimeout(500);
    check(readFileSync(cursorFile, "utf8") === cursorOriginal, "Cancel in the native confirm writes nothing");
    check(/cancel\tAdd Notible to Cursor\?/.test(sandboxCli("dialogs", NAME)), "writing asks natively first");
    writeFileSync(cursorFile, cursorOriginal + "\n");
    writeFileSync(info.dialogAnswer, "approve");
    await page.getByRole("button", { name: "Write file" }).click();
    await page.waitForTimeout(500);
    check(readFileSync(cursorFile, "utf8") === cursorOriginal + "\n", "a file changed after the preview is refused", readFileSync(cursorFile, "utf8"));
    await page.getByRole("button", { name: "Cancel" }).click().catch(() => {});
    await page.getByRole("button", { name: "Add to Cursor" }).click();
    await page.getByRole("button", { name: "Write file" }).click();
    await page.waitForTimeout(600);
    const cursor = json(cursorFile);
    check(cursor.mcpServers.github?.command === "gh" && cursor.theme === "dark", "Cursor's other server and settings stay", JSON.stringify(cursor));
    check(cursor.mcpServers.notible?.command?.endsWith("node.exe") && cursor.mcpServers.notible.env?.NOTIBLE_DB_PATH === path.join(data, "notible.db"), "Cursor gets the notible entry for this database", JSON.stringify(cursor.mcpServers.notible));
    const backups = readdirSync(path.dirname(cursorFile)).filter((f) => f.startsWith("mcp.json.notible-backup-"));
    check(backups.length === 1 && readFileSync(path.join(path.dirname(cursorFile), backups[0]), "utf8") === cursorOriginal + "\n", "the previous file is backed up byte for byte", backups.join(", "));
    check(await page.locator(".core-mcp-preview").count() === 0, "the preview closes after writing");

    // VS Code: malformed file -> error, no Write, nothing changed.
    await tab("VS Code").click();
    check(JSON.parse(await snippet()).servers?.notible?.type === "stdio", "VS Code snippet uses servers + type stdio");
    await page.getByRole("button", { name: "Add to VS Code" }).click();
    await page.locator(".core-mcp-preview-error").waitFor();
    check(/not valid JSON/.test(await page.locator(".core-mcp-preview-error").textContent()) && await page.getByRole("button", { name: "Write file" }).count() === 0, "a malformed file is reported and cannot be written");
    check(readFileSync(vscodeFile, "utf8").startsWith("{\n  // my servers"), "the malformed file is untouched");
    await shoot(page, "day-vscode-error");
    await page.getByRole("button", { name: "Cancel" }).click();

    // Claude Desktop: folder only -> created.
    await tab("Claude Desktop").click();
    await page.getByRole("button", { name: "Add to Claude Desktop" }).click();
    check(/will create/.test(await page.locator(".core-mcp-preview strong").textContent()), "a missing file is created");
    await page.getByRole("button", { name: "Write file" }).click();
    await page.waitForTimeout(500);
    check(json(path.join(appdata, "Claude", "claude_desktop_config.json")).mcpServers.notible?.args?.[0]?.endsWith("index.js"), "Claude Desktop gets mcpServers.notible");

    // LM Studio installed later: noticed the next time the screen opens.
    mkdirSync(path.join(home, ".lmstudio"), { recursive: true });
    await page.reload();
    await page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
    await openConnection(page);
    await tab("LM Studio").click();
    await page.getByRole("button", { name: "Add to LM Studio" }).click();
    await page.getByRole("button", { name: "Write file" }).click();
    await page.waitForTimeout(500);
    check(json(path.join(home, ".lmstudio", "mcp.json")).mcpServers.notible != null, "LM Studio gets mcpServers.notible");

    // Combwork: needs a workspace with .combwork; a folder without one is refused.
    await tab("Combwork").click();
    check(await page.getByRole("button", { name: "Add to Combwork" }).count() === 0, "Combwork asks for a workspace first");
    const plain = path.join(info.dir, "not-a-workspace");
    mkdirSync(plain, { recursive: true });
    sandboxCli("pick", NAME, plain);
    await page.getByRole("button", { name: "Choose workspace folder…" }).click();
    await page.waitForTimeout(500);
    check(await page.getByRole("button", { name: "Add to Combwork" }).count() === 0, "a folder without .combwork is refused");
    const workspace = path.join(info.dir, "workspace");
    mkdirSync(path.join(workspace, ".combwork"), { recursive: true });
    sandboxCli("pick", NAME, workspace);
    await page.getByRole("button", { name: "Choose workspace folder…" }).click();
    await page.locator(".core-mcp-preview").waitFor();
    await shoot(page, "day-combwork-preview");
    await page.getByRole("button", { name: "Write file" }).click();
    await page.waitForTimeout(500);
    const combwork = json(path.join(workspace, ".combwork", "mcp", "notible.json"));
    check(combwork.description && path.isAbsolute(combwork.command) && combwork.args[0].endsWith("index.js") && !JSON.stringify(combwork).includes("CW_MCP_DIR"), "Combwork gets notible.json with absolute paths", JSON.stringify(combwork));
    check(Object.keys(combwork.env ?? {}).every((key) => key === "NOTIBLE_DB_PATH"), "no secrets in the Combwork file");

    // Nothing was written outside the sandbox: every file the setup wrote is under client-home or the workspace.
    for (const status of await invoke(page, "mcp_clients_status")) {
      check(status.path == null || status.path.startsWith(info.dir), `${status.client}: path inside the sandbox`, status.path);
    }

    for (const theme of ["day", "night"]) {
      await page.evaluate((t) => localStorage.setItem("notible-core-theme", t), theme);
      await page.reload();
      await page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
      await openConnection(page);
      await tab("Cursor").click();
      await page.getByRole("button", { name: "Add to Cursor" }).click();
      await page.locator(".core-mcp-preview").waitFor();
      await page.locator(".core-mcp-config").scrollIntoViewIfNeeded();
      await shoot(page, `${theme}-cursor`);
      await page.getByRole("button", { name: "Cancel" }).click();
    }
    await page.evaluate(() => localStorage.setItem("notible-core-theme", "day"));

    // Polish strings.
    await page.evaluate(() => localStorage.setItem("notible-language", "pl"));
    await page.reload();
    await page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
    await openConnection(page);
    await tab("Cursor").click();
    const polish = await page.getByRole("button", { name: "Dodaj do Cursor" }).count();
    check(polish === 1, "Polish: Dodaj do Cursor");
    await shoot(page, "pl-cursor");
  } catch (error) {
    check(false, "scenario ran to the end", error.stack);
  } finally {
    await session?.browser.close().catch(() => {});
    let stopPid = pid;
    try { stopPid ??= JSON.parse(readFileSync(path.join(ROOT, NAME, "state.json"), "utf8")).pid; } catch { /* never launched */ }
    try { sandboxCli("stop", NAME, ...(stopPid ? ["--pid", String(stopPid)] : [])); } catch { /* not started */ }
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
