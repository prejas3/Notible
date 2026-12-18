// TLS gateway for a dedicated sync origin. No HTTP routing or admin access.
import { createServer, connect } from "node:tls";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export function gateway(dir, host, servername, port = 7443) {
  const pem = (name) => readFileSync(join(dir, name));
  const cert = pem("fullchain.pem");
  const upstream = {
    host,
    port,
    servername,
    ca: pem("origin-ca.pem"),
    minVersion: "TLSv1.2",
    rejectUnauthorized: true,
  };
  return createServer(
    {
      cert,
      key: pem("key.pem"),
      ca: pem("clients.pem"),
      // Fail startup on unreadable or malformed configured revocation lists.
      crl: readdirSync(dir).includes("clients.crl") ? pem("clients.crl") : undefined,
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
      handshakeTimeout: 10000,
    },
    (client) => {
      const origin = connect(upstream);
      const close = () => {
        client.destroy();
        origin.destroy();
      };
      for (const socket of [origin, client]) {
        socket.setTimeout(120000, close);
        socket.on("error", close);
        socket.on("close", close);
      }
      origin.once("secureConnect", () => {
        client.pipe(origin);
        origin.pipe(client);
      });
    },
  );
}
if (import.meta.main) {
  const name = process.env.PUBLIC_DOMAIN;
  if (!name) throw Error("Set PUBLIC_DOMAIN to the certificate DNS name");
  gateway("/certs", "notible-server", name).listen(8443, "0.0.0.0");
}
