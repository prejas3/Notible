// SYNC-PAGE (NO-479): the Sync settings page shared by Notible Sync and Sync
// Simple (variant C of NO-464). This file is the source;
// `node scripts/sync-page-inline.mjs` copies it into a main.js between the
// sync-page markers. Pure UI: no imports, nothing about storage, keys or the
// network. The caller hands in a plain state and a set of actions, described
// in sync-page.md; everything the user reads is decided here.
export const syncPage = (() => {
  const CSS = `
.spage { display: grid; gap: 16px; max-width: 760px; min-width: 0; color: var(--notible-text); font-size: 13.5px; line-height: 1.5; }
/* Core gives a plugin dialog no padding or scrolling of its own. */
.spage[data-dialog] { box-sizing: border-box; flex: 0 1 auto; width: min(560px, calc(100vw - 50px)); min-height: 0; gap: 12px; padding: 16px; overflow: auto; }
.spage h3, .spage h4, .spage p, .spage ul, .spage ol { margin: 0; padding: 0; }
.spage ul, .spage ol { list-style: none; }
.spage h3 { color: var(--notible-text); font-size: 18px; line-height: 1.3; font-weight: 650; overflow-wrap: anywhere; }
.spage h3:focus { outline: none; }
.spage h4 { color: var(--notible-muted); font-size: 13px; font-weight: 600; }
.spage p, .spage small, .spage label { color: var(--notible-muted); font-size: 13px; line-height: 1.5; }
.spage small { display: block; font-size: 12.5px; line-height: 1.45; }
.spage b { color: var(--notible-text); font-weight: 600; }
.spage svg.spage-i { width: 18px; height: 18px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
.spage [hidden] { display: none; }
.spage-part { display: grid; gap: 10px; min-width: 0; }
.spage-acts { display: flex; flex-wrap: wrap; gap: 9px; align-items: center; }
.spage-acts .spage-gap { flex: 1; }
.spage-foot { padding-top: 12px; border-top: 1px solid var(--notible-border-subtle); }
.spage button.nb-button[aria-disabled="true"] { opacity: .55; cursor: progress; }
.spage button.spage-link { display: inline-flex; gap: 6px; align-items: center; justify-self: start; min-height: 28px; border: 0; padding: 2px 0; background: transparent; color: var(--notible-accent); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; text-align: left; }
.spage button.spage-link:hover { text-decoration: underline; }
.spage :is(.spage-link, .spage-row--open, .spage-tile, .spage-input, h3):focus-visible { outline: 2px solid var(--notible-accent); outline-offset: 2px; border-radius: 8px; }
.spage-map { display: flex; align-items: stretch; }
.spage-tile { box-sizing: border-box; display: grid; flex: 1 1 0; justify-items: center; align-content: start; gap: 3px; min-width: 0; padding: 13px 12px; border: 1px solid var(--notible-border); border-radius: 12px; background: transparent; color: var(--notible-text); font: inherit; text-align: center; }
button.spage-tile { cursor: pointer; }
button.spage-tile:hover:not(:disabled) { background: var(--notible-hover); }
button.spage-tile:disabled { cursor: not-allowed; opacity: .6; }
.spage-tile[aria-pressed="true"] { border-color: var(--notible-accent); background: var(--notible-selected-soft); }
.spage-tile b { max-width: 100%; font-size: 13.5px; line-height: 1.3; overflow-wrap: anywhere; }
.spage-tile small { max-width: 100%; overflow-wrap: anywhere; }
.spage .spage-tile > svg.spage-i { width: 25px; height: 25px; margin-bottom: 3px; color: var(--notible-accent); }
.spage-tile .spage-more { color: var(--notible-accent); font-weight: 500; }
.spage-tile[data-empty] { border-style: dashed; }
.spage .spage-tile[data-empty] > svg.spage-i { color: var(--notible-faint); }
.spage-map[data-small] .spage-tile { grid-template-columns: auto minmax(0, 1fr); column-gap: 11px; justify-items: start; align-content: center; padding: 8px 12px; text-align: left; }
.spage .spage-map[data-small] .spage-tile > svg.spage-i { grid-row: 1 / 3; width: 22px; height: 22px; margin: 0; align-self: center; }
.spage-wire { position: relative; display: grid; flex: 0 0 46px; place-items: center; color: var(--notible-faint); }
.spage-wire::before { content: ""; position: absolute; left: 4px; right: 4px; top: 50%; border-top: 2px dashed currentColor; }
.spage-wire svg.spage-i { position: relative; padding: 1px; border-radius: 50%; background: var(--notible-background); }
.spage-wire[data-tone="ok"] { color: var(--notible-success); }
.spage-wire[data-tone="busy"] { color: var(--notible-accent); }
.spage-wire[data-tone="warn"] { color: var(--notible-warning); }
.spage-wire[data-tone="bad"] { color: var(--notible-danger); }
.spage-wire:is([data-tone="ok"], [data-tone="busy"], [data-tone="warn"])::before { border-top-style: solid; }
.spage-status { display: flex; gap: 12px; align-items: center; }
.spage-status > div { flex: 1; min-width: 0; }
.spage-status strong { display: block; color: var(--notible-text); font-size: 16px; line-height: 1.35; font-weight: 650; }
.spage .spage-status > svg.spage-i { width: 24px; height: 24px; }
.spage-status[data-tone="ok"] > svg { color: var(--notible-success); }
.spage-status[data-tone="busy"] > svg { color: var(--notible-accent); }
.spage-status[data-tone="warn"] > svg { color: var(--notible-warning); }
.spage-status[data-tone="bad"] > svg { color: var(--notible-danger); }
.spage-two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.spage-two .spage-tile { padding: 22px 16px; gap: 6px; }
.spage .spage-two .spage-tile > svg.spage-i { width: 32px; height: 32px; }
.spage-two .spage-tile b { font-size: 15px; }
.spage-others { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.spage-others .spage-tile { grid-template-columns: auto minmax(0, 1fr); column-gap: 11px; justify-items: start; align-content: center; text-align: left; }
.spage .spage-others .spage-tile > svg.spage-i { grid-row: 1 / 3; width: 22px; height: 22px; margin: 0; align-self: center; }
.spage-note { display: grid; gap: 7px; padding: 14px 16px; border: 1px solid color-mix(in srgb, var(--notible-danger) 50%, transparent); border-radius: 12px; }
.spage-note[data-tone="warn"] { border-color: color-mix(in srgb, var(--notible-warning) 55%, transparent); }
.spage-note[data-tone="info"] { border-color: var(--notible-border); }
.spage-note strong { display: flex; gap: 9px; align-items: flex-start; color: var(--notible-text); font-size: 15px; line-height: 1.35; font-weight: 650; }
.spage-note strong > svg { margin-top: 1px; color: var(--notible-danger); }
.spage-note[data-tone="warn"] strong > svg { color: var(--notible-warning); }
.spage-note[data-tone="info"] strong > svg { color: var(--notible-accent); }
.spage-note .spage-acts { margin-top: 5px; }
.spage p.spage-safe { display: flex; gap: 8px; color: var(--notible-text); }
.spage-safe > svg { margin-top: 1px; color: var(--notible-success); }
.spage-list { display: grid; gap: 8px; }
.spage-list > li { display: flex; gap: 10px; color: var(--notible-text); font-size: 13px; line-height: 1.5; }
.spage-list > li > span { min-width: 0; overflow-wrap: anywhere; }
.spage-list > li > svg { margin-top: 1px; color: var(--notible-success); }
.spage-list > li[data-tone="warn"] > svg { color: var(--notible-warning); }
.spage-list > li[data-tone="muted"] > svg { color: var(--notible-faint); }
.spage-steps { counter-reset: step; display: grid; gap: 7px; }
.spage-steps > li { display: flex; gap: 10px; color: var(--notible-text); font-size: 13px; line-height: 1.55; }
.spage-steps > li::before { counter-increment: step; content: counter(step); display: grid; flex: none; place-items: center; width: 20px; height: 20px; border: 1px solid var(--notible-border); border-radius: 50%; color: var(--notible-muted); font-size: 12px; }
.spage-rows { display: grid; }
.spage-row { box-sizing: border-box; display: flex; gap: 14px; align-items: center; width: 100%; min-height: 54px; padding: 10px 2px; border: 0; border-top: 1px solid var(--notible-border-subtle); background: transparent; color: var(--notible-text); font: inherit; text-align: left; }
.spage-rows > :first-child, .spage-rows > :first-child > .spage-row { border-top: 0; }
.spage-row > span:first-child, .spage-row > div:first-child { flex: 1; min-width: 0; }
.spage-row b { display: block; font-size: 13.5px; overflow-wrap: anywhere; }
button.spage-row { cursor: pointer; }
button.spage-row:hover { background: var(--notible-hover); }
.spage-row > svg { color: var(--notible-faint); transition: transform 150ms ease; }
.spage-row[aria-expanded="true"] > svg { transform: rotate(90deg); }
.spage-inside { display: grid; gap: 10px; padding: 0 2px 14px; }
.spage-facts { display: grid; }
.spage-facts > div { display: grid; grid-template-columns: minmax(110px, 170px) minmax(0, 1fr); gap: 12px; padding: 6px 0; border-top: 1px solid var(--notible-border-subtle); font-size: 13px; }
.spage-facts dt { color: var(--notible-muted); }
.spage-facts dd { margin: 0; overflow-wrap: anywhere; }
.spage-field { display: grid; gap: 5px; }
.spage-field > label { display: flex; justify-content: space-between; gap: 10px; color: var(--notible-text); font-weight: 600; }
.spage-field > label > span { color: var(--notible-muted); font-weight: 400; font-variant-numeric: tabular-nums; }
.spage-field > div { display: flex; gap: 8px; }
.spage-bad { color: var(--notible-danger) !important; }
.spage input.spage-input { box-sizing: border-box; flex: 1; width: 100%; min-width: 0; height: 36px; padding: 0 11px; border: 1px solid var(--notible-border); border-radius: 8px; background: var(--notible-background); color: var(--notible-text); font: inherit; font-size: 13.5px; }
.spage input.spage-input::placeholder { color: var(--notible-faint); }
.spage input.spage-input[aria-invalid="true"] { border-color: var(--notible-danger); }
.spage input.spage-input[data-mono] { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 12.5px; }
.spage input.spage-input[type="number"] { flex: none; width: 58px; padding: 0 6px; text-align: center; }
.spage input.spage-input[data-name] { flex: none; width: min(210px, 45%); }
.spage-key { padding: 10px 12px; border: 1px solid var(--notible-border); border-radius: 9px; color: var(--notible-text); font: 12.5px/1.55 ui-monospace, "Cascadia Code", Consolas, monospace; letter-spacing: .03em; overflow-wrap: anywhere; user-select: all; }
.spage label.spage-opt { display: flex; gap: 13px; align-items: center; padding: 11px 14px; border: 1px solid var(--notible-border); border-radius: 11px; color: var(--notible-text); cursor: pointer; }
.spage label.spage-opt:hover { background: var(--notible-hover); }
.spage label.spage-opt:has(input:checked) { border-color: var(--notible-accent); background: var(--notible-selected-soft); }
.spage-opt > span { flex: 1; min-width: 0; }
.spage-opt b { display: block; font-size: 14px; }
.spage-opt > svg { color: var(--notible-muted); }
.spage-bar { height: 6px; overflow: hidden; border-radius: 6px; background: var(--notible-hover); }
.spage-bar > i { display: block; height: 100%; border-radius: 6px; background: var(--notible-accent); transition: width 200ms ease; }
.spage-path { display: inline-flex; flex-wrap: wrap; gap: 3px; align-items: center; color: var(--notible-text); font-weight: 600; }
.spage .spage-path svg.spage-i { width: 13px; height: 13px; }
.spage-qr { width: 176px; height: 176px; border: 1px solid var(--notible-border); border-radius: 8px; }
@media (max-width: 760px) {
  .spage-two, .spage-others { grid-template-columns: 1fr; }
  .spage-row { flex-wrap: wrap; }
}
@media (prefers-reduced-motion: reduce) { .spage-row > svg, .spage-bar > i { transition: none; } }
`;

  const ICONS = {
    sync: "M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5",
    server: "M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01",
    drive: "M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9",
    folder: "M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
    computer: "M3 4h18v12H3zM8 20h8M12 16v4",
    laptop: "M5 5h14v10H5zM2 19h20",
    plus: "M12 5v14M5 12h14",
    check: "M5 12.5l4.5 4.5L19 7",
    pause: "M9 6v12M15 6v12",
    cross: "M7 7l10 10M17 7 7 17",
    warn: "M12 4 2.5 20h19zM12 10v4M12 17h.01",
    info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01",
    link: "M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 6 6l1-1",
    key: "M21 2l-9.6 9.6M15.5 7.5l3 3L22 7l-3-3M11.4 11.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8z",
    next: "M9 6l6 6-6 6",
    dot: "M12 11.5h.01",
  };

  // ------------------------------------------------------------------ helpers

  /** Marks a text that reaches t() through a variable, for plugin-locale-check. */
  const tr = (key) => key;
  const NOTES = { one: tr("{count} note"), other: tr("{count} notes"), extra: { few: tr("{count} notes#few") } };
  const TASKS = { one: tr("{count} task"), other: tr("{count} tasks"), extra: { few: tr("{count} tasks#few") } };
  const IMAGES = { one: tr("{count} image"), other: tr("{count} images"), extra: { few: tr("{count} images#few") } };
  const ITEMS = { one: tr("{count} other item"), other: tr("{count} other items"), extra: { few: tr("{count} other items#few") } };
  const PENDING = { one: tr("{count} change is waiting to be sent."), other: tr("{count} changes are waiting to be sent."), extra: { few: tr("{count} changes are waiting to be sent.#few") } };
  const WAITING = { one: tr("Synced, but {count} item is waiting"), other: tr("Synced, but {count} items are waiting"), extra: { few: tr("Synced, but {count} items are waiting#few") } };
  const NEEDS = { one: tr("{count} item needs the {plugin} plugin"), other: tr("{count} items need the {plugin} plugin"), extra: { few: tr("{count} items need the {plugin} plugin#few") } };
  const CONFLICTS = { one: tr("{count} note was changed in two places"), other: tr("{count} notes were changed in two places"), extra: { few: tr("{count} notes were changed in two places#few") } };

  const compact = (value) => String(value ?? "").replace(/[-\s]/g, "");
  const isLink = (value) => /^notible:\/\/pair\b/i.test(String(value ?? "").trim());
  const isCode = (value) => /^[a-z0-9]{8}$/i.test(compact(value));
  const isKey = (value) => /^[a-z0-9]{52}$/i.test(compact(value));
  const isAddress = (value) => /^https:\/\/[^\s/]+/i.test(String(value ?? "").trim());
  /** "k7qm4xrd" -> "K7QM-4XRD". Anything that isn't plain letters and digits stays as typed. */
  const grouped = (value, size) => {
    const raw = compact(value).toUpperCase();
    return /^[A-Z0-9]*$/.test(raw) ? (raw.match(new RegExp(`.{1,${size}}`, "g")) ?? []).join("-") : value;
  };

  /** Patch `from` into `to` in place, so focus, caret and scroll survive a state change. */
  function patch(from, to) {
    if (from.nodeType !== to.nodeType || from.nodeName !== to.nodeName
      || (from.nodeType === 1 && (from.id !== to.id || from.getAttribute("data-k") !== to.getAttribute("data-k")))) {
      from.replaceWith(to);
      return;
    }
    if (from.nodeType === 3) {
      if (from.data !== to.data) from.data = to.data;
      return;
    }
    for (const { name } of [...from.attributes]) if (!to.hasAttribute(name)) from.removeAttribute(name);
    for (const { name, value } of [...to.attributes]) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
    if (from.nodeName === "INPUT") {
      if (from.value !== to.value) from.value = to.value;
      if (from.checked !== to.checked) from.checked = to.checked;
      return;
    }
    patchChildren(from, [...to.childNodes]);
  }
  /** Parts with a data-k keep their element when something appears or goes above them. */
  function patchChildren(parent, next) {
    const keyOf = (node) => (node.nodeType === 1 ? node.getAttribute("data-k") : null);
    const wanted = new Set(next.map(keyOf).filter(Boolean));
    const kept = new Map();
    for (const node of [...parent.childNodes]) {
      const key = keyOf(node);
      if (key && wanted.has(key)) kept.set(key, node);
      else if (key) node.remove();
    }
    let at = parent.firstChild;
    for (const node of next) {
      const old = kept.get(keyOf(node));
      if (old) while (at && at !== old && !keyOf(at)) { const gone = at; at = at.nextSibling; gone.remove(); }
      if (old ? old === at : at && !keyOf(node) && !keyOf(at)) {
        const after = at.nextSibling;
        patch(at, node);
        at = after;
      } else parent.insertBefore(old ?? node, at), old && patch(old, node);
    }
    while (at) { const gone = at; at = at.nextSibling; gone.remove(); }
  }

  function mount(container, options) {
    const { actions = {}, modal, now = Date.now } = options;
    const doc = container.ownerDocument;
    const t = (key, values) => (options.t ? options.t(key, values) : key.replace(/#\w+$/, "").replace(/\{(\w+)\}/g, (all, name) => values?.[name] ?? all));
    const locale = () => (typeof options.locale === "function" ? options.locale() : options.locale) || "en";
    // What the user has typed and chosen. The caller may keep this object and
    // pass it again, so leaving Settings doesn't empty the form. It can hold a
    // key: keep it in memory only.
    const memory = options.memory ?? {};
    let state = options.state;
    let dialog = null;
    let timer = null;
    let alive = true;
    let focusHeading = false;
    const busy = new Set();
    const said = {};

    const root = doc.createElement("div");
    const style = doc.createElement("style");
    style.textContent = CSS;
    const body = doc.createElement("div");
    body.className = "spage";
    root.append(style, body);

    // ---------------------------------------------------------------- building
    const h = (tag, props, ...children) => {
      const svg = tag === "svg" || tag === "path";
      const node = svg ? doc.createElementNS("http://www.w3.org/2000/svg", tag) : doc.createElement(tag);
      for (const [name, value] of Object.entries(props ?? {})) {
        if (value === false || value == null) continue;
        if (name === "value" || name === "checked") node[name] = value;
        else node.setAttribute(name, value === true ? "" : String(value));
      }
      for (const child of children.flat(Infinity)) if (child !== false && child != null && child !== "") node.append(child);
      return node;
    };
    const icon = (name) => h("svg", { class: "spage-i", viewBox: "0 0 24 24", "aria-hidden": "true" }, h("path", { d: ICONS[name] }));
    /** "**bold**" in a translated text becomes <b>; nothing else is markup. */
    const rich = (text) => text.split("**").map((part, i) => (i % 2 ? h("b", null, part) : part));
    const plural = (forms, count, values) => {
      const category = new Intl.PluralRules(locale()).select(count);
      const extra = forms.extra?.[category];
      return t(extra && t(extra) !== extra ? extra : category === "one" ? forms.one : forms.other, { count, ...values });
    };
    const path = (...parts) => h("span", { class: "spage-path" }, parts.map((part, i) => [i ? icon("next") : null, h("span", null, part)]));
    const addPath = () => path(t("Settings"), t("Sync"), t("Add a device"));
    const keyPath = () => path(t("Settings"), t("Sync"), t("Encryption key"));

    /** A button. `act` names a page command below, or an action of the caller. */
    const button = (label, act, { arg, kind = "", id, wide, off, describedby } = {}) => {
      const waiting = busy.has(act);
      return h("button", {
        type: "button", class: `nb-button${kind ? ` nb-button-${kind}` : ""}`, id, "data-act": act, "data-arg": arg,
        disabled: Boolean(off), "aria-disabled": waiting ? "true" : null, "aria-busy": waiting ? "true" : null, "aria-describedby": describedby, "data-wide": wide,
      }, label);
    };
    const linkButton = (label, act, { arg, name, expanded, id } = {}) => h("button", {
      type: "button", class: "spage-link", id, "data-act": act, "data-arg": arg, "aria-expanded": expanded == null ? null : String(expanded),
    }, name ? icon(name) : null, label);
    const copyButton = (what, label, kind) => button(said.copied === what ? t("Copied") : said.copied === `!${what}` ? t("Couldn't copy, select it instead") : label, "copy", { arg: what, kind });
    const list = (...items) => h("ul", { class: "spage-list" }, items.filter(Boolean).map(([tone, ...text]) => h("li", { "data-tone": tone }, icon({ ok: "check", warn: "warn", muted: "dot" }[tone]), h("span", null, text))));
    const steps = (...items) => h("ol", { class: "spage-steps" }, items.map((item) => h("li", null, h("span", null, item))));

    // ------------------------------------------------------------------- words
    const simple = () => state.edition === "simple";
    const placeOf = () => state.connection?.place ?? memory.place ?? null;
    const placeName = (place) => ({ server: t("Own server"), drive: t("Google Drive"), folder: t("Shared folder") })[place] ?? t("Shared place");
    /** Used inside a sentence: "nobody can open the data {where}". */
    const where = (place = placeOf()) => ({ server: t("on the server"), drive: t("on Google Drive"), folder: t("in the shared folder") })[place] ?? t("in the shared place");
    const deviceIcon = (kind) => (kind === "laptop" ? "laptop" : "computer");
    const deviceName = () => state.device?.name || t("This device");
    const clock = (ms) => new Intl.DateTimeFormat(locale(), { timeStyle: "short" }).format(ms);
    const when = (ms) => {
      const days = Math.round((new Date(now()).setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86_400_000);
      if (days === 0) return t("today at {time}", { time: clock(ms) });
      if (days === 1) return t("yesterday at {time}", { time: clock(ms) });
      return new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" }).format(ms);
    };
    const ago = (ms) => {
      const seconds = Math.round((now() - ms) / 1000);
      if (seconds < 0) return "";
      if (seconds < 60) return t("just now");
      const [amount, unit] = seconds < 3600 ? [seconds / 60, "minute"] : seconds < 86_400 ? [seconds / 3600, "hour"] : [seconds / 86_400, "day"];
      return new Intl.RelativeTimeFormat(locale(), { numeric: "always" }).format(-Math.floor(amount), unit);
    };
    /** `true`: something is waiting, but nobody counted it. */
    const pendingText = () => (state.pending === true ? t("Some changes are waiting to be sent.") : plural(PENDING, state.pending));
    const until = (ms) => Math.max(0, Math.ceil((ms - now()) / 1000));
    const counted = (items) => [
      plural(NOTES, items.notes ?? 0),
      items.tasks ? plural(TASKS, items.tasks) : null,
      items.images ? plural(IMAGES, items.images) : null,
      items.other ? plural(ITEMS, items.other) : null,
    ].filter(Boolean).join(", ");

    /** Where another device went; "another" when it is the same kind of place. */
    const newPlace = (place) => (place === state.connection?.place
      ? { server: t("It uses another server now."), drive: t("It uses another Google account now."), folder: t("It uses another shared folder now.") }
      : { server: t("It uses your own server now."), drive: t("It uses Google Drive now."), folder: t("It uses a shared folder now.") })[place] ?? null;

    /** The first five names, as links where the note is here. */
    function itemNames(items) {
      const quoted = (item) => t("“{title}”", { title: item.name || t("Untitled note") });
      const shown = items.slice(0, 5).map((item, i) => [i ? ", " : "", item.id ? linkButton(quoted(item), "openItem", { arg: item.id }) : quoted(item)]);
      return [shown, items.length > 5 ? ` ${t("and {count} more", { count: items.length - 5 })}` : ""];
    }
    /** What was stamped with a wrong clock keeps its stamp, so setting the clock isn't always enough. */
    function fixClock(items) {
      const device = [...new Set(items.map((item) => item.device).filter(Boolean))].join(", ");
      const until = Math.max(...items.map((item) => item.until ?? 0));
      return [
        device ? t("Compare the date and time here and on “{device}”. Correct the wrong one, then sync again.", { device }) : t("Set the right date and time on both computers, then sync again."),
        until ? t("If both are right now, the changes arrive by themselves after {date}. For notes you need sooner: where they were written, copy them into new notes and delete the old ones, also from the Trash.", { date: when(until) }) : null,
      ].filter(Boolean).join(" ");
    }
    /** Devices whose changes can't be read, with the reason for each. Sync Simple has no key to compare. */
    function unreadDevices(devices) {
      const reasonOf = (d) => (d.reason === "missing" ? "missing" : d.reason === "key" && !simple() ? "key" : "damaged");
      const why = {
        key: () => t("It uses another encryption key, or its file is damaged. Compare the key on both devices. If they differ, connect one of them again with the other one's key."),
        damaged: () => t("Its file {where} is damaged. Open Notible on that device, change any note and sync: it then sends its notes again.", { where: where() }),
        missing: () => t("Its file {where} is missing. Open Notible on that device, change any note and sync: it then sends its notes again.", { where: where() }),
      };
      const key = devices.some((d) => reasonOf(d) === "key");
      const [only] = devices;
      return {
        title: devices.length > 1 ? t("We can't read the changes from some devices") : only.name ? t("We can't read the changes from “{device}”", { device: only.name }) : t("We can't read the changes from another device"),
        text: devices.length > 1 ? null : why[reasonOf(only)](),
        list: devices.length > 1 ? devices.map((d) => ["warn", h("b", null, d.name ? t("“{title}”", { title: d.name }) : t("Another device")), ". ", why[reasonOf(d)]()]) : null,
        safe: t("Nothing was lost. Those notes are still on the device where they were written."),
        buttons: [key ? [t("Connect again with the other key"), "connectAgain"] : null, [t("Try now"), "retry"],
          actions.ignoreUnread && devices.some(d => d.reason !== "missing") ? [t("Don't show this for these files again"), "ignoreUnread"] : null].filter(Boolean),
        key,
      };
    }

    // ---------------------------------------------------------------- problems
    // One shape for every problem: what happened, whether the notes are safe,
    // what to do. An unknown code still gets that shape, with its `detail`.
    const problems = {
      offline: (p) => ({
        tone: "warn",
        title: placeOf() === "server" ? t("Can't reach your server") : placeOf() === "drive" ? t("Can't reach Google Drive") : t("Can't reach the shared place"),
        text: !state.connection ? (placeOf() === "server" ? t("Check that this computer is online and the server is running, then try again.") : t("Check that this computer is online, then try again."))
          : [p.since ? t("No answer since {time}.", { time: clock(p.since) }) : null, t("Check that this computer is online."), state.settings?.auto === false ? t("Automatic sync is off, so press Try now when it is.") : t("We keep trying by ourselves.")].filter(Boolean).join(" "),
        extra: placeOf() === "server" ? t("Connecting from outside your home? Check that Tailscale or your VPN is on.") : null,
        safe: state.connection ? t("Your changes stay on this device and are sent when the connection is back.") : t("Nothing has changed."),
        buttons: [[t("Try now"), "retry"]],
      }),
      certificate: () => ({
        title: t("Something else answered instead of your server"),
        text: t("On a hotel, café or office network, open the network's login page in a browser first. Sync then continues by itself."),
        extra: t("Did you renew the server's certificate? Choose “I renewed the certificate” and compare the fingerprint. If neither fits, someone may be listening in: don't connect."),
        safe: t("Nothing was sent. Your notes and encryption key are on this device."),
        buttons: [[t("Try now"), "retry"], [t("I renewed the certificate"), "connectAgain"]],
      }),
      removed: () => ({
        title: t("This device was removed from the server"),
        text: t("Someone removed it in the server panel, so nothing is sent or downloaded. To go on, connect it again with a new link or code."),
        safe: t("Your notes and encryption key are on this device."),
        buttons: [[t("Connect again"), "connectAgain"], [t("Try now"), "retry"]],
      }),
      // The server doesn't say why, so both usual reasons are named.
      expired: () => ({
        title: t("The server no longer accepts this device"),
        text: t("This happens when a device hasn't synced for about six months, or when the server was put back from an older backup. Connect it again with a new link or code."),
        safe: t("Your notes and encryption key are on this device."),
        buttons: [[t("Connect again"), "connectAgain"], [t("Try now"), "retry"]],
      }),
      "sign-in-missing": () => ({
        title: t("Windows no longer has this device's sign-in for the server"),
        text: t("Nothing is sent or downloaded without it. Try again first: sometimes Windows only answers late. If this stays, connect this device again with a new link or code."),
        safe: t("Your notes are on this device."),
        buttons: [[t("Try again"), "retry"], [t("Connect again"), "connectAgain"]],
      }),
      "sign-in-locked": () => ({
        title: t("Windows won't open this device's sign-in for the server"),
        text: t("It is still there, but Windows refuses it right now. Try again. If that doesn't help, sign out of Windows and in again. You don't have to connect this device again."),
        safe: t("Your notes are on this device."),
        buttons: [[t("Try again"), "retry"]],
      }),
      "sign-in-full": () => ({
        title: t("Windows can't save more sign-ins"),
        text: t("Its store for passwords is full. Open Credential Manager in Windows, remove entries you no longer use, then try again. If you were connecting this device, make a new link or code first."),
        safe: t("Your notes are on this device."),
        buttons: [[t("Try again"), "retry"]],
      }),
      restored: () => ({
        tone: "warn",
        title: t("Sync is paused: Notible was restored or copied"),
        text: t("A backup was restored here, or this Notible folder comes from another computer. Its notes could replace newer changes on your other devices, so nothing is sent. Connected as a new device, this one gets the newer changes. Deleted notes may return as copies."),
        extra: simple() ? null : t("With your own server, you can remove the old device in the server panel later."),
        safe: simple() ? t("Your notes are on this device.") : t("Your notes and encryption key are on this device."),
        buttons: [[t("Connect as a new device"), "connectAsNew"]], key: true,
      }),
      copied: () => ({
        tone: "warn",
        title: t("This Notible folder was copied from another computer"),
        text: t("Both computers look like the same device, so they can't see each other's changes. Connect this one as a new device and both will sync."),
        safe: t("Nothing was sent. The notes are on this device."),
        buttons: [[t("Connect as a new device"), "connectAsNew"]], key: true,
      }),
      unreadable: (p) => ({
        title: t("We can't read the saved connection"),
        text: t("This happens when another program is using the file for a moment, or after a Windows password reset. Try again first: that keeps the connection."),
        extra: p.tried ? t("Tried at {time}: it still can't be read.", { time: clock(p.tried) }) : null,
        safe: t("Your notes are on this device."),
        buttons: [[t("Try again"), "retry"], [t("Start over…"), "openReset"]], key: true,
      }),
      "not-saved": () => ({
        title: t("We couldn't save the connection"),
        text: simple() ? t("Restart Notible and try again. Sync is off until then.") : t("Save your encryption key now, then restart Notible. Sync is off until then."),
        safe: t("Your notes are on this device."),
        buttons: [], key: "show",
      }),
      unfinished: (p) => ({
        tone: "warn",
        title: t("The first transfer isn't finished"),
        text: t("It continues where it stopped. Add other devices when it is done."),
        safe: t("Your notes are on this device."),
        buttons: [[t("Continue"), "syncNow"]],
      }),
      "note-open": (p) => ({
        tone: "warn",
        title: t("“{title}” is open", { title: p.title || t("Untitled note") }),
        text: t("The first transfer can't change a note while it is open. Open another note, come back here and continue."),
        safe: t("Your notes are on this device."),
        buttons: [[t("Continue"), "syncNow"]],
      }),
      "google-signed-out": (p) => ({
        tone: p.own ? "warn" : "bad",
        title: p.own ? t("You are signed out of Google") : t("Google signed this device out"),
        text: p.own ? t("Nothing is sent or downloaded until you sign in again.") : t("Google no longer accepts the saved sign-in. Sign in again and sync continues."),
        safe: simple() ? t("Your notes are on this device.") : t("Your notes and encryption key are on this device."),
        buttons: [[t("Sign in with Google"), "signIn"]],
      }),
      // Declined, closed or too slow in the browser. Nothing is wrong with the connection.
      "google-not-signed-in": () => ({
        tone: "warn", title: t("You weren't signed in to Google"),
        text: t("The sign-in was closed, declined or took more than three minutes. Try again when you're ready."),
        safe: state.connection ? t("Your notes are on this device.") : t("Nothing has changed."),
        buttons: [[t("Sign in with Google"), "signIn"]],
      }),
      // Sync Simple: the key file beside the notes is somebody else's or damaged.
      "key-file": () => ({
        tone: "warn", title: t("The key file {where} doesn't open your notes", { where: where() }),
        text: t("Sync goes on with the key this computer has. Don't connect another computer yet: first check that all of them use the same place and have synced."),
        safe: t("Your notes are on this device."), buttons: [[t("Try now"), "retry"]],
      }),
      "folder-busy": () => ({
        tone: "warn", title: t("Another program is using a sync file"),
        text: t("Try again shortly. You don't need to change any settings."),
        safe: t("Your notes are on this device."), buttons: [[t("Try now"), "retry"]],
      }),
      "folder-missing": (p) => ({
        tone: "warn",
        title: t("We can't see the shared folder"),
        text: t("{path} isn't available. Check that the NAS, network drive or USB disk is connected.", { path: p.path || t("The folder") }),
        safe: t("Your changes stay on this device and are sent when the folder is back."),
        buttons: [[t("Try now"), "retry"], [t("Choose another folder"), "chooseFolder"]],
      }),
      "folder-denied": (p) => ({
        tone: "warn",
        title: p.access === "read" ? t("We can't save in the shared folder") : t("The shared folder doesn't let this computer in"),
        text: p.access === "read" ? t("This computer can only read {path}. Allow it to write there, in the settings of the NAS or of the computer that shares the folder.", { path: p.path || t("The folder") })
          : t("{path} refused access. Often the NAS wants its password again. Open the folder in File Explorer, sign in there, then try again.", { path: p.path || t("The folder") }),
        extra: p.access === "read" && state.connection ? t("Changes from your other devices still arrive.") : null,
        safe: state.connection ? t("Your notes are on this device.") : t("Nothing has changed."),
        buttons: state.connection ? [[t("Try now"), "retry"], [t("Choose another folder"), "chooseFolder"]] : [],
      }),
      unread: (p) => ({ tone: "warn", ...unreadDevices(p.devices?.length ? p.devices : [{}]) }),
      // Only the kind of place comes from the other device, never an address to
      // connect to: in a shared folder anyone could have written this notice.
      moved: (p) => ({
        tone: "warn",
        title: p.device ? t("“{device}” now syncs somewhere else", { device: p.device }) : t("Your other device now syncs somewhere else"),
        text: [newPlace(p.place), t("This device still uses the old place, so it no longer exchanges changes with devices that moved.")].filter(Boolean).join(" "),
        extra: p.device ? t("Do you want to keep the old place? Change it back on “{device}” in Settings → Sync, then choose “Check again” here. Until then, changes don't travel between you.", { device: p.device }) : t("Do you want to keep the old place? Change it back on the other device in Settings → Sync, then choose “Check again” here. Until then, changes don't travel between you."),
        safe: simple() ? t("Your notes are on this device.") : t("Your notes and encryption key are on this device."),
        buttons: [[t("Connect to the new place"), "connectNewPlace"], [t("Check again"), "retry"], [t("Keep the old place"), "keepOldPlace"]],
      }),
      "folder-limit": (p) => ({
        title: t("This folder has reached Notible's limit"),
        text: p.limit === "files" ? t("Notible keeps up to 20,000 files in a shared folder, even when the drive has more room.")
          : p.limit === "file" ? t("Your notes and tables, without images, are over 64 MB. Notible can't put more than that in a shared folder, even when the drive has more room.")
            : t("Notible keeps up to 1 GB in a shared folder, even when the drive has more room."),
        extra: simple() ? t("To go on, change the place to Google Drive on all your computers.") : t("To go on, change the place to your own server or Google Drive on all your devices."),
        safe: t("Your changes stay on this device until then."),
        buttons: state.canChangePlace === false ? [[t("Try now"), "retry"]] : [[t("Change place…"), "openMove"], [t("Try now"), "retry"]],
      }),
      "too-large": () => ({
        tone: "warn",
        title: t("Your notes are too large to send"),
        text: t("Your notes and tables, without images, are over 64 MB. Your other devices can't read a file that large, so this device sends nothing."),
        extra: t("Changes from your other devices still arrive. To send yours again, delete notes or tables you don't need, also from the Trash."),
        safe: t("Your notes are on this device."),
        buttons: [[t("Try now"), "retry"]],
      }),
      full: () => ({
        title: placeOf() === "server" ? t("The server is out of space") : placeOf() === "drive" ? t("Google Drive is out of space") : t("The shared folder is out of space"),
        text: placeOf() === "server" ? t("Free some space or raise the limit in the server panel, then try again.") : t("Free some space there, then try again."),
        safe: t("Your changes stay on this device until then."),
        buttons: [[t("Try now"), "retry"]],
      }),
      "too-many": (p) => ({
        tone: "warn",
        title: t("The server asked us to slow down"),
        text: p.retryAt ? t("We try again at {time}.", { time: clock(p.retryAt) }) : t("Wait a few minutes and try again."),
        safe: t("Your notes are on this device."),
        buttons: [[t("Try now"), "retry"]],
      }),
      "app-old": (p) => ({
        title: t("Notible is too old for this server"),
        text: t("This is Notible {app} and the server is {server}. Update Notible, then come back.", { app: p.app || "?", server: p.server || "?" }),
        safe: t("Your changes stay on this device until then."), buttons: [[t("Try now"), "retry"]],
      }),
      "server-old": (p) => ({
        title: t("The server is too old for this Notible"),
        text: t("This is Notible {app} and the server is {server}. Update the server, then try again.", { app: p.app || "?", server: p.server || "?" }),
        safe: t("Your changes stay on this device until then."), buttons: [[t("Try now"), "retry"]],
      }),
      clock: (p) => ({
        tone: "warn",
        title: p.device ? t("This computer's clock, or the one on “{device}”, looks wrong", { device: p.device }) : t("The clock on one of your computers looks wrong"),
        text: `${t("Notes with a wrong date can't be synced safely.")} ${fixClock([p])}`,
        safe: t("Nothing was deleted. The notes are still where they were written."),
        buttons: [[t("Sync now"), "syncNow"]],
      }),
      // ---- while connecting
      "bad-code": () => ({
        title: t("This code no longer works"),
        text: t("A code or link works once, for 10 minutes. Make a new one on a connected device or in the server panel."),
        safe: t("Nothing has changed."), buttons: [],
      }),
      "bad-link": () => ({
        title: t("The link is damaged"), text: t("Copy the whole link again on the other device. It starts with notible://pair."),
        safe: t("Nothing has changed."), buttons: [],
      }),
      "wrong-key": () => ({
        title: t("The encryption key doesn't fit the data {where}", { where: where() }),
        text: placeOf() === "server" ? t("Check the key for typos. The connection code has been used, so you also need a new one.") : t("Check the key for typos. Copy it from a device that already syncs."),
        safe: t("Nothing has changed, here or {where}.", { where: where() }), buttons: [],
      }),
      "key-missing": () => (simple() ? {
        tone: "warn", title: t("The encryption key hasn't arrived yet"),
        text: t("There are already notes {where}, but not the key file that opens them. Wait until everything has been copied there, or sync on the other computer first.", { where: where() }),
        safe: t("Nothing has changed."), buttons: [[t("Try now"), "retry"]],
      } : {
        title: t("The encryption key is missing"),
        text: t("There are already notes {where}. Paste the full link, or type the encryption key from a connected device.", { where: where() }),
        safe: t("Nothing has changed."), buttons: [],
      }),
      "other-key": () => ({
        tone: "warn",
        title: t("This device has a different encryption key"),
        text: t("The old key opens the data in your old place. Save it first if you may need that data. Then this device uses the server's key and its notes are merged with the ones there."),
        safe: t("Nothing has changed yet."),
        buttons: [[t("Use the server's key and merge"), "connectWithServerKey"]], key: true,
      }),
      "not-empty": () => ({
        tone: "warn",
        title: t("There are already notes {where}", { where: where() }),
        text: t("So this isn't the first device. Connect it as another device, and nothing gets replaced by mistake."),
        safe: t("Nothing has changed."),
        buttons: [[t("Connect as another device"), "pickRole", "other"]],
      }),
      empty: (p) => ({
        tone: "warn",
        title: placeOf() === "folder" ? t("There is no other Notible data in this folder") : placeOf() === "drive" ? t("There is no other Notible data on this Google account") : t("There is no other Notible data {where}", { where: where() }),
        text: placeOf() === "folder" ? t("We looked in {path}. Your other device may use another folder, or it hasn't synced yet.", { path: p.path || online().folder?.path || t("The folder") })
          : placeOf() === "drive" ? (p.account || online().google?.account ? t("You are signed in as {account}. Your other device may use another account, or it hasn't synced yet.", { account: p.account || online().google.account }) : t("Your other device may use another account, or it hasn't synced yet."))
            : t("Your other device may use another server, or it hasn't synced yet."),
        extra: t("On that device open Settings → Sync: it shows the place and the last sync. Then correct the place below, or press Next to look again."),
        safe: t("Nothing has changed."),
        buttons: connectReady() ? [[simple() ? t("This is my first computer") : t("Go on as the first device"), "goFirst", null, ""]] : [],
      }),
      "link-mismatch": () => ({
        title: t("This isn't the server from your link"),
        text: t("Its certificate doesn't match the link. Don't connect. Check the address, or make a new link on the other device."),
        safe: t("Nothing was sent."), buttons: [],
      }),
      "no-server": () => ({
        title: t("No Notible server at this address"),
        text: t("Check the address and the port. The server panel shows the right one."),
        extra: t("If the server is behind Cloudflare Access, add its service token below."),
        safe: t("Nothing has changed."), buttons: [],
      }),
      "server-not-ready": () => ({
        title: t("The server isn't set up yet"), text: t("Open the server panel, finish its first steps there, then try again."),
        safe: t("Nothing has changed."), buttons: [],
      }),
      "image-access": () => ({
        title: t("Sync isn't allowed to read your images"),
        text: t("Allow it in Settings → Plugins → Access, then try again. Without it the images in your notes can't be moved."),
        safe: t("Nothing has changed."), buttons: [[t("Open Plugins"), "openPlugins"]],
      }),
      // ---- before and after Disconnect or a change of place
      "last-sync": (p) => {
        const move = p.action === "move";
        const out = p.action === "signOut";
        const known = p.items?.length > 0;
        const act = move ? "changePlace" : out ? "signOut" : "disconnect";
        const during = !state.connection; // the form is filled in: keep it
        const goOn = move ? t("Change the place anyway") : out ? t("Sign out anyway") : t("Disconnect anyway");
        return {
          tone: "warn",
          title: p.sent ? t("The last sync didn't finish") : t("We couldn't send your last changes"),
          text: move && p.sent ? t("These items are still waiting in the old place. They can come along when the device that has them moves too.") : move
            ? known ? t("These changes stay on this device and go to the new place, but devices that still use the old one don't get them.") : t("Changes made here since the last sync stay on this device and go to the new place, but devices that still use the old one don't get them.")
            : out ? t("What wasn't sent stays on this device until you sign in again. Your other devices don't get it before that.")
            : known ? t("These changes stay only on this device. If you reinstall or lose it, they are gone.") : t("Changes made here since the last sync stay only on this device. If you reinstall or lose it, they are gone."),
          extra: known ? itemNames(p.items) : null,
          safe: t("Nothing has changed yet."),
          buttons: [[t("Try again"), during ? "next" : act], during ? [goOn, "connectAnyway", null, "danger"] : [goOn, act, "anyway", "danger"], [t("Cancel"), "dismissProblem"]],
          key: move || out ? false : state.key?.saved === true ? true : "show",
        };
      },
      "still-listed": (p) => ({
        tone: "warn",
        title: t("Disconnected, but the server still lists this device"),
        text: t("The server didn't confirm the removal. Open the server panel, choose Devices and remove “{device}”.", { device: p.device || deviceName() }),
        safe: t("This device no longer sends or receives anything. Your notes are here."),
        buttons: [[t("OK"), "dismissProblem"]],
      }),
      unknown: () => ({
        title: t("Something went wrong"), text: t("Try again. If it keeps happening, report it from Settings → About and copy the line below."),
        safe: t("Your notes are on this device."), buttons: [[t("Try again"), "retry"]],
      }),
    };

    /** The browser may have been closed; without this the button stays busy for three minutes. */
    const stopSignIn = () => (busy.has("signIn") && actions.stopSignIn ? button(t("Stop waiting"), "stopSignIn") : null);
    const keyValue = () => (simple() ? null : state.key?.value ?? null);
    const keyBox = (id) => (memory.showKey === id ? h("div", { class: "spage-key", "data-secret": true }, keyValue()) : null);
    const keyButtons = (id) => [button(memory.showKey === id ? t("Hide key") : t("Show key"), "toggleKey", { arg: id }), copyButton("key", t("Copy key"))];

    function problemCard(p, inSetup) {
      const known = Object.hasOwn(problems, p.code);
      const view = (known ? problems[p.code] : problems.unknown)(p);
      const tone = view.tone ?? "bad";
      const key = view.key && keyValue();
      if (key && view.key === "show" && memory.showKey === undefined) memory.showKey = "problem";
      const buttons = view.buttons.filter(([, act]) => !(inSetup && (act === "retry" || act === "syncNow")));
      return h("section", { class: "spage-note", "data-tone": tone, "data-k": `problem-${p.code}`, "data-problem": p.code },
        h("div", { role: "alert" }, h("strong", null, icon("warn"), h("span", null, view.title))),
        h("p", { class: "spage-safe" }, icon("check"), h("span", null, view.safe)),
        view.text ? h("p", null, view.text) : null,
        view.list ? list(...view.list) : null,
        p.retryAt && until(p.retryAt) > 0 && p.code !== "too-many" ? h("p", null, t("Next try in {seconds} s.", { seconds: until(p.retryAt) })) : null,
        state.pending && state.connection ? h("p", null, pendingText()) : null,
        view.extra ? h("p", null, view.extra) : null,
        busy.has("signIn") && buttons.some(([, act]) => act === "signIn") ? h("p", { role: "status" }, t("Finish signing in in your browser, then come back here.")) : null,
        p.detail ? h("small", null, p.detail) : null,
        key ? keyBox("problem") : null,
        buttons.length || key ? h("div", { class: "spage-acts" },
          buttons.map(([label, act, arg, kind], i) => button(label, act, { arg, kind: kind ?? (i ? "" : "primary") })),
          buttons.some(([, act]) => act === "signIn") ? stopSignIn() : null,
          key ? keyButtons("problem") : null) : null);
    }

    // -------------------------------------------------------------- connecting
    const online = () => state.setup ?? {};
    /** The steps of the chosen way in; one decision each. */
    function route() {
      if (simple()) return ["place", "connect", "notes"];
      if (!memory.role) return ["start"];
      const check = memory.place === "server" && online().server && !online().server.trusted && !online().server.matchesLink ? ["check"] : [];
      return memory.role === "first" ? ["start", "place", "connect", ...check, "notes"] : ["start", "connect", ...check, "notes"];
    }
    function step() {
      const all = route();
      if (all.includes(memory.step)) return memory.step;
      return (memory.step = memory.step === "check" && online().server ? "notes" : all[all.length > 1 && memory.role && !simple() ? 1 : 0]);
    }
    const go = (name) => {
      memory.step = name;
      focusHeading = true;
      if (name === "notes") actions.count?.(); // the page may have been open for a while
    };
    const usesLink = () => memory.role === "other" && memory.place === "server" && memory.via !== "code";
    const needsKey = () => !simple() && memory.role === "other" && !usesLink() && (!state.key?.value || memory.otherKey);
    function connectReady() {
      if (memory.place === "drive") return Boolean(online().google?.signedIn) && (!needsKey() || isKey(memory.key));
      if (memory.place === "folder") return Boolean(online().folder?.path) && (!needsKey() || isKey(memory.key));
      if (usesLink()) return isLink(memory.link);
      return isAddress(memory.address) && isCode(memory.code) && (!needsKey() || isKey(memory.key));
    }
    /** What the caller gets when it checks a server or connects. */
    const form = () => ({
      place: memory.place, role: simple() ? null : memory.role,
      link: usesLink() ? String(memory.link ?? "").trim() : null,
      address: usesLink() ? null : String(memory.address ?? "").trim() || null,
      code: usesLink() || memory.place !== "server" ? null : String(memory.code ?? "").trim() || null,
      key: needsKey() ? String(memory.key ?? "").trim() : null,
      access: memory.accessId || memory.accessSecret ? { id: String(memory.accessId ?? "").trim(), secret: memory.accessSecret ?? "" } : null,
      deviceName: String(memory.name ?? state.device?.name ?? "").trim(),
    });

    const field = (name, label, { placeholder = "", help, mono, secret, count, wrong } = {}) => {
      const hidden = secret && memory.reveal !== name;
      return h("div", { class: "spage-field", "data-k": `field-${name}` },
        h("label", { for: `spage-${name}` }, label, count ? h("span", null, count) : null),
        h("div", null,
          h("input", {
            class: "spage-input", id: `spage-${name}`, name, type: hidden ? "password" : "text", value: memory[name] ?? "", placeholder,
            autocomplete: "off", autocapitalize: "off", spellcheck: "false", "data-mono": mono, "data-field": name,
            "aria-invalid": wrong ? "true" : null, "aria-describedby": [wrong ? `spage-${name}-wrong` : "", help ? `spage-${name}-help` : ""].filter(Boolean).join(" ") || null,
          }),
          secret && memory[name] ? button(hidden ? t("Show") : t("Hide"), "reveal", { arg: name }) : null),
        wrong ? h("small", { class: "spage-bad", id: `spage-${name}-wrong`, role: "alert" }, wrong) : null,
        help ? h("small", { id: `spage-${name}-help` }, help) : null);
    };
    const keyField = () => field("key", t("Encryption key"), {
      placeholder: "XXXXX-XXXXX-…", mono: true, secret: true, count: `${compact(memory.key).length} / 52`,
      wrong: isLink(memory.key) ? t("This is a link. Choose “I have a link” instead.") : compact(memory.key).length > 52 ? t("The key has 52 characters. Check that you pasted only the key.") : null,
      help: [t("The long one, 52 characters. On a connected device open"), " ", keyPath(), memory.place === "server" ? [". ", t("The server panel can't show it, because the server doesn't know it.")] : null],
    });

    function option(name, value, iconName, title, text, checked) {
      return h("label", { class: "spage-opt nb-radio", "data-k": `opt-${value}` },
        h("input", { type: "radio", class: "nb-radio-box", name: `spage-${name}`, id: `spage-${name}-${value}`, value, checked, "data-pick": name }),
        icon(iconName), h("span", null, h("b", null, title), h("small", null, text)));
    }
    const placeText = (place) => simple()
      ? { drive: t("A folder on your Google account that all your computers can open."), folder: t("A folder all your computers can see, for example on a NAS or network drive.") }[place]
      : { server: t("A Notible server you run yourself. It stores your notes but can't read them."), drive: t("Your own Google account. The notes are encrypted before they get there."), folder: t("A folder all your computers can see, for example on a NAS or network drive. The notes are encrypted.") }[place];
    const places = () => state.places ?? ["server", "drive", "folder"];

    /** Where the other device syncs, on one line, so Drive and folder users see their way at once. */
    const placeSwitch = () => places().length < 2 ? null : h("div", { class: "spage-part" },
      h("p", { id: "spage-where" }, t("Where does your other device sync?")),
      h("div", { class: "nb-segmented", role: "group", "aria-labelledby": "spage-where" },
        places().map((place) => h("button", { type: "button", id: `spage-way-${place}`, "aria-pressed": String(memory.place === place), "data-act": "pickWay", "data-arg": place }, placeName(place)))),
      h("small", null, t("Not sure? On that device open Settings → Sync: the second box shows it.")));

    /** Every way to a server that isn't on this network. None needs more than the address, except Cloudflare Access. */
    function outside() {
      const open = Boolean(memory.outsideOpen);
      return h("div", { class: "spage-part", "data-k": "outside" },
        linkButton(t("Connecting from outside your home?"), "toggleOutside", { name: "next", expanded: open }),
        open ? list(
          ["muted", rich(t("**Tailscale, WireGuard or ZeroTier:** turn it on on this device and type the address the server has there."))],
          ["muted", rich(t("**Your own domain** (Caddy, Traefik, nginx, Nginx Proxy Manager, Cloudflare Tunnel): its address is enough."))],
          ["muted", rich(t("**Cloudflare Access in front of the server:** it also needs a service token, below."))]) : null,
        open ? accessFields() : null);
    }
    function accessFields() {
      const open = Boolean(memory.accessOpen);
      return h("div", { class: "spage-part", "data-k": "access" },
        linkButton(usesLink() ? t("The server is behind Cloudflare Access") : t("Add a service token"), "toggleAccess", { name: "next", expanded: open }),
        open ? h("div", { class: "spage-two" },
          field("accessId", t("Client ID")), field("accessSecret", t("Client secret"), { secret: true })) : null,
        open ? h("small", null, t("A service token for this device. Windows keeps it protected together with the connection.")) : null);
    }
    function addressField() {
      const found = online().found;
      return h("div", { class: "spage-part", "data-k": "address" },
        field("address", t("Server address"), {
          placeholder: "https://notible.local:7443",
          wrong: memory.address && memory.touched?.address && !isAddress(memory.address) ? t("The address starts with https://") : null,
        }),
        h("div", { class: "spage-acts", role: "status" },
          linkButton(busy.has("findServers") ? t("Looking…") : t("Find the server on this network"), "findServers", { name: "server" }),
          (found ?? []).map((server) => button(`${server.name} · ${server.origin.replace(/^https:\/\//, "")}`, "useServer", { arg: server.origin })),
          found && !found.length ? h("small", null, t("No server answered. Type its address instead. In Docker this search needs host networking.")) : null));
    }
    const codeField = () => field("code", t("Connection code"), {
      placeholder: "XXXX-XXXX", mono: true,
      wrong: isLink(memory.code) ? t("This is a link. Choose “I have a link” instead.") : null,
      help: memory.role === "first"
        ? [t("8 characters. In the server panel open"), " ", path(t("Devices"), t("Add a device")), ". ", t("It works once, for 10 minutes.")]
        : [t("8 characters, from the server panel or from a connected device."), " ", t("It works once, for 10 minutes.")],
    });

    function connectStep() {
      const { place } = memory;
      const google = online().google ?? {};
      const folder = online().folder ?? {};
      const parts = [];
      if (place === "drive") {
        parts.push(google.signedIn
          ? [list(["ok", google.account ? t("Signed in: {account}", { account: google.account }) : t("Signed in to Google.")]), linkButton(t("Use another account"), "signOut", { name: "drive" })]
          : h("div", { class: "spage-acts" }, button(t("Sign in with Google"), "signIn", { kind: "primary" }), stopSignIn()),
        h("p", { role: "status" }, busy.has("signIn")
          ? t("Finish signing in in your browser, then come back here.")
          : t("Your browser opens for this. The notes go to a visible “Notible Sync” folder on your Drive.")));
        parts.push(h("small", null, t("Images in notes travel only while Sync may read them: Settings → Plugins → Access.")));
      } else if (place === "folder") {
        parts.push(folder.path
          ? h("div", { class: "spage-acts" }, h("span", { class: "spage-key" }, folder.path), button(t("Choose another folder"), "chooseFolder"))
          : h("div", { class: "spage-acts" }, button(t("Choose the folder"), "chooseFolder", { kind: "primary" })),
        h("small", null, memory.role === "other" ? t("Choose the same folder as on the other device.") : t("Every computer you want to sync must be able to open it.")));
      } else if (usesLink()) {
        parts.push(steps(
          [t("On the device that already syncs, open"), " ", addPath()],
          t("Copy the link and move it safely, for example with a password manager or a USB stick."),
          t("Paste it here.")),
        field("link", t("Connection link"), {
          placeholder: "notible://pair…", secret: true,
          wrong: memory.link && !isLink(memory.link) ? (isCode(memory.link) ? t("This is a code, not a link. Choose “I have a code and key” below.") : t("The link starts with notible://pair. Copy all of it.")) : null,
          help: t("The link contains your encryption key, so don't share it with anyone else. It works once, for 10 minutes."),
        }),
        h("p", null, t("No link?"), " ", linkButton(t("I have a code and key"), "pickVia", { arg: "code" })));
      } else {
        parts.push(memory.role === "other" ? linkButton(t("I have a link"), "pickVia", { arg: "link", name: "link" }) : null, addressField(), outside(), codeField(),
          memory.role === "first" ? h("small", null, t("Do you have a NAS? With a server you don't choose its folder here. Set the NAS up on the server, for its files and backups.")) : null);
      }
      if (!usesLink() && !simple() && memory.role === "other") {
        parts.push(!needsKey()
          ? h("p", null, t("This device already has an encryption key and will use it."), " ", linkButton(t("Use another key"), "otherKey"))
          : keyField());
      }
      if (usesLink() && (memory.accessOpen || online().problem?.code === "no-server")) parts.push(accessFields());
      return parts;
    }

    function checkStep() {
      const server = online().server ?? {};
      return [
        h("p", null, t("You are connecting to:"), " ", h("b", null, [server.name || t("Notible server"), server.version].filter(Boolean).join(" ")), ", ", server.origin),
        h("p", null, t("Compare this certificate fingerprint with the one in the server panel, under Devices → Add a device:")),
        h("div", { class: "spage-key" }, server.fingerprint),
        h("label", { class: "spage-opt" },
          h("input", { type: "checkbox", class: "nb-check", id: "spage-same", checked: Boolean(memory.same), "data-pick": "same" }),
          h("span", null, h("b", null, t("The fingerprints are the same")), h("small", null, t("If they differ, don't connect: it may be another server. Notible remembers the fingerprint and stops syncing if it changes.")))),
      ];
    }

    function notesStep() {
      const { place, role } = memory;
      const local = state.local ? t("**On this device:** {items}.", { items: counted(state.local) }) : t("Counting the notes on this device…");
      const backup = h("section", { class: "spage-note", "data-tone": "info", "data-k": "backup" },
        h("strong", null, icon("info"), h("span", null, t("Back up first"))),
        h("p", null, rich(t("It lets you go back to how your notes are now. Open **Settings → Backups and recovery** and create a backup.")), state.lastBackup ? [" ", t("Last backup: {when}.", { when: when(state.lastBackup) })] : null),
        actions.openBackups ? h("div", { class: "spage-acts" }, button(t("Open Backups"), "openBackups")) : null);
      const trust = online().server?.trusted ? ["ok", t("The server's certificate is checked by a trusted authority.")] : online().server?.matchesLink ? ["ok", t("The server's certificate matches your link.")] : null;
      const moving = online().movingFrom ? ["warn", rich(t("**You are changing the place.** Sync all your devices first and stop editing. This device syncs once more before the change. The old data stays where it is, but gets no more changes."))] : null;
      const both = ["ok", rich(t("**Different notes** all stay, from both sides, even with the same title."))];
      const same = ["ok", rich(t("**The same note changed in two places:** the newer one wins. The older may stay beside it as a conflict copy."))];
      let points;
      if (simple()) {
        points = [["ok", rich(local)], moving, both, same,
          ["warn", place === "folder"
            ? rich(t("**Anyone with access to this folder can read and change your notes.** The encryption key is stored next to them."))
            : rich(t("**Anyone who can open this Google account can read, change and permanently delete your notes**, on every device. The encryption key is on the same Drive, and Google could use it too."))],
          ["muted", t("To keep the key only on your own devices, use the Notible Sync plugin instead.")]];
      } else if (role === "first") {
        points = [["ok", rich(local)], trust, ["ok", t("We encrypt them here and send them. They also stay on this device.")],
          state.key?.value ? ["ok", t("This device keeps the encryption key it already has. Your other devices need the same one.")] : ["ok", t("We create an encryption key. You save it right after this.")],
          ["warn", t("The version history of your notes stays only on this device.")], moving];
      } else {
        points = [["ok", rich(local)], trust, both, same,
          ["warn", rich(t("**Deleted items** may come back as copies the first time, if they had unsynced changes. What is in the Trash stays there. A device with an older version of Sync does this for notes only, so update Sync there first."))],
          ["warn", rich(t("**After that, deleting applies everywhere:** what you delete here also goes from your other devices."))], moving];
      }
      return [
        role === "first" && !simple() ? null : backup,
        list(...points),
        simple() && online().problem?.code !== "empty" ? h("div", { class: "spage-part", "data-k": "first-computer" },
          h("p", null, t("Is this the first computer you sync? Then there is nothing to merge with yet.")),
          h("div", { class: "spage-acts" }, button(t("This is my first computer"), "goFirst", { off: busy.has("connect") || online().busy }))) : null,
        // NO-432: the choice of the leading version goes here, between what
        // happens and the button. Not built; an empty slot takes no space.
        role === "other" ? h("div", { "data-slot": "leading-version", hidden: true }) : null,
        h("div", { class: "spage-field" }, h("label", { for: "spage-name" }, t("This device's name")),
          h("div", null, h("input", { class: "spage-input", id: "spage-name", type: "text", maxlength: 80, value: memory.name ?? state.device?.name ?? "", placeholder: t("For example: Work laptop"), "data-field": "name", autocomplete: "off" })),
          h("small", null, t("Your other devices show it under this name."))),
      ];
    }

    function setupView() {
      const at = step();
      const asked = online();
      const connecting = busy.has("connect") || asked.busy;
      const parts = [];
      if (asked.problem) parts.push(problemCard(asked.problem, true));
      if (at === "start") {
        parts.push(h("section", { class: "spage-part", "data-k": "start" },
          h("h3", { tabindex: "-1" }, asked.movingFrom ? t("Do your other devices already use the new place?") : t("Do you already sync Notible on another device?")),
          h("div", { class: "spage-two" },
            h("button", { type: "button", class: "spage-tile", "data-act": "pickRole", "data-arg": "other" }, icon("link"), h("b", null, t("Yes, connect this device")), h("small", null, places().includes("server") ? t("With a link, a code, Google Drive or a shared folder") : t("Through Google Drive or a shared folder"))),
            h("button", { type: "button", class: "spage-tile", "data-act": "pickRole", "data-arg": "first" }, icon(deviceIcon(state.device?.kind)), h("b", null, t("No, this is the first")), h("small", null, asked.movingFrom && keyValue() ? t("You choose a place, and your encryption key stays the same") : t("You choose a place and create an encryption key")))),
          h("p", null, asked.movingFrom === "server" ? t("Same server, new address? Choose Yes. Your encryption key stays the same.") : t("The same notes on all your devices, encrypted before they leave this one.")),
          asked.canCancel ? h("div", { class: "spage-acts" }, button(t("Cancel"), "cancelSetup")) : null));
        return parts;
      }
      const titles = {
        place: simple() ? t("Where should your computers meet?") : t("Where should your notes be shared?"),
        connect: memory.place === "drive" ? t("Connect your Google account") : memory.place === "folder" ? t("Choose the shared folder") : memory.role === "first" ? t("Connect to your server") : t("Connect this device"),
        check: t("Is this really your server?"),
        notes: memory.role === "first" && !simple() ? t("What we will send") : t("What happens to your notes"),
      };
      const known = at !== "place" && memory.place && !(usesLink() && !isLink(memory.link));
      parts.push(h("div", { class: "spage-map", "data-small": true, "data-k": "map-setup" },
        h("div", { class: "spage-tile" }, icon(deviceIcon(state.device?.kind)), h("b", null, deviceName()), state.device?.name ? h("small", null, t("this device")) : null),
        h("div", { class: "spage-wire", "data-tone": connecting ? "busy" : "off" }, icon(connecting ? "sync" : "dot")),
        h("div", { class: "spage-tile", "data-empty": !known }, icon(known ? memory.place : "server"), h("b", null, known ? placeName(memory.place) : t("Shared place")), h("small", null, connecting ? t("connecting…") : t("not connected yet")))));
      const content = at === "place" ? [
        h("div", { class: "spage-part", role: "radiogroup", "aria-label": titles.place }, places().map((place) => option("place", place, place, placeName(place), placeText(place), memory.place === place))),
        h("p", null, simple() ? t("Each computer uses one place at a time. On your other computers choose the same one, there is nothing else to connect.") : t("Each device uses one place at a time, and all your devices need the same one.")),
      ] : at === "connect" ? [memory.role === "other" ? placeSwitch() : null, connectStep()] : at === "check" ? checkStep() : notesStep();
      const checking = busy.has("checkServer");
      const ready = at === "place" ? Boolean(memory.place) : at === "connect" ? connectReady() : at === "check" ? Boolean(memory.same) : true;
      const label = at === "notes" ? (memory.role === "first" && !simple() ? t("Connect and send") : t("Connect and merge")) : t("Next");
      const says = connecting ? (typeof asked.busy === "string" ? asked.busy : t("Connecting…")) : checking ? t("Checking the server…") : at === "notes" ? t("Nothing has changed yet.") : "";
      parts.push(h("form", { class: "spage-part", "data-k": `step-${at}`, novalidate: true },
        h("h3", { tabindex: "-1" }, titles[at]), content,
        h("div", { class: "spage-acts spage-foot" },
          route().indexOf(at) > 0 ? button(t("Back"), "back", { off: connecting }) : null,
          asked.canCancel ? button(t("Cancel"), "cancelSetup", { off: connecting }) : null,
          h("small", { class: "spage-gap", role: "status" }, says),
          h("button", { type: "submit", class: "nb-button nb-button-primary", disabled: !ready, "aria-disabled": connecting || checking ? "true" : null }, label))));
      return parts;
    }

    // --------------------------------------------------------------- connected
    const waitingItems = () => state.waiting ?? [];
    /** The answer to "does it work, and when did it last sync", in words. */
    function status() {
      const { problem, transfer } = state;
      const last = state.lastSync ? t("Last sync: {when}, {ago}.", { when: when(state.lastSync), ago: ago(state.lastSync) }) : t("This device hasn't synced yet.");
      if (state.blocked) return { tone: "bad", icon: "pause", title: t("Sync is paused"), text: last };
      if (transfer && !problem) return { tone: "busy", icon: "sync", title: state.connection.role === "first" ? t("Sending your notes") : t("Merging your notes"), text: t("Keep Notible open. If you close it, this continues when you open it again.") };
      if (problem) {
        if (problem.code === "moved") return { tone: "warn", icon: "warn", title: t("Your devices use different places"), text: last };
        if (["unread", "last-sync", "unfinished", "note-open", "too-large"].includes(problem.code) || (problem.code === "folder-denied" && problem.access === "read")) return { tone: "warn", icon: "warn", title: t("Not everything is synced"), text: last };
        const soft = ["offline", "too-many", "clock", "folder-busy", "google-not-signed-in", "key-file"].includes(problem.code);
        return { tone: soft ? "warn" : "bad", icon: soft ? "pause" : "cross", title: problem.code === "offline" || problem.code === "too-many" ? t("Waiting for the connection") : soft ? t("Not everything is synced") : t("Sync has stopped"), text: last };
      }
      if (state.syncing) return { tone: "busy", icon: "sync", title: t("Syncing…"), text: last };
      if (!state.lastSync) return { tone: "off", icon: "dot", title: t("Ready to sync"), text: last };
      if (waitingItems().length) return { tone: "warn", icon: "warn", title: plural(WAITING, waitingItems().length), text: last };
      const pending = state.pending ? pendingText() : null;
      return { tone: "ok", icon: "check", title: pending ? t("Sync works") : t("Everything is synced"), text: [last, pending, state.settings?.auto === false ? t("Automatic sync is off.") : null].filter(Boolean).join(" ") };
    }

    function waitingCard() {
      const items = waitingItems();
      if (!items.length) return null;
      const groups = new Map();
      for (const item of items) {
        const id = item.reason === "plugin" ? `plugin:${item.plugin ?? ""}` : item.reason;
        groups.set(id, [...(groups.get(id) ?? []), item]);
      }
      const reasons = {
        conflict: (g) => [h("b", null, plural(CONFLICTS, g.length)), t("The newer version was kept and the other one is beside it as a conflict copy.")],
        open: () => [h("b", null, t("Open in the editor")), t("Close the note or open another one, and it syncs.")],
        "image-missing": () => [h("b", null, t("The image file is missing")), t("It is no longer on this device, so it can't be sent. Add the image to the note again, or delete it there.")],
        "image-type": () => [h("b", null, t("This kind of image can't be synced")), t("It stays on this device. Save it as PNG or JPG and add it to the note again.")],
        "image-refused": () => [h("b", null, t("The image couldn't be sent")), t("All other images were sent. We try this one again on every sync.")],
        "image-access": () => [h("b", null, t("Sync isn't allowed to read your images")), t("Allow it in Settings → Plugins → Access.")],
        clock: (g) => [h("b", null, t("Written with a wrong clock")), fixClock(g)],
        space: () => [h("b", null, t("No room for this plugin's data here")), t("Free space in that plugin's data, and the rest arrives.")],
        refused: (g) => [h("b", null, t("These changes couldn't be saved here")), [t("They are still on the device they come from, and we try again on every sync."), " ", g[0].detail ?? ""]],
        images: (g) => [h("b", null, t("Images couldn't be checked")), [t("Your notes synced without them. We try again on every sync."), " ", g[0].detail ?? ""]],
        copy: () => [h("b", null, t("A conflict copy couldn't be checked")), t("The original note is still on this device. We try again on every sync.")],
        changing: () => [h("b", null, t("Other devices were syncing at the same moment")), t("A deletion from there waits, so that no edit is lost. The next sync settles it.")],
        rejected: () => [h("b", null, t("Not accepted")), t("This item is damaged or newer than this Notible. It stays on the device it came from.")],
      };
      const rows = [...groups].map(([id, group]) => {
        const plugin = group[0].plugin || t("missing");
        const [title, text] = id.startsWith("plugin:")
          ? [h("b", null, plural(NEEDS, group.length, { plugin })), t("Turn that plugin on or install it here, and they arrive.")]
          : (Object.hasOwn(reasons, id) ? reasons[id] : reasons.rejected)(group);
        const act = id.startsWith("plugin:") || id === "image-access" ? button(t("Open Plugins"), "openPlugins", { arg: group[0].pluginId }) : id === "conflict" && actions.reviewConflicts ? button(t("Review"), "reviewConflicts") : null;
        return h("div", { class: "spage-row", "data-k": `wait-${id}`, "data-reason": id }, h("div", null, title, group.some((item) => item.name) ? h("small", null, itemNames(group.filter((item) => item.name || !["refused", "images", "copy"].includes(item.reason)))) : null, h("small", null, text)), act);
      });
      return h("section", { class: "spage-note", "data-tone": "warn", "data-k": "waiting" },
        h("strong", null, icon("warn"), h("span", null, t("What is waiting, and why"))),
        h("p", { class: "spage-safe" }, icon("check"), h("span", null, state.problem ? t("Nothing was lost. These items are still where they were written.") : t("Nothing was lost. Everything else is synced."))),
        h("div", { class: "spage-rows" }, rows));
    }

    /** The key comes first and in full, before anything can remove the last copy (NO-463). */
    function saveKeyCard() {
      if (!keyValue() || state.key.saved !== false || state.blocked) return null;
      const later = memory.keyLater;
      return h("section", { class: "spage-note", "data-tone": "warn", "data-k": "save-key" },
        h("strong", null, icon("key"), h("span", null, later ? t("Your encryption key isn't saved yet") : t("Save your encryption key now"))),
        later ? null : h("div", { class: "spage-key", "data-secret": true }, keyValue()),
        h("p", null, rich(t("Keep it in a password manager or on paper. **Nobody can recover it for you.** Without it and without a connected device, nobody can open the data {where}.", { where: where() }))),
        h("div", { class: "spage-acts" }, later ? button(t("Show the key"), "keyNow", { kind: "primary" }) : [button(t("I saved the key"), "keySaved", { kind: "primary" }), copyButton("key", t("Copy key")), button(t("Remind me later"), "keyLater")]));
    }

    const disclosure = (id, title, text, inside) => {
      const open = memory.open === id;
      return h("div", { "data-k": `row-${id}` },
        h("button", { type: "button", class: "spage-row spage-row--open", id: `spage-row-${id}`, "aria-expanded": String(open), "aria-controls": `spage-in-${id}`, "data-act": "open", "data-arg": id }, h("span", null, h("b", null, title), h("small", null, text)), icon("next")),
        open ? h("div", { class: "spage-inside", id: `spage-in-${id}` }, inside()) : null);
    };
    const toggle = (name, title, text, on, extra) => h("div", { class: "spage-row", "data-k": `set-${name}` },
      h("div", null, h("b", { id: `spage-${name}-label` }, title), h("small", { id: `spage-${name}-text` }, text)), extra,
      h("label", { class: "core-switch" }, h("input", { type: "checkbox", role: "switch", id: `spage-${name}`, checked: on, "data-set": name, "aria-labelledby": `spage-${name}-label`, "aria-describedby": `spage-${name}-text` }), h("span", { "aria-hidden": "true" })));

    function keyInside() {
      return [
        h("p", null, t("Without it nobody can read your data {where}. You need it to add a device by code, and to get back to your data if you lose this computer. Nobody can recover it for you.", { where: where() })),
        keyBox("row"), h("div", { class: "spage-acts" }, keyButtons("row")),
        h("small", null, t("Windows protects the key on this computer. Save it before going back to an older Notible, which will ask you to connect again.")),
      ];
    }
    function placeInside() {
      const c = state.connection;
      const fact = (name, value) => (value ? h("div", null, h("dt", null, name), h("dd", null, value)) : null);
      const facts = c.place === "server" ? [
        fact(t("Address"), c.address), fact(t("Server"), [c.name, c.version].filter(Boolean).join(" ")),
        fact(t("Certificate"), c.fingerprint ? t("Its own, fingerprint {fingerprint}", { fingerprint: c.fingerprint }) : t("Checked by a trusted authority")),
      ] : c.place === "drive" ? [fact(t("Account"), c.account), fact(t("Folder"), simple() ? "Notible Sync Simple" : "Notible Sync")] : [fact(t("Folder"), c.path)];
      if (state.lastResult) facts.push(fact(t("Last sync"), state.lastResult));
      return [
        h("dl", { class: "spage-facts", style: "margin:0" }, facts),
        c.place === "drive" ? h("small", null, t("Images in notes travel only while Sync may read them: Settings → Plugins → Access.")) : null,
        h("div", { class: "spage-acts" }, button(t("Check connection"), "retry"), state.canChangePlace === false ? null : button(t("Change place…"), "openMove"), c.place === "drive" ? button(t("Sign out of Google"), "signOut", { kind: "danger" }) : null),
        c.place === "drive" ? h("small", null, [simple() ? t("Signing out stops sync here. Your notes stay on this device.") : t("Signing out stops sync here. Your notes and encryption key stay on this device."), " ", t("It also ends Notible's access at Google, so your other devices may have to sign in again.")]) : null,
      ];
    }
    const simpleWarning = () => simple() && h("p", { "data-k": "simple-warning" }, state.connection.place === "folder"
      ? t("Anyone with access to this folder can read and change your notes.")
      : t("Anyone who can open this Google account can read, change and permanently delete your notes, on every device."));

    function connectedView() {
      const c = state.connection;
      const s = status();
      const moving = Boolean(state.transfer) || ["unfinished", "note-open"].includes(state.problem?.code);
      const tab = memory.tab === "place" ? "place" : "me";
      // Paused: there is nothing under the boxes to switch, so they are only a picture.
      const box = (name, ...inside) => (state.blocked ? h("div", { class: "spage-tile" }, inside)
        : h("button", { type: "button", class: "spage-tile", id: `spage-tab-${name}`, "aria-pressed": String(tab === name), "data-act": "tab", "data-arg": name }, inside, h("small", { class: "spage-more" }, name === "me" ? t("Settings") : t("Details"))));
      const parts = [
        h("div", { class: "spage-map", "data-k": "map" },
          box("me", icon(deviceIcon(state.device?.kind)), h("b", null, deviceName()), state.device?.name ? h("small", null, t("this device")) : null),
          h("div", { class: "spage-wire", "data-tone": s.tone }, icon(s.icon)),
          box("place", icon(c.place), h("b", null, placeName(c.place)), h("small", null, c.place === "server" ? c.name || String(c.address ?? "").replace(/^https:\/\//, "") : c.place === "drive" ? c.account || "Notible Sync" : c.path))),
        h("section", { class: "spage-status", "data-tone": s.tone, "data-k": "status" }, icon(s.icon),
          h("div", { role: "status" }, h("strong", null, s.title), h("small", null, s.text)),
          state.blocked || state.problem || state.transfer ? null : button(t("Sync now"), "syncNow", { kind: "primary", off: state.syncing })),
      ];
      if (state.problem) parts.push(problemCard(state.problem));
      if (state.transfer) {
        const { sent, total, waitUntil } = state.transfer;
        parts.push(h("section", { class: "spage-part", "data-k": "transfer" },
          total ? h("div", { class: "spage-bar", role: "progressbar", "aria-label": t("Images sent"), "aria-valuemin": 0, "aria-valuemax": total, "aria-valuenow": sent ?? 0 }, h("i", { style: `width:${Math.round(100 * (sent ?? 0) / total)}%` })) : null,
          total ? h("p", null, t("Images sent: {sent} of {total}.", { sent: sent ?? 0, total })) : null,
          waitUntil && until(waitUntil) > 0 ? h("p", null, t("The server asked us to wait. We go on in {seconds} s.", { seconds: until(waitUntil) })) : null));
      }
      parts.push(saveKeyCard(), waitingCard());
      if (state.blocked) return parts;

      const devices = state.devices ?? [];
      parts.push(h("section", { class: "spage-part", "data-k": "devices" },
        h("h4", null, t("Other devices")),
        h("div", { class: "spage-others" },
          devices.map((d) => h("div", { class: "spage-tile", "data-k": `device-${d.id}` }, icon(deviceIcon(d.kind)), h("b", null, d.name || t("Unnamed device")), h("small", null, d.movedTo ? t("now syncs somewhere else") : d.lastSeen ? t("sent changes {when}", { when: when(d.lastSeen) }) : t("hasn't sent changes yet")))),
          simple()
            ? h("div", { class: "spage-tile", "data-empty": true, "data-k": "add" }, icon("plus"), h("b", null, t("Another computer")), h("small", null, t("Choose the same place on it. That's all.")))
            : h("button", { type: "button", class: "spage-tile", id: "spage-add", "data-empty": true, "data-k": "add", "data-act": "openAdd", disabled: moving }, icon("plus"), h("b", null, t("Add a device")), h("small", null, moving ? t("when the first transfer is done") : c.place === "server" ? t("shows a link") : t("shows the steps")))),
        devices.length ? null : h("small", null, t("No other device has sent anything yet."))),
      simpleWarning());

      if (tab === "place") {
        parts.push(h("section", { class: "spage-part", "data-k": "tab-place" }, h("h4", null, placeName(c.place)), placeInside()));
      } else {
        const { auto = true, minutes = 15, notices = true } = state.settings ?? {};
        parts.push(h("section", { class: "spage-part", "data-k": "tab-me" }, h("h4", null, deviceName()), h("div", { class: "spage-rows" },
          keyValue() ? disclosure("key", t("Encryption key"), t("Save it before you need it"), keyInside) : null,
          toggle("auto", t("Sync automatically"), t("When Notible starts, a minute after a change, and at least every so many minutes"), auto,
            h("input", { class: "spage-input", type: "number", min: 1, max: 1440, id: "spage-minutes", value: String(memory.minutes ?? minutes), "data-field": "minutes", "data-set": "minutes", disabled: !auto, "aria-label": t("Minutes between syncs") })),
          toggle("notices", t("Tell me about merged changes"), t("When a version from another device won, a deleted note came back, or a conflict copy was made"), notices),
          h("div", { class: "spage-row", "data-k": "set-name" }, h("div", null, h("b", null, h("label", { for: "spage-device-name", style: "font:inherit;color:inherit" }, t("This device's name"))), h("small", null, t("Your other devices show it under this name."))),
            h("input", { class: "spage-input", type: "text", "data-name": true, id: "spage-device-name", maxlength: 80, value: memory.rename ?? state.device?.name ?? "", "data-field": "rename", "data-set": "name", autocomplete: "off" })),
          h("div", { class: "spage-row", "data-k": "set-disconnect" }, h("div", null, h("b", null, t("Disconnect this device")), h("small", null, simple() ? t("Your notes stay here and sync stops.") : t("Your notes stay here. The encryption key is removed from this device."))),
            button(t("Disconnect…"), "openDisconnect", { kind: "danger" })))));
      }
      return parts;
    }

    // ----------------------------------------------------------------- dialogs
    const qr = ({ size, cells }) => {
      let d = "";
      for (let i = 0; i < cells.length; i += 1) if (cells[i] === "1" || cells[i] === 1) d += `M${i % size} ${Math.floor(i / size)}h1v1h-1z`;
      // A QR code scans only as real black on white, in either theme.
      const paper = h("path", { d: `M-4 -4h${size + 8}v${size + 8}h-${size + 8}z` });
      paper.setAttribute("fill", "white");
      const ink = h("path", { d });
      ink.setAttribute("fill", "black");
      return h("svg", { class: "spage-qr", viewBox: `-4 -4 ${size + 8} ${size + 8}`, role: "img", "aria-label": t("QR code with the connection link") }, paper, ink);
    };
    const dialogs = {
      add: {
        title: () => t("Add a device"),
        view: () => {
          const { place } = state.connection;
          if (place !== "server") return [
            h("p", null, t("The new device needs the same place and your encryption key. There is no link for this.")),
            steps(t("Copy the key and move it safely to the new device."), [t("There, open"), " ", path(t("Settings"), t("Sync"))],
              rich(t("Choose **Yes, connect this device**, then **{place}**.", { place: placeName(place) })), t("Paste the key.")),
            keyBox("add"), h("div", { class: "spage-acts" }, copyButton("key", t("Copy key"), "primary"), button(memory.showKey === "add" ? t("Hide key") : t("Show key"), "toggleKey", { arg: "add" })),
            list(["warn", t("Whoever has the key and access to this place can read your notes.")]),
          ];
          const invite = state.invite ?? {};
          if (invite.problem) {
            const old = invite.problem.code === "server-no-invite";
            return [h("section", { class: "spage-note", "data-tone": "warn" }, h("div", { role: "alert" }, h("strong", null, icon("warn"), h("span", null, old ? t("This server can't make links yet") : t("The server didn't make a link")))),
              h("p", null, old ? t("Links need Notible Server 1.0 or later. Until you update it, use a code and your encryption key.") : invite.problem.detail || t("Check the connection and try again, or use a code and your encryption key.")),
              old ? null : h("div", { class: "spage-acts" }, button(t("Try again"), "createInvite", { kind: "primary" }))),
            steps([t("In the server panel open"), " ", path(t("Devices"), t("Add a device")), " ", t("and create a code.")], rich(t("On the new device choose **Yes, connect this device**, then **I have a code and key**.")), [t("The key is here:"), " ", keyPath()])];
          }
          if (!invite.link) return [h("p", { role: "status" }, t("Making a link…"))];
          const left = invite.expiresAt ? until(invite.expiresAt) : null;
          if (left === 0) return [h("p", { role: "status" }, t("This link has expired.")), h("div", { class: "spage-acts" }, button(t("Make a new link"), "createInvite", { kind: "primary" }))];
          return [
            h("p", null, t("This link connects one new device to your notes. It works once."), " ", left ? t("Time left: {time}.", { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` }) : t("It works for 10 minutes.")),
            steps(t("Copy the link and move it safely to the new device."), [t("There, open"), " ", path(t("Settings"), t("Sync"))], rich(t("Choose **Yes, connect this device** and paste the link."))),
            memory.showLink ? h("div", { class: "spage-key", "data-secret": true }, invite.link) : null,
            memory.showLink && invite.qr ? qr(invite.qr) : null,
            h("div", { class: "spage-acts" }, copyButton("link", t("Copy link"), "primary"), button(memory.showLink ? t("Hide link and QR code") : t("Show link and QR code"), "toggleLink")),
            list(["warn", invite.hasKey === false ? t("This device has no encryption key, so the new device will ask for it.") : t("The link contains your encryption key. Whoever has it can read your notes, so don't show it to anyone.")]),
            invite.code ? h("p", null, rich(t("Can't move a link? On the new device choose **I have a code and key**, type the code **{code}** and the encryption key from this page.", { code: invite.code }))) : null,
          ];
        },
        close: () => { memory.showLink = false; call("closeInvite"); },
      },
      disconnect: {
        title: () => t("Disconnect this device?"),
        view: () => [
          list(["ok", t("Your notes stay on this device.")],
            ["ok", t("We send your last changes first.")],
            ["ok", simple() ? t("The shared notes and their encryption key stay {where}, so you can connect again. Your other devices keep syncing.", { where: where() }) : t("The encrypted notes stay {where}. Your other devices keep syncing.", { where: where() })],
            state.connection.place === "server" ? null : ["muted", t("When no device uses them any more, you can delete the “{folder}” folder there.", { folder: simple() ? "Notible Sync Simple" : "Notible Sync" })],
            simple() ? null : ["warn", rich(t("**The encryption key is removed from this device.** You need it to connect again. If no other device has it and you haven't saved a copy, nobody can open the data {where} again.", { where: where() }))]),
          keyValue() ? [keyBox("disconnect"), h("div", { class: "spage-acts" }, keyButtons("disconnect"))] : null,
          h("div", { class: "spage-acts" }, h("span", { class: "spage-gap" }), button(t("Cancel"), "closeDialog", { id: "spage-cancel" }), button(simple() ? t("Disconnect") : t("Disconnect and remove the key"), "disconnect", { kind: "danger" })),
        ],
        open: () => { if (keyValue() && state.key.saved !== true) memory.showKey = "disconnect"; },
      },
      reset: {
        title: () => t("Start over?"),
        view: () => [
          list(["ok", t("Your notes stay on this device.")],
            simple() ? null : ["warn", keyValue() ? t("The saved connection and encryption key are removed from this device. Save the key first: you need it to open the existing data.") : t("The saved connection and encryption key are removed from this device. We can't read the key, so make sure another device has it or you saved a copy.")]),
          keyValue() ? [h("div", { class: "spage-key", "data-secret": true }, keyValue()), h("div", { class: "spage-acts" }, copyButton("key", t("Copy key")))] : null,
          h("div", { class: "spage-acts" }, h("span", { class: "spage-gap" }), button(t("Cancel"), "closeDialog", { id: "spage-cancel" }), button(t("Remove and start over"), "startOver", { kind: "danger" })),
        ],
      },
      move: {
        title: () => t("Change the place?"),
        view: () => [
          list(["ok", t("We sync this device once more before anything changes.")], ["ok", simple() ? t("The shared notes and their encryption key stay {where}.", { where: where() }) : t("The encrypted notes stay {where}. To use them again you need the encryption key you have now.", { where: where() })],
            ["warn", t("Sync all your devices first and stop editing. Then change the place on each of them, because the old place gets no more changes.")]),
          h("div", { class: "spage-acts" }, h("span", { class: "spage-gap" }), button(t("Cancel"), "closeDialog", { id: "spage-cancel" }), button(t("Choose a new place"), "changePlace", { kind: "primary" })),
        ],
      },
    };
    function openDialog(name) {
      if (dialog || !modal) return;
      dialogs[name].open?.();
      const own = { name, body: null, handle: null };
      dialog = own;
      own.handle = modal({
        title: dialogs[name].title(),
        mount: ({ container: place }) => {
          own.body = doc.createElement("div");
          own.body.className = "spage";
          own.body.setAttribute("data-dialog", name);
          listen(own.body);
          place.append(own.body);
          paint();
          own.body.querySelector("#spage-cancel")?.focus();
          return { dispose: () => { own.body?.remove(); if (dialog === own) { dialog = null; memory.showKey = null; dialogs[name].close?.(); paint(); } } };
        },
      });
    }
    const closeDialog = () => dialog?.handle?.dispose();

    // ----------------------------------------------------------------- actions
    /** Run a caller's action. The promise it returns only means "finished"; the outcome arrives through update(). */
    async function call(name, arg) {
      if (busy.has(name) || !actions[name]) return;
      if (name === "connect" || name === "checkServer") memory.ledBack = null;
      busy.add(name);
      paint();
      try {
        await actions[name](arg);
      } catch (error) {
        const problem = { code: "unknown", detail: String(error?.message ?? error) };
        state = state.connection ? { ...state, problem } : { ...state, setup: { ...state.setup, problem } };
      } finally {
        busy.delete(name);
        advance();
        paint();
      }
    }
    /** A checked server moves the setup on by itself; a wrong entry leads back to its field. */
    function advance() {
      // Connected: what was typed, a key included, is no longer needed.
      if (state.connection) { if (memory.step) forget(); return; }
      const wrong = online().problem?.code;
      if (!wrong) memory.ledBack = null;
      // Once for each answer, or Next would lead straight back here.
      if (wrong && wrong !== memory.ledBack && !busy.has("connect") && !busy.has("checkServer") && (memory.role || (simple() && memory.place)) && ["bad-code", "bad-link", "wrong-key", "key-missing", "link-mismatch", "no-server", "empty", "folder-denied"].includes(wrong)) {
        memory.ledBack = wrong;
        // Something else answered: the token fields are the way on, and stay while the user types.
        if (wrong === "no-server") memory.outsideOpen = memory.accessOpen = true;
        if (memory.step !== "connect") {
          if (wrong === "bad-code" || wrong === "wrong-key") memory.code = "";
          if (wrong === "wrong-key" || wrong === "key-missing") memory.otherKey = true;
          go("connect");
        }
      }
      if (memory.asked !== "server" || busy.has("checkServer")) return;
      if (online().problem) memory.asked = null;
      else if (online().server) { memory.asked = null; go(route().includes("check") ? "check" : "notes"); }
    }
    const commands = {
      pickRole: (role) => { memory.role = role; memory.via = "link"; if (role === "other" && !places().includes(memory.place)) memory.place = places()[0]; go(role === "other" ? "connect" : "place"); if (online().problem) call("dismissProblem"); },
      pickWay: (place) => { memory.place = place; memory.asked = null; if (online().problem) call("dismissProblem"); },
      pickVia: (via) => { memory.via = via; memory.asked = null; focusHeading = true; },
      otherKey: () => { memory.otherKey = true; },
      toggleOutside: () => { memory.outsideOpen = !memory.outsideOpen; },
      toggleAccess: () => { memory.accessOpen = !memory.accessOpen; },
      useServer: (origin) => { memory.address = origin; },
      reveal: (name) => { memory.reveal = memory.reveal === name ? null : name; },
      back: () => { const all = route(); memory.same = false; go(all[Math.max(0, all.indexOf(step()) - 1)]); if (step() === "start") memory.role = null; },
      next: () => {
        const at = step();
        if (at === "connect" && memory.place === "server") { memory.asked = "server"; memory.same = false; call("checkServer", form()); return; }
        if (at === "notes") { call("connect", form()); return; }
        go(route()[route().indexOf(at) + 1]);
        if (online().problem) call("dismissProblem");
      },
      // Knowingly the first one here, with the key that was typed or kept.
      goFirst: () => { call("connect", { ...form(), role: "first" }); },
      connectWithServerKey: () => { call("connect", { ...form(), replaceKey: true }); },
      tab: (tab) => { memory.tab = tab; },
      open: (id) => { memory.open = memory.open === id ? null : id; memory.showKey = null; },
      toggleKey: (id) => { memory.showKey = memory.showKey === id ? null : id; },
      toggleLink: () => { memory.showLink = !memory.showLink; },
      keyLater: () => { memory.keyLater = true; },
      keyNow: () => { memory.keyLater = false; },
      copy: async (what) => {
        try { await doc.defaultView.navigator.clipboard.writeText(what === "link" ? state.invite.link : keyValue()); said.copied = what; } catch { said.copied = `!${what}`; if (what === "link") memory.showLink = true; }
        setTimeout(() => { said.copied = null; paint(); }, 2500);
      },
      openAdd: () => { openDialog("add"); if (state.connection.place === "server") call("createInvite"); },
      openDisconnect: () => openDialog("disconnect"),
      openReset: () => openDialog("reset"),
      openMove: () => openDialog("move"),
      closeDialog,
      disconnect: (how) => { closeDialog(); forget(); call("disconnect", { anyway: how === "anyway" }); },
      startOver: () => { closeDialog(); forget(); call("startOver"); },
      signOut: (how) => { call("signOut", { anyway: how === "anyway" }); },
      connectAnyway: () => { call("connect", { ...form(), anyway: true }); },
      changePlace: (how) => { closeDialog(); forget(); call("changePlace", { anyway: how === "anyway" }); },
      connectAgain: () => { forget(); call("connectAgain"); },
      connectNewPlace: () => { forget(); call("connectNewPlace"); },
      connectAsNew: () => { forget(); call("connectAsNew"); },
    };
    /** A new setup starts from the caller's `setup.start`, not from old answers. */
    function forget() { for (const name of Object.keys(memory)) if (!["tab", "open"].includes(name)) delete memory[name]; }

    function listen(node) {
      node.addEventListener("click", (event) => {
        const target = event.target.closest?.("[data-act]");
        if (!target || target.disabled || target.getAttribute("aria-disabled") === "true") return;
        const { act, arg } = target.dataset;
        const done = commands[act] ? commands[act](arg) : void call(act, arg);
        Promise.resolve(done).then(paint);
        paint();
      });
      node.addEventListener("submit", (event) => {
        event.preventDefault();
        const next = event.target.querySelector("button[type=submit]");
        if (!next || next.disabled || next.getAttribute("aria-disabled") === "true") return;
        commands.next();
        paint();
      });
      node.addEventListener("input", (event) => {
        const input = event.target;
        const name = input.dataset?.field;
        if (!name) return;
        if (name === "code" || name === "key") {
          const size = name === "code" ? 4 : 5;
          const before = compact(input.value.slice(0, input.selectionStart ?? input.value.length)).length;
          const next = grouped(input.value, size);
          if (next !== input.value) {
            input.value = next;
            const caret = before + Math.max(0, Math.ceil(before / size) - 1);
            input.setSelectionRange(caret, caret);
          }
        }
        memory[name] = input.value;
        if (!state.connection && online().problem) call("dismissProblem");
        if (["address", "code", "link", "accessId", "accessSecret"].includes(name)) memory.asked = null;
        paint();
      });
      node.addEventListener("change", (event) => {
        const input = event.target;
        const { pick, set, field: name } = input.dataset ?? {};
        if (pick === "place") { memory.place = input.value; if (online().problem) call("dismissProblem"); }
        else if (pick === "same") memory.same = input.checked;
        else if (set === "name") { const value = input.value.trim(); delete memory.rename; call("setSetting", { name: value }); }
        else if (set === "minutes") { delete memory.minutes; call("setSetting", { minutes: Math.min(1440, Math.max(1, Math.round(Number(input.value)) || 15)) }); }
        else if (set) call("setSetting", { [set]: input.checked });
        else if (name) memory.touched = { ...memory.touched, [name]: true };
        paint();
      });
    }

    // ---------------------------------------------------------------- painting
    function view() {
      if (state.connection) return connectedView();
      if (state.blocked && state.problem) return [problemCard(state.problem)];
      const from = state.setup?.start;
      if (from && !memory.role && !memory.started) Object.assign(memory, from, { started: true });
      return [state.problem ? problemCard(state.problem) : null, ...setupView()];
    }
    function paint() {
      if (!alive) return;
      const held = doc.activeElement;
      const inside = body.contains(held);
      patchChildren(body, view().flat(Infinity).filter(Boolean));
      if (dialog?.body) patchChildren(dialog.body, dialogs[dialog.name].view().flat(Infinity).filter(Boolean));
      // The control in use is gone, or a new step began: say where we are now.
      if (!dialog && (focusHeading || (inside && !body.contains(held)))) {
        focusHeading = false;
        const heading = body.querySelector("h3") ?? body.querySelector("button:not(:disabled)");
        heading?.focus();
      }
      clearTimeout(timer);
      const counting = [state.problem?.retryAt, state.transfer?.waitUntil, dialog?.name === "add" && state.invite?.expiresAt].some((ms) => ms && until(ms) > 0);
      timer = setTimeout(paint, counting ? 1000 : 30_000);
      timer.unref?.();
    }

    listen(body);
    container.append(root);
    advance();
    paint();
    return {
      update(next) { state = next; advance(); paint(); },
      dispose() { closeDialog(); alive = false; clearTimeout(timer); root.remove(); },
    };
  }

  return { mount, grouped, isLink, isCode, isKey, isAddress };
})();
