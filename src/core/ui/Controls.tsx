import type { ComponentProps, ReactNode } from "react";
import "./core-ui.css";

/** Provide label for a standalone switch, or id with an external htmlFor label. */
export function Toggle({ checked, label, id, onChange, disabled }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
} & ({ label: string; id?: string } | { id: string; label?: string })) {
  return <label className={disabled ? "core-switch is-disabled" : "core-switch"}>
    <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} aria-label={label} onChange={(event) => onChange(event.target.checked)} />
    <span aria-hidden="true" />
  </label>;
}

/** Same name groups the options for native arrow-key navigation. */
export function Radio({ label, ...props }: Omit<ComponentProps<"input">, "type" | "className"> & { name: string; label: ReactNode }) {
  return <label className="nb-radio"><input {...props} type="radio" className="nb-radio-box" />{label}</label>;
}

/** A group of mutually exclusive pressed buttons for short, visible choices. */
export function Segmented<T extends string | number>({ label, options, value, onChange, itemClassName, selectedId }: {
  label: string;
  options: readonly { value: T; label: ReactNode; disabled?: boolean }[];
  value: T;
  onChange: (value: T) => void;
  itemClassName?: string;
  /** Target for an external label. Keep the option name when the label points here. */
  selectedId?: string;
}) {
  return <div role="group" aria-label={label} className="nb-segmented">
    {options.map(option => <button className={itemClassName} key={option.value} type="button" disabled={option.disabled}
      id={option.value === value ? selectedId : undefined}
      aria-label={selectedId && typeof option.label === "string" ? option.label : undefined}
      aria-pressed={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

/** Reserve primary for the screen's main action. Destructive actions use danger. */
export function Button({ variant = "outline", className = "", type = "button", ...props }: ComponentProps<"button"> & {
  variant?: "outline" | "primary" | "danger";
}) {
  return <button {...props} type={type} className={"nb-button nb-button-" + variant + " " + className} />;
}
