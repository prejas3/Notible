---
id: settings
title: Settings
keywords: settings search find sync appearance theme dark light language density editor code pdf print keyboard shortcuts hotkeys plugins access backups recovery ai assistants mcp updates about
---

Open Settings at the bottom of the sidebar, or press `Ctrl+,`. **Find a setting…** at the top of Settings finds any setting, including those of your plugins, by its name or by the words you would use for it ("zoom", "dark", "backup"), in English or Polish. Each result says where it lives; Enter or a click opens it and marks the setting. The search in the sidebar finds settings too.

## Appearance

Light (Daylight), dark (Midnight) or **Follow system**, which matches what Windows is set to. **Interface size** makes everything bigger or smaller on this computer (also `Ctrl+=`, `Ctrl+-` and `Ctrl+0`). **Notification sound** plays a soft sound when a reminder or a plugin notification shows inside Notible; it is off (None) until you pick one, and Windows notifications keep their own sound. Density: **Compact** fits more rows on screen in the sidebar, the editor and Settings. **Sidebar tree** chooses whether opening a note unfolds the folders and projects above it. The interface language is chosen under Languages.

## Languages

Language packs for the interface. Anything not yet translated shows in English. Spell checking in notes follows the interface language; after you switch, it changes the next time Notible starts. A pack someone shared with you can be installed from its GitHub address under **Install a pack from GitHub…**.

## Editor

Writing preferences and what the note footer shows. **Check spelling** (off at first) underlines misspelled words in notes, in the interface language. **Code blocks** sets how code looks in notes (font size, line height, long lines, tab width). **Print and PDF** sets the text size, margin, title, date and image width for **Print / Save as PDF** from a note.

## Keyboard shortcuts

A plugin's shortcut can be changed by recording a new key; Notible's own shortcuts are listed for reference and cannot be changed. Shortcuts for writing (undo, footnotes, links, Tab) are in [Writing notes](help:writing-notes).

## Plugins

Turn built-in plugins on and off, install from the market, and change each plugin's settings: pick a plugin and its settings come first, with what it does folded under **About this plugin**. Removing a plugin asks first. **Access** below the list says what plugins may read: pasted images (needed to sync pictures and put them in reports) and your calendars, each off until you turn it on, and the folders you have linked. See [About plugins](help:plugins).

## Sync

When Notible Sync or Sync Simple is on, it has its own section here, **Sync**. It says whether everything is synced, when it last was and which devices take part, and what to do if something is wrong.

- **First device:** choose **No, this is the first** and a place where your devices meet: your own server, Google Drive or a shared folder. Then save the **encryption key**, in a password manager or on paper. Nobody can recover it for you.
- **Next device, with your own server:** on a device that syncs choose **Add a device** and copy the link. On the new one choose **Yes, connect this device** and paste it. The link contains your key, so don't show it to anyone.
- **Next device, with Google Drive or a folder:** choose **Yes, connect this device**, the same place, and paste the encryption key.
- **Sync Simple** has no key to copy: choose the same place on each computer. Whoever can open that place can read your notes.

Make a backup before you connect a device that already has notes. **Change place…** moves this device to another place, and **Disconnect…** ends sync on it. Your notes stay on the device in both cases.

## AI assistants

Lets an AI assistant on this computer (Claude Code, Codex or another MCP client) work with your notes through Notible's MCP server. The page shows how to connect one and what it may and may not do. **Allow edits** lets it create and change notes, tasks and issues; each change is recorded and can be undone. **Include finance data** (off at first) lets it read finance items. It can never permanently delete anything, and it never changes finance items or a project's budget settings. **Where the AI may ask** to move notes to the Trash is off everywhere until you turn it on, for the whole workspace or project by project.

A note you mark **Protect from AI** (right-click it in the sidebar) can still be read, but the assistant cannot change it or move it to the trash. Items in the trash or archived are hidden from it completely. These settings are stored on this computer only.

## Backups and recovery

Backups and the trash. Deleting a backup (right-click it in the list) asks first. See [Move, export and delete](help:move-export-delete#delete-and-restore).

## About and updates

See which version you are running, check for and install updates, choose whether Notible starts when you sign in, and read what changed in this version. **Report a bug** and **Send feedback** open a new issue on GitHub in your browser; a bug report is filled in with your Notible version and operating system. Plugin API and developer details are under **Technical details**.
