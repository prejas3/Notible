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
  console.error(
    JSON.stringify({
      event: "startup_failed",
      reason:
        error instanceof Error &&
        error.message.startsWith("Onboarding required")
          ? "Onboarding required"
          : "Check configuration, storage and TLS",
    }),
  );
  process.exitCode = 1;
}
