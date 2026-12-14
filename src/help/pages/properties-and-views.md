---
id: properties-and-views
title: Properties and views
keywords: properties fields views board kanban table list calendar gallery filters group sort csv import export
---

## Properties

The panel on the right of an item shows its **properties**: status, priority, dates, tags and whatever else its kind defines. Change them there. **+ Add property** adds a one-off field to just this item. See [Properties](help:plugin-properties).

## Views

A project shows its tasks and issues through saved views, listed under **Work** in the view picker. Each view has a layout; change it under **Show as** in the picker:

| Layout | Good for |
|---|---|
| Kanban | Moving work between statuses |
| List | A quick scan |
| Table | Comparing fields side by side |
| Calendar | Seeing what is due when (folders only: a project or workspace has its own **Calendar** under Work) |
| Gallery | Cards with more room |

Everything above the view sits on one row: the view picker with its item count on the left; on the right the **search** icon, **Filter and sort**, the **New** button and **⋯**.

**Filter and sort** opens quick chips:

- **Due:** **Overdue** (open work whose date has passed), **This week**, and **No deadline** (open work with no due date). Each chip shows how many items it would find. Overdue dates are shown in red everywhere in the view.
- **Show:** which kinds of item the view holds: **All types**, or one kind such as Task or Issue.
- **Priority:** one or more priorities.
- **Sort:** Manual, Title, Created, Updated, Due date or Priority, with ↑/↓ for the direction. In a Table, clicking a column header sorts by that column instead.

Chips in the same row add up (Overdue or No deadline); different rows narrow each other down (Overdue and High). **Advanced filters…** opens the full builder with conditions and groups. **Escape** or a click outside closes the menu.

A project has one calendar: the **Calendar** under Work. It puts dated tasks and issues on their days, with the project's calendar events and external calendars when [Planning](help:plugin-planning) is on. Double-click a day to add a task on it; click a day's number to add an event; drag a task to another day to move its due date. Undated work waits under **No deadline (N)**, and **Show closed** next to the picker adds done work.

A view shows the work in the project and in its folders, at any depth; a project inside it keeps its own. **List** is the compact one: a row per task or issue, grouped by status, sorted under **Filter and sort**. When it is empty it says so and why: nothing here yet, or nothing matching the search and filters, with **Clear filters**. Notes and folders have their own **Notes** view, so **Show** in Filter and sort offers only kinds of work.

The **view picker** also adds a view (**New view**), copies the current one (**Duplicate view**), renames or deletes it (with **Undo**). Each view remembers its own layout, filters and sort.

## Import and export CSV

Open **⋯** above the view. **Export CSV** saves the items in the current view as a spreadsheet file; **Import CSV** creates items from one, each row becoming an item.

Views come from [Views and Dashboards](help:plugin-views).
