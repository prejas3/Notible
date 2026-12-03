import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { useCoreI18n, tr } from "./core-i18n.ts";
import { matchesMoveTitle, type MoveGroup } from "./move-targets.ts";

const GROUP_LABELS = { project: tr("Projects"), folder: tr("Folders"), other: tr("Other destinations") };

export function CoreMovePicker({ groups, topLevel, icon, onPick, onClose }: {
  groups: MoveGroup[];
  topLevel: boolean;
  icon: (type: string) => ReactNode;
  onPick: (id: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useCoreI18n();
  const id = useId();
  const results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const top = topLevel && matchesMoveTitle(t("Top level"), query);
  const filtered = groups.map((group) => ({ ...group, items: group.items.filter((item) => matchesMoveTitle(item.title, query)) }));
  const targets = [...(top ? [null] : []), ...filtered.flatMap(({ items }) => items.map(({ id }) => id))];
  const positions = new Map(targets.map((target, index) => [target, index]));
  const current = Math.min(active, Math.max(0, targets.length - 1));
  useLayoutEffect(() => {
    results.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current, query]);
  function option(target: string | null, children: ReactNode, title?: string) {
    const index = positions.get(target)!;
    return <button key={target ?? "root"} id={`${id}-${index}`} type="button" role="option" tabIndex={-1}
      aria-selected={current === index} title={title} onPointerMove={() => setActive(index)}
      onMouseDown={(event) => event.preventDefault()} onClick={() => onPick(target)}>{children}</button>;
  }
  return <div className="core-create-menu core-move-menu">
    <input autoFocus type="text" role="combobox" aria-label={t("Find a destination")} placeholder={t("Find a destination")}
      aria-expanded="true" aria-controls={id} aria-activedescendant={targets.length ? `${id}-${current}` : undefined}
      autoComplete="off" value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
        else if (targets.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault();
          setActive((current + (event.key === "ArrowDown" ? 1 : targets.length - 1)) % targets.length);
        } else if (event.key === "Enter" && targets.length && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onPick(targets[current]);
        }
      }} />
    <div id={id} className="core-move-results" role="listbox" aria-label={t("Move to…")} ref={results}>
      {top && option(null, <><ArrowLeft size={15} />{t("Top level")}</>)}
      {filtered.filter(({ items }) => items.length > 0).map(({ kind, items }) => <div key={kind} role="group" aria-label={t(GROUP_LABELS[kind])}>
        <p className="core-move-heading" aria-hidden="true">{t(GROUP_LABELS[kind])}</p>
        {items.map((item) => option(item.id, <>{icon(item.type)}<span><strong>{item.title}</strong>{item.path && <small>{item.path}</small>}</span></>,
          item.path ? `${item.path} / ${item.title}` : item.title))}
      </div>)}
    </div>
    {!targets.length && <p className="core-menu-empty" role="status">{query.trim() ? t("No matches") : t("Nothing to move it into yet. Create a folder first.")}</p>}
  </div>;
}
