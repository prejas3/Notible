/** Asks the open container's panel to show "Modules and view settings"
 * (`detail: { containerId }`). Sent by the header's ⋯ menu (NO-216), which
 * lives in Core's shell while the dialog's state lives in the panel. */
export const OPEN_CONTAINER_MODULES_EVENT = "notible:open-container-modules";

/** Asks the open container's panel to show one of its tabs (`detail: { containerId, tabId }`).
 * Sent by the header's ⋯ menu for screens placed there, such as Automations (NO-223). */
export const OPEN_CONTAINER_TAB_EVENT = "notible:open-container-tab";
/** Create a blank note inside `detail.parentId` the way + → New note does (title focused,
 * trashed again if left untouched). The Notes view's "New note" sends it (NO-211). */
export const NEW_NOTE_EVENT = "notible:new-note";
