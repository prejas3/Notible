// Run from the repository with both root and service dependencies installed.
import { build } from "vite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
const file = (...parts) => resolve(import.meta.dirname, ...parts);
const ui = file("../../../src/core/app");
const tokens = (name) =>
  readFileSync(resolve(ui, name), "utf8")
    .match(/--notible-[\w-]+:[^;]+;/g)
    .filter((x) => !x.includes("url("));
const committed = file("../src/panel-dist");
const check = process.argv.includes("--check");
const outDir = check ? mkdtempSync(resolve(tmpdir(), "notible-panel-")) : committed;
if (check) process.once("exit", () => rmSync(outDir, { recursive: true, force: true }));
await build({
  configFile: false,
  root: import.meta.dirname,
  publicDir: false,
  esbuild: { jsx: "automatic", legalComments: "inline" },
  build: {
    outDir,
    emptyOutDir: false,
    cssCodeSplit: false,
    rollupOptions: {
      input: file("main.jsx"),
      output: { entryFileNames: "panel.js", assetFileNames: "panel.[ext]" },
    },
  },
});
const css = resolve(outDir, "panel.css");
const vars = (name) =>
  [
    ...new Map(
      tokens(name)
        .map((t) => [t.split(":")[0], t])
        .reverse(),
    ).values(),
  ].join("");
writeFileSync(
  css,
  ":root{" +
    vars("core-only.css") +
    "}:root.core-night{" +
    vars("midnight-theme.css") +
    "}\n" +
    readFileSync(css),
);

const license = ["react", "react-dom", "scheduler", "lucide-react"].map(
  (pkg) =>
    pkg +
    "\n" +
    readFileSync(file("../../../node_modules", pkg, "LICENSE"), "utf8")
      .replaceAll("\r", "")
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n"),
);
license.push(
  "qrcode-generator\n" + readFileSync(file("../../../node_modules/react/LICENSE"), "utf8")
    .replace(/^Copyright .*$/m, "Copyright (c) 2009 Kazuhiko Arase")
    .replaceAll("\r", "").trimEnd(),
);
const notices = license.join("\n").trimEnd() + "\n";
writeFileSync(resolve(outDir, "NOTICES.txt"), notices);

// Browser clients receive panel.js without the image's notice file.
const script = resolve(outDir, "panel.js");
if (notices.includes("*/")) throw new Error("Unsafe licence comment terminator");
writeFileSync(script, "/*!\n" + notices + "*/\n" + readFileSync(script, "utf8"));

if (check) {
  for (const name of ["panel.js", "panel.css", "NOTICES.txt"]) {
    const read = dir => readFileSync(resolve(dir, name), "utf8").replaceAll("\r\n", "\n");
    if (read(outDir) !== read(committed))
      throw new Error(name + " is stale. Run node panel/build.mjs in services/notible-server.");
  }
}
