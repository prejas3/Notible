// NO-243 UNDO-REBASE: undo history moved onto an outside write never erases it.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const { rebaseSnapshot, rebaseUndoStack } = await import(pathToFileURL(resolve(root, "src/core/app/undoRebase.ts")).href);

// The NO-231 R1 repro: typed at the end, then a sync appends a paragraph.
assert.equal(rebaseSnapshot("Start typed", "Start", "Start typed\n\nTheirs"), "Start\n\nTheirs");
// Outside write above the user's edit.
assert.equal(rebaseSnapshot("A\n\nB mine", "A\n\nB", "Top\n\nA\n\nB mine"), "Top\n\nA\n\nB");
// Outside edit replaced the user's own text: the snapshot cannot be moved.
assert.equal(rebaseSnapshot("Start typed", "Start", "Start TYPED"), null);
// Two insertions at the same point: order unknown, dropped.
assert.equal(rebaseSnapshot("ab", "aXb", "aYb"), null);
// An insertion right before a replaced region keeps both.
assert.equal(rebaseSnapshot("hello world", "hello, world", "hello WORLD"), "hello, WORLD");
// No outside change, or no own change.
assert.equal(rebaseSnapshot("same", "old", "same"), "old");
assert.equal(rebaseSnapshot("same", "same", "new"), "new");
// Repeated characters stay counted right.
assert.equal(rebaseSnapshot("aa", "a", "aaa"), "aa");

// Stack: oldest first; a step that collides ends the history there.
assert.deepEqual(
  rebaseUndoStack(["", "Start", "Start typ"], "Start typed", "Start typed\n\nTheirs"),
  ["\n\nTheirs", "Start\n\nTheirs", "Start typ\n\nTheirs"],
);
assert.deepEqual(rebaseUndoStack(["Gone", "Start", "Start typ"], "Start typed", "Old typed"), ["Old", "Old typ"]);
assert.deepEqual(rebaseUndoStack(["Start", "Start typ"], "Start typed", "Start tyXed"), ["Start tyX"]);
assert.deepEqual(rebaseUndoStack(["x", "Start"], "Start typed", "Start typed"), ["x", "Start"]);
// Every moved snapshot still holds the outside write.
for (const snapshot of rebaseUndoStack(["Base", "Base one", "Base one two"], "Base one two three", "Intro\nBase one two three\nOutro")) {
  assert.ok(snapshot.startsWith("Intro\n") && snapshot.endsWith("\nOutro"), snapshot);
}

console.log("undo-rebase-check: OK");
