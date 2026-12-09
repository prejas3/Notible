# UI rules for Settings screens

Status: adopted from the existing Core Settings pattern.
Reference: `src/core/app/CoreOnlyApp.tsx` (the `Appearance`, `Editor`,
`Files & links` and `Hotkeys` sections) and `src/core/app/core-only.css`
(`.core-settings-*`).

This document introduces no new design. It describes the pattern that already
works in `Appearance` and `Editor` and makes it the contract for every further
Settings screen, including plugin settings.

## Rule 1: one container, two columns

The whole Settings screen is one `.core-settings-shell`: a `nav | detail`
grid, never a separate, competing layout for a single section. A new section
gets no padding, width or background of its own; it inherits them from
`.core-settings-section`.

## Rule 2: the navigation stays put

`.core-settings-nav` shows the full list of sections while the content
scrolls. It is `position: sticky; top: 0` inside the scrolling `.core-main`,
so in a long section (for example Recovery with its list of backups) the nav
stays visible, and `align-self: stretch` limits the sticky range to the
section's height. Below 680 px (one column) sticky is off
(`position: static`), because the nav and the content then share one vertical
stack and a pinned nav would take too much room.

- The active section (`is-active`) does not move relative to the viewport on
  desktop and tablet breakpoints: any nav entry can be clicked without
  scrolling to the top.
- A new section must not add its own `overflow` or `position` to
  `.core-settings-nav` or `.core-settings-shell`: that would change the
  sticky behaviour of every other section.

## Rule 3: three levels of reading

Each section has exactly three layers of information, never more at once:

1. **Heading** (`.core-settings-section-heading`): an `eyebrow` (category), an
   `h2` (the section name in the user's language, not a technical name) and
   one sentence of context. The icon in `.core-settings-mark` on the right is
   decorative and never the only carrier of meaning.
2. **Setting row** (`.core-setting-row` / `.core-plugin-preference`): a
   `label` plus a `small` that says *what will change*, with the control
   aligned right in a fixed column (`190px` on desktop). One row is one
   decision.
3. **Context note** (`.core-settings-note`, optional): the "why", set off by
   an accent left border, always at the end of the section, never between
   setting rows.

No fourth level: no tooltips inside tooltips and no expanding panels inside a
setting row. If a section needs more depth (Recovery with its backups), the
extra content gets its own block (`.core-backup-list`, `.core-trash-list`)
with the same rhythm: a list heading, a count and rows, not another level of
typographic hierarchy.

## Rule 4: simplicity over control

- A control is responsible for one value: a `select`, a `CoreSwitch` or an
  action button. No one-off form components per section.
- `disabled`, `loading` and `error` states use the same classes as the rest of
  the app (`core-button`, `core-plugin-status`); a section does not invent its
  own visual vocabulary for them.
- Diagnostic and developer sections stay under an "Advanced diagnostics"
  `<details>`, not in the main nav list: developer screens do not mix with
  the ordinary flow.

## Rule 5: elegance through limited width

Section content has `max-width: 760px` at any window width
(`.core-settings-section-heading`, `.core-setting-row`, `.core-settings-note`
already do this). Settings never stretches to the full width of a large
monitor: it is a readable list of settings, not a dashboard.

## Checklist for a new Settings section

- [ ] An entry in `.core-settings-nav` with an icon, a `strong` (name) and a
  `small` (one sentence), following the existing nav buttons.
- [ ] Content in `<article className="core-settings-section">` with
  `.core-settings-section-heading` (eyebrow, h2, description,
  `.core-settings-mark`).
- [ ] Each setting as a `.core-setting-row` or `.core-plugin-preference`,
  max-width 760px, with no custom layout.
- [ ] Loading, empty and error states use the existing classes.
- [ ] The section fits the three reading levels of Rule 3.
- [ ] Checked in light and dark themes, with a narrowed window and with long
  content: the sticky nav (Rule 2) stays visible while scrolling on desktop
  and tablet.
- [ ] Every new string is in `locales/en.json` and `locales/pl.json`.
