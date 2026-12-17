import { config } from "./config.ts";
import { start } from "./server.ts";

try {
  const server = await start(config());
  let stopping = false;
  function stop() {
    if (!stopping) {
      stopping = true;
      void server.stop();
    }
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  // `docker kill --signal HUP`: load a renewed own certificate now.
  process.on("SIGHUP", () => void server.reload(true));
} catch (error) {
  // The service's own validation messages name a setting or a mode, never a
  // value, so they are safe to log. System errors can carry paths: only their
  // code (EADDRINUSE, EACCES, ENOENT) is logged.
  const code =
    error instanceof Error && "code" in error && typeof error.code === "string"
      ? error.code
      : undefined;
  console.error(
    JSON.stringify({
      event: "startup_failed",
      reason:
        error instanceof Error &&
        error.message.startsWith("Onboarding required")
          ? "Onboarding required"
          : "Check configuration, storage and TLS",
      detail:
        code ??
        (error instanceof Error &&
        /^(HTTP requires loopback behind a TLS proxy|Onboarding required on a LAN interface|Invalid listener|Storage mode or key mismatch|Newer schema|Pre-migration backup failed|Admin requires a LAN address)$/.test(
          error.message,
        )
          ? error.message
          : undefined),
    }),
  );
  process.exitCode = 1;
}
