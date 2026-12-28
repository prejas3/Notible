// Check (NO-507): the label of every filled button stays readable while the mouse is over it.
//
//   npm run test:button-hover        (needs playwright-core and Microsoft Edge; no sandbox)
//   BUTTONS_SHOTS=<dir>              saves the hovered buttons, one picture per theme
//   BUTTONS_LIST=1                   prints every measurement
//
// It draws the buttons with the app's own stylesheets and the plugins' CSS, hovers each one with the
// mouse and reads the contrast from the painted pixels, so an overlay, a filter or a rule that wins by
// order counts as the user sees it. The list below holds Core's shared controls; other filled controls
// are found in the stylesheets: every rule that puts `on-accent` text on an accent or danger fill.
const { readFileSync, readdirSync, existsSync, mkdirSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { createRequire } = require("node:module");

const repo = path.resolve(__dirname, "../..");
const read = (file) => readFileSync(path.join(repo, file), "utf8");
let chromium;
for (const from of [__filename, path.join(process.env.TEMP || "/tmp", "notible-pw", "x.js")]) try { ({ chromium } = createRequire(from)("playwright-core")); break; } catch { /* next */ }
if (!chromium) { console.error("playwright-core is missing: npm install --prefix \"$TEMP/notible-pw\" playwright-core"); process.exit(1); }

// WCAG AA for text this size. An example theme picks its own colours, so there the label only has to stay in sight.
const minimum = (theme) => (theme.startsWith("theme-") ? 3 : 4.5);
const night = read("src/core/app/midnight-theme.css");
// The app writes a theme's `:root` this way, so that it wins over Night (themeCss.ts).
const THEMES = { Paper: "", Night: night, ...Object.fromEntries(["glass", "synthwave"].map((name) => [`theme-${name}`, night + read(`examples/theme-${name}/theme.css`).replace(/:root/g, ":root:root:root")])) };
const cssFiles = (dir) => readdirSync(path.join(repo, dir), { withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith(".css")).map((f) => `${dir}/${f.name}`);
const core = ["src/core/ui/core-ui.css", "src/core/app/core-only.css", "src/core/app/mcp-cleanup.css", "src/product/ContainerModulePicker.css", ...cssFiles("plugins/builtin")].map(read).join("\n");
// Only what the repository tracks: other folders here may hold drafts. Official plugins keep one rule per line in main.js.
const tracked = execFileSync("git", ["ls-files", "plugins"], { cwd: repo, encoding: "utf8" }).split("\n");
/** The one-line rules of a main.js. Not those inside an @-rule: a print rule would hide the page. */
function rulesIn(source) {
  let depth = 0;
  return source.split(/\r?\n/).filter((line) => {
    const change = line.split("{").length - line.split("}").length;
    if (depth || /^\s*@[a-z]/.test(line)) { depth = Math.max(0, depth + change); return false; }
    return /^\s*[.:a-z][^{}`$;=]*\{[^{}`$]*\}\s*$/.test(line);
  }).join("\n");
}
const plugins = tracked.filter((f) => /^plugins\/notible-[a-z-]+\/(main\.js|styles\.css)$/.test(f) && existsSync(path.join(repo, f)))
  .map((f) => (f.endsWith(".css") ? read(f) : rulesIn(read(f)))).join("\n");

const NAMED = {
  "nb-button": '<button class="nb-button">Label</button>',
  "nb-button primary": '<button class="nb-button nb-button-primary">Label</button>',
  "nb-button danger": '<button class="nb-button nb-button-danger">Label</button>',
  "Sync page primary": '<div class="spage"><button class="nb-button nb-button-primary">Label</button></div>',
  "segmented, pressed": '<div class="nb-segmented"><button aria-pressed="true">Label</button></div>',
  "date picker, selected day": '<button class="nb-dp-day is-selected">28</button>',
  "option, selected": '<div class="nb-option is-active" aria-selected="true">Label</div>',
  "core-button": '<button class="core-button">Label</button>',
  "core-button primary": '<button class="core-button core-button-primary">Label</button>',
  "core-button danger": '<button class="core-button core-button-danger">Label</button>',
  "settings primary": '<div class="core-shell"><div class="core-settings-shell"><button class="core-button core-button-primary">Label</button></div></div>',
  "settings danger": '<div class="core-shell"><div class="core-settings-shell"><button class="core-button core-button-danger">Label</button></div></div>',
  "delete in a row menu": '<div class="core-shell"><div class="core-create-menu core-row-context-menu" style="position:static"><div class="core-row-delete-actions"><button type="button" class="core-button-danger">Label</button></div></div></div>',
};

/** Runs in the page: adds one element per filled rule in the stylesheets, built from its selector. */
const FIND = () => {
  const found = new Map();
  const fill = /var\(--(?:core|notible)-(?:accent|accent-hover|danger)\)/, ink = /var\(--(?:core|notible)-on-accent\)/;
  const walk = (rules) => { for (const rule of rules) {
    if (rule.cssRules?.length && !rule.selectorText) { walk(rule.cssRules); continue; }
    if (!rule.selectorText || !fill.test(rule.style.background || rule.style.backgroundColor) || !ink.test(rule.style.color)) continue;
    for (const selector of rule.selectorText.split(/,(?![^(]*\))/)) {
      // One element per compound; states, negations and pseudo-elements are left out.
      const plain = selector.replace(/:not\([^)]*\)/g, "").replace(/:(hover|focus-visible|active|enabled)/g, "").trim();
      // A badge is never under the mouse.
      if (/badge/.test(plain)) continue;
      if (/::|:(is|where|has|nth|first|last|root)/.test(plain) || found.has(plain)) continue;
      const parts = plain.replace(/>/g, " ").split(/\s+/).filter((part) => !part.startsWith(".core-night"));
      let top = null, last = null;
      parts.forEach((part, i) => {
        const el = document.createElement(part.match(/^[a-z]+/)?.[0] ?? (i === parts.length - 1 ? "button" : "div"));
        el.className = [...part.replace(/\[[^\]]*\]/g, "").matchAll(/\.([\w-]+)/g)].map((m) => m[1]).join(" ");
        for (const [, name, value] of part.matchAll(/\[([\w-]+)(?:="?([^\]"]*)"?)?\]/g)) el.setAttribute(name, value ?? "");
        last ? last.append(el) : (top = el); last = el;
      });
      if (parts.length) found.set(plain, [top, last]);
    }
  } };
  for (const sheet of document.styleSheets) walk(sheet.cssRules);
  for (const [name, [top, last]] of found) { last.textContent = "Label"; last.dataset.probe = name; top.style.display ||= ""; const row = document.createElement("p"); row.append(top); document.body.append(row); }
  return [...found.keys()];
};

(async () => {
  const shots = process.env.BUTTONS_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  const failures = [];
  let total = 0;
  await Promise.all(Object.entries(THEMES).map(async ([theme, css]) => {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 3 });
    await page.setContent(`<!doctype html><html class="${css ? "core-night" : ""}"><head><style>${core}</style><style>${plugins}</style><style>${css}</style>
      <style>html,body{height:auto!important;overflow:visible!important;background:var(--notible-background)!important}*{transition:none!important;animation:none!important}
      [data-probe]{position:static!important;min-width:90px!important;min-height:30px!important;opacity:1!important;visibility:visible!important}.core-shell,.core-settings-shell{display:block!important;min-height:0!important;height:auto!important}p{margin:8px}</style></head><body></body></html>`);
    await page.evaluate((named) => { for (const [name, html] of Object.entries(named)) { const row = document.createElement("p"); row.innerHTML = html; [...row.querySelectorAll("*")].at(-1).dataset.probe = name; document.body.append(row); } }, NAMED);
    await page.evaluate(FIND);
    const picture = [];
    for (const probe of await page.locator("[data-probe]").all()) {
      const name = await probe.getAttribute("data-probe");
      if (!await probe.isVisible()) { failures.push(`${theme}: ${name} could not be drawn`); continue; }
      await probe.hover({ force: true });
      if (!await probe.evaluate((el) => el.matches(":hover"))) { failures.push(`${theme}: the mouse is not over ${name}`); continue; }
      const box = await probe.boundingBox();
      if (box.height > 60) { failures.push(`${theme}: ${name} is drawn ${Math.round(box.width)}x${Math.round(box.height)}, not as a button`); continue; }
      const image = (await probe.screenshot()).toString("base64");
      // The fill is the commonest colour; the label is the pixel that differs most from it, away from the border.
      const ratio = await page.evaluate(async (data) => {
        const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
        const canvas = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }), context = canvas.getContext("2d");
        context.drawImage(img, 0, 0);
        const m = 15, { data: px } = context.getImageData(m, m, img.width - 2 * m, img.height - 2 * m), count = new Map();
        for (let i = 0; i < px.length; i += 4) { const key = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2]; count.set(key, (count.get(key) ?? 0) + 1); }
        const light = (key) => [16, 8, 0].map((s) => ((key >> s) & 255) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const back = light([...count].sort((a, b) => b[1] - a[1])[0][0]);
        return Math.max(...[...count.keys()].map((key) => { const l = light(key); return (Math.max(l, back) + 0.05) / (Math.min(l, back) + 0.05); }));
      }, image);
      total++;
      picture.push([name, ratio, image]);
      if (process.env.BUTTONS_LIST) console.log(`${theme}: ${ratio.toFixed(2)} ${name}`);
      if (ratio < minimum(theme)) failures.push(`${theme}: ${name}: ${ratio.toFixed(2)}, needs ${minimum(theme)}`);
    }
    if (shots) {
      const sheet = await browser.newPage({ viewport: { width: 760, height: 400 } });
      await sheet.setContent(`<body style="font:12px system-ui;columns:2">${picture.map(([name, ratio, image]) => `<p style="break-inside:avoid"><img style="height:32px;vertical-align:middle" src="data:image/png;base64,${image}"> ${ratio.toFixed(2)} ${name.replace(/</g, "&lt;")}</p>`).join("")}`);
      await sheet.screenshot({ path: path.join(shots, `${theme}.png`), fullPage: true });
    }
  }));
  await browser.close();
  for (const failure of failures) console.log(`FAIL ${failure}`);
  console.log(failures.length ? `${failures.length} of ${total} failed` : `button hover: ${total} filled buttons in ${Object.keys(THEMES).length} themes, every label readable`);
  process.exit(failures.length ? 1 : 0);
})();
