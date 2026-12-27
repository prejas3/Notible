import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  Users,
  MonitorSmartphone,
  ScanLine,
  KeyRound,
  ShieldCheck,
  HardDrive,
  Archive,
  Globe,
  SlidersHorizontal,
  ScrollText,
  ArrowUpCircle,
  CircleHelp,
  Sun,
  Moon,
  RefreshCw,
  LogOut,
  TriangleAlert,
  ArrowRight,
  Plus,
  ChevronRight,
  Download,
  Server,
  Clock3,
} from "lucide-react";
import { Button, Toggle, Segmented } from "../../../src/core/ui/Controls.tsx";
import { Select } from "../../../src/core/ui/Select.tsx";
import mark from "../../../public/brand/notible-icon.svg?raw";
import "./panel.css";
import { remaining, alerts } from "./setup.ts";
import qrcode from "qrcode-generator";

const groups = [
  [
    "Server",
    {
      Status: Activity,
      Users,
      Devices: MonitorSmartphone,
      Pairing: ScanLine,
      Tokens: KeyRound,
      Security: ShieldCheck,
    },
  ],
  [
    "Operations",
    {
      Storage: HardDrive,
      Backups: Archive,
      Exposure: Globe,
      Settings: SlidersHorizontal,
      Logs: ScrollText,
      Updates: ArrowUpCircle,
    },
  ],
  ["Support", { Help: CircleHelp }],
];
const pages = Object.assign({}, ...groups.map((g) => g[1]));
// The words Notible uses for the same thing. The key stays: it is in people's links.
const label = (page) => (page === "Pairing" ? "Add a device" : page);
const root = document.querySelector("#root");
const now = () => Date.now();
const time = (v) =>
  v
    ? new Date(v).toLocaleString("en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "Never";
const bytes = (n) =>
  n == null
    ? "Unavailable"
    : n < 1024
      ? n + " B"
      : n < 1048576
        ? (n / 1024).toFixed(1) + " KiB"
        : n < 1073741824
          ? (n / 1048576).toFixed(1) + " MiB"
          : (n / 1073741824).toFixed(2) + " GiB";
const short = (s) => s?.slice(0, 8);
const uptime = (n) =>
  Math.floor(n / 86400000) +
  "d " +
  (Math.floor(n / 3600000) % 24) +
  "h " +
  (Math.floor(n / 60000) % 60) +
  "m";
const options = (values) =>
  values.map((v) => (typeof v === "string" ? { label: v, value: v } : v));
async function request(path, data) {
  const response = await fetch(
    "/admin/api/" + path,
    data
      ? {
          method: "POST",
          headers: {
            "X-Notible-Admin": "1",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(data),
        }
      : {},
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw Object.assign(Error(result.error || "Server unavailable"), {
      status: response.status,
    });
  return result;
}
function Brand() {
  return (
    <div className="brand">
      <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: mark }} />
      Notible <small>Server</small>
    </div>
  );
}
function Field({ label, ...props }) {
  return (
    <label className="field">
      {label}
      <input required {...props} />
    </label>
  );
}
function Choice({ label, values, value, onChange, disabled }) {
  return (
    <div className="field">
      {label}
      <Select
        ariaLabel={label}
        options={options(values)}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
    </div>
  );
}
function Data({ head, rows, empty = "Nothing to show yet." }) {
  return (
    <div className="table">
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((v, j) => (
                <td key={j}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="empty">{empty}</p>}
    </div>
  );
}
function Block({ title, action, children }) {
  return (
    <section>
      <div className="line">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
function Facts({ items }) {
  return (
    <dl>
      {Object.entries(items).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
function Badge({ ok = true, children }) {
  return <span className={ok ? "badge" : "badge off"}>{children}</span>;
}
function Secret({ data, done }) {
  const [clock, setClock] = useState(now);
  useEffect(() => {
    if (data.expires) {
      const timer = setInterval(() => setClock(now()), 1000);
      return () => clearInterval(timer);
    }
  }, [data]);
  const left = Math.ceil((data.expires - clock) / 1000);
  return (
    <>
      <h2>{data.title}</h2>
      <p>
        {data.hint || "Store this privately now. It will only be shown once."}
      </p>
      {left <= 0 ? (
        <p>Code expired. Create a new code.</p>
      ) : (
        <pre className={data.expires ? "pair" : "secret"}>{data.text}</pre>
      )}
      {left > 0 && (
        <p>
          Expires in {Math.floor(left / 60)}m {left % 60}s
        </p>
      )}
      <Button variant="primary" onClick={done}>
        Done
      </Button>
    </>
  );
}
function Modal({ children, close }) {
  const ref = useRef();
  useEffect(() => {
    const d = ref.current,
      back = document.activeElement,
      background = [...root.children].filter((x) => !x.contains(d));
    background.forEach((el) => (el.inert = true));
    d.querySelector("input,button")?.focus();
    return () => {
      background.forEach((el) => (el.inert = false));
      back?.focus();
    };
  }, []);
  return (
    <div className="shade">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Server action"
        ref={ref}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !document.querySelector('[role="listbox"]'))
            close();
        }}
      >
        {children}
      </div>
    </div>
  );
}
function Form({ spec, submit, close, busy }) {
  const [values, set] = useState({});
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit({
          ...Object.fromEntries(new FormData(e.currentTarget)),
          ...values,
        });
      }}
    >
      <h2>{spec.title}</h2>
      {spec.note && <p>{spec.note}</p>}
      {spec.fields?.map(([name, label, type = "text", initial]) =>
        Array.isArray(type) ? (
          <Choice
            key={name}
            label={label}
            values={type}
            value={values[name] ?? ""}
            onChange={(v) => set({ ...values, [name]: v })}
          />
        ) : (
          <Field
            key={name}
            name={name}
            label={label}
            type={type}
            defaultValue={initial}
            autoComplete={
              type === "password"
                ? name === "current"
                  ? "current-password"
                  : "new-password"
                : "off"
            }
          />
        ),
      )}
      <footer>
        <Button onClick={close}>Cancel</Button>
        <Button
          disabled={
            busy ||
            spec.fields?.some(([n, , t]) => Array.isArray(t) && !values[n])
          }
          type="submit"
          variant={spec.danger ? "danger" : "primary"}
        >
          {spec.submit || "Confirm"}
        </Button>
      </footer>
    </form>
  );
}
function Login({ setup, busy, submit }) {
  const [recovery, set] = useState(false);
  return (
    <div className="auth">
      <main>
        <Brand />
        <h1>{setup ? "Set up your server" : "Sign in"}</h1>
        <p>
          {setup
            ? "Enter the setup code from the server console."
            : "Manage your Notible server with an owner account."}
        </p>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit(Object.fromEntries(new FormData(e.currentTarget)));
          }}
        >
          {setup && <Field name="code" label="Setup code" autoComplete="off" />}
          <Field name="username" label="Username" autoComplete="username" />
          {recovery ? (
            <Field name="recovery" label="Recovery code" autoComplete="off" />
          ) : (
            <>
              <Field
                name="password"
                label={setup ? "Password (12 characters minimum)" : "Password"}
                type="password"
                autoComplete={setup ? "new-password" : "current-password"}
              />
              {!setup && (
                <Field
                  name="totp"
                  label="Authenticator code (if enabled)"
                  required={false}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                />
              )}
            </>
          )}
          <Button type="submit" variant="primary" disabled={busy}>
            {setup ? "Create owner" : "Sign in"}
            <ArrowRight />
          </Button>
          {!setup && (
            <button
              type="button"
              className="link"
              onClick={() => set(!recovery)}
            >
              {recovery ? "Use password" : "Use a recovery code"}
            </button>
          )}
        </form>
      </main>
    </div>
  );
}
function Settings({ config, save, busy }) {
  const [changes, set] = useState({});
  const choices = {
    tls: ["self-signed", "own", "acme", "off"],
    acmeChallenge: ["dns-01", "http-01"],
    dnsProvider: ["cloudflare"],
    logLevel: ["info", "error"],
  };
  return (
    <>
      <p>
        Changes take effect on restart. Secrets and host-managed paths stay on
        the host. Edit storage targets on Storage.
      </p>
      <div className="save">
        <span>{Object.keys(changes).length} changes</span>
        <Button
          disabled={busy || !Object.keys(changes).length}
          variant="primary"
          onClick={() => save(changes)}
        >
          Save settings
        </Button>
      </div>
      {config.fields.map(({ name, value, source, locked, pending }) => {
        const val = changes[name] ?? value;
        const update = (v) => set({ ...changes, [name]: v });
        return (
          <div className="setting" key={name}>
            <div>
              <strong>{name}</strong>
              <small>
                {source}
                {locked ? " · Locked" : ""}
                {pending ? " · Restart pending" : ""}
              </small>
            </div>
            {locked ? (
              <code>{String(val) || "Not set"}</code>
            ) : typeof value === "boolean" ? (
              <Toggle label={name} checked={val} onChange={update} />
            ) : choices[name] ? (
              <Select
                ariaLabel={name}
                options={options(choices[name])}
                value={val}
                onChange={update}
              />
            ) : (
              <input
                aria-label={name}
                value={val}
                onChange={(e) => update(e.target.value)}
              />
            )}
          </div>
        );
      })}
    </>
  );
}
function Logs({ initial = "Requests", events, logs, refresh }) {
  const [view, setView] = useState(initial),
    [filter, setFilter] = useState(""),
    [live, setLive] = useState(false);
  useEffect(() => {
    if (live) {
      const id = setInterval(refresh, 5000);
      return () => clearInterval(id);
    }
  }, [live, refresh]);
  const audit = view === "Audit";
  const rows = (audit ? events : [...logs].reverse()).filter((r) =>
    JSON.stringify(r).toLowerCase().includes(filter.toLowerCase()),
  );
  function download() {
    const url = URL.createObjectURL(
      new Blob([rows.map((r) => JSON.stringify(r)).join("\n")], {
        type: "application/x-ndjson",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "notible-" + view + ".ndjson";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return (
    <>
      <div className="actions">
        <Segmented
          label="Log type"
          options={options(["Requests", "Audit"])}
          value={view}
          onChange={setView}
        />
        <Toggle label="Live refresh" checked={live} onChange={setLive} /> Live{" "}
        <Button onClick={download}>
          <Download />
          Download
        </Button>
      </div>
      <Field
        required={false}
        label="Filter entries"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <p>Latest 500 entries. Request logs start fresh on restart.</p>
      <Data
        head={
          audit
            ? ["Time", "Event", "Actor", "Details"]
            : ["Time", "Event", "Method", "Status"]
        }
        rows={rows.map((r) =>
          audit
            ? [time(r.at), r.event, r.actor, r.detail]
            : [time(r.time), r.event, r.method || "—", r.status || r.level],
        )}
      />
    </>
  );
}
function Guide({ doc, children = "Guide" }) {
  return <a href={"https://github.com/prejas3/notible-server/blob/main/docs/" + doc + ".md"}
    target="_blank" rel="noreferrer">{children}</a>;
}

function Authenticator({ uri, secret }) {
  const canvas = useRef(null);
  useEffect(() => {
    const node = canvas.current;
    const ctx = node.getContext("2d");
    if (!ctx) return;
    const qr = qrcode(0, "M");
    qr.addData(uri);
    qr.make();
    const count = qr.getModuleCount();
    const scale = 5;
    node.width = node.height = (count + 8) * scale;
    // Four modules of white space around the code, including in Night mode.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, node.width, node.height);
    ctx.fillStyle = "#000";
    for (let y = 0; y < count; y++)
      for (let x = 0; x < count; x++)
        if (qr.isDark(y, x))
          ctx.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
  }, [uri]);
  return (
    <>
      Scan with your authenticator app or enter the setup key manually.
      <canvas ref={canvas} className="auth-qr" role="img" aria-label="Authenticator QR code" />
      <code className="auth-key">{secret}</code>
      <span className="warning">
        <TriangleAlert />
        Confirming 2FA immediately invalidates all previous recovery codes.
        Save the replacement set on the next screen.
      </span>
      Confirmation signs you out. Wait for a new code before signing in.
    </>
  );
}

function Checklist({ overview, owner, paired, save, busy, enroll }) {
  const b = overview.backups;
  const steps = remaining({
    mfa: owner.mfa, saved: overview.codes === "saved", exhausted: overview.codes === null, paired,
    plan: overview.plan, backup: !!b.last, tested: !!b.lastTest,
  });
  if (!steps.length) return null;
  return (
    <Block title="Finish setup" action={<span className="progress">{6 - steps.length} of 6 complete</span>}>
      <div className="steps">
        {steps.map((s, i) => (
          <div className="step" key={s.title}>
            <span className="step-icon">{i === 0 ? <ArrowRight /> : React.createElement(pages[s.page])}</span>
            <div>
              <strong>{s.title}</strong>
              <small>{s.detail} <Guide doc={s.doc} /></small>
              {s.title === "Create your first backup" && (
                <small>Destination: {b.backupDir} · <a href="#Storage">Review storage</a></small>
              )}
            </div>
            <div className="actions">
              {s.confirm && <Button disabled={busy} onClick={() => save({ codes: overview.codes })}>I saved the codes</Button>}
              {s.enroll ? <Button variant="primary" disabled={busy} onClick={enroll}>Enable 2FA</Button>
                : <a href={"#" + s.page}>{label(s.page)} <ChevronRight /></a>}
            </div>
          </div>
        ))}
      </div>
    </Block>
  );
}

function App() {
  const [setup, setSetup] = useState(root.dataset.setup === "true");
  const current = () =>
    Object.hasOwn(pages, location.hash.slice(1))
      ? location.hash.slice(1)
      : location.pathname === "/backups"
        ? "Backups"
        : "Status";
  const [page, setPage] = useState(current),
    [user, setUser] = useState(null),
    [model, setModel] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, tell] = useState(""),
    [modal, show] = useState(null);
  const [dark, theme] = useState(() =>
    localStorage.theme
      ? localStorage.theme === "Night"
      : matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const epoch = useRef(0);
  useEffect(() => {
    document.documentElement.classList.toggle("core-night", dark);
  }, [dark]);
  const logout = () => {
    epoch.current++;
    setModel(null);
    setUser(null);
    show(null);
    tell("");
  };
  async function run(fn) {
    if (busy) return;
    setBusy(true);
    setError("");
    tell("");
    try {
      await fn();
    } catch (e) {
      if (e.status === 401 && user) logout();
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function refresh(next = page) {
    const ticket = ++epoch.current;
    const paths = [
      "overview",
      "users",
      "devices",
      ...({
        Storage: ["history"],
        Updates: ["updates"],
        Backups: ["backups"],
        Tokens: ["tokens"],
        Settings: ["settings"],
        Logs: ["logs", "events"],
        Security: ["events"],
      }[next] || []),
    ];
    const results = await Promise.all(paths.map((k) => request(k)));
    if (epoch.current === ticket)
      setModel({
        page: next,
        ...Object.fromEntries(paths.map((k, i) => [k, results[i]])),
      });
  }
  async function begin() {
    const me = await request("me");
    if (!me.owner) {
      await request("logout", {});
      throw Error("An owner account is required.");
    }
    setUser(me);
    await refresh(current());
  }
  useEffect(() => {
    if (!setup)
      begin().catch((e) => {
        if (e.status !== 401) setError(e.message);
      });
    const change = () => {
      setPage(current());
      show(null);
      setError("");
      tell("");
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", change);
    return () => removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    document.title = page + " · Notible Server";
    if (user && model?.page !== page)
      refresh(page).catch((e) => {
        if (e.status === 401) logout();
        setError(e.message);
      });
  }, [page]);
  useEffect(() => {
    if (!user) return;
    let last = now();
    const touch = () => {
      last = now();
    };
    const timer = setInterval(() => {
      if (now() - last > 12 * 3600000) {
        logout();
        request("logout", {}).catch(() => {});
      }
    }, 30000);
    addEventListener("pointerdown", touch);
    addEventListener("keydown", touch);
    return () => {
      clearInterval(timer);
      removeEventListener("pointerdown", touch);
      removeEventListener("keydown", touch);
    };
  }, [user]);
  const secret = (title, text, extra = {}) =>
    show({ secret: { title, text, ...extra } });
  const codes = (r, replacement = false) =>
    secret(replacement ? "Replacement recovery codes" : "Recovery codes", r.recovery.join("\n"), {
      hint: replacement
        ? "Your previous codes no longer work. Save this new set securely offline, then securely dispose of every old copy. Each code works once. These codes cannot recover your workspace encryption key."
        : "Save these codes offline. Each works once. They cannot recover the workspace encryption key.",
    });
  async function perform(path, body, after) {
    const result = await request(path, body);
    show(null);
    if (
      [
        "totp/confirm",
        "password/change",
        "password",
        "backups/restore",
      ].includes(path)
    )
      logout();
    if (after) after(result);
    else tell("Changes saved.");
    if (
      ![
        "totp/confirm",
        "password/change",
        "password",
        "backups/restore",
      ].includes(path)
    )
      await refresh(current());
  }
  const ask = (
    title,
    path,
    data = {},
    fields = [],
    after,
    note = "",
    danger = false,
    submit,
  ) =>
    show({
      title,
      fields,
      note,
      danger,
      submit,
      action: (values) =>
        perform(
          path,
          {
            ...(typeof data === "function"
              ? data(values)
              : { ...data, ...values }),
          },
          after,
        ),
    });
  const confirm = (title, path, data, note, after) =>
    ask(title, path, data, [], after, note, true);
  const act = (path, data = {}, after) => run(() => perform(path, data, after));
  const enroll = () => run(async () => {
    const { secret, uri } = await request("totp/start", {});
    ask(
      "Set up authenticator",
      "totp/confirm",
      { secret },
      [["code", "Six-digit code"]],
      (result) => codes(result, true),
      <Authenticator uri={uri} secret={secret} />,
    );
  });
  const toggle = (
    <button
      className="icon"
      aria-label={dark ? "Use Paper" : "Use Night"}
      onClick={() => {
        localStorage.theme = dark ? "Paper" : "Night";
        theme(!dark);
      }}
    >
      {dark ? <Sun /> : <Moon />}
    </button>
  );
  function content() {
    const {
      overview: o,
      users,
      devices,
      history,
      backups,
      tokens,
      events,
      settings,
      logs,
    } = model;
    const b = o.backups,
      active = devices.filter((d) => !d.revoked),
      name = (id) => users.find((u) => u.id === id)?.username || short(id);
    const owner = users.find((u) => u.id === user.id);
    const vaults = users.flatMap((u) =>
      u.vaults.map((v) => ({
        label: u.username + " · " + v,
        value: v,
        disabled: !!u.disabled,
      })),
    );
    const warnings = [...b.warnings];
    if (b.error) warnings.push(b.error);
    const hints = alerts(o.certificateExpiry, o.release);
    const saveStep = (data) => act("checklist", data, () => tell("Setup progress saved."));
    const usage = o.vaults.reduce((sum, v) => sum + v.bytes, 0);
    const lastSeen = (d) => (d.seen ? time(d.seen) : "Never");
    const deviceRows = devices.map((d) => [
      <strong>{d.name}</strong>,
      name(d.user),
      lastSeen(d),
      time(o.snapshots[d.id]),
      d.revoked ? (
        <Badge ok={false}>Revoked</Badge>
      ) : (
        <Badge ok={now() - d.seen < 3600000}>
          {now() - d.seen < 3600000 ? "Recent" : "Idle"}
        </Badge>
      ),
    ]);
    const backupNow = (
      <Button
        variant="primary"
        disabled={busy}
        onClick={() =>
          act("backups", {}, (r) => tell("Backup verified · " + r.id))
        }
      >
        <Archive />
        Back up now
      </Button>
    );
    const metrics = [
      [
        MonitorSmartphone,
        "Devices",
        active.filter((d) => now() - d.seen < 3600000).length +
          " / " +
          active.length,
        "Active in the last hour",
      ],
      [
        HardDrive,
        "Live storage",
        bytes(usage),
        bytes(b.freeBytes.blobs) + " free",
      ],
      [
        Archive,
        "Last backup",
        b.last ? time(b.last.created) : "None yet",
        b.backupTime === "off" ? "Schedule off" : "Daily at " + b.backupTime,
      ],
    ];
    switch (page) {
      case "Status":
        return (
          <>
            <div className="line hero">
              <div>
                <Badge ok={o.ready}>
                  {o.ready ? "Server online" : "Check server"}
                </Badge>{" "}
                <span>
                  {o.name} · v{o.version}
                </span>
              </div>
              <span className="actions">
                <Clock3 />
                Uptime {uptime(now() - o.started)}
              </span>
            </div>
            <div className="stats">
              {metrics.map(([Icon, label, value, hint]) => (
                <div key={label}>
                  <span>
                    <Icon />
                    {label}
                  </span>
                  <strong>{value}</strong>
                  <small>{hint}</small>
                </div>
              ))}
            </div>
            <Checklist overview={o} owner={owner} paired={active.length > 0} save={saveStep} busy={busy} enroll={enroll} />
            {(warnings.length > 0 || hints.length > 0) && (
              <Block title="Needs attention">
                {hints.map((h) => (
                  <div className="warning" key={h.page}>
                    <TriangleAlert />
                    <span>{h.text} · <a href={"#" + h.page}>{h.page}</a> · <Guide doc={h.doc} /></span>
                  </div>
                ))}
                {warnings.map((w) => (
                  <div className="warning" key={w}>
                    <TriangleAlert />
                    <span>{w} · <a href="#Backups">Backups</a> · <Guide doc="backups" /></span>
                  </div>
                ))}
              </Block>
            )}
            <Block
              title="Device activity"
              action={
                <a href="#Devices">
                  Manage devices <ChevronRight />
                </a>
              }
            >
              <Data
                head={[
                  "Device",
                  "Account",
                  "Last seen",
                  "Last snapshot",
                  "Activity",
                ]}
                rows={deviceRows}
                empty="Add your first device to see activity."
              />
            </Block>
            <div className="actions">
              <a href="#Pairing">
                <Plus />
                Add a device
              </a>
              <a href="#Backups">
                <Archive />
                Manage backups
              </a>
            </div>
          </>
        );
      case "Users":
        return (
          <>
            <div className="line">
              <p>
                {users.length} accounts · Quotas cover live bytes across all
                vaults.
              </p>
              <Button
                variant="primary"
                onClick={() =>
                  ask(
                    "Add user",
                    "users",
                    {},
                    [
                      ["username", "Username"],
                      ["password", "Password (12+ characters)", "password"],
                    ],
                    codes,
                  )
                }
              >
                <Plus />
                Add user
              </Button>
            </div>
            <Data
              head={["Account", "Access", "2FA", "Quota", "Actions"]}
              rows={users.map((u) => [
                <strong>{u.username}</strong>,
                u.owner ? "Owner" : u.disabled ? "Disabled" : "Member",
                u.mfa ? "Enabled" : "Off",
                u.quota ? bytes(u.quota) : "Unlimited",
                u.owner ? (
                  <a href="#Security">Security</a>
                ) : (
                  <div className="actions">
                    <Button
                      onClick={() =>
                        ask(
                          "Edit quota",
                          "users/update",
                          (v) => ({
                            user: u.id,
                            disabled: !!u.disabled,
                            quota: Number(v.quota),
                          }),
                          [
                            [
                              "quota",
                              "Bytes (0 for unlimited)",
                              "text",
                              u.quota,
                            ],
                          ],
                        )
                      }
                    >
                      Quota
                    </Button>
                    <Button
                      onClick={() =>
                        ask(
                          "Reset password",
                          "users/reset",
                          { id: u.id },
                          [["password", "New password", "password"]],
                          codes,
                          "This ends sessions, clears TOTP and replaces recovery codes.",
                          true,
                        )
                      }
                    >
                      Reset
                    </Button>
                    <Button
                      variant="danger"
                      onClick={() =>
                        confirm(
                          (u.disabled ? "Enable " : "Disable ") +
                            u.username +
                            "?",
                          "users/update",
                          { user: u.id, disabled: !u.disabled, quota: u.quota },
                          u.disabled
                            ? "Revoked credentials stay revoked."
                            : "Disabling revokes sessions, devices and vault tokens.",
                        )
                      }
                    >
                      {u.disabled ? "Enable" : "Disable"}
                    </Button>
                  </div>
                ),
              ])}
            />
          </>
        );
      case "Devices":
        return (
          <>
            <div className="line">
              <p>
                Last seen records authenticated activity. App versions are
                reported by clients.
              </p>
              <a href="#Pairing">
                <Plus />
                Add a device
              </a>
            </div>
            {users.map((u) => (
              <Block
                key={u.id}
                title={u.username}
                action={
                  active.some((d) => d.user === u.id) && (
                    <Button
                      variant="danger"
                      onClick={() =>
                        confirm(
                          "Remove all devices?",
                          "devices/revoke-all",
                          { user: u.id },
                          "They stop syncing. Notes on them stay. Each one can connect again with a new link or code.",
                        )
                      }
                    >
                      Remove all
                    </Button>
                  )
                }
              >
                <Data
                  head={[
                    "Name",
                    "Last seen",
                    "IP address",
                    "Version",
                    "Actions",
                  ]}
                  empty="No devices yet."
                  rows={devices
                    .filter((d) => d.user === u.id)
                    .map((d) => [
                      <span>
                        {d.name}
                        <small>{short(d.id)}</small>
                      </span>,
                      lastSeen(d),
                      d.ip || "—",
                      o.clients[d.id] || "Unknown",
                      d.revoked ? (
                        "Removed"
                      ) : (
                        <div className="actions">
                          <Button
                            onClick={() =>
                              ask(
                                "Rename device",
                                "devices/rename",
                                { id: d.id },
                                [["name", "Device name", "text", d.name]],
                              )
                            }
                          >
                            Rename
                          </Button>
                          <Button
                            variant="danger"
                            onClick={() =>
                              confirm(
                                "Remove device?",
                                "devices/revoke",
                                { id: d.id },
                                d.name + " stops syncing. Notes on it stay. It can connect again with a new link or code.",
                              )
                            }
                          >
                            Remove
                          </Button>
                        </div>
                      ),
                    ])}
                />
              </Block>
            ))}
          </>
        );
      case "Pairing": {
        const address = !o.domain || o.domain === "localhost"
          ? "https:// and this server's address in your network, port " + o.port
          : "https://" + o.domain + (o.behindProxy ? "" : ":" + o.port);
        return (
          <>
            <Block title="With a link from a device that already syncs">
              <ol>
                <li>
                  On that device open <strong>Settings → Sync → Add a device</strong>.
                </li>
                <li>Copy the link and move it safely to the new device.</li>
                <li>
                  On the new device open <strong>Settings → Sync</strong>, choose{" "}
                  <strong>Yes, connect this device</strong> and paste the link.
                </li>
              </ol>
              <p>
                The link contains your encryption key, so don't show it to anyone.
              </p>
            </Block>
            <Block title="With a code: your first device, or when you can't move a link">
              <ol>
                <li>
                  On the device open <strong>Settings → Sync</strong>. For your first
                  device choose <strong>No, this is the first</strong>, then{" "}
                  <strong>Own server</strong>. Otherwise choose{" "}
                  <strong>Yes, connect this device</strong>, then{" "}
                  <strong>I have a code and key</strong>.
                </li>
                <li>
                  Type the server address: <strong>{address}</strong>
                </li>
                <li>
                  Create a code and type it there. It works once, for 10 minutes.
                </li>
                <li>
                  {o.fingerprint && !o.behindProxy
                    ? "Compare the certificate fingerprint with the one below."
                    : "Check that the address is right and the certificate is trusted."}
                </li>
              </ol>
              <p>
                Every device after the first also needs your encryption key. A device
                that syncs shows it in its Sync settings. This panel can't, because the
                server never gets it.
              </p>
              <Button
                variant="primary"
                onClick={() =>
                  ask(
                    "Create a code",
                    "pair",
                    {},
                    [["vault", "Account and vault", vaults]],
                    (r) =>
                      secret("Code for one device", r.code, {
                        expires: r.expires,
                        hint: "Type this code in Notible on the device. It works once.",
                      }),
                    "",
                    false,
                    "Create code",
                  )
                }
              >
                <ScanLine />
                Create a code
              </Button>
            </Block>
            <Block title="Connection details">
              <Facts
                items={{
                  "Sync listener": o.host + " · port " + o.port,
                  "Certificate SHA-256":
                    o.fingerprint || "Check the HTTPS proxy certificate",
                }}
              />
              <p>
                If the fingerprints on the two screens differ, don't connect: it may
                be another server.
              </p>
            </Block>
          </>
        );
      }
      case "Tokens":
        return (
          <>
            <div className="line">
              <p>Use the narrowest scope. Tokens are displayed once.</p>
              <Button
                variant="primary"
                onClick={() =>
                  ask(
                    "Create API token",
                    "tokens",
                    (v) => ({ scope: v.scope, days: Number(v.days) }),
                    [
                      [
                        "scope",
                        "Scope",
                        [
                          "server:read",
                          "server:mcp",
                          "server:admin",
                          ...vaults
                            .filter((v) => !v.disabled)
                            .map(
                              (v) => "vault:" + v.value + ":read-ciphertext",
                            ),
                        ],
                      ],
                      [
                        "days",
                        "Lifetime",
                        ["30", "90", "365", "0"].map((value) => ({
                          value,
                          label: value === "0" ? "No expiry" : value + " days",
                        })),
                      ],
                    ],
                    (r) => secret("API token", r.token),
                    "Server admin grants full management access.",
                    false,
                    "Create token",
                  )
                }
              >
                <Plus />
                Create token
              </Button>
            </div>
            <Data
              head={["Token ID", "Scope", "Expires", "Access"]}
              rows={tokens.map((t) => [
                short(t.id),
                t.scope,
                t.expires ? time(t.expires) : "No expiry",
                t.revoked ? (
                  "Revoked"
                ) : (
                  <Button
                    variant="danger"
                    onClick={() =>
                      confirm(
                        "Revoke token?",
                        "tokens/revoke",
                        { id: t.id },
                        "Clients using this token will lose access.",
                      )
                    }
                  >
                    Revoke
                  </Button>
                ),
              ])}
            />
          </>
        );
      case "Security":
        return (
          <>
            <Block title="Owner credentials">
              <div className="actions">
                <Button
                  onClick={() =>
                    ask(
                      "Change password",
                      "password/change",
                      {},
                      [
                        ["current", "Current password", "password"],
                        ["password", "New password", "password"],
                      ],
                      () => tell("Password changed. Sign in again."),
                      "All browser sessions will end.",
                    )
                  }
                >
                  Change password
                </Button>
                <Button
                  onClick={() =>
                    ask(
                      "Reset after recovery",
                      "password",
                      {},
                      [["password", "New password", "password"]],
                      codes,
                      "Requires recovery-code sign-in. Clears TOTP and sessions.",
                      true,
                    )
                  }
                >
                  Recovery reset
                </Button>
                <Button
                  onClick={() =>
                    confirm(
                      "Replace recovery codes?",
                      "recovery",
                      {},
                      "Requires sign-in within five minutes. Previous codes will stop working.",
                      codes,
                    )
                  }
                >
                  Replace recovery codes
                </Button>
              </div>
            </Block>
            <Block title="Two-factor authentication">
              <p>
                {o.atRest
                  ? "TOTP secrets are sealed with the server storage key."
                  : "TOTP secrets are plaintext in SQLite and backups without the at-rest key. Use disk encryption and protect backup copies."}
              </p>
              {owner.mfa ? (
                <Badge>Authenticator enabled</Badge>
              ) : (
                <Button disabled={busy} onClick={enroll}>
                  Enable 2FA
                </Button>
              )}
            </Block>
            <Block
              title="Recent audit events"
              action={
                <a href="#Logs">
                  Open logs <ChevronRight />
                </a>
              }
            >
              <Data
                head={["Time", "Event", "Actor"]}
                rows={events
                  .slice(0, 8)
                  .map((e) => [time(e.at), e.event, name(e.actor)])}
              />
            </Block>
          </>
        );
      case "Storage":
        return (
          <>
            <Block title="Volumes">
              <Facts
                items={{
                  "Blob directory": b.blobDir,
                  "Backup directory": b.backupDir,
                  "Local database space available": bytes(b.freeBytes.data),
                  "Blob space available": bytes(b.freeBytes.blobs),
                  History: o.revisions + " revisions · " + o.days + " days",
                }}
              />
              <div className="actions">
                {["blobDir", "backupDir"].map((k) => (
                  <Button
                    key={k}
                    disabled={!!b.locked[k] || !b.targets.length}
                    onClick={() =>
                      ask(
                        "Change storage target",
                        "storage",
                        { key: k },
                        [["target", "Approved directory", b.targets]],
                        () => tell("Storage target changed."),
                        "Check the target and free space. Requests pause during a move.",
                        true,
                      )
                    }
                  >
                    {k === "blobDir" ? "Move blobs" : "Change backup target"}
                  </Button>
                ))}
              </div>
              {!b.targets.length && (
                <p>Configure storageTargets on the host to enable moves.</p>
              )}
            </Block>
            <Block title="Vault usage">
              <Data
                head={["Account", "Vault", "Live bytes"]}
                rows={o.vaults.map((v) => [
                  name(v.user),
                  v.vault,
                  bytes(v.bytes),
                ])}
              />
            </Block>
            <Block title="Device snapshot history">
              <p>
                Restoring publishes a new revision. Pause the device first to
                prevent an immediate overwrite.
              </p>
              <Data
                head={["Device", "Saved", "Size", "Action"]}
                empty="No retained snapshots."
                rows={history.map((h) => [
                  devices.find((d) => "device-" + d.id + ".json" === h.name)
                    ?.name || h.name,
                  time(h.mtime),
                  bytes(h.size),
                  <Button
                    onClick={() =>
                      confirm(
                        "Restore this snapshot?",
                        "history/restore",
                        { ...h, confirm: h.revision },
                        "Publish " + h.revision + " in vault " + h.vault + "?",
                      )
                    }
                  >
                    Restore revision
                  </Button>,
                ])}
              />
            </Block>
          </>
        );
      case "Backups":
        return (
          <>
            <Block title="Recovery plan" action={backupNow}>
              <Facts
                items={{
                  Destination: b.backupDir,
                  "Server time": b.backupTime,
                  Retention:
                    o.retention.join(" / ") + " daily, weekly, monthly",
                  "Last test restore": time(b.lastTest),
                  "Space available": bytes(b.freeBytes.backups),
                }}
              />
              {warnings.map((w) => (
                <div key={w} className="warning">
                  <TriangleAlert />
                  {w}
                </div>
              ))}
              {!!b.retired && (
                <Button
                  variant="danger"
                  onClick={() =>
                    confirm(
                      "Reclaim old generations?",
                      "backups/reclaim",
                      { confirm: "reclaim" },
                      "Verify live data and an independent backup first. This permanently deletes previously indexed blobs from all retired generations.",
                      (r) =>
                        tell(
                          "Removed " +
                            r.removed +
                            " blobs · " +
                            r.pending +
                            " generations pending",
                        ),
                    )
                  }
                >
                  Reclaim old generations ({b.retired})
                </Button>
              )}
            </Block>
            <Block title="Backup versions">
              <p>
                Pause writes and verify the selected version. Run a test restore
                and check free space. Restore creates a safety copy, replaces
                accounts and data, and revokes sessions and tokens. Sign in
                again and connect the devices again.
              </p>
              <Data
                head={["Created", "Kind", "Actions"]}
                rows={backups.items.map((v) => [
                  <span>
                    {time(v.created)}
                    <small>{v.id}</small>
                  </span>,
                  v.kind,
                  <div className="actions">
                    <Button
                      disabled={busy}
                      onClick={() =>
                        act("backups/verify", { id: v.id }, () =>
                          tell("Verified " + v.id),
                        )
                      }
                    >
                      Verify
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        act("backups/test", { id: v.id }, () =>
                          tell("Test restore passed."),
                        )
                      }
                    >
                      Test restore
                    </Button>
                    <Button
                      variant="danger"
                      onClick={() =>
                        confirm(
                          "Replace live accounts and data?",
                          "backups/restore",
                          { id: v.id, confirm: v.id },
                          "Restore " +
                            v.id +
                            " and revoke all sessions and devices?",
                          (r) => tell("Restored. Safety copy " + r.safety),
                        )
                      }
                    >
                      Restore
                    </Button>
                  </div>,
                ])}
              />
            </Block>
          </>
        );
      case "Exposure":
        return (
          <>
            <Block title="How will your devices connect?">
              <Guides plan={o.plan} choose={(plan) => saveStep({ plan })} busy={busy} />
            </Block>
            <Block title="Listeners">
              <Facts
                items={{
                  Sync: o.host + " · port " + o.port,
                  Management: o.adminHost + " · port " + o.adminPort,
                  "TLS mode": o.tls,
                  Domain: o.domain,
                  "Certificate expires": o.certificateExpiry
                    ? time(o.certificateExpiry)
                    : "Managed upstream",
                  "SHA-256": o.fingerprint || "Managed upstream",
                  "Reverse proxy": o.behindProxy
                    ? "Trusted proxies only"
                    : "Off",
                }}
              />
              <Button
                onClick={() =>
                  run(async () => {
                    const r = await request("listener");
                    tell(
                      r.listening && r.ready
                        ? "Sync listener running and database ready. Check external access from a client network."
                        : "Listener or database unavailable.",
                    );
                  })
                }
              >
                Check listener
              </Button>
            </Block>
          </>
        );
      case "Settings":
        return (
          <Settings
            key={settings.revision}
            config={settings}
            busy={busy}
            save={(changes) => {
              const edits = { ...changes };
              for (const f of settings.fields)
                if (f.name in edits && typeof f.value === "number")
                  edits[f.name] = /^\d+$/.test(edits[f.name])
                    ? Number(edits[f.name])
                    : null;
              ask(
                "Save settings for restart?",
                "settings",
                { revision: settings.revision, changes: edits },
                [],
                () => tell("Settings saved. Restart the server to apply."),
                "Review listener and TLS changes before restarting. Keep host access available.",
              );
            }}
          />
        );
      case "Logs":
        return (
          <Logs
            events={events}
            logs={logs}
            refresh={() => run(() => refresh())}
          />
        );
      case "Updates":
        return (
          <>
            <Block title="Installed version">
              <Facts
                items={{
                  Server: "Notible Server " + o.version,
                  "Database schema": o.schema,
                  "Update source": "Host-managed image",
                }}
              />
              <p>
                {o.release?.available && (
                  <strong>
                    {o.release.important
                      ? "Important security update. Server " + o.release.security + " includes security fixes. "
                      : "Optional update. "}
                  </strong>
                )}
                {o.release
                  ? "Latest stable tag " +
                    o.release.latest +
                    " · checked " +
                    time(o.release.checked)
                  : "No check yet."}{" "}
                Checks are manual. Checking sends a request to GitHub Container
                Registry.
              </p>
              <Button
                disabled={busy}
                onClick={() =>
                  act("updates/check", {}, (r) =>
                    tell("Latest stable tag " + r.latest),
                  )
                }
              >
                Check for updates
              </Button>{" "}
              <a
                href="https://github.com/prejas3/notible-server/releases"
                rel="noreferrer"
                target="_blank"
              >
                Release notes
              </a>
            </Block>
            <Block title="Upgrade safely">
              <ol>
                <li>
                  Compare schema {o.schema} with the migration notes for your
                  target release. A container tag alone does not specify the
                  target schema. Check available space.
                </li>
                <li>
                  Create and verify a backup. Keep the storage key separate.
                </li>
                <li>
                  On the host, run{" "}
                  <code>
                    docker compose pull &amp;&amp; docker compose up -d
                  </code>
                  .
                </li>
                <li>
                  Check <a href="#Status">Status</a> and sync a test device.
                  Restore with a compatible image if recovery is needed.
                </li>
              </ol>
              {backupNow}
            </Block>
            <Block title="Change history">
              <Data
                head={["Time", "Change", "Details"]}
                rows={model.updates.map((e) => [time(e.at), e.event, e.detail])}
              />
            </Block>
          </>
        );
      case "Help":
        return (
          <>
            <Block title="Getting started">
              <p>
                <a href="#Users">Create accounts</a>, then{" "}
                <a href="#Pairing">add each device</a>. Keep a copy of your encryption
                key offline. Recovery codes restore account access only.
              </p>
              <p>
                <a href="#Exposure">Review exposure</a> and{" "}
                <a href="#Backups">test your backups</a> before inviting users.
              </p>
            </Block>
            <Block title="Connection guides">
              <div className="actions">
                {[
                  ["lan", "LAN"],
                  ["tailnet", "Tailscale"],
                  ["proxy", "HTTPS proxy"],
                ].map(([id, title]) => (
                  <button
                    className="link"
                    key={id}
                    onClick={() => document.getElementById(id).scrollIntoView()}
                  >
                    {title} guide
                  </button>
                ))}
              </div>
              <Guides />
            </Block>
          </>
        );
    }
  }
  const close = () => {
    if (!busy) {
      show(null);
      setError("");
    }
  };
  const messages = (
    <>
      <div role="alert">{error}</div>
      <div role="status">{notice}</div>
    </>
  );
  return (
    <>
      {!user ? (
        <>
          <div className="corner">{toggle}</div>
          <Login
            key={String(setup)}
            setup={setup}
            busy={busy}
            submit={(v) =>
              run(async () => {
                if (setup) {
                  const r = await request("setup", v);
                  setSetup(false);
                  codes(r);
                } else {
                  await request("login", v);
                  await begin();
                }
              })
            }
          />
        </>
      ) : (
        <div className="shell">
          <aside>
            <Brand />
            <nav aria-label="Administration">
              {groups.map(([group, items]) => (
                <div key={group}>
                  <h2>{group}</h2>
                  {Object.entries(items).map(([k, Icon]) => (
                    <a
                      href={"#" + k}
                      aria-current={page === k ? "page" : undefined}
                      key={k}
                    >
                      <Icon />
                      {label(k)}
                    </a>
                  ))}
                </div>
              ))}
            </nav>
            <div className="profile">
              <span>{user.username[0].toUpperCase()}</span>
              <strong>
                {user.username}
                <small>Owner</small>
              </strong>
              <button
                className="icon"
                aria-label="Sign out"
                onClick={() =>
                  run(async () => {
                    await request("logout", {});
                    logout();
                  })
                }
              >
                <LogOut />
              </button>
            </div>
          </aside>
          <main>
            <header>
              <span>
                <Server />
                {model?.overview.name || "Server"}
                <ChevronRight />
                {label(page)}
              </span>
              <div className="actions">
                <button
                  className="icon"
                  aria-label="Refresh"
                  disabled={busy}
                  onClick={() => run(() => refresh())}
                >
                  <RefreshCw />
                </button>
                {toggle}
              </div>
            </header>
            <article key={page}>
              <h1>{label(page)}</h1>
              {model?.page === page ? content() : <p>Loading…</p>}
            </article>
          </main>
        </div>
      )}
      {modal ? (
        <Modal close={close}>
          {modal.secret ? (
            <Secret data={modal.secret} done={close} />
          ) : (
            <Form
              spec={modal}
              submit={(v) => run(() => modal.action(v))}
              busy={busy}
              close={close}
            />
          )}
          {messages}
        </Modal>
      ) : (
        <div className="messages">{messages}</div>
      )}
    </>
  );
}
function Guides({ plan, choose, busy }) {
  const option = (id, label) => choose && (
    plan === id ? <Badge>Selected · {label}</Badge> :
      <Button disabled={busy} onClick={() => choose(id)}>{label}</Button>
  );
  return (
    <>
      <div className="warning"><ShieldCheck /><span>Keep admin port 7444 on a trusted LAN or restricted tailnet. Never forward it publicly. <Guide doc="self-host/admin">Check admin access</Guide></span></div>
      {choose && <p>Save your plan here, then follow its guide on the host. Choosing a plan does not change network settings. <a href="#Status">Back to Status</a></p>}
      <div className="plans">
        <div id="lan">
          <strong>At home · LAN</strong>
          <p>Start here. Connect on port 7443 and pin the certificate after checking its fingerprint against the server console. <Guide doc="self-host/lan" /></p>
          {option("lan", "LAN only")}
        </div>
        <div id="tailnet">
          <strong>Away · Tailscale Serve</strong>
          <p>Keep LAN access at home. Install Tailscale on remote devices for private HTTPS over port 443 without router forwarding. <Guide doc="self-host/tailscale" /></p>
          {option("serve", "LAN + Tailscale Serve")}
        </div>
      </div>
      <h3 id="proxy">Advanced connections</h3>
      <div className="methods">
        {[
          ["wireguard", "WireGuard", "Private tunnel. Manage peer keys and firewall rules."],
          ["zerotier", "ZeroTier", "Private network. Approve members and filter peer traffic."],
          ["cloudflare", "Cloudflare Tunnel", "No inbound ports. Cloudflare terminates TLS."],
          ["funnel", "Tailscale Funnel", "Public HTTPS. Anyone can reach the sync endpoint."],
          ["caddy", "Caddy", "Automatic HTTPS. Requires a domain for public certificates."],
          ["traefik", "Traefik", "Automatic routing. Restrict access to Docker metadata."],
          ["npm", "Nginx Proxy Manager", "Visual setup. Secure its separate admin interface."],
          ["nginx", "nginx + certbot", "Fine-grained routing. Maintain certificate renewal."],
          ["tls", "Built-in TLS", "Skip a proxy. Manage certificates or ACME validation."],
          ["router", "Router, DDNS and IPv6", "Direct exposure. Maintain DNS and firewall rules."],
          ["mtls", "Mutual TLS", "Client certificates require compatible devices and renewal."],
        ].map(([doc, label, detail]) => (
          <div key={doc}><Guide doc={"self-host/" + doc}>{label}</Guide><span>{detail}</span></div>
        ))}
      </div>
      {option("advanced", "Advanced setup")}
    </>
  );
}
createRoot(root).render(<App />);
