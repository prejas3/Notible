# Form controls

Import from src/core/ui/index.ts. The components load core-ui.css and use the active theme's semantic colors. Keep layout rules on the surrounding field or toolbar.

- Checkbox takes checked, onChange(boolean) and an inline label. It renders a label, so do not wrap it in another. Use trailing for counts and title for a hint.
- Toggle takes checked and onChange(boolean). Give it label for a standalone switch or id when paired with a separate label using htmlFor.
- Radio takes native input props plus label. Give the group one name and a fieldset legend. Arrow keys move the selection.
- Segmented takes label, value, options (value, label, optional disabled) and onChange(value). Use for a short visible list of mutually exclusive choices.
- Select takes value, options, ariaLabel and onChange(value). DatePicker takes an ISO value and onChange. Both handle their own popovers.
- Button defaults to an outline and type="button". Use variant="primary" once for the main action and variant="danger" for destructive actions.
- Number and search inputs retain keyboard behavior. The shared stylesheet removes browser decorations. For file selection put input.nb-file followed by a span with the action text inside a label.

DOM plugins use context.ui.mountSelect and context.ui.mountDatePicker. Dispose their handles before replacing the panel and on teardown. For a boolean, put class nb-check on a labelled checkbox input. A switch uses a core-switch wrapper around the labelled input and a decorative span. Preserve native checked and disabled state.

Run scripts/cdp/scenarios/calendar-one-entry.cjs with a fresh disposable sandbox build to check visible controls in Paper and Night.
