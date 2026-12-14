---
id: writing-notes
title: Writing notes
keywords: write editor format bold italic underline highlight inline code heading list checklist quote code columns divider link backlink footnote image resize alt text width paste undo markdown shortcuts
---

Notes are written in plain text with a few marks, the way Markdown works. What you type is what gets saved, so a note exported as Markdown looks the same anywhere.

Notible saves as you type, without a message. A line under the title appears only when a save takes longer than two seconds, or fails: then your text stays in the note and **Try again** saves it again.

Next to the title, the panel icon shows or hides **Properties** on a narrow window, and **⋯** (**Note actions**) holds **Move to…**, **Download as Markdown (.md)**, **Print / Save as PDF**, **Version history** and **Move to trash**.

## Blocks from the / menu

Type `/` at the start of a line or after a space to open writing commands. Inside a word, as in `abc/`, the slash stays literal, so `and/or` or a path such as `docs/notes` stays as you typed it. Keep typing to filter the list; if nothing matches, your text simply stays in the note. `↑` and `↓` choose and `Enter` applies. A command changes only the block you are in.

The commands are grouped under **Text**, **Lists**, **Blocks**, **Insert** and **Create**, and the chosen one shows what it does. The six heading levels share one **Heading** row: click a level, or pick one with `←` and `→` and press `Enter`. `/h2` goes straight to Heading 2, and the same works for the other levels.

| Block | What it is |
|---|---|
| Heading 1–6 | Section titles |
| Bullet list, Numbered list | Lists; `Enter` on an empty item ends the list |
| Task list | A checklist — click the box to tick an item |
| Quote | A quoted passage; `Enter` continues below it, `Shift+Enter` adds a line inside it |
| Code block | Code or any text kept exactly as typed |
| Columns | A two-column block |
| Divider | A horizontal line |
| Table | A small table |
| Link | Opens a dialog for the link text and URL. Select text first to use it as the label |
| Image | A picture from a file |

A code block's top bar has a **Format** button: it sorts lines, removes duplicate lines, trims spaces, changes the case, and in a `json` block pretty prints or minifies. Right-clicking the block offers the same tools.

A code block with no language named is coloured as the language it looks like, such as SQL, JSON, Python, JavaScript, TypeScript, HTML, CSS, YAML or Bash. To choose yourself, type the language's name right after the three backticks that open the block; a name you give always wins, and `text` turns the colours off.

## Typing a block

At the start of a line, type one to six `#` characters for a heading, `>` for a quote, `-` or `*` for a bullet, `1.` for a numbered list, or `- [ ]` or `[ ]` for a task. Press Space to apply it. Press Enter after `---` to insert a divider, and after three backticks with a language name, such as ` ```js `, to start a code block in that language.

Press `Enter` in a note's title to start writing underneath it.

The menu also creates a whiteboard, project, task or issue without leaving the keyboard. Plugins add more blocks, such as Mermaid diagrams ([Editor extensions](help:plugin-editor-extensions)) or live lists ([Embedded queries](help:plugin-queries)).

## Bold, italic and highlights

Select text and use the small toolbar that appears above it, press `Ctrl+B`, `Ctrl+I`, `Ctrl+U` or `Ctrl+E` (inline code), or type the marks yourself. A mark applies as soon as you type its closing characters:

| You type | You get |
|---|---|
| `**bold**` | **bold** |
| `*italic*` | *italic* |
| `__underline__` | underlined text |
| `~~strike~~` | struck-through text |
| `==highlight==` | a yellow highlight |
| `==green:highlight==` | a highlight in green, blue, pink, purple or orange |
| `` `code` `` | inline code |

Marks need a word boundary, so underscores inside names such as `file_name`, asterisks in `2*3*4`, and web addresses and file paths stay as you typed them.

## Links between notes

Type `[[` and start typing a note's title, then pick it from the list. The link shows the note's title; `Ctrl+click` opens it, and a plain click puts the cursor in it so you can change it. `Alt+←` takes you back to the note you came from. Rename a note and every link to it shows the new title. The line at the bottom of a note counts the other notes that link to it, its **backlinks**: click the count to list them. Hover over the line for when the note was created and last edited, and how many characters it has. The line shows while **Backlinks and document stats** is on in Settings → Editor.

## The Tab key

In a note, `Tab` adds a gap in text, indents in a code block (`Shift+Tab` takes it back; with several lines selected, all of them move), and jumps to the next cell in a table. To leave the note with the keyboard, press `Esc` and then `Tab`.

## Links to web pages

Select some text and paste a web address: the text becomes a link. Pasting an address with nothing selected gives a link too, and text copied from a web page keeps its links. A web address you type becomes a link when you press Space or Enter after it. You can also type `[text](https://address)`, or choose **Link** in the `/` menu to enter the text and the address in a dialog.

A link shows only its text with a small arrow. Put the cursor in it to see and change the address. `Ctrl+click` opens it in your browser; a plain click just places the cursor, so the text is easy to edit.

## Footnotes

Press `Ctrl+Alt+F` to add a numbered footnote at the cursor. Its text goes at the end of the note. Ctrl+click a footnote number to jump between the mark and its text.

## Images

Paste a screenshot or an image straight into a note, or choose **Image** in the `/` menu. It is stored with your workspace.

An image is a block of its own: text you type next to it goes on the line above or below, and in a list it stays inside its item. Several images pasted at once keep their order.

- Click an image to select it. Drag its resize handle to change its size.
- **Image options** sets its alternative text, which is read out by screen readers and kept in Markdown, and its width in pixels.
- `Backspace` next to an image selects it first; press it again to delete the image. `Ctrl+Z` brings it back.

## Pasting text

Pasted Markdown keeps its structure: headings, nested and tab-indented lists, checklists, tables, quotes, links and code blocks. Code copied from an editor or a web page stays a code block, with its indentation.

A picture copied from a web page keeps its web address and description. Notible does not load it, so the site never learns the note was opened: the note shows a small card with the description, the site and **Download into note**. Click it to save a copy of the picture into the note; from then on it shows like a pasted screenshot and works offline. Only PNG, JPEG, WebP and GIF pictures up to 20 MB, from https:// addresses, can be downloaded.

## Undo

`Ctrl+Z` undoes, `Ctrl+Y` redoes, and so do **Undo** and **Redo** in the Edit or right-click menu. Each note keeps its own undo history: in a note you have just opened, `Ctrl+Z` does nothing until you change that note.

Undo only takes back your own edits. When sync, a plugin or an AI assistant changes the note you have open, their text stays when you undo. If they rewrote the very words you would undo, undo stops there instead.

## Version history

Every saved version of a note is kept in **Version history**: click **Edited …** under the note, choose it in the **⋯** menu next to the title, or right-click the note in the sidebar. Each version says where it came from: **This device**, **Another device** (sync), **AI** (an AI assistant through the MCP server), **Restored**, or **Earlier version**. Pick one to see it, then **Restore this version** if you want it back. Restoring is a version too, so it can be undone the same way.

If another device, a plugin or an AI assistant changes the note while you are typing in it, your text is kept and theirs is not mixed into it. Their version is always saved in Version history first, and a message says **This note was also changed elsewhere. Your text was kept.** It stays until you close it, also when you move to another note. **Show the other version** opens Version history at their version, so you can copy from it or restore it.
