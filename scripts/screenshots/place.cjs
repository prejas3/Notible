// Put the NO-227 captures (scripts/screenshots/capture.cjs) where they are used:
//   node scripts/screenshots/place.cjs <shots dir> <site handover dir>
// <shots dir> holds en-1440/, pl-1440/ and pl-1102/ from capture.cjs.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const [SHOTS, SITE] = process.argv.slice(2);
if (!SHOTS || !SITE) throw new Error("usage: place.cjs <shots dir> <site handover dir>");
const ROOT = path.join(__dirname, "..", "..");
// Crops through .NET (Windows PowerShell): Playwright's ffmpeg build has no PNG decoder.
const ffmpeg = (from, to, crop) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (!crop) { fs.copyFileSync(from, to); return; }
  const [w, h] = crop;
  const script = `Add-Type -AssemblyName System.Drawing; $src = [System.Drawing.Bitmap]::FromFile($env:SHOT_FROM); $out = $src.Clone([System.Drawing.Rectangle]::new(0, 0, ${w}, ${h}), $src.PixelFormat); $src.Dispose(); $out.Save($env:SHOT_TO, [System.Drawing.Imaging.ImageFormat]::Png); $out.Dispose()`;
  // Paths go through the environment: arguments after -Command are joined into the script text.
  execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { stdio: "inherit", env: { ...process.env, SHOT_FROM: from, SHOT_TO: to } });
};
const shot = (set, name) => {
  const file = path.join(SHOTS, set, `${name}.png`);
  if (!fs.existsSync(file)) throw new Error(`missing ${file}`);
  return file;
};

// README (1440×850, light, top of the window).
for (const [target, source] of [["project-dashboard", "timeline-paper"], ["board-view", "project-paper"], ["editor-and-structure", "editor-paper"]]) {
  ffmpeg(shot("en-1440", source), path.join(ROOT, "docs", "assets", "readme", `${target}.png`), [1440, 850]);
}
// Polish user guide (1102×752, dark).
for (const [target, source] of [["02-project-overview", "list-night"], ["03-project-kanban", "project-night"], ["04-project-planning", "planning-night"], ["05-project-timeline", "timeline-night"], ["06-project-finance", "finance-night"], ["07-finance-transactions", "finance-entries-night"]]) {
  ffmpeg(shot("pl-1102", source), path.join(ROOT, "docs", "assets", "user-guide", `${target}.png`));
}
// Site (public/img/notible/notible-<name>-<light|dark>.png, 1440×900).
const SITE_SET = { board: ["pl-1440", "project"], editor: ["en-1440", "editor"], gantt: ["pl-1440", "timeline"], "move-to": ["en-1440", "move-to"], note: ["pl-1440", "note"], project: ["en-1440", "project"], "quick-add": ["en-1440", "quick-add"], timeline: ["en-1440", "timeline"], workspace: ["en-1440", "workspace"] };
for (const [name, [set, source]] of Object.entries(SITE_SET)) {
  for (const [theme, suffix] of [["paper", "light"], ["night", "dark"]]) {
    fs.mkdirSync(SITE, { recursive: true });
    fs.copyFileSync(shot(set, `${source}-${theme}`), path.join(SITE, `notible-${name}-${suffix}.png`));
  }
}
console.log("placed");
