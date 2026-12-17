// NO-396 MERMAID-LONG-LABELS: a Mermaid flowchart in a note shows long node
// names without spaces in full, classic and hand-drawn, Paper and Night.
// Mermaid measures labels on <body>; the editor's overflow-wrap broke them
// inside the box instead, and the one-line box hid the rest.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/mermaid-long-labels.cjs
//
// Needs a fresh `npm run sandbox:build`. SHOTS=<dir> saves a screenshot per
// look and theme. Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const { chromium } = require("playwright-core");

const repo = path.resolve(__dirname, "../../..");
const NAME = `claude-mermaid-labels-${randomBytes(3).toString("hex")}`;
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const invoke = (page, command, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);
const ready = (page) => page.getByRole("button", { name: /^(Create a note, folder or project|Utwórz notatkę, folder lub projekt)$/ }).first().waitFor({ timeout: 30000 });

// Fictional station names, 27 to 35 characters, underscores only.
const NAMES = Array.from({ length: 14 }, (_, i) =>
  ["RELAY_MAST_CHECKPOINT_NORTH", "FIELD_LOG_UPLOAD_ARCHIVE_NIGHTLY", "SNOW_DEPTH_SENSOR_CALIBRATION", "RAIN_GAUGE_OFFSET_RESET_DAILY"][i % 4] + "_" + String(i + 1).padStart(2, "0"));
const chain = (handDrawn) => "```mermaid\n" + (handDrawn ? "---\nconfig:\n  look: handDrawn\n---\n" : "") + "flowchart TD\n" +
  NAMES.map((name, i) => `s${i}["${name}"]` + (i ? `\ns${i - 1} -->|Success| s${i}\ns${i - 1} -->|Failure| s${i}` : "")).join("\n") + "\n```";
// Core stores one paragraph per line.
const doc = (text) => JSON.stringify({ type: "doc", content: text.split("\n").map((line) => line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" }) });

(async () => {
  let browser = null;
  let started = false;
  try {
    const info = JSON.parse(sandboxCli("start", NAME, "--size", "1280x900"));
    started = true;
    browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await ready(page);
    const notes = [["Relay chain classic", false], ["Relay chain hand-drawn", true]];
    for (const [title, handDrawn] of notes) await invoke(page, "create_object", { type: "note", title, content: doc("Start of the relay chain.\n" + chain(handDrawn)), props: "{}", parentId: null });
    for (const theme of ["paper", "night"]) {
      await page.evaluate((value) => { localStorage.setItem("notible-core-theme", value); localStorage.setItem("notible-language", "en"); }, theme);
      await page.reload();
      await ready(page);
      for (const [title, handDrawn] of notes) {
        await page.locator(".core-sidebar, nav").getByText(title, { exact: true }).first().click();
        const diagram = page.locator(".core-mermaid-diagram svg").first();
        await diagram.waitFor({ timeout: 30000 });
        await page.waitForTimeout(500);
        // Each label must draw on one line inside its node's label box.
        const labels = await diagram.evaluate((svg) => [...svg.querySelectorAll("g.nodes foreignObject")].map((box) => {
          const text = [...box.querySelectorAll("*")].flatMap((el) => [...el.childNodes]).find((n) => n.nodeType === 3 && n.textContent.trim());
          if (!text) return { name: "", lines: 0, inside: false };
          const range = document.createRange();
          range.selectNodeContents(text);
          const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
          const r = range.getBoundingClientRect(), b = box.getBoundingClientRect();
          return { name: text.textContent, lines, inside: r.left >= b.left - 1 && r.right <= b.right + 1 && r.bottom <= b.bottom + 1 };
        }));
        const bad = labels.filter((label) => label.lines !== 1 || !label.inside);
        const look = handDrawn ? "hand-drawn" : "classic";
        check(labels.length === 14 && labels.every((label, i) => label.name === NAMES[i]), `${theme} ${look}: all 14 node labels drawn`, JSON.stringify(labels.map((l) => l.name)));
        check(!bad.length, `${theme} ${look}: every long name shows in full on one line`, JSON.stringify(bad.slice(0, 3)));
        if (process.env.SHOTS) {
          await page.locator(".core-mermaid-diagram").first().evaluate((node) => node.scrollIntoView({ block: "start" }));
          await page.waitForTimeout(300);
          await page.screenshot({ path: path.join(process.env.SHOTS, `mermaid-labels-${theme}-${handDrawn ? "handdrawn" : "classic"}.png`) });
        }
      }
    }
    check(!errors.length, "no page errors", errors.join(" | "));
  } catch (error) {
    check(false, "scenario ran to the end", error instanceof Error ? error.stack : String(error));
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (started) sandboxCli("stop", NAME);
  }
  process.exit(failures.length ? 1 : 0);
})();
