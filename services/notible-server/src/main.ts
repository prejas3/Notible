import { config } from "./config.ts";
import { start, type Auth } from "./server.ts";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

// NO-380 provides this trusted local module. No default credentials or URL imports.
try {
  const file = process.env.NOTIBLE_AUTH_MODULE;
  if (!file) throw Error("Onboarding required: set NOTIBLE_AUTH_MODULE");
  const auth: Auth = (await import(pathToFileURL(resolve(file)).href)).default;
  const server = await start(config(), auth);
  let stopping = false;
  function stop() {
    if (!stopping) {
      stopping = true;
      void server.stop();
    }
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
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
      detail: code ?? (error instanceof Error ? error.message : undefined),
    }),
  );
  process.exitCode = 1;
}
