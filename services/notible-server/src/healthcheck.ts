// NO-381: the container's HEALTHCHECK. Asks this server's own /health over
// loopback and exits 0 when it is ready. It reads the same configuration as
// the server (environment, *_FILE secrets, config.toml) and only reads the
// readiness answer, so it accepts the server's own certificate.
import { request as http } from "node:http";
import { request as https } from "node:https";
import { config } from "./config.ts";

try {
  const c = config();
  const host = c.host === "0.0.0.0" ? "127.0.0.1" : c.host === "::" ? "::1" : c.host;
  const req = (c.tls === "off" ? http : https)(
    { host, port: c.port, path: "/health", rejectUnauthorized: false, timeout: 4000 },
    (res) => {
      res.resume();
      process.exit(res.statusCode === 200 ? 0 : 1);
    },
  );
  req.on("timeout", () => req.destroy());
  req.on("error", () => process.exit(1));
  req.end();
} catch {
  process.exit(1);
}
