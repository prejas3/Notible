import type { ReactNode } from "react";
import "./core-ui.css";

export interface CheckboxProps {
  title?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Shown inline, to the right of the box. */
  label: ReactNode;
  /** Shown right after the label, e.g. a count chip. */
  trailing?: ReactNode;
  disabled?: boolean;
  className?: string;
}

// CCS/1 M:nb-checkbox | NO-292
// RULE: the app's own checkbox: a real <input type="checkbox"> (keyboard, screen readers, tests)
//   with its browser look stripped and a themed 16px box drawn instead; the label sits inline.
//   The same size in every toolbar and theme: its CSS outranks toolbar `input`/`label` rules.
export function Checkbox({ checked, onChange, label, title, trailing, disabled, className }: CheckboxProps) {
  return (
    <label title={title} className={`nb-checkbox${className ? ` ${className}` : ""}`} data-checked={checked || undefined}>
      <span className="nb-checkbox-mark">
        <input type="checkbox" className="nb-checkbox-box" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
        <svg className="nb-checkbox-tick" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
      </span>
      <span className="nb-checkbox-label">{label}</span>
      {trailing}
    </label>
  );
}
