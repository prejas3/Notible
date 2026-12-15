// Invented Markdown for disposable sandboxes. Keep digits short so the
// line-spacing probe never mistakes a sample value for an ID.
function journal(title, next) {
  const sections = Array.from({ length: 10 }, (_, i) => [
    "## " + title + " / drift " + i,
    "The amber skiff circled a paper island. Violet lanterns traced a spiral beyond the little silver quay.",
    "At dusk the glass gulls folded their wings and the tide bells rang twice. See [[" + next + "]].",
    "- Check the velvet sails\n  - Count the coral pins\n  - Fold the spare charts",
    "```js\nconst tide = " + i + ";\nconsole.log(tide * 3);\n```",
  ].join("\n\n"));
  const rows = Array.from({ length: 48 }, (_, i) =>
    "| Cove " + i + " | violet-lantern-western-passage-" + i + " | " +
    "The little raft passed through a curtain of blue ribbons beside the painted harbour wall. |");
  return [...sections, ["| Port | Route | Observation |", "| --- | --- | --- |", ...rows].join("\n")].join("\n\n");
}

function documentBody(text) {
  return JSON.stringify({ type: "doc", content: text.split("\n").map(line =>
    line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" }) });
}

async function seedJournals(page, titles) {
  await page.waitForSelector(".core-object-row, .core-title-input, button[aria-label='Create a note, folder or project']");
  const notes = titles.map((title, i) => ({
    title, content: documentBody(journal(title, titles[(i + 1) % titles.length])),
  }));
  await page.evaluate(async notes => {
    for (const note of notes) await window.__TAURI_INTERNALS__.invoke("create_object", {
      ...note, type: "note", props: "{}", parentId: null,
    });
    window.dispatchEvent(new Event("notible:workspace-changed"));
  }, notes);
}

async function openNote(page, title) {
  await page.locator(".core-object-row").filter({ has: page.getByText(title, { exact: true }) }).first().click();
  await page.waitForFunction(title => document.querySelector(".core-title-input")?.value === title, title);
}

// Switch away first so the previous edit flushes and the next open starts
// with an empty editor and a fresh selection. Keep the ID across renames.
function scratchNote(page, anchor) {
  let id;
  return async title => {
    await openNote(page, anchor);
    id = await page.evaluate(async ({ id, title, content }) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      if (id) {
        const current = await invoke("get_object", { id });
        await invoke("update_object", { id, title, content, props: "{}", expectedUpdatedAt: current.updated_at });
      } else {
        ({ id } = await invoke("create_object", { title, content, type: "note", props: "{}", parentId: null }));
      }
      window.dispatchEvent(new Event("notible:workspace-changed"));
      return id;
    }, { id, title, content: documentBody("") });
    await openNote(page, title);
    await page.locator("[contenteditable=true]").first().click();
  };
}

module.exports = { journal, seedJournals, openNote, scratchNote };
