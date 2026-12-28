# Notible release notes

## 1.3.1

Core 1.3.1 · plugin API 1.31 · MCP server 1.5.2 · official plugins: Sync 0.5.3 and Sync Simple 0.5.17. Other plugins are unchanged. Works with Notible Server 1.0.0, so you don't have to update your server.

### Update in this order

1. **Update Notible.**
2. **Then update Sync or Sync Simple straight away** in Settings → Plugins. The new Sync page and most of the fixes below are in the plugin.
3. **Do the same on every computer that syncs.** A computer still on Sync 0.5.2 or Sync Simple 0.5.16 can lose its own unsent edit to a task, issue or project that another computer deleted for good. In rare cases it can also pass on a deletion that removes an edit made elsewhere. The new version on your other computers can't fully prevent that.

Update Sync before you restore a backup, too. After a restore, Notible 1.3.1 stops an older Sync until you update it, so that old notes can't replace newer ones.

Your connection, encryption key and notes stay as they are when you update.

### A new Sync page

- **Settings → Sync** says whether everything is synced, when it last was, and which devices take part. If something is wrong, it says what happened, where your notes are and what to do.
- **Setting up takes one question at a time:** is this your first device, and where should your devices meet: your own server, Google Drive or a shared folder.
- **Add a device** shows a link for a device that connects to your own server. Paste it on the new device and that's all. If you can't move a link, use a code and the encryption key.
- **Change place…** moves this device to another place, and **Disconnect…** ends sync on it. Both send your last edits first, or say what couldn't be sent and ask. Your notes stay on the device. With Notible Sync, disconnecting removes the encryption key from it, so save the key first.
- **Disconnect… no longer deletes this device's encrypted notes** from the server, folder or Google Drive.
- Sync Simple has the same page.

### Your notes are safer when you sync

- **An edit isn't dropped when another device deleted the item without having seen it.** You get it back as a copy. This now covers tasks, issues and projects as well as notes. A spare copy can appear when Sync can't tell whether the other device had your edit.
- **Restored backups and copied Notible folders are recognised.** Sync pauses until you connect as a new device, so old notes don't replace newer ones. Deleted notes may then come back as copies.
- **Sync no longer says "synced" when another device couldn't be read.** It names the device and the reason.
- **A sync place put back from an older backup**, such as your server or shared folder, gets your notes again.
- **A wrong clock is named.** Changes dated more than a day ahead are held back, and Sync says which clocks to compare. A deleted note no longer comes back because another computer's clock was ahead.
- **Pictures:** one missing or damaged picture no longer holds up the rest, and pictures that arrived incomplete are sent again.

### Sync connections that last

- The connection and encryption key are now kept in an encrypted file on your computer. A crash right after connecting no longer loses them.
- Google Drive stays signed in through network failures.
- Long uploads on a slow line are no longer cut off while data is still moving.
- If Windows has lost, locked or run out of room for the server sign-in, Sync says which one it is and how to fix it.
- Before you remove a Sync plugin, Notible offers to save your encryption key.

### Your workspace and unsaved text

- **Text that couldn't be saved is kept.** If saving a note fails, for example because another program holds the database, Notible puts your text aside and brings it back the next time you open the note, also after a crash. If the note has changed in the meantime, your text becomes a separate note. If that second place fails as well, the last words can still be lost.
- **A restore that was interrupted no longer leaves you with an empty workspace.** At the next start, Notible brings back your workspace or finishes the restore, and tells you which.
- **A damaged workspace file is replaced by a whole copy** if a restore left one. The damaged file is kept beside it.

### Easier to read

- Labels on blue buttons stay readable when you point at them, in every theme. The same goes for today's date in the calendar and the selected day in the date picker.

## 1.3.0

Core 1.3.0 · plugin API 1.31 · MCP server 1.5.2 · official plugins: Sync 0.5.0, Sync Simple 0.5.15 and ReportIt 0.12.0. Released alongside **Notible Server 1.0.0**, which has its own version numbers. Other plugins are unchanged.

### Sync with your own server

- **Notible Server** is a small sync server you run yourself, in Docker or on Proxmox, at home or on a rented machine. Your computers send it encrypted copies of the workspace. The server never gets the key, so it can't read your notes.
- In **Settings → Sync → Use own server**, choose **Find on this network** or type the server's address. Enter a pairing code from the server's admin page, compare the certificate fingerprint, then pair. Notible remembers that certificate and stops syncing if it changes.
- **Add a device** on a paired computer shows a QR code and a pairing link. The new computer takes the workspace key from the link, and the key never passes through the server.
- Changes from another computer arrive within seconds. Offline, you keep working, and Notible sends what waited once the server answers.
- The server's admin page covers setup step by step: accounts, two-factor sign-in with recovery codes, devices, backups and restore drills, and update checks that mark security fixes.
- Already syncing through Google Drive? **Moving an existing Notible to your own server** in the server guides walks you through it. Your notes stay on your computers during the move.
- Server and app versions are independent. Notible 1.3 works with Notible Server 1.0 and later v1 servers. A feature the server doesn't offer is greyed out, and sync keeps working.

### Sync to a folder

- **Settings → Sync → Choose sync folder** syncs through a folder instead of Google Drive: a NAS share, a USB disk, or a folder kept in step by Syncthing or Nextcloud. Choose the same folder on each computer. Sync and Sync Simple both support it on Windows.
- Only encrypted snapshots and media go into the folder. With Sync Simple, anyone who can open the folder can read the workspace, because Simple keeps its key there.
- **Use Google Drive** switches back and leaves the folder as it is.

### ReportIt 0.12

- **Export** in the preview saves a PDF, a Word file or a Markdown file of what the selected profile shows. Pictures go into a .zip with an assets folder.
- Profiles can hide properties and block types, such as code in one language, images or tables. Templates can print chosen properties under each note's heading.
- The side menu is searchable with Ctrl+K. The preview has zoom, and PDF contents links can be turned off. Quick report search filters by type and can select all matching results.
- Long Mermaid chains continue on the next page and fit beside their introduction.

### Notes

- A link to a heading, such as `[Setup](#setup)`, jumps to that heading in the note.
- Long Mermaid node names show in full.

### Privacy

- Removed an unused AI connection that could send recent notes to a cloud service. Leftover responses from it are cleared when Notible starts.

### For plugin authors

- `context.data.sync.folder` (with `data.sync`) and `context.data.sync.server` (with `network` and `data.sync`) give sync plugins folder and own-server destinations. They appear only on Core 1.3, so check for them before offering them. See docs/plugin-api/REFERENCE.md, "Sync destinations".

## 1.2.0

Core 1.2.0 · plugin API 1.31 · MCP server 1.5.2 · official plugins: ReportIt 0.8.2, Sync 0.4.13 and Sync Simple 0.5.14. Other plugins are unchanged.

### Plugin data in your workspace

- **Plugins can keep their own documents and settings in the workspace.** A plugin that asks for the new **plugin data** permission stores its records in the workspace database, next to your notes. Backups include them, restoring a backup brings them back, and Notible Sync and Sync Simple carry them between your computers.
- **Plugin data never holds up your notes.** When a computer can't take a synced record, for example because a plugin is over its space limit, Sync skips that record and says how many it skipped. Your notes keep syncing.
- **Removing a plugin keeps its data** until you choose **Remove plugin data** in Settings → Plugins. That removes it on every synced computer, so Notible asks first.
- Computers still on 1.1 keep syncing notes with computers on 1.2. They pick up plugin data once they update.

### ReportIt: build documents from your notes

- **Document Builder** arranges notes into numbered chapters and prints them as one A4 document, with a cover, contents and change history. Your text stays in your notes, and ReportIt only reads them.
- **Templates** lay out every note of one kind the same way, for example the owner, schedule and steps of each job. **Profiles** print the same document for different readers, hiding sections, rows or whole notes.
- **Preview** shows real A4 pages with an outline beside them, and explains in plain sentences what a template could not fill.
- Documents are saved in the workspace, so they are part of backups and sync. **Start with an example** opens a sample document without creating any notes.
- ReportIt 0.8.2 needs Notible 1.2. Update ReportIt in Settings → Plugins after updating Notible.

### Tables in notes

- **Short columns keep whole words.** A version, date or author column next to a long comment no longer shrinks to one letter per line.
- **Dates, versions and hyphenated names stay on one line:** 2026-11-02, V1.0-rc and Holm-Lindqvist no longer break at the hyphen. A table still wraps between words, so wide tables fit the page, and very long IDs wrap instead of pushing the table off the page. Printing and PDF follow the same rules.

### Note links

- **A plain click on a note link opens the note**, also for links added from the link picker or by an AI assistant. The whole link is clickable.
- **To edit a link, hold Alt and click it.** The cursor goes inside the brackets, so typing changes the link and not the text around it.

### For AI assistants

- Notes an AI assistant writes with indented lists, or with headings indented by up to three spaces, now look the same as pasted text.
- Links an AI assistant adds or removes now update backlinks straight away.

### For plugin authors

- Plugin API 1.31 adds `context.pluginData` with the `pluginData` permission: versioned JSON records per plugin (`get`, `set`, `list`, `delete`), up to 256 KiB per value and 5 MiB per plugin, included in backups and in Sync snapshots. See docs/plugin-api/REFERENCE.md.

## 1.1.0

Core 1.1.0 · plugin API 1.30 · MCP server 1.5.1 · official plugins: Graph 0.11.9, Habits 0.9.4, Library 0.3.2, Nib 0.2.5, Notifications 0.1.9, ReportIt 0.1.20, Schemas 0.2.3, Sync 0.4.12, Sync Simple 0.5.13, Tables 0.7.4 and Teams 0.1.6.

### A new look for Settings and menus

- **Settings** has one title per screen, with its icon beside it. Each group of settings sits in its own outlined card, and every section has the same width, so controls stay close to their labels. Theme, Density and long code lines are switches with two or three options. **Ctrl+K** in Settings goes to **Find a setting**. A plugin's details now replace the plugin list instead of leaving half the screen empty.
- **Menus** (+, ⋯, right-click and the view picker) share one look: an icon and a name on every row, shortcut keys on the right, and delete actions last, after a line. The + menu shows each description in full. The view picker lists views, then the layout, then its actions, with **Delete view** last.
- **Properties** shows the fields for the current item type, including those registered by installed plugins. You can fill in those fields and choose where they appear in **Customize**. Empty fields left over from other items no longer clutter the panel or **Customize**. If one holds a value here, expand **Other fields** to see it. All saved data stays as it was.
- More controls follow your theme, including the date picker and menus in **Tables**, the **Share project** picker in Teams, and checkboxes and switches in Habits, ReportIt and Sync. Calendar events, Connections and the module picker use the same controls.
- Sidebar icons stay centred when you hover over them. **Nib** opens the Help section you clicked even when two pages have the same heading.

### Trash and menus

- **Trash** shows which items an action will affect and checks them again before it runs. Items deleted together are restored together. Notes an AI assistant asked to delete appear as held.
- Use the arrow keys to move through action menus. Press Escape or click outside to close a menu and return focus to its button.
- Polish now covers Help, plugin panels and item labels.

### Deadlines and reminders

- Views, the Workspace, Calendar and project dashboards now agree on when work is due. Open a notification to go to its item. A missed reminder says **Reminder time passed**.
- New **overdue** conditions in Automations use local calendar days. Existing rules keep using stored dates. To switch a rule, preview the before and after dates in that rule and select **Use local dates**.

### For AI assistants

- The MCP server now uses the same converters as the editor to read and write notes.

### Messages

- **Undo stays available when an error appears.** A successful retry clears the error. Other messages leave it visible until you close it with **×**.
- **Messages no longer follow you or cover buttons:** "Deleted for good", "Moved", "Restored" and the other short messages now appear at the bottom right, under menus and dialogs, instead of over the buttons next to a title. A message about what you just did on a screen disappears when you go to another screen, and every message has a **×** to close it. Messages from plugins and the update notice share the same corner and no longer overlap each other; a plugin message stays at most 15 seconds.

### Sidebar

- Auto-expand folds the previous note’s path when you move on. Groups you expand yourself stay open across restarts.

- **More room for your notes:** the sidebar is one row at the top, the note tree, and one row at the bottom. The tree shows about three times as many rows as before (15 instead of 5 at 1280×720) and is the only part that scrolls, so opening a note no longer pushes the logo, **+** and search out of view. The **All notes** heading stays at the top of the tree and takes you back to your notes.
- **One top row:** search, the bell and **+** sit next to the logo. The bell and search are quiet icons; **+** is the one filled button.
- **Plugin screens as a row of icons:** Graph, Habits, Libraries, ReportIt, Schemas and other plugin screens are icons with their name on hover, and Libraries, ReportIt and Schemas have icons of their own. The separate **Notes** entry is gone: the tree is your notes.
- **The + menu in groups:** Notible's own kinds, then the kinds plugins add, then **Import Markdown…** (moved here from the bottom of the sidebar) and **More with plugins…**.
- **One row at the bottom:** **Settings**, a button for sidebar widgets (Habits' check-offs), Nib as a small face, and **Help**. Widgets open in a panel just above that row and stay folded until you open them; if you had opened the widgets before, they stay open. Nib's answers open upward from the row, as wide as the sidebar.

- **Habits due today.** The widgets button at the bottom of the sidebar shows how many habits are due today and still unchecked.

### Settings

- **Eight sections with plain names:** Appearance, Languages, Editor, Keyboard shortcuts, Plugins, AI assistants, Backups and recovery, About and updates. A section's title says the same as its entry in the list.
- **Settings moved to where you look for them:** code blocks and **Print and PDF** are under Editor, what plugins may read (pasted images, calendars, linked folders) is under Plugins → **Access**, and updates are part of **About and updates**. **Files & links** and **Updates** are gone as separate sections; your choices in them are kept, and old links open the new place.
- **Asks before deleting:** deleting a backup and removing a plugin now ask first, and say what happens.
- **Quieter pages:** at most one filled button per page; the rest are outlined. All buttons in Settings are one size. Rarely used parts (other projects' AI permissions, linked folders, installing a language pack from GitHub) are folded until you open them, and the empty "Available" list in Languages is hidden.
- **Polish:** **Restore**, **Cancel**, **Delete** and the other words on buttons that delete or restore now read in Polish too. They still come from Notible itself, never from a language pack.
- **Find a setting:** a search field at the top of Settings finds any setting by its name or the words you would use ("zoom", "dark", "backup"), in English or Polish, including the settings of the plugins you have on. Each result says where it lives; Enter opens it and marks the setting. The sidebar search uses the same list.
- **Sync has its own section:** with Notible Sync or Sync Simple on, **Settings → Sync** shows its settings one click away, instead of three levels down in Plugins.
- **Plugin settings first:** picking a plugin in Settings → Plugins shows its settings at the top, with what it does folded under **About this plugin**.

### Workspaces, projects and folders

- Nested projects and folders now have the same **Back to parent** button as notes. Click any level in the breadcrumb to open it.

- **One ⋯ menu next to the title** of every workspace, project and folder holds **Move to…**, **Download as Markdown (.md)**, **Modules and view settings…** and **Delete**, in the same words as the sidebar's right-click menu. Delete asks first, with the number of items inside, as it does in the sidebar.
- **The tab strip shows only when there is something to switch to:** with one module turned on, there are no tabs. **Modules** left the tab strip for the ⋯ menu, which also reaches it when every module is off.
- **A calmer Workspace with two jobs:** getting into a project, and seeing work that is overdue or due soon. Projects are one line of compact entries with their open count, and projects with no open work fold into "+N with no open work". **Next up** lists overdue work and work due within the next 7 days in one list, by date and then priority. Work without a due date, the counts strip, "Unfinished in notes" and "Recently changed" are no longer on the Workspace. **Capture a task** and **Triage** stay.
- **Choose how far ahead Next up looks:** in **⋯ → Modules and view settings…** on a workspace, pick 3, 7, 14 or 30 days, or type any number from 1 to 365. The choice is saved on the workspace and synced. Overdue work is always shown.
- **Deleting with search open takes everything inside:** deleting a workspace, project or folder while the sidebar search is open now counts and moves everything inside it to the trash, as without search. Something inside that you had already deleted on its own stays deleted when you undo.
- **A project's toolbar fits on one row:** the view picker with its item count, the layout icons, a search icon, **Filter and sort**, **New task** and **⋯**, at any window size. The separate "19 items" row and the row of board arrows are gone: the count sits next to the view's name and the arrows sit on the board's edges.
- **Filter and sort with quick chips:** **Overdue**, **This week** and **No deadline** (open work without a due date, which left the Workspace), each with its count; **Show** for the kind of item (replacing the narrow "Showing" picker, so "All types" reads properly in English and Polish); **Priority**; and **Sort**, which no longer disappears in the Table layout. The full condition builder waits behind **Advanced filters…**.
- **Overdue dates in red** on cards, list rows and table cells.
- **Escape closes the view's menus**, and opening one menu closes the other, so they no longer pile up.
- **One view picker instead of tabs:** workspaces, projects and folders no longer show a strip of tabs, a saved-view picker and layout buttons one above the other. One picker at the top left names what you are looking at and lists everything you can look at: your saved views and Timeline and Calendar under **Work**; Planning, Finance, Whiteboard and plugin screens under **Project**. Its footer changes how the current view shows its items (**Show as**), and adds, renames, copies or deletes views (with **Undo**). The last view you chose is remembered per project.
- **Automations and Schemas moved to ⋯:** screens you set up once open from the ⋯ menu next to the title, beside **Modules and view settings…**. A folder's switch to the plain note editor moved there too.
- **Notes on the project page:** a project's notes and folders were only in the sidebar, and a List showing Notes stayed empty because notes in folders were never read. The view picker now has **Notes**: every note and folder in the project, at any depth, with its folder, open checkboxes (**☐ 2 open**) and when it last changed, sortable, with **New note**. Folders have it too.
- **Views read folders:** a project's board, list, table and calendar now include the tasks and issues in its folders, not only those at its top level.
- **List says why it is empty:** an empty List says what belongs in it, or that nothing matches the search and filters, with **Clear filters**. Its first column is named after what it shows rather than always "Task".
- **Older projects list only what they use:** a project, folder or workspace whose modules were never chosen (made before this version, by an AI assistant or by a script) no longer lists every module in its view picker. It shows its default views plus the modules that hold something, and the view you had open; nothing is written to it until you save under **Modules and view settings…**. Plugins can say whether a screen holds anything with the new optional `hasContent` on an object tab.
- **Empty project views stay quiet:** an empty **Planning** view is one line and **New planning item**, and only groups that hold something are shown (no empty Releases or Cycles columns). An empty **Finance** view is one line with **Set a budget**, **Add entry**, **Add time entry** and **Plan capacity** instead of four open forms; each opens only its form. **Timeline** no longer repeats its name, keeps its toolbar in one row with the view picker (dependency lines: the link button), and lists done work after open work.
- **One Calendar in a project:** a project had two calendars, one with events only (empty even when work fell due) and one with tasks only. Now the **Calendar** under Work shows dated tasks and issues, calendar events and external calendars together, with **No deadline (N)** and today marked. Double-click a day to add a task, click its number to add an event (with Planning on), drag work to move its date. Planning's separate events-only Calendar is gone from projects; workspaces keep theirs. Events, reminders and calendar connections are kept as they were, and a project that had Planning's Calendar turned on without Tasks keeps a Calendar. A saved view shown as Calendar no longer appears as a second **Calendar** in the picker, and **Show as** no longer offers Calendar in a project or workspace; the view's settings are kept, and folders can still show a view as Calendar. The calendar's toolbar is one row: the picker, **Show closed** (now the app's own checkbox, with its count beside it), the month, **Today** and **Connections**, all at the same size.
- **A container's header is its title and ⋯:** the back arrow next to it is gone; the path above the title takes you up.

### Notes

- **Typing over someone else's change is never silent:** when another device, a plugin or an AI assistant changed the note in the moment you were typing in it, your text won and theirs disappeared from the note, with at most a short message that closed by itself. Your text still wins, but their version is now always kept in Version history, and a message, **This note was also changed elsewhere. Your text was kept.**, stays until you close it. **Show the other version** opens Version history at their version. The same happens when you leave a note right after typing. Version history now also marks versions written by an AI assistant as **AI**.
- **Very large notes keep the other version too:** in a note over 2 MB (long text or a big data table), typing over a change from another device, a plugin or an AI assistant replaced their version without keeping it, though the message said it was in Version history. It is now kept there, as in any other note.
- **Undo never removes what sync, a plugin or an AI wrote:** when another device, a plugin or an AI assistant changed the note you have open, Ctrl+Z used to bring back the note as it was before, deleting their text and your own recent typing with it. Undo now goes back through your own edits only, and the other writer's text stays. Where their change rewrote the very words you would undo, undo stops there. **Undo** and **Redo** from the Edit menu or the right-click menu now use the same history as Ctrl+Z and Ctrl+Y.
- **Pasting from Word, Google Docs and web pages keeps lists and images:** bullets and numbered lists pasted from Word were plain lines starting with "·", lists inside lists from a web page or Google Docs lost their nesting, bold and italic from Google Docs were lost, and a picture from a web page became an empty, broken image. Lists now paste as lists with their levels (a list inside a numbered list becomes indented bullets, and the numbering carries on after it), Google Docs bold and italic stay, and a web picture keeps its address and description in the note instead of being lost. Notible does not download it from the web; for now Notible shows only its description in place of the picture.
- **Typing stays fast in long notes:** in a note of a few thousand lines each key took about 50 ms, so typing lagged behind. The editor now rewrites only the paragraph you are typing in, and the rest of the window waits for a pause in typing. In a 3,000-line note a key now shows within one screen frame (about 12 ms).
- **Edits no longer add blank lines or empty saves:** after Ctrl+End under a table, code block or picture at the end of a note, every edit saved one more empty line at the end. Empty lines you add at the very end are no longer saved; lines that were already there stay. An edit that undoes itself (Enter then Backspace, "/" then Escape) no longer saves the note or adds a version to its history.
- **A data table's raw data stays out of sight:** moving the cursor down into a data table inserted with "/" opened its raw data (lines of JSON) beside the grid, and screen readers and find-in-page read that data as text of the note. Only the grid shows now, and the arrow keys go past it. Clicking an empty spot on the table's top bar still opens the raw data for hand editing.
- **Word counts count what you see:** a note with one word and an empty data table said "9 words · 530 characters", because the table's hidden data was counted. The word and character counts now leave a data table's data out, along with code block fence lines, and search results and backlinks no longer show that data as their snippet. Text in ordinary code blocks still counts.
- **Web pictures no longer look broken:** a picture pasted from a web page showed as a broken image, because Notible does not load pictures from the web. It now shows as a small card with its description, the site and **Download into note**. Nothing is downloaded until you click that; the picture is then saved into the note like a pasted screenshot.
- **Move to… on a note opens in full:** the list of destinations under a note's **Move to…** button opened shifted to the left, half hidden under the sidebar. It now opens from the button, with the search field and every destination in view.
- **A quieter note page:** next to a note's title there is now only a Properties icon (on a narrow window) and one **⋯** (**Note actions**) with **Move to…**, **Download as Markdown (.md)**, **Print / Save as PDF**, **Version history** and **Move to trash**, as on workspaces, projects and folders. The row of outlined buttons is gone. The title lines up with the text at every window width.
- **Saving is silent unless it needs you:** "Saving shortly…" no longer flickers beside the title. A line under the title appears only when a save takes longer than two seconds, or fails, with **Try again**.
- **A failed save says so once, in plain words:** when a note couldn't be saved, a message in the corner also showed the technical "database is locked", and the line under the title pushed the ⋯ and Properties icons down. Now that line is the only message, and nothing next to the title moves. If you leave a note whose save fails, one plain message says your text is kept and comes back when you open the note.
- **One quiet line under the note:** "1 backlink ▾ · 26 words · Edited 07:53". Click the backlink count to list the notes that link here; their lines now read as text instead of Markdown ("Links to Look", not "Links to [[Look]]"). Created, the full times and the character count are in the line's tooltip.
- **Spelling marks are off:** ordinary words no longer get red underlines. Turn **Check spelling** on in Settings → Editor; it uses the interface language.
- **A tidier "/" menu:** commands are grouped under Text, Lists, Blocks, Insert and Create, with a hint line at the top and a fade when more is below. The six headings share one **Heading** row with level buttons (← → and Enter pick one), and only the chosen command shows its description. `/h2` now goes straight to Heading 2.

### For plugin authors

- Sidebar widgets can call `ViewMountContext.setBadge(count)` to contribute to the total on the widgets button. Pass `0` to clear your widget’s count. Unmounting the widget clears it automatically.

## 1.0.0

Core 1.0.0 · plugin API 1.30 · MCP server 1.5.0 · official plugins: ReportIt 0.1.19.

Notible 1.0 is the first stable release. The plugin API stays compatible across 1.x, and this release concentrates on the editor and on keeping your notes exactly as you wrote them.

### Writing

- **All six heading levels:** `#` to `######` at the start of a line, the / menu, the toolbar and pasted text all give headings 1 to 6, and they stay headings after saving and opening the note again. Printed headings 4 to 6 are never smaller than body text.
- **More Markdown as you type:** `* ` starts a bullet, `[ ] ` a task, `---` and Enter a divider, and ` ```js ` with Enter a code block in that language. Bold, italic and the other marks apply the moment you type the closing mark, however fast you type. `Ctrl+E` turns selected text into inline code, next to `Ctrl+B`, `Ctrl+I` and `Ctrl+U`.
- **Text stays literal where it should:** underscores in names such as `file_name`, asterisks in `2*3*4`, and web addresses and file paths are no longer turned into italics. A web address you type becomes a link when you press Space or Enter after it.
- **Links from the / menu:** **/Link** asks for the text and the address and inserts a real link; with text selected, it becomes the link's text. A slash inside a word, as in `abc/`, stays a slash, and if what you type after `/` matches no command, your typing simply goes on in the note.
- **The / menu stays put:** it opens beside the cursor and stays there while you filter or scroll, and a command changes only the block you are in, so the paragraphs around it are kept.
- **Images are blocks:** a pasted or inserted image sits on its own line, and text you type next to it goes above or below. Click an image to select it, drag its handle to resize it, or open **Image options** for its alternative text and width. Backspace next to an image selects it first and deletes it on the second press. Several pasted images keep their order, images stay inside list items, and the cursor lands right after the image you pasted.
- **Undo is per note:** `Ctrl+Z` in a note you have just opened no longer brings back text from the note you were in before. Redo puts the cursor back after the restored text.

### Your notes stay as they are

- **Opening, renaming and editing never rewrites what you did not touch.** Notes from 0.99 and earlier, notes opened from Windows Explorer, and Typewriter scenes keep their exact text, spacing and bullet style (`*` or `-`) when you open them, rename them, edit another paragraph, download them as Markdown or open them again.
- **AI edits through MCP keep the rest of the note:** a change proposed by a connected AI assistant leaves the parts it did not change byte for byte as they were, including in older notes.

### Search and views

- Search results show a note's text as you read it, without Markdown marks.
- Project tables and lists show each item's own fields by its type, and status colours in project views match the timeline.

### Settings and whiteboards

- **Settings opens at the top:** clicking a Settings section right after opening Settings could show it scrolled down, with its title out of view. Each section now opens at its top, and a new screen no longer keeps the scroll of the page before it.
- **Whiteboard menus stay on screen:** right-clicking near the bottom of the window opened the whiteboard menu partly below it, so items such as **Create tasks from cards…** could not be reached. The menu now moves up to fit.

### MCP server 1.5.0

- **One-click setup for more AI clients:** Settings → MCP server → Connection has a tab for Claude Code, Codex, Claude Desktop, Cursor, VS Code, Windsurf, LM Studio, Combwork and other clients, each with its exact configuration. Where the client has a configuration file, **Add to …** writes only the Notible entry after you confirm, keeps a backup and leaves your other servers and settings alone. Cursor and VS Code get install links.
- **New tool `append_to_note`:** an assistant can add Markdown to the end of a note. Like every edit, it is a proposal you see before it is applied, and it changes nothing that was already in the note.
- **`get_note` formats:** besides Markdown, an assistant can read a note as plain text or as the stored JSON.
- **Clearer for assistants:** every tool has a title and says whether it only reads, and the server tells the assistant its rules (propose before apply, protected items, hidden finance) when it connects. The safety rules themselves are unchanged.

### ReportIt 0.1.19

- Links in a report stay clickable in the exported PDF.
- Links in the report preview open in your browser.

### For plugin authors

- `views.register` takes three more nav icons, `"book"`, `"bar-chart"` and `"braces"`; an older Notible draws the puzzle piece for them. Libraries, ReportIt and Schemas use them.
- Plugin API 1.30 adds `ui.openExternalUrl(url)`, which opens an HTTP, HTTPS or mailto address in the user's browser through Notible.
- `npm run test:editor-behaviour` drives a sandboxed debug build through more than sixty editor scenarios, and every editor fix in this release has a case there.

## 0.99.0

Core 0.99.0 · plugin API 1.29 · MCP server 1.4.0.

- **New notes:** the project toolbar's **New note** button has been removed. Use `Ctrl+N` to create a note in the open folder or project, or beside the open note in its nearest container. With no container in context, it creates a top-level note. The sidebar **+** and **New inside…** menus also create notes.
- **Safer imports:** imports match only active items of the same type. A match by title stays inside the destination, so an item with the same title elsewhere is safe.
- **Closed statuses:** saved views, dashboards, and automations agree on what counts as closed, including **Merged**. Closed items stay out of overdue views, open-work counts, and deadline reminders.
- **Recurring work and cycles:** archived, released, merged, canceled, and complete items stay out of the next cycle. Canceling or archiving a recurring task ends the series without creating another occurrence.
- **Status boards:** notes stay off status-grouped boards. New tasks use the first visible status when possible, and changing an item's type clears fields the new type doesn't support. Table and card menus offer each item's own statuses. An incompatible Kanban drop explains why it cannot be saved.
- **Unfinished in notes:** the dashboard counts unchecked boxes from open items. **Show all** expands the list, and **Ignore** and **Restore ignored** control which sources appear.
- **MCP edits:** Notible runs edits through its backend so recurring tasks and automations respond. Edits queue while the app is closed, invalid statuses are rejected, and notes can be created inside folders and workspaces. Open views refresh after edits, and a concurrent change prompts you to try the edit again on the refreshed view. Queued changes replay after plugin startup, even if a plugin fails to load. Restoring a backup records how many queued writes were discarded.
- **Markdown and dashboards:** Markdown round trips keep checkbox state, status, due date, and priority. Notible offers to import again when a Markdown file opened from Explorer has changed. The Projects panel counts open work without due dates, project dashboards include work in subfolders, and **Recently changed** shows items in edit order. Automation rules use the same case-insensitive property comparisons in preview and when run.
- **Project and note pages:** breadcrumbs, titles, and actions share one header. Saved views use a compact picker. Boards make horizontal overflow easier to see, and completed cards and list statuses are easier to read. Checkboxes have more space before their text.
- **Search and language:** exact note titles rank first. Boards, Overview, and note metadata use the app language's date format. Polish status, Properties, and Timeline labels have been corrected.
- **Updater packages:** the release validator verifies both installer signatures against the public key built into Notible. It also checks that the update manifest carries the verified NSIS signature.

## 0.98.2

Core 0.98.2 · plugin API 1.28 · MCP server 1.4.0 · official plugins: Tables 0.7.3.

### Fixed

- **Kanban column menu:** in 0.98.1, opening the **⋯** menu of a Kanban column could leave the window unresponsive. The menu now closes when you click outside it, press Esc or choose **Collapse column**, and the app keeps responding.
- **Empty statuses on Kanban:** columns with no items are hidden again, as before 0.98.1. They appear while you drag a card, so you can drop it into an empty status, and **Show N empty statuses** in the view's **⋯** menu shows them all the time.
- **Sidebar on a short window:** the sidebar scrolls as a whole when the notes tree, plugin views and widgets need more room than the window has, so nothing is cut off.
- **Dates in Polish and British English:** a date written with slashes, such as 03/12/2026, is read day first in Polish and British English and month first in US English. Dates with dots and ISO dates work as before.
- **Calendar quick add:** a title typed into a day of the calendar is saved when you press Enter or click elsewhere; Esc cancels it.
- **Numbers in Tables:** numbers written the Polish way, such as 12,5 or 1 234,5, are read correctly in number columns.
- Smaller fixes: Esc closes a drop-down list without also closing the form around it; Esc cancels the delete question for an automation rule; the date error message follows the app language; **Move to…** tells you when the destination has been moved to the Trash meanwhile instead of moving the item there.

## 0.98.1

Core 0.98.1 · plugin API 1.28 · MCP server 1.4.0 · official plugins: Graph 0.11.8, Habits 0.9.3, Library 0.3.1, Note schemas 0.2.2, Sync 0.4.11, Sync Simple 0.5.12, Tables 0.7.2, Teams 0.1.5.

### Improved

- **Move to… with search and Undo:** **Move to…** has a search field and lists projects, folders and other places in their own groups, with the path of each one, so places with the same name are easy to tell apart. After a move, the notice offers **Undo**. If the item was changed or moved somewhere else in the meantime, Notible asks you to open it again instead of moving it.
- **Dragging in the sidebar:** drop a row onto a project or folder to move it inside, or next to an item of the same kind in the same place to change the order. A row that cannot take the drop no longer shows a drop marker, and an item can never be dropped inside itself.
- **Shorter New item forms in project views:** the **+ New** form shows the title and the main fields, with the rest under **More fields**. A new item takes the status, priority, type or due date the view is filtered on, so it appears where you made it.
- **Project views:** Kanban shows every column of the workflow, empty ones included, with **In review** before **Done**; **Show all statuses** and **Show primary statuses** switch between the full and the short set. The calendar marks today. A timeline with a few close dates opens on a readable range instead of stretching one day across the screen, and its legend also shows To do, In review and Issue.
- **Automations:** **New automation** starts as a switched-off draft with no actions, so nothing runs until you have set it up. Deleting a rule asks first.
- **The / menu:** code block tools appear only when the cursor is in a code block, the Columns block is no longer offered there, the small note table is called **Markdown table** and the Tables plugin's **Insert data table** puts a data table in the note.
- **Language switch:** plugin names, views, tabs and commands follow a language change at once, without restarting Notible.

### Fixed

- **Notes keep their structure when saved and opened again:** a line holding only ` ``` ` stays a line of text and no longer swallows the rest of the note as code; typing ` ``` ` on an empty line and pressing Enter starts a code block. A `|` or a line break inside a table cell stays in that cell. Checklists written with `*` stay checklists, and `inline code` is shown as code and kept. Lines inside a code block are no longer picked up as tasks or tags.
- Pasting several lines into a table cell places them below the table instead of squeezing them into one cell.
- Date fields accept 2026-12-03, 3.12.2026 and 12/3/2026 in every language. In a Tables number column, a number that cannot be read stays in the cell with **Enter a valid number.**, so you can correct it.
- On a short window the sidebar keeps about six rows of the notes tree; the list of plugin views gives way first and scrolls on its own.
- Tag suggestions in Properties open above or below the field so they are never cut off; Habits names its button **Remove habit**; finance entries show their title and kind apart; the **Remove** button for a plugin is marked as a destructive action.
- Checking for language packs no longer leaves a failed request behind when the optional catalogue is missing.

## 0.98.0

Core 0.98.0 · plugin API 1.28 · MCP server 1.4.0.

### New

- **Open Markdown files from Windows Explorer:** right-click a `.md` or `.markdown` file and choose **Open with → Notible**. Notible imports it as a note and opens it, in the window that is already open if Notible is running. The file itself is not changed. Opening the same file again goes back to the same note, as long as that note is not in the Trash or archived. Files up to 5 MB, saved as UTF-8. Notible adds itself to **Open with** only; it never makes itself the default app for Markdown.
- **Code blocks recognise their language:** a code block with no language named is highlighted as the language it looks like: SQL, JSON, HTML, PHP, Bash, Python, Go, Rust, C++, Java, TypeScript, JavaScript, CSS or YAML. A language you name yourself always wins, including `text`. This also works for a pasted block.
- **Report a bug and send feedback:** Help and **Settings → About** have **Report a bug** and **Send feedback** buttons and a link to the GitHub repository. Each opens a new public issue on GitHub in your browser; a bug report is filled in with your Notible version and operating system. Nothing is sent until you submit the issue on GitHub.
- **Deadlines on the Workspace overview:** the counts across the top read overdue, today, next 7 days and no due date, and **Needs attention** groups items as Overdue, Due today, Next 7 days and Later (up to 14 days). Each project card shows how many open items have a deadline and the earliest one.

### Improved

- **Pasting keeps its structure:** Markdown text you paste keeps its headings, nested and tab-indented lists, checklists, tables, quotes, links and code blocks, and code copied from an editor or a web page stays a code block with its indentation.
- **New notes in a project in one click:** an open project has a **New note** button above its tabs. The note is made inside the project and opens with its title selected, so you can type its name straight away. A note made this way and left without typing anything goes to the Trash instead of staying behind as an empty "Untitled". The add button in a project's views is named after what the view shows (**New task**, **New issue**, **New note** and so on).
- **Empty places say what to do:** an empty workspace offers **New project** and **New note**, and the quick field on the Workspace overview reads **Capture a task**.
- **Sidebar:** plugin widgets sit under their own **Sidebar widgets** heading below the notes tree, and the tree keeps its room on short windows. The Nib helper sits in the sidebar footer, with **Import Markdown**, **Help** and **Settings** always visible below it, never covered. Opening a note scrolls only the tree to show it, not the whole sidebar.
- **Buttons above a note say what they do:** **Back to parent**, **Properties**, **Move to…** and **Download** are labelled, not icons alone.
- **Polish:** one consistent set of words across Notible and the official plugins, the remaining untranslated texts are translated, and Kanban, List and Table views translate status and priority values. The review status reads **In review** / **Do sprawdzenia**.
- **Smaller fixes:** on a short window, opening a note scrolls its row into the part of the sidebar you can see; a plugin view that asks to open a new item with its title selected now gets that inside projects too; and the project Status and Due filters are fully translated, with themed checkboxes.

### Fixed

- **The MCP server does what Settings → MCP server says:** an item you **Protect from AI** can still be read by a connected AI assistant but is never changed through MCP, not even by an edit prepared earlier or an undo of the assistant's own edit. Trashed and archived items are not returned when an assistant asks for one by id, nor shown in another item's links, a cleanup preview or the list of recent changes, and the assistant cannot tell them from items that do not exist. An assistant cannot add new items to a protected or archived project. With **Include finance data** off, a project's budget settings (currency, planned and approved budget, opening cash, alert threshold) are hidden too, and a cleanup preview says nothing about a finance item. Budget settings are never changed through MCP. MCP server 1.4.0.
- Lines in a note no longer have uneven spacing between them.
- Typing `/` after spaces or a tab inserts the chosen block where you typed it, and the cursor no longer jumps inside a quote that spans several lines.
- A checklist written straight after a bullet list stays a checklist when the note is opened again, instead of turning into a bullet that reads "[ ]". Notes already saved that way show correctly.
- The **+** menu at the top of the sidebar is no longer cut off by the sidebar and no longer adds a sideways scrollbar.
- The placeholder text in an empty project or folder description is translated.

### For plugin authors

- `openObject(id, { focusTitle: true })` in a view's mount context opens an item with its title selected, as Core does for a new note.
- The `workspace.corner` helper now sits in the sidebar footer. See the plugin API reference for its new size and when it is hidden.

## 0.97.0

Core 0.97.0 · plugin API 1.28 · official plugins: Graph 0.11.7, Habits 0.9.2, Notifications 0.1.8, ReportIt 0.1.17, Sync 0.4.9, Sync Simple 0.5.10, Tables 0.7.1, Teams 0.1.3, Nib 0.2.2, Library 0.3.0, Note schemas 0.2.0.

### New

- **The MCP server is in the app again:** Settings → MCP server works in the installed app, because the server ships inside Notible. The download is larger: roughly 40 MB instead of 9 MB.
- **Code block look:** Settings → Appearance → **Code blocks** sets the code font size, line height, long lines (wrap, or scroll sideways) and tab width, apart from the text settings. It applies at once, is stored on this computer, and **Reset** brings back the usual look. Code comparison blocks follow the size, line height and tab width. Print keeps its own code look. (Hive #32)
- **Diagram colours:** Mermaid diagrams no longer sit on a white box in Midnight. The new default theme, **Notible**, draws them in the app's own colours and follows Daylight, Midnight and theme packs; groups (subgraphs) are no longer always blue. Settings → Plugins → Editor extensions → **Diagram appearance** adds colour pickers for the background, node fill, border and text, lines and arrows, and group fill and border (each on Auto until you pick one), and a live preview that redraws as you change them. Mermaid's own themes (Default, Neutral, Forest, Base) show on a soft panel in Midnight, with readable labels. A diagram's own front matter still wins. (Hive #41)

### Improved

- **Polish in Settings → Plugins:** when Notible is in Polish, the built-in plugins' names, their detail panes (the settings titles, the "For example" texts, the "Turn on first" line and the counts of places in the interface) and the names and descriptions of the **/** menu's commands are translated. The whiteboard's canvas gets its own Polish name everywhere. (Hive #51, #54, #58)

## 0.96.0

Core 0.96.0 · plugin API 1.28.

### New

- **Plugins can import images from the web:** plugin API 1.28 adds `context.data.media.importImageFromUrl(url)` and a `networkHosts` list in `plugin.json`. Core downloads the image itself and keeps it in Notible's media folder, so it works offline and syncs. It checks everything in Rust: https only, only the hosts the plugin declared (also after a redirect), no addresses inside your network, 15 seconds, 20 MB, and real PNG, JPEG, WebP or GIF content. The install dialog and the plugin's details now say which hosts a plugin talks to ("Talks to"). (Hive #45)
- **Format button on code blocks:** every code block now has a **Format** button next to **Copy**. It opens the code block tools (sort lines, remove duplicates, trim spaces, case, and JSON pretty print or minify in a `json` block) without a right-click, and works from the keyboard. (Hive #43)

## 0.95.1

Core 0.95.1 · plugin API 1.27.

### New

- **Code block tools:** right-click a code block, or type `/` inside one, to sort lines, remove duplicate lines, trim trailing spaces, join lines, turn tabs into spaces (and leading spaces into tabs), or change the case. A `json` block can also be pretty printed or minified. Each tool is one **Ctrl+Z** step. JSON that is invalid, has a key twice, holds an integer above 2^53−1, or holds a number that cannot be kept exactly is left as it is, with a notice. (Hive #35)
- **Library:** the official Library plugin keeps books, films, series and games with ratings, statuses, tags and covers, shows them as a grid or a list, and filters and sorts the collection. Plugin API 1.27 adds a safe image picker, `context.data.media.pickImage()`, behind the `media.write` permission: the user picks the file in a native dialog, and Core checks the format and the 20 MB limit. (Hive #30)
- **Note schemas:** the Note schemas plugin fills in new items of one kind with a title pattern (with a counter), properties and tags. A new schema's entry in the **+** menu now shows straight away, with no restart: Core refreshes the menu when a plugin adds a command after it loads. (Hive #31, #37)
- **Code comparison:** type `/` and pick **Code comparison** to add a `compare` block. Put the old code above a line of `=====` and the new code below it, and the two are shown side by side with line numbers and marks for added, removed and changed lines. On a narrow note the two panes stack. A block without the `=====` line says so. The block stays plain Markdown, so print and export keep its source. (Hive #33)
- **Diagram appearance:** Settings → Plugins → Editor extensions → **Diagram appearance** sets the Mermaid theme (Auto follows Notible's light or dark look, or Default, Neutral, Forest, Base), a hand-drawn look, and the ELK layout for larger diagrams. It is stored on this computer and applies in the editor, in print and in export. A diagram's own front matter still wins. (Hive #34)

### Improved

- **Settings → MCP server** (was **AI cleanup**): shows how to connect an AI assistant (a ready-to-copy setup for Claude Code, Codex or any other MCP client, the server's location, and whether Notible is open for it), and lists what a connected AI may and may not do. **Allow edits** remains on by default and **Include finance data** remains off. Access switches and cleanup scopes are edited in the panel; Rust requires a native Windows confirmation before any change widens access, including calls initiated by plugins. Turning access off needs no confirmation. The settings are stored on this computer only; client environment variables can only narrow access, and Notible's own AI remains propose-only. The note action is **Protect from AI**. MCP server 1.3.0. (Hive #29, #38)
- **Polish everywhere:** the official plugins now speak Polish when Notible does: Tables, Sync, Sync Simple, Graph, Habits, Notifications, ReportIt (including the report it makes), Teams and Nib. Also translated: the remaining Core and built-in labels, such as the kind label above a note ("Notatka"), Typewriter, Whiteboard and Automations texts, and the code block's "edit" hint. Plugin versions: Tables 0.7.1, Sync 0.4.8, Sync Simple 0.5.9, Graph 0.11.7, Habits 0.9.2, Notifications 0.1.8, ReportIt 0.1.17, Teams 0.1.3, Nib 0.2.3. (Hive #28)

### Fixed

- The Properties panel no longer undoes changes made while it was open. It saved its whole copy of an item's properties, so a value set meanwhile by a plugin, an automation or a sync from another computer was lost on your next edit. It now saves only the fields you changed and shows the current values when something else changes them. (Hive #36)

## 0.95.0

Core 0.95.0 · plugin API 1.26 · Notible Sync 0.4.7 · Sync Simple 0.5.8 · Notible Tables 0.7.0 · Notible Teams 0.1.2. Update the sync plugins on every computer.

### New

- **Resolve conflict view:** a sync conflict notice now opens one shared **Resolve conflict** screen. Go through the differences one by one and keep the current text, the saved version, or both, then save. A copy you have fully reviewed goes to the Trash, with **Undo**. If the note changed meanwhile, you are asked to review again; anything other than the text keeps its conflict copy. Plugins can open this screen with `context.ui.openSyncConflicts` (plugin API 1.26). (Hive #7)
- **Tables inside a note:** type `/New data table` in a note and an editable table appears right there, saved with the note itself (Notible Tables 0.7.0, plugin API 1.24). The **+** menu's data table still works as its own item. Sync and Sync Simple merge edits to different cells of such a table from two computers without a conflict copy. (Hive #2)
- **AI cleanup:** an AI assistant connected through MCP can ask to move up to 20 notes to the Trash. Nothing moves until you approve each note in **Settings → AI cleanup** and confirm. A backup is made first, every cleanup is logged, and you can undo it for 24 hours, even after a restart, and also when another computer emptied its trash in the meantime. Cleanup is off until you allow it for the workspace or a project, and notes you mark **Protect from AI cleanup** (or the one that opens on start) are never included. (Hive #13, #22)
- **Sidebar tree setting:** in **Settings → Appearance → Sidebar tree**, keep automatic expansion to the open note, or choose **Manual (only what I expand)** so only the branches you open yourself stay open. (Hive #3)
- **Sync merge notices:** after a sync that kept another device's version over yours, brought back a note you deleted, or saved a conflict copy, a short notice says so in plain words (English or Polish), for example "Sync kept your edit to 'Shopping list': it had been deleted on Laptop." One notice per sync, never one per note: click **Open** to go to the note, or **Details** when several notes were involved. Turn it off with **Show sync merge notices** in the plugin's settings. Plugins can add one button to a notice (plugin API 1.25). (Hive #11)
- **For plugin authors:** plugins get `context.store`, a larger key-value store in its own file. It is never included in backups, is emptied when a backup is restored, and is removed with the plugin (plugin API 1.25). (Hive #5)

### Improved

- **Sync merges edits instead of picking one:** a note edited on two computers between syncs keeps both edits when they touch different lines, and the same goes for titles and properties. A conflict copy is made only when the same line, title or property changed on both, or when the order of the versions can't be worked out. Computers still on an older plugin keep the old behaviour. (Hive #5, #10)
- **Whiteboards, story boards and view tabs merge item by item:** moving a card on one computer and editing another card (or the same card's text) on the other keeps both, with no conflict copy. This covers whiteboards, the Typewriter story board (card positions, frames, timeline) and a folder's or project's view tabs. Both computers dragging the same card, or changing the same view, keeps the newer one without a copy; only different text typed into the same card, frame title or marker keeps the other text in a conflict copy. (Hive #6)
- **Tags and dependencies:** tags and task dependencies added on two computers between syncs are all kept, instead of one list replacing the other. A removal wins unless the other computer changed that entry. (Hive #24)
- **Merge notices are more complete:** the computer whose edit lost is told too, even when it only picks up the other computer's merge. A notice is no longer lost when the upload at the end of a sync fails. Conflict copies are always named and counted, even several copies of one note with the same name, and a long notice continues in the next one instead of being cut off. An archive clash is no longer called a move, and the setting is in Polish too. (Hive #16, #20)
- **For testers (no change for users):** the sync plugins reach Google Drive through one small transport, so two test copies of Notible can sync through a shared local folder in automated tests. That folder works only in debug test builds and refuses links that point outside it; file size, file count and total size are limited, and test scripts clean up only the copies they started. (Hive #9, #17)

### Fixed

- **Sync no longer drops an edit in these cases; both versions are kept, one as a conflict copy:** typing in a note while a sync was applying; the first sync of a note on a computer that had no record of it yet; an edit to a note in the Trash; deleting a table column on one computer while a cell in it was edited on another; a damaged table; and the plugin's own storage being emptied or failing to load. A note moved during a merge, and a conflict copy, now land in the right folder. Long titles with emoji no longer break a conflict copy. (Hive #14)
- **Sync no longer loses an edit when another computer changed the note back to its old text** in the meantime (most likely after a database restore or re-pairing). After a database restore you may see a conflict copy holding the restored, older text of a note that changed since the backup. (Hive #12)
- **A note you move, trash, restore or archive while a sync is running stays where you put it:** the sync picks it up on its next run instead of putting it back, even when the other computer only deleted the note or only changed its folder. A folder change also holds when another computer's clock is ahead. (Hive #18, #19)
- **Workspace view:** conflict copies made by Sync or Teams no longer show in the Workspace lists (projects, due dates); they stay in the sidebar next to the original. **Notible Teams 0.1.2:** a shared project edited on two computers no longer creates a "Notible (conflict copy, …)" project inside itself. (Hive #1)

### Security

- **Plugin trust dialog:** the warning before installing a plugin that contains code is skipped only for a package Notible itself downloaded from an official release and installed. Before, any plugin could claim an official source and get another package trusted without asking. Official market installs still install without the dialog; community plugins always show it. (Hive #8, #21, #23)
- **Notice buttons:** only a real click or key press runs a notice's button, never another plugin's script. (Hive #16)
- **Release safety (no change for users):** the release build stops if the app was accidentally compiled with debug checks on, which would expose test-only features, and automated test copies refuse to start a non-test build, so they can never open your real notes. (Hive #15)

## 0.94.2

- **Boards fill their width again:** columns share the board (at least 260 px each) instead of a fixed narrow width that left half the screen empty; only a board with more columns than fit scrolls sideways.
- **Settings → Appearance:** the Notification sound dropdown lines up with the other settings, with Preview beside it.

## 0.94.1

- **Boards of existing projects show your tasks again.** A project that uses all 11 statuses showed every status as a column, empty ones too, so the columns holding the work (Done, Closed…) sat off screen and the board looked empty. Now it shows only the columns in use, as before 0.93.3; new projects keep their four columns.
- **Whiteboard:** after Esc in a card, the card can be dragged by its body straight away.

## 0.94.0

**Every screen.**

- **Narrow windows:** below 700 px wide the page comes first and the sidebar waits behind a menu button at the top left. It slides over the page, and closes when you open something, tap outside or press Esc.
- **Interface size:** `Ctrl+=` and `Ctrl+-` make everything bigger or smaller, `Ctrl+0` puts it back; also in Settings → Appearance → **Interface size**. Kept per computer.
- **Search:** `Ctrl+K` opens it (`Alt+Space` still works). Every word you type must match, in any order and as part of a word. Your notes and tasks come first, each with the folder or project it is in and the words around the match; "Nothing matches" appears only when nothing in Notes, Settings or Help does. The filters wait behind a **Filters** button.
- **Notes:** the footer with words, characters and backlinks sits right under the text instead of at the bottom of the window, and wraps on a narrow one. Long titles in the sidebar show in full on hover; menus keep their labels on one line.
- **Dark mode:** text and controls were measured against WCAG contrast in Midnight; all pass.
- **Plugins are easier to find:** the + menu ends with **More with plugins…**. A plugin you installed from the market says **Where to find it** (its + menu entries, project tabs, sidebar views), and the Install button only shows a download icon when there is something to download. Before you install one, it lists what it will be allowed to do.
- **Notification sound:** pick None, Soft chime, Bell or Pop in Settings → Appearance (None to start). While Notible is in front, a reminder or a plugin notification shows as a notice inside it with that sound, instead of a Windows notification on top of it.
- **For plugin authors:** plugin API 1.23 — a command can set `whileTyping: true` so its Ctrl/Alt shortcut also works while typing in a note.

## 0.93.3

**Projects that plan.**

- **A simpler board for new projects:** four statuses — To do, In progress, Blocked, Done — shown as columns even while empty, each one width. **⋯ → Show all 11 statuses** brings back the full set for a project; projects made before keep all 11. A task's Properties offer the same statuses.
- **Adding tasks:** a column's **+** adds the task straight into that column. The form puts the cursor in Title, has optional Status and Priority, **Create and add another**, and Esc to close.
- **Cards:** right-click to Open, Rename, change Status, Priority or Due date, or Move to trash. Done cards look done; "None" priority no longer shows.
- **Toolbar and views:** "Showing" names the type picker, **Duplicate view** says what it copies, **+ New view** asks for a name straight away, a view's × shows on hover, and a deleted view comes back with **Undo**.
- **Table:** Due sorts by date and can be changed in the table; the Type column hides when everything is one type; the table fills its width.
- **Calendar:** months follow the app's language; today is marked; double-click a day to add a task there; drag a task to another day. In Planning's calendar, the event form opens next to the day you double-clicked, and events can be dragged to another day.
- **Dates** read the same way you type them, and the date picker jumps to a date as you type it. Assignee says what goes in it. Under **Manual** sort, new tasks go to the bottom.
- **Whiteboard:** a new card is ready to type in and lands where nothing else is; drag a card by its body; **⋯** in the toolbar opens the menu; Report says what it does.
- **Planning and Finance:** a project's **Modules** lists Timeline, Finance and Automations even while their plugins are off, with **Turn on**. Finance is its own plugin now (its tab no longer needs Planning). The timeline has its dates on top, a colour key, and blocked work in its own colour. Each built-in plugin's details say **Where to find it**.
- **One scroll area:** a project's board, calendar and whiteboard scroll with the page instead of inside a short box.

## 0.93.2

- **Help is easier to read** after a full review of every page, in both themes and at three window sizes.
- **Code examples** look like code blocks in a note: one quiet box with **Copy** on the right, and Copy now works in Help. Inline code has a light outline.
- **The current page** in Help's contents is outlined instead of filled with a coloured strip. On a small window the contents drop down over the page, scroll on their own and close with Esc or a click outside.
- **Keyboard shortcuts** in Help show as keys, the same as in Settings → Hotkeys.
- **Pictures and recordings** in Help are up to date, and recordings follow the dark theme too.
- **Help says what the app does:** only plugin shortcuts can be changed; the / menu table lists Table, Link and Image; Import CSV and Export CSV are under **⋯**; Backlinks depend on a setting in Settings → Editor; Planning's Finance tab needs the Finance plugin; JSON export is always available; plainer words for folders, projects and workspaces.
- The / entry for live lists is now **Live list of matching items**.

## 0.93.1

- **Calmer, tidier screens** after a full visual check of every screen at small and full size, in both themes.
- **Plugins:** compact rows; an Update button appears only when there is an update; Reload and Remove are on right-click. On smaller windows you see the list or one plugin's details, with **← All plugins** to go back. Installed market plugins show their real name, description and permissions, every built-in plugin says plainly what it is for and where to find it, instructions start folded, and "Official" no longer flickers to "Community" while the market loads.
- **The + menu** shows one line per item. **Settings** navigation is one line per item, Appearance no longer has a Language row (language lives in Languages), and Recovery, Updates and About lost their repeated labels.
- **Help** on a small window puts the contents behind a **Contents** button so the article gets the room.
- **Notes:** on a small window Properties folds behind a button in the toolbar; on a wide screen the text sits in a comfortable, centred column. Slash-menu commands are one line each.
- **Projects:** the New project dialog fits a small window; tabs no longer show a bare scrollbar and **Modules** is never cut off; Import and Export sit in a **⋯** menu (views and Finance); the table keeps its Title column in place while scrolling sideways; Finance shows a short note instead of seven zeros; Typewriter's empty board and story reference are compact.
- **Right-click on an item:** creating things is folded under **New inside…**, after the item's own actions.
- **Corner helper:** the end of a note scrolls out from under it, so Backlinks are never hidden behind Nib.
- **Plugins in your language:** plugins that ship their own translations (Nib in Polish) now use them.
- **Nib** stands alone in the corner, with no caption. Helpers that are not Notible's own still get one, and plugin ids starting with "notible." are kept for Notible's own plugins. Themes can no longer write text onto the screen.
- Plugin shortcuts in Settings → Hotkeys look like keys (Ctrl + Shift + H).

## 0.93.0

- **New items go where you are.** With a folder, project or note open, **+** creates inside it (the menu says where); one click on "Top level instead" puts it at the top. Tasks made from whiteboard cards go next to the whiteboard.
- **Name first.** Creating a project or workspace asks for its name straight away; what it starts with comes second and can be changed later under **Modules**, which is now a button rather than something that looks like a tab. A new folder needs no dialog at all: just type its name.
- **The header shows where you are**, for example All notes › Home › Garden plan, and each step can be clicked. The open item's folders open in the sidebar so you can always see it.
- **Undo after deleting.** The message after a delete has an **Undo** button that brings everything back and reopens it. The trash in Settings → Recovery has **Restore**, **Delete forever** and **Empty trash** buttons.
- **Right-click a row** for Rename (also **F2** or a double-click), Move to…, Duplicate and New inside; exports and printing sit under one "Export and print" entry.
- **Drag a note onto another row** to put it inside; drop it near the top edge of a row to place it above instead. Move to… also offers notes, never the item itself or anything inside it, and says so when there is nowhere to move to. Open folders stay open after a restart.
- **Messages float** at the top right instead of pushing the page down, including error messages, which now have a close button.
- **Settings and Help keep your notes in the sidebar**, a new screen starts at its top, and **+** or **Notes** closes the search.
- **Version history** says which note it belongs to, opens over that note, and shows the text formatted.
- **Whiteboard:** "Create tasks from cards…" lets you tick which cards become tasks first. An empty workspace overview has **New project** and **New note** buttons.
- For plugin authors (API 1.22): `ui.renderMarkdown` now drops images, and a corner helper that is not built in or signed is captioned "unverified".

## 0.92.2

- **Plainer words everywhere.** Settings no longer talk like a developer: Appearance is "How Notible looks", Recovery explains restoring in one sentence, and About keeps the plugin API and build details under **Technical details**. The sidebar heading is **All notes**, and every item in the **+** menu says in one line what it is for, so Workspace, Folder and Project are easy to tell apart.
- **Restore is a button.** Backups and items in the trash have a visible **Restore** button instead of a right-click menu.
- **Follow system theme.** Theme can now follow Windows' light or dark mode. **Compact** density now really fits more on screen (sidebar, editor and Settings).
- **"Saved".** After you stop typing, the status briefly says Saved, in a calm colour instead of orange.
- **Market:** official plugins have their own section, the community warning only appears over community plugins, each plugin shows a one-line description, Refresh is a small icon, and the install dialog is centred with a clear Cancel.
- **Hotkeys** show plugin names, not internal ids, hide internal commands and show "—" for a free key.
- Settings no longer jump by a few pixels between sections, and short pages have no scrollbar. Help's contents no longer repeat a chapter name as its only page, and the selected page is easier to see. "1 word", "1 item" and "1 backlink" are spelled right. "Set as favourite" is now **Open on start**. The slash menu no longer shows plugin names.
- **Quotes:** Enter in a quote starts a new paragraph below it, Shift+Enter adds a line inside it. `- ` makes a bullet again right after you leave a list.
- **Fixes from testing:** a table's title no longer reverts while Tables saves rows, code typed right after inserting a code block stays in order, picking several `[[` links in a row no longer corrupts the text, and the format bar and code language menu stay on screen near the bottom of the window.
- **Kanban fits the window:** the board takes the height below it, columns scroll inside, and the board's own sideways scrollbar is back. In Settings → Plugins, a plugin's details stay in view on short windows.
- For plugin authors (API 1.22): `context.help` (what this build's Help and plugins cover, and which plugins are on), `ui.openHelp`, `ui.openPluginSettings`, `ui.renderMarkdown` and a `workspace.corner` slot for a helper character. You choose which plugin sits in the corner in **Settings → Plugins → Corner helper**.

## 0.92.1

- **Highlighting can no longer damage your text.** Colouring a word in a list could push the item out of its list, put the colour marks into other lines, or stop one letter short. A selection across several lines is now marked line by line.
- **Links between notes behave.** Picking a note from the `[[` list no longer leaves a stray `]]` that the rest of your sentence ended up inside. A link shows the note's title without brackets as soon as you type it, and **after you rename a note, every link to it shows the new title and keeps working**. Ctrl+click opens a link, a plain click lets you edit it, and **Alt+←** takes you back to the note you came from. The list of notes linking here shows their current names.
- **Tab in a bullet list nests the item**, Shift+Tab takes it back out, and the nesting is kept.
- **Code blocks:** what you type after `/Code block` goes inside the block, indentation is kept, and the language label is a menu, so it can be changed.
- **New in the / menu: Table, Link and Image** (a picture from a file). In a table, Tab in the last cell adds a row.
- **Spell checking follows Notible's language**, not the language of Windows, from the next start after you choose it. Titles, the search box and code are no longer spell-checked.
- **The format toolbar** sits below the selection so it no longer hides the line above, has Heading and Link buttons, and its highlight button no longer looks pressed.
- **Updates are noticed sooner:** Notible checks every hour (was every 6 hours) and when you come back to it after 15 minutes away (was an hour).
- Double-click selects a word in a list item, the word count ignores Markdown marks, headings in a note are smaller than its title, and the text lines up with the title.

## 0.92.0

- **The / menu works on every line.** In a new note it only opened on the first line until you closed and reopened the note.
- **Headings, quotes and checklists appear as you type.** Typing `#`, `##`, `###`, `>` or `- [ ]` at the start of a line, then a space, turns the line into that block at once, instead of only after reopening the note.
- **Enter in the title takes you to the note.** Any text after the cursor moves down with you as the first line.
- **Checklists work properly.** Every new item gets its own box, an unticked box looks empty, and clicking a box ticks it.
- **Ctrl+N works while you're typing in a note.**
- **The / menu is easier to use.** It also searches descriptions (`/check` finds Task list), a space no longer closes it while you type a name like "Heading 1", it opens below the cursor when there is room, and the first item stays selected even if the mouse happens to be over the menu.
- The Copy button on code blocks says "Copy" (it showed a piece of code), the title shows one focus ring instead of two, and the window is called "Notible" instead of "Notible Test Host".

## 0.91.3

- **Kanban scrolls sideways the way you expect.** Columns are back to their full height and the page scrolls down as usual. A scrollbar under the board stays at the bottom of the window, and you can move the board sideways with a mouse's horizontal wheel, Shift+wheel, or by dragging the empty space between columns.
- **The page after signing in with Google is always in English.**
- **Note tags show in Properties.** Tags on notes, including ones added by an AI agent through Notible's MCP server, can now be seen and edited in the Properties panel, like tags on tasks and issues.

## 0.91.2

- **Signing in with Google ends on a proper page.** After you sign in (Sync, calendars), the browser tab shows Notible's mark and "You're signed in" in your browser's language and colour scheme, instead of a line of plain text, and the Notible window comes back to the front.
- **Kanban on small screens.** The board now fits the window and each column scrolls on its own, so the sideways scrollbar is always in view instead of under the longest column. A mouse's horizontal wheel and Shift+wheel scroll the board sideways.
- **Sort by creation date.** Views (except Table, which sorts by its column headers) can sort by Created and Updated as well as Title, Due date and Priority. The control is labelled "Sort" and is saved with each view.
- **Changes made outside the app show up.** When Notible comes back to the front and something else (for example an AI agent through Notible's MCP server) changed notes meanwhile, lists and the sidebar refresh.
- For plugin authors (API 1.21): the `google.identity` sign-in provider returns a Google-signed ID token (e-mail and name) and no refresh token. Notible Teams uses it to know who you are.

## 0.91.1

- For plugin authors: `editor.renderCodeBlockSvg` now returns strict XML. A Mermaid diagram with a line break in a label came back with an unclosed `<br>`, and shown as an image it appeared broken (ReportIt 0.1.15 also works around it on 0.91.0).

## 0.91.0

- **Searching no longer closes the note you are writing.** Typing in the search box closed the open note whenever it did not match the search, and words typed just before could be lost. The note now stays open; the search only filters the list.
- **Search is faster in big workspaces.** Matching now happens in the app's database layer instead of loading every note's full text on each keystroke. It still finds fragments inside words, such as part of a long ID.
- **Properties are saved to the right note.** Changing a property and opening another note within half a second could write that change onto the other note. It now always goes to the note you edited, and closing the panel saves it instead of dropping it.
- **A whiteboard keeps its last change** when you switch to another board or close it right after editing.
- **Text is kept when a save fails as you leave a note.** It comes back the next time you open that note and is saved again.
- **Quit from the tray and installing an update save your note first.**
- **"Saving…" means saving.** Loading the note list no longer shows it, and no longer greys out unrelated buttons for a moment.
- **More of the app speaks Polish:** the Typewriter Board and Codex, the whiteboard, planning, views, table and code menus in the editor, document stats and several Settings panels were still in English.
- A plugin that never finishes starting no longer holds back the plugins after it; after 30 seconds it is reported as failed.
- For plugin authors (API 1.20): `context.editor.renderCodeBlockSvg` returns a code block's drawing as SVG, so a plugin can print Mermaid diagrams. ReportIt 0.1.14 uses it.

## 0.90.6

- **Typewriter Board: renaming a node saves when you click on the board.** Typing a new node's name and then clicking another card or the empty board used to keep showing "New node" (only a click outside the Board refreshed it).
- **Typewriter Board: drop a card onto a frame to add it.** A card dropped inside a frame it doesn't belong to joins that frame, and the frame grows with it. Or right-click a card → **Add to frame** and pick one of the existing frames (the selected cards move with it). Right-click → Remove from frame takes it out again.
- **Project views: "All types" is back in the Type menu.** A view filtered to Tasks can show everything in the project again, including tables and other plugin objects.

## 0.90.5

- **No more lost words when switching notes.** Text typed less than a second before opening another note was never saved. It is now written the moment you leave the note.
- **Pictures behave like in Word.** A picture on its own line now has a place for the cursor right after it: click beside it and press Enter for a new line. Before, a click next to or on a picture put the cursor into the diagram's code below it, or at the very top of the note.
- There is room under the last block of a note to click into, and the label bar of a code block no longer catches the cursor.
- **Columns blocks keep their content.** Editing anything in a note that had a Columns (or Calendar) block wrote that block back empty.
- **Select all, then paste or type, replaces the whole note.** When a note started with a code block or a quote, or ended with a diagram, the new text used to land inside that block and parts of the old note stayed.
- **Pasting a screenshot in a code block, a table or a Columns block** puts it on the line right under the block instead of inside it (it broke the code, or cut the table in two). Pasting a web address, a link or several lines into a table cell or a Columns line keeps the table in one piece.
- Clicking under a note that ends with a table, a divider, a Columns block or a picture starts a new line there (a table or divider sent the cursor to the top of the note); under a heading or list it goes to the end of it.

## 0.90.4

- **Writing below a diagram at the end of a note.** When a diagram (or any code block) was the last thing in a note, clicking under it or pressing Ctrl+End put the cursor into its hidden code, so typing quietly broke the diagram. Now the cursor goes to a new line under it; the Down arrow on the block's last line leaves it too.
- Pasting a picture into a list item replaces selected text, like every other paste.
- **Web links.** Select text and paste an address to turn it into a link; pasting a bare address or text from a web page keeps links too, and `[text](https://address)` can be typed by hand. A link shows as its text with a small arrow; put the cursor in it to change the address, Ctrl+click to open it. Only web and e-mail addresses become links.
- **Tab works like in a text editor.** In a note, Tab no longer jumps to the next button or field: it adds a tab gap in text, indents in a code block (Shift+Tab outdents; with several lines selected, all of them), moves to the next cell in a table (Shift+Tab goes back), and picks the item in the / and [[ menus. To leave the note with the keyboard, press Esc and then Tab. Everywhere else in the app Tab moves between fields as before.
- Pasting part of a sentence from a web page now lands where the cursor is, instead of on new lines of its own, and a space typed right before a paste is kept.

## 0.90.3

- **Paste replaces the selection.** Selecting text and pasting now replaces it, like in any other editor — before, multi-line text, tables, code and web content were inserted in front of the selection.
- **Mermaid diagrams follow the dark theme** instead of always drawing on a white background.
- **No more blinking diagrams.** An open note with a diagram no longer flashes every time something is saved in the background (sync, automations, reminders).
- A diagram's code now folds away when you click outside the editor, not only when you move the cursor elsewhere in the note.
- **Diagram buttons.** Hover a diagram: **Expand** opens it full screen (scroll to zoom, drag to move, Esc to close), **Copy image** copies it as a picture for mail or documents, **SVG** / **PNG** save it to a file.
- **Diagram settings.** A diagram can carry its own look — theme, hand-drawn style, spacing — in a short `config:` header at the top of its code; it syncs with the note. `layout: elk` switches to a second layout engine that arranges bigger diagrams more neatly. See Help → Editor extensions.

## 0.90.2

- Scheduled date automations no longer rewrite projects when a rule has already run, preventing repeated sync conflicts caused by automation logs.
- Companion plugin updates: Sync 0.4.5 and Sync Simple 0.5.5 prevent trash-only changes from creating duplicates and keep genuine losing edits in trash. Update your sync plugin on every device separately.

## 0.90.1

- **Version history.** Every note keeps its earlier versions, one per
  editing session. Click "Edited …" at the bottom of a note, or right-click
  anything in the sidebar and choose "Version history". Pick a version to
  read it, restore it (a restore can be undone the same way), delete it, or
  clear the whole history.
- A note open on this device now picks up a change synced from another
  device right away instead of within half a minute — and never while you
  are typing in it.
- If a note changes on another device while you are typing, your typing
  wins; the other version is kept in Version history and a message says so.
- Versions that arrive by sync are kept apart from your own, so they can
  never push your own versions out of the history.
- A right-click menu opened near the bottom of a long sidebar is moved up
  to fit the window. The longer menu of a project or folder used to run off
  the bottom, and its last items (Version history, Delete) could not be
  reached.
- Automations with a "date reached" rule no longer rewrite their project
  every 15 minutes just to note that a task was already handled. With sync
  on, that endless rewriting left a new "(conflict copy)" of the project
  on every sync.

## 0.90.0

- **Help** — a guide to Notible inside the app, from getting started to
  every built-in plugin. Open it from the sidebar (above Settings) or press
  F1 anywhere. It explains the + and / menus, writing, folders vs projects vs
  workspaces, the kinds of items, shortcuts, search, views, moving,
  exporting and restoring, and settings, with screenshots and short clips.
- Search now finds Help pages too, in their own group; a result opens the
  page at the matching heading.
- Deleting from a row's right-click menu now says what really happens: the
  item goes to the trash and can be restored from Settings → Recovery. It
  used to say "This cannot be undone."
- Includes everything from 0.89.4 below (it was not released on its own).

## 0.89.4

First part of the 1.0 polish, from a fresh-install walkthrough.

- The / menu no longer offers blocks that nothing would draw: "Live list of
  matching objects" appears only with Embedded queries on, "Mermaid
  diagram" only with Editor extensions on. The "Calendar" block, which was
  only ever an empty frame, is gone from the menu (old notes still open).
- Settings, Plugins: in the default window size a plugin's details now sit
  beside the list instead of below it, off screen. In a narrower window,
  clicking a plugin scrolls to its details.
- Search with no results says so, instead of "No notes yet.".
- Back in Settings now leaves Settings in one click.
- Plainer wording everywhere a new user looks: the start screen explains
  + and /, messages and the / menu no longer show internal plugin IDs or
  "Core", built-in plugins read "Built in" instead of "Core · v0.1.0", empty
  views say "Nothing here yet." instead of "No records match this view.",
  and the "Plugin boundary" note is gone from Appearance.
- Polish: the sidebar's Notes and Settings, Back and the new texts are
  translated.

## 0.89.3

- Editor extensions: a Mermaid diagram with a syntax error no longer leaves
  red "Syntax error in text" pictures piling up below the app. The error is
  shown only inside the block, as intended.
- Editor: Backspace at the start of the line below a code block or diagram
  moves into the block (and removes the line if it was empty) instead of
  merging it into the code and leaving an empty block frame behind.
- Editor: Backspace in an empty code block removes the whole block.
- Editor: two Enters at the end of a code block leave it again (broken in
  0.89.2).

## 0.89.2

- Editor: clicking the "mermaid · edit" bar above a drawn diagram now
  really opens its code (in 0.89.1 it did nothing). Right-clicking a drawn
  diagram also offers "Edit code" and "Copy code".
- Editor: pressing Enter at the end of the last line in a code block now
  starts a new line instead of leaving the caret where it was.
- Editor: typing a closing bracket right before the one that was inserted
  automatically now steps over it, instead of producing `]]` / `))` / `}}`.

## 0.89.1

- Editor: a new "Mermaid diagram" entry in the / menu inserts a working
  flowchart that draws immediately.
- Editor extensions: a drawn Mermaid diagram now hides its code. Click the
  "mermaid · edit" bar above it to edit the code; click outside the block to
  see the diagram again. A diagram with an error keeps its code visible.
- Plugin Details: links in a plugin's instructions (such as the Mermaid
  documentation) are now clickable and open in your browser.
- Editor extensions: the instructions now explain step by step how to add
  a diagram, including the exact opening and closing lines it needs.

## 0.89.0

- Typewriter: fixed the writing streak never starting on a manuscript's
  first tracked day — writing 17 words today showed "No streak yet" because
  there was no prior day to compare against yet. First-day writing now
  correctly starts a 1-day streak (and repairs a manuscript already stuck
  in this state from before the fix).
- Editor extensions: ```mermaid code blocks now render as real diagrams
  (flowcharts, sequence diagrams, class diagrams, Gantt charts, and more),
  using the actual open-source Mermaid project — not an approximation.
  Details in Settings → Plugins → Editor extensions explain what it is,
  with examples and a link to Mermaid's own documentation.
- Typewriter: the streak indicator is now a themed icon instead of an emoji.
- Fixed the app window not remembering its size, position or maximized/
  fullscreen state after installing an update — only after an ordinary
  close. The updater exits the process directly instead of closing the
  window normally, so that state was never being saved before this fix.

## 0.88.2

- Typewriter: a new "Export as PDF (print)" button next to "Export as Word"
  — opens the system print dialog; choose "Save as PDF" as the printer.
  Same content as the Word export, browser-paginated.
- Typewriter: Progress now shows a 10-week activity heatmap under the
  streak, and a native notification in the evening if a streak is about to
  break because nothing has been written yet that day.

## 0.88.1

- Typewriter: fixed a bug where a blank line between paragraphs became an
  extra empty paragraph in the compiled note and the DOCX export, showing up
  as unwanted gaps in the exported text.
- Typewriter: "Export as Word (.docx)" now opens a native "Save As" dialog
  — pick any folder, not a fixed one — and confirms where the file landed.
- Plugin API 1.19: `context.ui.exportBinaryAs`, a binary export through a
  native "Save As" dialog instead of the fixed exports folder. No built-in
  plugin but Typewriter uses it yet.

## 0.88.0

- Typewriter: text written directly in a chapter (without adding scenes) is
  no longer dropped by "Compile to a note" — it used to compile to nothing
  but the chapter's heading. Chapter/part rows in the outline also now
  report their own word count instead of always showing 0 words when they
  hold text but no child scenes.
- Typewriter: the empty-manuscript hint now points at writing straight into
  a chapter first, with scenes described as optional (for per-scene
  POV/status tracking) rather than a required next step.
- Typewriter: a new "Export as Word (.docx)" button next to "Compile to a
  note" — standard manuscript format (Times New Roman, double-spaced,
  indented paragraphs), for sending a draft to a beta reader, agent or
  editor outside Notible. "Compile to a note" stays as the in-app,
  editable step; the new button is for sharing outside the app.
- Typewriter: Progress now shows a daily writing streak — any day with
  progress on the manuscript keeps it going, a day with none breaks it.
- Typewriter: a part, chapter or scene's right-click menu can now save a
  text snapshot before a big rewrite, and reopen any earlier one as a
  separate note to compare or copy back from.
- Typewriter: an empty manuscript can now start from a story-structure
  template — Three-Act Structure or Save the Cat! (15 beats) — instead of
  adding every part and chapter by hand. Each beat's purpose is pre-filled
  as its synopsis. Optional; a blank manuscript works exactly as before.

## 0.87.6

- Settings, Plugins: installing or updating an official plugin (published by
  the Notible developer) no longer shows a second native "this package
  contains code" warning — the in-app confirmation already covers it. A
  community plugin still shows both, unchanged.
- Settings, Plugins: a new "Update all" button appears when two or more
  official plugins have a pending update, installing them all in one click.
  A community plugin's update still needs its own individual click.

## 0.87.5

- The window now remembers its size, position and maximized state across
  restarts, including the one after an auto-update. It used to reset to the
  default size every time.
- Windows auto-update no longer shows an installer progress window. There was
  nothing to click either way, so it now installs silently in the background.
- The Windows installer has its own header and sidebar artwork instead of the
  generic NSIS look.
- Settings, Plugins: the "Import Markdown" button in the sidebar no longer
  flickers while a note is autosaving.
- Settings, Plugins, Other: a plugin's update badge no longer snaps in
  abruptly once the market check finishes — it now fades in.
- Plugin API 1.18: three new capabilities for plugin authors —
  `context.ui.confirm` (a themed confirmation dialog), `context.data.objects.onChange`
  (react to a single object changing), and `context.data.objects.findByTitle`
  (look up an object by title without pulling thousands of objects client-side).
  No built-in plugin uses these yet.

## 0.87.3

- Settings, Plugins: the Details panel now fades in when you click another
  plugin, instead of just appearing.
- The Reload arrow (in the list and in Details) turns a full circle when you
  point at it.
- Deleting a note you opened from another place (for example a thought captured
  on the Workspace screen) now takes you back to where you came from, or to its
  parent. It no longer jumps to the first note in the list.
- Plugins: the "Verified / Unverified" label is replaced by "Official" (published
  by the Notible developer, judged by where the package was downloaded from) and
  "Community". Plugins carry no cryptographic signature, and the text now says so.
- Graph 0.11.5: while the graph settles the view follows it smoothly, instead of
  the picture stopping and zooming out in one cut.

## 0.87.2

- Themes: a theme's colours now also take effect on the dark base. Before, a
  dark theme's colour tokens lost to the built-in Midnight rules and did not
  apply. Theme images may be up to 1.4 MB each (larger ones were silently not
  displayed by the browser engine).

## 0.87.1

- Themes: theme authors get stable hooks. New tokens paint the whole app
  background, the sidebar (including a glass blur), the main area and the note
  text size and line height, and stable attributes let a theme target light or
  dark mode, its own activation, the density and the sidebar, main area and
  editor. Nothing changes for the built-in themes.
- Developer pack (Settings, Plugins, Market): now also contains the guides for
  building and publishing a theme or a language (THEME_PACKS.md,
  LANGUAGE_PACKS.md), the example glass theme and the current list of all
  translatable strings.

## 0.87.0

This release also includes the 0.86.0 changes below.

- Languages: Settings has a new Languages screen. Anyone can publish a language
  as a single file on GitHub; you install it with one click (or paste a
  repository) and choose it in Notible. Installed languages can be removed.
  English and Polish stay built in.
- Themes: the Themes plugin now holds community themes. A theme is a styles-only
  package from GitHub that can change colours, backgrounds, glass effects and
  animations, and it cannot run code. Install one from the list or straight from
  a repository, switch between them, update or remove them. Daylight and
  Midnight stay in Settings, Appearance and are not affected. The old built-in
  Paper and Midnight extras and the colour editor in Themes are gone.
- Safety: if a theme makes Notible hard to use, press Ctrl+Alt+Shift+T to turn
  it off. A theme is also turned off automatically if Notible did not start
  cleanly with it. Delete and restore confirmations cannot be hidden by a theme.

## 0.86.0

This release also includes the 0.85.1 changes below.

- Language: every Settings screen is now translated. With Polish selected,
  Settings, its section list, the Plugins screen (groups, details, market),
  Recovery, Updates and About all appear in Polish, and Settings search results
  are translated too. The rest of the interface follows in small steps.
- Footnotes: when you delete a footnote marker in the text, its note at the
  bottom is deleted with it in the same step, so Ctrl+Z brings both back. If
  you cut a marker and paste it elsewhere, its note comes back with it.
  Editing a marker (for example deleting one of its brackets to retype it)
  never removes the note.

## 0.85.1

- Whiteboard: removing a connection now works like on the Typewriter board.
  Hover a line and click the round "×" that appears on it; the button is
  placed on a stretch of the line that no other line touches.
- Settings, Plugins: on a wide window the selected plugin's details now sit
  beside the list (and stay in view while you scroll it). On a narrower window
  they still appear below the list.
- Themes: the Themes screen now shows the theme that is really in use. It
  follows the Theme setting in Appearance, and the theme you pick there is
  remembered when you restart Notible (before, it fell back to the base theme).

## 0.85.0

The Whiteboard gets the same right-click menus and colour language as the
Typewriter board, and several things that did not work now do.

- Whiteboard: right-click a card, shape, table, image or note for its options:
  Colour, Link to note, Connect to, Duplicate, Bring to front, Send to back and
  Delete. Right-click the empty board to add a card, shape, section, table,
  image or linked note exactly where you clicked, or to open the Report,
  create tasks from cards, Export and Reset view. The top bar now only holds
  Card, Shape, Section, Table, Image and zoom.
- Whiteboard: colour is a ribbon down a card's edge instead of a full colour
  fill. Boards that used the old pastel cards keep a matching ribbon.
- Whiteboard: a Shape is now a real diagram form with a centred label and a
  choice of Rectangle, Rounded, Ellipse or Diamond (right-click, Form). Its
  colour outlines and tints it. A Card stays a text card with a ribbon.
- Whiteboard: images can be moved anywhere (they could only be moved inside a
  Section).
- Whiteboard: a Table no longer shows extra scroll bars or gets cut off. It
  grows with its rows, and right-click, Table adds or removes rows and columns.
- Whiteboard: a Section's resize corner is always on top, so you can drag it
  even when a card overlaps the corner.
- Editor (manuscripts): the A4 page line is now placed by counting characters
  (about one page of 12 pt text) and drawn as a clearer dashed line under the
  text line where the page ends. Paragraph spacing no longer throws it off.

## 0.84.1

- Board: when two connections overlap or cross, the round "×" is now placed
  on a stretch of the line that no other line touches, and it is drawn above
  every line, so pointing at it always removes the line you are hovering.
- Footnotes: Ctrl+click works both ways. Ctrl+click a marker in the text to
  jump to its note, and Ctrl+click the number in front of a note to jump back
  to that spot in the text. The place you land on is briefly highlighted.
- Footnotes: web addresses in a note become links. Ctrl+click one to open it
  in your browser. (A link appears once the note has been saved and reopened.)
- Compiling a manuscript now renumbers footnotes across all scenes, so
  numbers no longer clash between scenes, and gathers them in a "Notes"
  section at the end of the compiled note. Printing or saving a note as PDF
  now formats footnotes too.
- Page line (A4): the line is an estimate based on the width of your text.
  A note made of many short paragraphs, each with extra space around it, runs
  past the line sooner than the line suggests.

## 0.84.0

Typewriter gets a much more capable Board, and long-form writing gets footnotes
and a page guide.

- Board: connections can now start from any side of a card (top, bottom, left
  or right) and route vertically as well as sideways, with an arrowhead on
  every line. To remove a connection, hover it and click the round "×" that
  appears in its middle; the line is thicker on hover and easy to hit.
- Board: node colours are a wider, clearer ribbon, readable in the dark theme.
- Board: the right-click menu is now Rename, Colour, Link to Codex and Delete.
  Colour opens a list of capitalised colour names beside the menu.
- Board: select several cards with Shift-click or by dragging a box on the
  background, then move them together (connections follow). "Group into
  frame" draws a titled frame around them; frames can be nested (scenes in a
  chapter, chapters in a part), dragged as one, renamed, and ungrouped.
- Board: a loose timeline ruler along the top. Add markers such as "Day 1" or
  "12 years later", drag them sideways, and flag a marker as a time jump.
  Markers carry no scale, so a leap of years fits beside consecutive days.
- Board: link any card to Codex entries (characters, locations, plotlines and
  memos). Linked entries show as small tags on the card.
- Codex: a new Memos category for loose thoughts, research and "extras".
- Editor: footnotes. Press Ctrl+Alt+F (or use the ¹ button when text is
  selected) to add a numbered marker at the cursor and open its note at the
  end of the text, where you can write a source or an explanation. Ctrl-click
  a marker to jump to its note.
- Editor (manuscripts): a faint, unnumbered line shows where a printed A4 page
  would end, so you can see roughly how long the text is on paper.

## 0.83.13

- Pasting from a web page now keeps its structure: headings, bulleted and
  numbered lists, tables and bold/italic come through instead of arriving as
  flat lines, and text that a page wraps across several source lines stays
  one paragraph. (Hyperlinks are not supported by the editor yet, so links
  paste as plain text.)
- Workspace "Capture a thought": the line under each item now sits level
  with the Type and Project pickers.
- Table views: removed the small "Type" label above the type picker, so the
  toolbar controls line up.

## 0.83.12

- New notes, tasks, issues and other items created from the "+" menu open
  with the cursor in the title (the default name is selected), so you can
  just start typing. New parts, chapters and scenes in Typewriter can be
  named in place the same way.
- Workspace "Capture a thought": the Type and Project pickers now use the
  same themed dropdowns as the rest of the app, with capitalised types.
- Typewriter: the word count no longer touches the edge of the highlighted
  row, and switching between Manuscript, Codex, Progress and Board no longer
  makes the whole page blink.
- Properties: removed the doubled line above "Add property".
- Whiteboard: a Section now always sits behind your cards, so cards inside
  it can be grabbed, and dragging a Section moves the cards inside it.

## 0.83.11

- Fixed dragging cards on the Kanban board: the card you were holding
  appeared far away from the cursor. It now follows the cursor again.

## 0.83.10

- Automations now read like a sentence: "When …, only if …, then …",
  with a plain-language summary of each rule right under its name.
- Every rule shows how many items it would change right now, and a new
  "Run now" button applies it to all of them at once, after you confirm.
  It also works for rules that normally run by themselves, so you can catch
  up on items that were already overdue when you created the rule.
- Conditions now offer choices that fit the field: dates get "is before",
  "is after" and "is overdue", tags get "has tag". Comparing dates with the
  old "less than" / "greater than" used to silently match nothing.
- Each rule shows when it last ran and how many items it changed.
- A warning appears when a rule sets a status or value that no item in the
  project uses yet.
- Scheduled rules can now run for each matching item in the project, not
  only on the project itself.
- The date and time a note was created now shows at the right end of the
  line under the editor that counts words and characters.
- The Automations screen is tidier: a narrower layout, controls that line up,
  a smooth open/close for each rule, buttons that react to clicks, and a
  spinner while a rule is running.
- The Execution log shows much more: where a run came from, how long it took,
  what each step changed and, when something fails, the full error. You can
  filter it, copy an entry's details for debugging, and clear it. Runs on many
  items are grouped into one line.
- Automations that fail in the background are now recorded in the log instead
  of silently doing nothing.

## 0.83.9

- Fixed the Release notes page itself showing a stray block of raw text
  above the actual notes.
- A few small wording fixes for clarity, found by testing the last release
  end to end.

## 0.83.8

- Calendar event reminders now actually fire — the reminder option on an
  event (5 minutes before, 30 minutes before, etc.) previously did nothing.
- Automations: a rule with "Stop on first error" turned off now keeps going
  past a failing action instead of the setting being ignored; changes an
  earlier action already made are no longer silently lost when a later one
  fails.
- Automations: a rule that gets caught in a trigger loop now leaves a clear
  note in the execution log instead of just going quiet.

## 0.83.7

- Fixed: the global Back button, when leaving a plugin's generated-document
  preview (e.g. ReportIt), no longer skips past the plugin back to whichever
  screen you'd visited before it.
- ReportIt: real page-accurate PDF pagination, cover logos, footer alignment
  and page numbers, and a smoother drag-to-reorder for report sections.
- Settings → About: "Release notes" now opens this page in the app instead of
  a broken link.

## 0.83.6

- Search filters (Kind/Where/Tag/dates) redesigned as a row of pill-shaped
  chips using the same dropdown and date-picker controls as Properties and
  Planning.
- Fixed plugin type names showing lowercase in the "Any kind" filter.

## 0.83.3

- Fixed right-click menu text overflowing its border, and a flicker on the
  "Back to parent" button in a subfolder.

## 0.83.2

- Fixed context-menu text overflowing its border, and a brief flash of the
  sidebar's "+" button during fast operations.

## 0.83.1

- Fixed the right-click menu rendering underneath the main panel, and Delete
  from that menu not responding.

## 0.83.0

- Smooth transitions between Gallery/List/Table/Kanban/Calendar views in a
  Project.
- Undo/redo in the editor.
