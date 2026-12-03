# NO-110 · Workspace and Projects UX inspection

3 December 2026 · Notible 0.97.0 · public-main at c89584e

**Recommendation. Restore the hierarchy of the work surfaces (option B).** Workspace needs a trustworthy and scannable list of what requires attention. Projects need a clearer distinction between the project, its modules, and saved views. The strongest existing patterns are the note's readable title and the Settings pane's labelled navigation and aligned controls.

## Findings in impact order

Each numbered group is a candidate for one implementation card. Sizes are relative. S is a local change, M spans related components or behavior, and L spans multiple surfaces.

### 1. Workspace urgency mixes work with historical records · High · M

The demo shows seven overdue items. The first three are two paid transactions and a time entry. The actual urgent task, “Build prototype,” is fifth and below the fold at 1460 × 740. The same warning fill covers every overdue row. At 1920 × 1000, titles and their relative dates sit at opposite ends of a nearly 1,000 px column. The Projects row also says “7 open · 1 closed · 57 days ago” without naming what that last date refers to.

**User cost.** People open the least actionable entries first, can miss the urgent task, and have to trace across the row to associate a date with its title.

**Proposal.** Base due buckets and project work counts on actionable items with a real deadline and an open lifecycle. Keep historical finance and time dates available in Finance and Recently opened. Show the item type and readable status (“In progress”), label the project date explicitly, and keep due information close to its row title via a bounded list or compact metadata column. Use danger tokens for the date or priority marker and use neutral separators between rows. Verify that the top counts and visible rows agree.

Evidence · [Daylight at 1460 × 740](2026-12-ui-inspection/workspace-day.png) · [Midnight wide](2026-12-ui-inspection/workspace-wide-night.png)

### 2. Sidebar can hide the only route to a project · High · M

At 1460 × 740 with the demo plugins enabled, the Notes tree shows “All notes 25” and a sliver of a row above Habits. Search shows “Results 2,” but Habits covers the results area. Clicking the workspace result timed out because the Habits panel intercepted the pointer. Focusing the result and pressing Enter opened it. At 1920 × 1000 the tree can show several levels, although longer nested titles truncate.

**User cost.** Opening a different workspace or project by mouse becomes difficult even when the item exists and search has found it.

**Proposal.** Give the tree and results a visible, scrollable minimum height, with search results taking precedence while search is active. Put the Habits panel in the layout flow and let users collapse it at short heights. Preserve the active ancestor trail and provide full titles on hover and keyboard focus. Verify mouse selection and keyboard focus at the short size with plugin slots populated.

Evidence · [Search results covered at 1460 × 740](2026-12-ui-inspection/sidebar-search.png) · [Tree visible in the wide window](2026-12-ui-inspection/project-wide-night.png)

### 3. Project identity and view controls compete with the work · High · M

The project opens inside a large “Notes” heading, then a separate PROJECT label and project title. Tasks, Timeline and Planning are peers with extension tabs, and the captured project has no Overview tab. In Tasks, three rows compete for attention before the first card: project modules, the saved-view strip, and the query and layout toolbar. “+ New view” and “+ New” create different things. With the folder sample, “Tasks” opens a gallery of notes, which makes the label misleading.

**User cost.** Users spend time working out where they are, what kind of thing each button creates, and whether the folder contains tasks or notes.

**Proposal.** Make the object title the primary heading with its breadcrumb and actions in the same header. Give core work modules clear priority in the tab strip and keep Modules available for configuration. Show a compact saved-view picker with duplication in its view menu. Give record creation the current type in its label, such as “New task,” and name the folder's all-types surface “Items.” At 1460 × 740, aim to make the main controls and the first task row visible together without requiring a scroll for room.

Evidence · [Project Tasks in Midnight](2026-12-ui-inspection/project-tasks-night.png) · [Folder in Daylight wide](2026-12-ui-inspection/folder-wide-day.png)

### 4. Boards and lists spend space unevenly · Medium · M

At 1460 × 740, the Review column is clipped on the right and its header actions disappear from the initial view. At 1920 × 1000 all four columns fit, but the sparse board is mostly tall tinted space. The Done card combines strikethrough and dimming, which also makes its date harder to read. Midnight List shows only one complete task and a second partially visible row at the short height. Its status chips are considerably quieter than the task titles.

**User cost.** Status comparison depends on window size, and completed work is harder to look up even though its title and due date remain useful.

**Proposal.** Keep column headers and counts readable first. Provide an obvious horizontal overflow affordance when the board needs one and reduce unused column fill on sparse boards while retaining drag targets. Use normal text tokens for completed titles and dates and let the Done label or checkmark indicate completion. In List, tighten group spacing and increase the visual distinction of status labels, particularly in Midnight. Keep card actions in the existing context-menu pattern.

Evidence · [Short Kanban in Daylight](2026-12-ui-inspection/project-tasks-day.png) · [Wide Kanban in Midnight](2026-12-ui-inspection/project-wide-night.png) · [Short List in Midnight](2026-12-ui-inspection/project-list-night.png)

### 5. Empty states place the next step too far from the message · Medium · S

Planning puts a full-width creation form before “No milestones, cycles or releases yet.” The message sits near the bottom at 740 px. The empty Workspace has a capture field and a message that suggests a project or note. The capture field says “Capture a thought…” and creates a task. The message itself has no matching action.

**User cost.** A first-time user has to infer what the capture control does, or where to go to create the object they actually want.

**Proposal.** In Planning, put the empty message and a “New planning item” action together near the top. Open the existing custom-control form with Milestone, Cycle or Release explicitly named. In Workspace, give the empty message a relevant project creation action and label quick capture “Capture a task.” Keep the three planning categories visually distinct when populated, using the baseline column layout.

Evidence · [Empty Planning in Daylight](2026-12-ui-inspection/planning-day.png) · [Empty Workspace in Daylight wide](2026-12-ui-inspection/workspace-empty-wide-day.png)

### 6. Note actions and Settings hints need a narrow readability pass · Low · S

The note title, code language labels and named Format and Copy actions scan well. The top note actions are icon-only, and the Properties gear looks separate from the task it affects. The demo's Nib widget also overlaps the content edge at the short size. Settings retains clear label-and-control alignment, but muted supporting text is small, especially the explanation beneath Notification sound in Daylight.

**User cost.** Infrequent actions require hovering or guessing, and supporting text is easier to skim past than to read.

**Proposal.** Give high-use note-level actions visible labels where space permits and keep descriptive hover and focus labels on compact icon controls. Keep the optional helper outside the content hit area. Increase the readability of Settings supporting text with existing theme tokens while keeping its sticky navigation, two columns, three information levels and 760 px detail limit.

Evidence · [Note in Midnight](2026-12-ui-inspection/note-night.png) · [Appearance in Daylight](2026-12-ui-inspection/settings-day.png)

## How much minimalism to give back

| Option | Scope | Trade-off |
| --- | --- | --- |
| **A · Small corrections** | Fix the overdue classification and sidebar clipping. Improve faint labels and make empty-state actions explicit within the current layout. | Lowest layout churn. The project still has a tall header and several levels of similarly weighted controls. |
| **B · Restore work-surface hierarchy (recommended)** | Apply A, then tighten project headers and view controls, align Workspace metadata and tune board and list density. | Restores enough structure to scan, compare and act across both sizes. Requires coordinated changes to the shell and builtin surfaces. |
| **C · Add dedicated overviews** | Apply B, then add a project landing page with status, next actions and milestones, and restructure Workspace around work and recent activity. | Gives planning and review a dedicated entry point. Adds surfaces and navigation decisions that warrant a separate design pass. |

Use the public Notible theme tokens, shared custom Select, Combobox and DatePicker controls, baseline section dividers and heading styles, and right-click row and card actions. Keep Settings inside its existing shared shell. [UI baseline](../ui-baseline.md) · [Settings UI guidelines](../SETTINGS_UI_GUIDELINES.md)

## Coverage

One pass through the disposable codex-no110 demo. The debug build completed and all demo seed steps passed after installing Playwright Core in a temporary directory. Screenshots are native WebView viewports at 1460 × 740 and 1920 × 1000. Contrast findings are visual observations. The audit used demo data and one extra empty workspace, with the demo bundles active. It included no test suite. The sandbox was stopped and removed after capture.

- Workspace · [Midnight short](2026-12-ui-inspection/workspace-night.png) · [Daylight wide](2026-12-ui-inspection/workspace-wide-day.png)
- Projects and folders · [Project Daylight wide](2026-12-ui-inspection/project-wide-day.png) · [Folder Midnight wide](2026-12-ui-inspection/folder-wide-night.png) · [Timeline Midnight wide](2026-12-ui-inspection/timeline-wide-night.png) · [Planning Midnight short](2026-12-ui-inspection/planning-night.png)
- Secondary surfaces · [Note Daylight short](2026-12-ui-inspection/note-day.png) · [Settings Midnight short](2026-12-ui-inspection/settings-night.png)

## Second wave · NO-123

3 December 2026 · public-main at e62c387 (0.98 UX cards NO-115 to NO-119, plus NO-120 Polish terms)

**Verdict. Four of the five fixes are clearly better. One new problem should block 0.98.** In a short window, docking Nib in the sidebar footer (NO-119) pushes **Help and Settings out of view**. At 1920 × 1000 the same happens once Sidebar widgets is expanded.

| Card | Verdict | What changed | New or left over |
| --- | --- | --- | --- |
| NO-115 Overdue | **Better** | Overdue now shows 4 actionable items (3 tasks and 1 issue) instead of 7 rows led by paid finance entries. “Build prototype” (Urgent) comes first. Each row shows type, readable status, project and priority, with the relative date next to the title. The Projects card says “Open items with deadlines: 4 · Earliest deadline: 44 days ago”. The warning fill is gone. | Nit: “Next 7 days” is capitalised while “overdue”, “today” and “no due date” are not. |
| NO-116 Sidebar | **Better** | Habits moved into a collapsible “Sidebar widgets” panel. Search results now get the space, and a mouse click on the “Demo workspace” hit worked at both sizes and in both themes (it timed out in NO-110). | The sidebar now scrolls as a whole and the tree also scrolls inside it, so there are two nested scrollbars. Opening Demo folder at 1920 × 1000 left the tree scrolled to Demo project's children with the active folder out of view. |
| NO-117 New note in a Project | **Better** | “+ New note” opens an “Untitled note” with the title focused and the breadcrumb at Demo project. Checked in the sandbox: notes went 11 → 12 on create and back to 11 after leaving it blank. A typed note was kept under the project. | Nit: the project action row has one labelled button followed by four icon-only ones. Workspace, folder and note rows now label “Move to…” and “Download”. |
| NO-118 Empty states | **Better** | Planning shows “No milestones, cycles or releases yet.” with **New planning item** at the top instead of a form above the message. The empty workspace has “Capture a task” plus New project / New note, and the copy now mentions tasks. | None found. |
| NO-119 Note actions, Nib, Settings hints | **Mixed: better content, worse navigation** | Note actions read “Move to…” and “Download”. The Properties gear is now a labelled “Customize properties” row. Settings helper text is darker and easier to read. Nib no longer overlaps the content edge. | **Blocker:** the Nib dock takes the bottom of the sidebar, and Import Markdown, Help and Settings end up below the sidebar's scroll area. At 1460 × 740: footer scroll area ends at y 634, Help at y 656–689 and Settings at y 691–724 sit behind the dock. At 1920 × 1000 with widgets expanded, Settings is at y 885–924 and also hidden. You have to scroll the sidebar to reach them. Before 0.98 they were always visible. Settings itself (where Nib is not docked) shows them correctly. |

### Paired screenshots

Before images are the NO-110 captures above. After images are in [second-wave/](2026-12-ui-inspection/second-wave/).

| Screen | Before (0.97, NO-110) | After (public-main e62c387) |
| --- | --- | --- |
| Workspace, Daylight 1460 × 740 | [before](2026-12-ui-inspection/workspace-day.png) | [after](2026-12-ui-inspection/second-wave/workspace-day.png) |
| Workspace, Midnight 1920 × 1000 | [before](2026-12-ui-inspection/workspace-wide-night.png) | [after](2026-12-ui-inspection/second-wave/workspace-wide-night.png) (Settings hidden under the Nib dock) |
| Sidebar search, Daylight 1460 × 740 | [before](2026-12-ui-inspection/sidebar-search.png) | [after](2026-12-ui-inspection/second-wave/sidebar-search.png) |
| Folder, Daylight 1920 × 1000 | [before](2026-12-ui-inspection/folder-wide-day.png) | [after](2026-12-ui-inspection/second-wave/folder-wide-day.png) (active folder scrolled out of the tree) |
| Project Tasks, Midnight 1460 × 740 | [before](2026-12-ui-inspection/project-tasks-night.png) | [after](2026-12-ui-inspection/second-wave/project-tasks-night.png) · [New note result](2026-12-ui-inspection/second-wave/project-new-note-night.png) |
| Project List, Midnight 1460 × 740 | [before](2026-12-ui-inspection/project-list-night.png) | [after](2026-12-ui-inspection/second-wave/project-list-night.png) |
| Planning empty, Daylight 1460 × 740 | [before](2026-12-ui-inspection/planning-day.png) | [after](2026-12-ui-inspection/second-wave/planning-day.png) |
| Empty workspace, Daylight 1920 × 1000 | [before](2026-12-ui-inspection/workspace-empty-wide-day.png) | [after](2026-12-ui-inspection/second-wave/workspace-empty-wide-day.png) |
| Note, Midnight 1460 × 740 | [before](2026-12-ui-inspection/note-night.png) | [after](2026-12-ui-inspection/second-wave/note-night.png) |
| Settings Appearance, Daylight 1460 × 740 | [before](2026-12-ui-inspection/settings-day.png) | [after](2026-12-ui-inspection/second-wave/settings-day.png) |

### Still open from NO-110 (not in the 0.98 cards, not blockers)

- **#3 Project header.** The large “Notes” page heading still sits above the PROJECT label and title. The folder's all-types surface is still called “Tasks”, though its button now reads “+ New item”. The project's button now reads “+ New task”.
- **#4 Boards.** At 1460 × 740 the Review column is still clipped. Done cards still combine strikethrough and dimming. In List, status labels now use coloured chips, which is an improvement.

### Polish pass (1920 × 1000, both themes)

Workspace, project, Planning, folder, note and Settings render in Polish with no clipping. The Workspace status and priority words are translated (“W toku”, “Pilny”, “Wysoki”). Two small gaps, not blockers:

- Kanban priority chips stay in English (“High”, “Urgent”, “Low”, “Medium”), while the same priorities on Workspace are Polish. [Screenshot](2026-12-ui-inspection/second-wave/project-wide-day-pl.png)
- The review status is “Przejrzyj” (an imperative) as a Kanban column but “Do sprawdzenia” on Workspace.

### Coverage

One debug build (`npm run demo -- --name claude-no123`; all plugin and sample steps ok). The sandbox was restarted with `--reuse` at 1460 × 740 and at 1920 × 1000, with Daylight and Midnight on each, plus an extra empty workspace as in NO-110. I covered every NO-110 screen plus Timeline and the NO-117 create/discard flow. Positions and the search click were checked over CDP (`elementFromPoint`, Playwright click). I didn't run the test suite, and this is a report with no code changes. The sandbox was stopped and deleted after capture.
