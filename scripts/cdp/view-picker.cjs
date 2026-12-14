// Helpers for the container view picker (NO-223): one picker replaces the tab strip,
// the saved-view picker and the layout buttons. Labels are whatever the UI language shows.
const trigger = (page) => page.locator(".cvp-trigger").first();
const menu = (page) => page.locator(".cvp-menu").first();

async function openPicker(page) {
  if (!(await menu(page).isVisible().catch(() => false))) await trigger(page).click();
  await menu(page).waitFor();
  return menu(page);
}

async function closePicker(page) {
  if (await menu(page).isVisible().catch(() => false)) {
    await page.keyboard.press("Escape");
    await menu(page).waitFor({ state: "hidden" });
  }
}

/** Switch to a saved view or module screen by its label. */
async function chooseView(page, label) {
  const open = await openPicker(page);
  await open.getByRole("menuitemradio", { name: label, exact: true }).click();
  await menu(page).waitFor({ state: "hidden" });
  await page.waitForTimeout(400);
}

/** Change the current saved view's layout ("Kanban", "List", "Table", "Calendar", "Gallery" or their translations). */
async function showAs(page, layoutLabel) {
  const open = await openPicker(page);
  await open.locator(".cvp-layouts").getByRole("button", { name: layoutLabel, exact: true }).click();
  await closePicker(page);
  await page.waitForTimeout(500);
}

/** Run a footer action: "Rename view", "Duplicate view", "Delete view", "New view", "Modules and view settings…". */
async function pickerAction(page, label) {
  const open = await openPicker(page);
  await open.getByRole("menuitem", { name: label, exact: true }).click();
  await page.waitForTimeout(400);
}

/** The labels the picker lists, by group, plus the trigger's label. */
async function pickerState(page) {
  const open = await openPicker(page);
  const state = await open.evaluate((el) => ({
    groups: [...el.querySelectorAll(".cvp-group")].map((group) => ({ name: group.getAttribute("aria-label"), items: [...group.querySelectorAll("[role=menuitemradio]")].map((item) => item.textContent.trim()) })),
    actions: [...el.querySelectorAll(".cvp-actions [role=menuitem], .cvp-danger [role=menuitem]")].map((item) => item.textContent.trim()),
  }));
  await closePicker(page);
  return { ...state, current: (await trigger(page).innerText()).trim() };
}

module.exports = { trigger, menu, openPicker, closePicker, chooseView, showAs, pickerAction, pickerState };
