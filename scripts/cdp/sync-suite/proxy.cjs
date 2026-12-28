// A network between the app and the test server. `fate(req, body)` decides
// about each request: null passes it on, or { kind, status, delay }:
//   drop    the connection breaks before the server sees it
//   lost    the server did it, the answer never arrives
//   cut     half an answer
//   status  that answer instead of the server's
// `pace(req)` is asked when a request starts: bytes a second to take its body at, or 0 for all at once.
const fs = require("node:fs");
const https = require("node:https");
const path = require("node:path");

module.exports = async ({ server, closers, sleep }, fate, pace = () => 0) => {
  const dir = path.join(server.data, "tls");
  const own = JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith(".json"))), "utf8"));
  const agent = new https.Agent({ keepAlive: false, rejectUnauthorized: false });
  const stats = {};
  const front = https.createServer({ cert: own.cert, key: own.key }, (req, res) => {
    const chunks = [], speed = pace(req);
    req.on("error", () => {});
    res.on("error", () => {});
    req.on("data", (c) => {
      chunks.push(c);
      if (!speed) return;
      stats.paced = (stats.paced ?? 0) + c.length;
      req.pause();
      setTimeout(() => req.resume(), (c.length / speed) * 1000);
    });
    req.on("end", async () => {
      const body = Buffer.concat(chunks), it = fate(req, body) ?? {};
      if (it.kind) stats[it.kind] = (stats[it.kind] ?? 0) + 1;
      if (it.delay) await sleep(it.delay);
      if (it.kind === "drop") return req.socket.destroy();
      if (it.status) { res.writeHead(it.status, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ error: "Injected" })); }
      const up = https.request({ host: "127.0.0.1", port: server.port, method: req.method, path: req.url, headers: req.headers, agent }, (answer) => {
        const out = [];
        answer.on("data", (c) => out.push(c));
        answer.on("end", () => {
          const full = Buffer.concat(out);
          if (it.kind === "lost") return req.socket.destroy();
          res.writeHead(answer.statusCode, answer.headers);
          if (it.kind !== "cut") return res.end(full);
          res.write(full.subarray(0, full.length >> 1));
          setTimeout(() => req.socket.destroy(), 50);
        });
      });
      up.on("error", () => { try { res.writeHead(502); res.end(); } catch { /* gone */ } });
      up.end(body);
    });
  });
  front.on("clientError", (_, socket) => socket.destroy());
  front.on("tlsClientError", () => {});
  await new Promise((resolve) => front.listen(0, "127.0.0.1", resolve));
  closers.push(() => { front.closeAllConnections(); front.close(); });
  return { origin: `https://127.0.0.1:${front.address().port}`, stats };
};
