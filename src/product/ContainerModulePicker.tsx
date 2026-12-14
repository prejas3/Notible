import { Checkbox, Segmented } from "../core/ui/index.ts";
import { useMemo, useState } from "react";
import { coreHost } from "../core/app/CoreOnlyApp";
import { BUILTIN_PLUGINS } from "./builtin";
import { turnOnBuiltin } from "./matrix-controller";
import { useCoreI18n } from "../core/app/core-i18n";
import { availableModules, defaultModules, offeredModules } from "./container-modules";
import { NEXT_UP_CHOICES, NEXT_UP_MAX_DAYS, NEXT_UP_MIN_DAYS, parseCustomDays } from "../../plugins/builtin/next-up-horizon";
import "./ContainerModulePicker.css";

/** The module whose view the "Next up" horizon belongs to (NO-215). */
export const OVERVIEW_MODULE_ID = "notible.views:overview";

/** Settings shown under a module's row in edit mode, saved with the same Save. */
export interface ContainerViewSettings {
  nextUpDays?: number;
}

interface ContainerModulePickerProps {
  objectKind: "project" | "folder" | "space";
  initialSelection?: string[];
  /** Edit mode, workspaces: the current "Next up" horizon (NO-215). When set,
   * the dialog shows the horizon control under the Overview row. */
  nextUpDays?: number;
  /** `name` is what the user typed when creating; absent in edit mode.
   * `settings` carries the view settings shown in edit mode. */
  onConfirm: (moduleIds: string[], name?: string, settings?: ContainerViewSettings) => void;
  onCancel: () => void;
}

/**
 * Create a project or workspace (name first, then what it starts with), or
 * edit an existing one's modules. Name first (S2): people type the name the
 * moment the dialog opens, and those keystrokes used to go nowhere.
 */
export function ContainerModulePicker({ objectKind, initialSelection, nextUpDays, onConfirm, onCancel }: ContainerModulePickerProps) {
  const { t } = useCoreI18n();
  // Bumped after "Turn on", so the new plugin's tabs show up in the list.
  const [hostVersion, setHostVersion] = useState(0);
  const rows = useMemo(() => availableModules(coreHost.getSnapshot(), objectKind), [objectKind, hostVersion]);
  const offers = useMemo(() => offeredModules(coreHost.getSnapshot(), objectKind), [objectKind, hostVersion]);
  const [turningOn, setTurningOn] = useState<string | null>(null);

  async function turnOn(pluginId: string) {
    setTurningOn(pluginId);
    try {
      await turnOnBuiltin(coreHost, BUILTIN_PLUGINS, pluginId);
      // Its tabs start ticked: you turned it on to use them here.
      const added = availableModules(coreHost.getSnapshot(), objectKind).filter((row) => row.pluginId === pluginId).map((row) => row.id);
      setSelected((current) => new Set([...current, ...added]));
      setHostVersion((version) => version + 1);
    } finally {
      setTurningOn(null);
    }
  }
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(initialSelection ?? defaultModules(coreHost.getSnapshot(), objectKind)),
  );
  const [name, setName] = useState("");
  const editMode = initialSelection !== undefined;

  // Literal `t()` calls so the locale extractor sees the keys; the word is then
  // interpolated into the surrounding sentences.
  const kind = objectKind === "project" ? t("project") : objectKind === "folder" ? t("folder") : t("workspace");

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // "Next up" horizon: a preset, or Custom… with a typed whole number 1–365.
  const showHorizon = editMode && objectKind === "space" && nextUpDays !== undefined;
  const isPreset = (days: number | undefined) => (NEXT_UP_CHOICES as readonly number[]).includes(days ?? -1);
  const [horizonPreset, setHorizonPreset] = useState<number | "custom">(() => isPreset(nextUpDays) ? nextUpDays! : "custom");
  const [customText, setCustomText] = useState(() => isPreset(nextUpDays) || nextUpDays === undefined ? "" : String(nextUpDays));
  const horizonDays = horizonPreset === "custom" ? parseCustomDays(customText) : horizonPreset;
  const horizonInvalid = showHorizon && horizonDays === null;

  const confirm = () => {
    if (horizonInvalid) return;
    onConfirm([...selected], editMode ? undefined : name.trim() || undefined, showHorizon ? { nextUpDays: horizonDays! } : undefined);
  };

  return (
    <div className="cmp-backdrop" onClick={onCancel} onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }}>
      <form
        className="cmp-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cmp-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => { event.preventDefault(); confirm(); }}
      >
        <h2 className="cmp-title" id="cmp-title">{editMode ? t("Modules and view settings") : t("New {kind}", { kind })}</h2>
        {!editMode && <label className="cmp-name">
          <span>{t("Name")}</span>
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder={t("New {kind}", { kind })} />
        </label>}
        <p className="cmp-intro">
          {editMode
            ? t("Turn parts on or off for this {kind}. Turning one off hides it; nothing is deleted.", { kind })
            : t("What it starts with. You can change this later under ⋯ → Modules and view settings.")}
        </p>
        <ul className="cmp-list">
          {rows.map((row) => (
            <li key={row.id}>
              <Checkbox className="cmp-row" checked={selected.has(row.id)} onChange={() => toggle(row.id)} label={<span className="cmp-row-text">
                  <strong>{t(row.label)}</strong>
                  {row.description && <small>{t(row.description)}</small>}
                </span>} />
              {showHorizon && row.id === OVERVIEW_MODULE_ID && <fieldset className="cmp-setting" aria-describedby="cmp-horizon-hint">
                <legend>{t("Next up shows work due within")}</legend>
                <div className="cmp-choices">
                  <Segmented<number | "custom"> label={t("Next up shows work due within")} itemClassName="cmp-choice"
                    value={horizonPreset} onChange={setHorizonPreset} options={[
                      ...NEXT_UP_CHOICES.map(days => ({ value: days, label: t("{count} days", { count: days }) })),
                      { value: "custom", label: t("Custom…") },
                    ]} />
                  {horizonPreset === "custom" && <input
                    className="cmp-custom-days"
                    inputMode="numeric"
                    aria-label={t("Days ahead")}
                    aria-invalid={horizonInvalid}
                    value={customText}
                    onChange={(event) => setCustomText(event.target.value)}
                  />}
                </div>
                <small id="cmp-horizon-hint" className={horizonInvalid ? "cmp-setting-hint is-invalid" : "cmp-setting-hint"}>
                  {horizonInvalid
                    ? t("Type a whole number of days from {min} to {max}.", { min: NEXT_UP_MIN_DAYS, max: NEXT_UP_MAX_DAYS })
                    : t("Overdue work is always shown. Saved on this workspace and synced.")}
                </small>
              </fieldset>}
            </li>
          ))}
        </ul>
        {offers.length > 0 && <>
          <p className="cmp-more-title">{t("More with plugins")}</p>
          <ul className="cmp-list cmp-offers">
            {offers.map((offer) => (
              <li key={offer.pluginId} className="cmp-row cmp-offer">
                <span className="cmp-row-text">
                  <strong>{t(offer.label)}</strong>
                  <small>{t(offer.description)}</small>
                </span>
                <button type="button" className="cmp-turn-on" disabled={turningOn !== null} onClick={() => void turnOn(offer.pluginId)}>{turningOn === offer.pluginId ? t("Turning on…") : t("Turn on")}</button>
              </li>
            ))}
          </ul>
        </>}
        <div className="cmp-actions">
          <span className="cmp-spacer" />
          <button type="button" className="cmp-cancel" onClick={onCancel}>{t("Cancel")}</button>
          <button type="submit" className="cmp-confirm" autoFocus={editMode} disabled={horizonInvalid}>
            {editMode ? t("Save") : t("Create")}
          </button>
        </div>
      </form>
    </div>
  );
}
