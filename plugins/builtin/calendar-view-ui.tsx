import { watchLocalDay } from "./watch-local-day.ts";
import { useEffect, useState, type ReactNode } from "react";
import "./surface.css";
import "./views-ui.css";
import "./calendar-month-view.css";
import type { PluginContext, PluginObject, PluginType } from "../../packages/plugin-api/src/index.ts";
import { containerRecords } from "./views.ts";
import { CalendarMonthView } from "./CalendarMonthView.tsx";
import { Checkbox } from "../../src/core/ui/index.ts";
import { UndatedFold, calendarItems, dateOf, movedDue, workColor } from "./views-ui.tsx";
import { defaultStatus } from "./task-statuses.ts";
import { PluginI18nProvider, useT } from "./i18n.tsx";
import { useWorkspaceRefresh } from "./workspace-refresh.ts";

// CCS/1 M:calendar-view | NO-224
// FLOW: picker "Calendar" (Work) -> containerRecords -> work = eligible deadlines
//   -> CalendarMonthView(work + calendar_event objects + external sync) + "No deadline (N)"
// RULE: events and sync appear only while the plugin that owns calendar_event (Planning) is on;
//   the data stays either way. Dragging a work item changes its due date, keeping any time of day.

interface HostBridge { openObject(id: string): Promise<void>; notifyChanged(): void; }
interface Props { context: unknown; host?: HostBridge; initialContainerId?: string; viewPicker?: ReactNode }

function CalendarViewInner({ context: rawContext, host, initialContainerId, viewPicker }: Props) {
  const context = rawContext as PluginContext;
  const t = useT();
  const [, setDay] = useState(() => new Date());
  useEffect(() => watchLocalDay(() => setDay(new Date())), []);
  const [showClosed, setShowClosed] = useState(false);
  const [work, setWork] = useState<PluginObject[] | null>(null);
  const [types, setTypes] = useState<PluginType[]>([]);
  const [error, setError] = useState("");

  async function load(signal?: AbortSignal) {
    if (!initialContainerId) return;
    try {
      const [records, nextTypes] = await Promise.all([containerRecords(context, initialContainerId), context.data.types.list()]);
      if (signal?.aborted) return;
      setTypes(nextTypes);
      setWork(records);
      setError("");
    } catch (value) {
      if (!signal?.aborted) setError(value instanceof Error ? value.message : String(value));
    }
  }
  useEffect(() => { setWork(null); const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); },
    // load reads only the container id and context.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [initialContainerId]);
  useWorkspaceRefresh(context.events, initialContainerId, async (signal) => { await load(signal); });

  async function move(id: string, day: string) {
    try {
      const current = await context.data.objects.get(id);
      if (!current) return;
      const props = JSON.parse(current.props || "{}") as Record<string, unknown>;
      await context.data.objects.update(id, { props: JSON.stringify({ ...props, due: movedDue(current, day) }) }, current.updated_at);
      await load();
      host?.notifyChanged();
    } catch (value) {
      setError(value instanceof Error ? value.message : String(value));
    }
  }

  async function quickAdd(title: string, day: string) {
    if (!initialContainerId) return;
    try {
      const status = defaultStatus(types, "task");
      await context.data.objects.create({ type: "task", title, content: JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] }), parentId: initialContainerId, props: JSON.stringify({ due: day, ...(status ? { status } : {}) }) });
      await load();
      host?.notifyChanged();
    } catch (value) {
      setError(value instanceof Error ? value.message : String(value));
    }
  }

  if (!initialContainerId) return null;
  const visible = calendarItems(work ?? [], showClosed);
  const dated = visible.filter((record) => dateOf(record).slice(0, 10)).length;
  return <article className="plugin-domain-view" data-plugin-view="notible.views.calendar">
    {error && <div role="alert" className="plugin-view-error">{error}</div>}
    <CalendarMonthView context={context} containerId={initialContainerId} host={host} ownsEventType={false}
      eventsEnabled={types.some((type) => type.name === "calendar_event")}
      leading={<>{viewPicker}<Checkbox checked={showClosed} onChange={setShowClosed} label={t("Show closed")} trailing={<span className="plugin-view-count" role="status" aria-label={t("{count} items", { count: dated })}>{work ? dated : "…"}</span>} /></>}
      work={{ records: visible, dayOf: dateOf, colorOf: workColor, onMove: (id, day) => void move(id, day), onQuickAdd: (title, day) => void quickAdd(title, day) }}
      footer={<UndatedFold objects={visible} onOpenObject={(id) => void host?.openObject(id)} />} />
  </article>;
}

export default function CalendarView(props: Props) {
  return <PluginI18nProvider context={props.context as PluginContext}><CalendarViewInner {...props} /></PluginI18nProvider>;
}
