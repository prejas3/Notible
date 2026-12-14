// Scenario: NO-293 Properties shows each type's own fields, never another type's.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/properties-per-type.cjs [--size 1366x800] [--themes paper,night] [--shots <dir>]
//
// 1. Drift guard: a fresh install's Core type schemas match CORE_TYPE_FIELDS
//    (plugins/builtin/core-type-fields.ts) field for field.
// 2. Legacy fixture: the note and task schemas get POST TOKEN and URI the way
//    migration 007 put them there (a pre-0.5 note's object-form `_customFields`
//    merged into its type), plus that legacy note itself with a URI value.
// 3. Per type (note, task, issue; a project is a container, edited on its own
//    screen, with no side panel): the panel shows the type's own
//    fields, no POST TOKEN or URI; the legacy note shows its URI under "Other
//    fields" and still hides the empty POST TOKEN; a note's own ad-hoc field
//    shows once; Customize lists no foreign field.
// 4. Data safety: opening and laying out changed nothing stored (props, schema).
// Needs a `npm run sandbox:build` with this change (NOTIBLE_SANDBOX_EXE may
// point at another debug build). Exit code 1 on failure.
const { execFileSync } = require("node:child_process");
const { mkdirSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { create, openObject } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const SIZE = arg("--size", "1366x800");
const THEMES = arg("--themes", "paper").split(",");
const shotsAt = arg("--shots", null);
if (shotsAt) mkdirSync(shotsAt, { recursive: true });
const NAME = process.env.SANDBOX || `claude-props-per-type-${SIZE}`;
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${detail && !ok ? ` ${detail}` : ""}`); if (!ok) failures.push(message); };

// The list the panel uses, read from its source so the guard checks the real thing.
const source = readFileSync(path.join(repo, "plugins/builtin/core-type-fields.ts"), "utf8");
const literal = /CORE_TYPE_FIELDS[^=]*=\s*(\{[\s\S]*?\n\});/.exec(source)[1];
const CORE_TYPE_FIELDS = Function(`return (${literal});`)();

const FOREIGN = { postToken: { type: "text" }, uri: { type: "text" } };
const LEGACY_PROPS = { uri: "https://old.example/api/v1", _customFields: FOREIGN };

(async () => {
  const info = JSON.parse(sandboxCli("start", NAME, "--size", SIZE));
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  const invoke = (cmd, args) => page.evaluate(([cmd, args]) => window.__TAURI_INTERNALS__.invoke(cmd, args), [cmd, args]);
  const ctx = { page, invoke };
  const panel = page.locator(".pp-panel");
  const types = async () => Object.fromEntries((await invoke("list_types", {})).map((type) => [type.name, type]));
  const fieldsOf = (type) => { const fields = JSON.parse(type.schema).fields ?? {}; return Array.isArray(fields) ? [] : Object.keys(fields); };
  async function show(title) {
    await openObject(ctx, title);
    await page.waitForFunction((name) => document.querySelector(".core-title-input")?.value === name, title, { timeout: 15000 });
    const toggle = page.getByRole("button", { name: "Properties", exact: true });
    await panel.or(toggle).first().waitFor({ timeout: 10000 });
    if (!(await panel.isVisible())) await toggle.click();
    await panel.waitFor({ timeout: 10000 });
    await panel.locator(".properties-editor-field").first().waitFor({ timeout: 10000 });
    await page.waitForTimeout(700);
    return panel.innerText();
  }
  const labels = () => panel.locator(".properties-editor-field").evaluateAll((nodes) => nodes.map((node) => node.firstChild?.textContent?.trim() ?? ""));
  try {
    await page.locator(".core-sidebar").waitFor({ timeout: 30000 });

    // The sidebar renders before Work Models finishes registering its fields.
    await page.waitForFunction(async () => {
      const types = await window.__TAURI_INTERNALS__.invoke("list_types");
      return ["task", "issue"].every(name => JSON.parse(types.find(t => t.name === name).schema).fields.deps);
    }, null, { timeout: 10000 });
    // 1. Drift guard.
    const fresh = await types();
    for (const [name, own] of Object.entries(CORE_TYPE_FIELDS)) {
      if (!fresh[name]) { check(false, `fresh install has Core type ${name}`); continue; }
      const actual = fieldsOf(fresh[name]).sort();
      check(JSON.stringify(actual) === JSON.stringify([...own].sort()), `${name}: CORE_TYPE_FIELDS matches a fresh install`, `fresh=${actual.join(",")}`);
    }

    // 2. Legacy fixture: what migration 007 left in an old profile.
    for (const name of ["note", "task"]) {
      const schema = JSON.parse(fresh[name].schema);
      schema.fields = { ...schema.fields, ...FOREIGN };
      await invoke("upsert_type", { name, schema: JSON.stringify(schema), icon: null, color: null });
    }
    // Register a local example without running its code. Simulate its scoped upsert.
    const dir = path.join(repo, "plugins/examples/corner-helper");
    const manifest = readFileSync(path.join(dir, "plugin.json"), "utf8");
    const { id: pluginId, version } = JSON.parse(manifest);
    sandboxCli("pick", NAME, dir.split(path.sep).join("/"));
    await invoke("upsert_plugin_registry", { pluginId, version, source: "local-file", installPath: await invoke("pick_folder"), manifest, verified: false });
    await invoke("upsert_type", { name: "task", pluginId, schema: JSON.stringify({ fields: { storyPoints: { type: "number" } } }) });
    const polluted = await types();
    const legacy = await create(ctx, { type: "note", title: "Legacy API note", props: LEGACY_PROPS });
    await create(ctx, { type: "note", title: "Plain note" });
    const own = await create(ctx, { type: "note", title: "Own field note", props: { _customFields: [{ key: "custom_ref", label: "Ref", type: "text" }], custom_ref: "R-1" } });
    const task = await create(ctx, { type: "task", title: "Plain task", props: { status: "todo" } });
    await create(ctx, { type: "issue", title: "Plain issue", props: { status: "open" } });
    await page.evaluate(() => window.dispatchEvent(new Event("notible:workspace-changed")));

    // 3. Per type.
    let text = await show("Plain note");
    let shown = await labels();
    check(shown.includes("Tags"), "plain note: Tags shown", shown.join("|"));
    check(!/Post token|Uri/i.test(text), "plain note: no POST TOKEN or URI", shown.join("|"));
    check(!(await panel.getByText("Other fields", { exact: true }).count()), "plain note: no Other fields group");

    await panel.getByRole("button", { name: "Customize properties" }).click();
    const orderText = await panel.locator(".pp-order-editor").innerText();
    check(!/Post token|Uri/i.test(orderText), "Customize for notes lists no foreign field", orderText.replace(/\s+/g, " "));
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();

    text = await show("Legacy API note");
    const other = panel.getByTestId("properties-other-fields");
    await other.waitFor({ timeout: 5000 }).catch(() => {});
    check(await other.count() === 1, "legacy note: Other fields group shown for its filled URI");
    if (await other.count()) {
      if (!(await other.evaluate((node) => node.open))) await other.locator("summary").click();
      check(await other.locator("input").first().inputValue() === LEGACY_PROPS.uri, "legacy note: URI value visible under Other fields");
      check(!/Post token/i.test(await other.innerText()), "legacy note: empty POST TOKEN stays hidden");
    }
    check(!/Post token/i.test(text), "legacy note: POST TOKEN nowhere in the panel");
    for (const theme of THEMES) {
      if (!shotsAt) break;
      await page.evaluate((name) => localStorage.setItem("notible-core-theme", name), theme);
      await page.reload();
      await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
      await show("Legacy API note");
      const details = panel.getByTestId("properties-other-fields");
      if (await details.count() && !(await details.evaluate((node) => node.open))) await details.locator("summary").click();
      await page.waitForTimeout(500); // the group opens with a 200 ms height transition
      await page.screenshot({ path: path.join(shotsAt, `${SIZE}-${theme}-legacy-note.png`) });
    }

    text = await show("Own field note");
    check(text.includes("Ref") && !(await panel.getByTestId("properties-other-fields").count()), "note's own ad-hoc field shows once, in its own section");

    for (const [title, expected] of [["Plain task", ["Status", "Priority", "Due"]], ["Plain issue", ["Status", "Severity"]]]) {
      text = await show(title);
      shown = await labels();
      check(expected.every((label) => shown.includes(label)), `${title}: its own fields shown (${expected.join(", ")})`, shown.join("|"));
      check(!/Post token|\bUri\b/i.test(text), `${title}: no POST TOKEN or URI`, shown.join("|"));
    }

    await show("Plain task");
    await panel.getByRole("button", { name: "Customize properties" }).click();
    const order = await panel.locator(".pp-order-editor").innerText();
    check(order.includes("Story points") && !/Post token|\bUri\b/i.test(order), "Customize includes the plugin field alone among extra fields");
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    const points = panel.getByLabel("Story points", { exact: true });
    if (!(await points.isVisible())) await panel.getByText("More properties", { exact: true }).click();
    check(await points.inputValue() === "", "plugin field is editable before it holds a value");
    await points.fill("5");
    await page.waitForFunction(async (id) => JSON.parse((await window.__TAURI_INTERNALS__.invoke("get_object", { id })).props).storyPoints === 5, task.id, { timeout: 5000 });

    // 4. Data safety: nothing stored changed.
    const after = await types();
    check(after.note.schema === polluted.note.schema && after.task.schema === polluted.task.schema, "type schemas unchanged (nothing deleted)");
    check((await invoke("get_object", { id: legacy.id })).props === JSON.stringify(LEGACY_PROPS), "legacy note's props unchanged");
    check(JSON.parse((await invoke("get_object", { id: own.id })).props).custom_ref === "R-1", "own field value unchanged");
  } catch (error) {
    check(false, `scenario crashed: ${error.message}`);
  } finally {
    await browser.close().catch(() => {});
    sandboxCli("stop", NAME, "--pid", String(info.pid));
  }
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nall passed");
  process.exit(failures.length ? 1 : 0);
})();
