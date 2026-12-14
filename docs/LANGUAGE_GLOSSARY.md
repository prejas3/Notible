# Notible interface glossary

Use the same names in menus, settings, notices, plugin descriptions and Help.
Inflect Polish nouns in sentences. When giving directions, quote the actual
labels, as in **Ustawienia → Kopie i odzyskiwanie**.

| English | Polski |
| --- | --- |
| Workspace | Przestrzeń robocza |
| Project | Projekt |
| Folder | Folder |
| Note | Notatka |
| Task | Zadanie |
| Issue | Zgłoszenie |
| Checklist, task list (editor block) | Lista kontrolna |
| Property | Właściwość |
| Tag | Tag |
| Backlinks | Odnośniki zwrotne |
| View | Widok |
| Board (project view) | Tablica |
| Whiteboard (freeform canvas) | Tablica |
| Dashboard | Pulpit |
| Manuscript | Manuskrypt |
| Plugin | Wtyczka |
| Built-in plugin | Wtyczka wbudowana |
| Market | Sklep |
| Command | Polecenie |
| Keyboard shortcut | Skrót klawiaturowy |
| Search (action) | Szukaj |
| Settings | Ustawienia |
| Help | Pomoc |
| Contents | Spis treści |
| Sync | Synchronizacja |
| Reminder | Przypomnienie |
| Backup | Kopia zapasowa |
| Backups and recovery | Kopie i odzyskiwanie |
| Version history | Historia wersji |
| Trash | Kosz |
| Move to trash | Przenieś do kosza |

Use **widok tablicy** for the project layout and **tablica z kartami i strzałkami**
for the freeform canvas when the context is ambiguous. A checklist inside a
note is distinct from a project’s **lista zadań**.

For variable counts, prefer **Otwarte: {open} · Zamknięte: {done}**. When
a sentence needs a noun after a number, supply Polish plural forms and
check 0, 1, 2, 5, 12 and 22. Preserve placeholders, plugin IDs, commands,
URLs and key names such as F2. Use **Spacja** for the Space key.

Keep English Help in `src/help/pages` and Polish Help in `src/help/pages/pl`.
Both editions share page IDs and plugin IDs. Translate titles, search keywords,
headings and prose. Keep executable examples in their original syntax.

Run `npm run locale:coverage`, `npm run test:language-packs`,
`npm run test:plugin-locales` and `npm run test:help`. Check the rendered
screens in both languages using [the disposable sandbox](AGENT_SANDBOX.md).
