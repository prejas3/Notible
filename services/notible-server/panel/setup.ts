type Progress = {
  mfa: boolean;
  saved: boolean;
  exhausted?: boolean;
  plan?: string;
  paired: boolean;
  backup: boolean;
  tested: boolean;
};

export function remaining(p: Progress) {
  return [
    { done: p.mfa, enroll: true, title: "Enable two-factor authentication", detail: "Add an authenticator app. Confirming replaces your recovery codes.", page: "Security", doc: "accounts" },
    p.exhausted
      ? { done: false, title: "Generate new recovery codes", detail: "No unused codes remain. Open Security and choose Replace recovery codes.", page: "Security", doc: "accounts" }
      : { done: p.saved, title: "Save recovery codes offline", detail: "Confirm you have the current set. If you lost it, open Security to replace it.", page: "Security", doc: "accounts", confirm: true },
    { done: !!p.plan, title: "Choose how devices connect", detail: "Start with your home network. Add Tailscale Serve for travel.", page: "Exposure", doc: "self-host/README" },
    { done: p.paired, title: "Add your first device", detail: "Create a code here and type it in Notible: Settings → Sync → No, this is the first → Own server.", page: "Pairing", doc: "self-host/moving" },
    { done: p.backup, title: "Create your first backup", detail: "Check the destination below, then choose Back up now.", page: "Backups", doc: "backups" },
    { done: p.tested, title: "Test a restore", detail: "Choose Test restore on a backup to check it without replacing live data.", page: "Backups", doc: "backups" },
  ].filter((step) => !step.done);
}

export function alerts(expiry: string | null, release?: {
  available: boolean; important: boolean; latest: string; security?: string;
} | null, now = Date.now()) {
  const result = [];
  if (expiry && Date.parse(expiry) - now < 30 * 86400000)
    result.push({
      text: Date.parse(expiry) <= now ? "TLS certificate expired" : "TLS certificate expires within 30 days",
      page: "Exposure", doc: "self-host/tls",
    });
  if (release?.available)
    result.push({
      text: release.important ? "Important security fixes in Server " + release.security : "Optional update to Server " + release.latest,
      page: "Updates", doc: "releases",
    });
  return result;
}
