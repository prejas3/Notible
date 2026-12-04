// R5 F1: every word must match; a text hit shows its surroundings.
//   node --experimental-strip-types scripts/search-results-check.mjs
import assert from "node:assert/strict";
import { exactTitlesFirst, matchesAllWords, snippetFor } from "../src/core/app/search-results.ts";
import { matchesMoveTitle, moveGroups } from "../src/core/app/move-targets.ts";

assert.ok(matchesAllWords(["Shopping", "milk, bread and eggs"], "eggs milk"), "every word, any order");
assert.ok(matchesAllWords(["Shopping", "milk"], "shop mil"), "parts of words");
assert.ok(!matchesAllWords(["Shopping", "milk"], "milk tea"), "a missing word misses");
assert.ok(matchesAllWords(["anything"], "  "), "an empty query matches");
assert.ok(matchesAllWords(["ŁÓDŹ plan"], "łódź"), "Polish case folding");
const hits = [{ title: "Demo project checklist" }, { title: "Other result" }, { title: "DEMO PROJECT" }];
assert.deepEqual(exactTitlesFirst(hits, " demo project "), [hits[2], hits[0], hits[1]]);

const long = "We moved the office on Monday. The movers arrived late, but the server rack went first and the kitchen was packed last of all, after the plants, the coffee machine and every box of old files.";
const snippet = snippetFor(long, "rack");
assert.ok(snippet.includes("server rack"), snippet);
assert.ok(snippet.startsWith("…") && snippet.endsWith("…"), `cut both ends: ${snippet}`);
assert.ok(long.includes(` ${snippet.slice(1).split(" ")[0]} `), `starts at a whole word: ${snippet}`);
assert.equal(snippetFor("Short text", "short"), "Short text", "no ellipsis when nothing is cut");
assert.equal(snippetFor("nothing here", "rack"), "", "no snippet when the word is only in the title");
assert.ok(matchesMoveTitle("ŁÓDŹ project", "lod"));
const source = { id: "note", title: "Source", type: "note" };
const groups = moveGroups([
  source,
  { id: "nested", title: "Łódź", type: "project", parent_id: "folder" },
  { id: "folder", title: "Reference", type: "folder" },
  { id: "lodz", title: "Łódź", type: "project" },
  { id: "first", title: "A first project", type: "project" },
  { id: "task", title: "A task", type: "task" },
  { id: "descendant", title: "Inside source", type: "project", parent_id: source.id },
], source, new Set(["project", "folder"]), "Untitled", "Top level", "en");
assert.deepEqual(groups.map(({ kind, items }) => [kind, items.map(({ id, path }) => [id, path])]), [
  ["project", [["first", ""], ["nested", "Reference"], ["lodz", "Top level"]]],
  ["folder", [["folder", ""]]],
]);
console.log("search-results-check: ok");
