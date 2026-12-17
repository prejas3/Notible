import { fixture, media } from "./fixture.ts";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
const app = await fixture({ requestsPerMinute: 10000 });
try {
  const started = Date.now();
  for (let n = 0; n < 3000; n += 10) {
    await Promise.all(
      Array.from({ length: 10 }, async () => {
        const r = await app.put(media(), randomBytes(1024));
        assert.equal(r.status, 200);
        await r.json();
      }),
    );
  }
  let cursor = "",
    names = new Set();
  do {
    const page = await (
      await app.call("blobs?limit=173&cursor=" + cursor)
    ).json();
    for (const row of page.items) names.add(row.name);
    cursor = page.cursor;
  } while (cursor);
  assert.equal(names.size, 3000);
  let seq = 0;
  while (seq < 3000) {
    const page = await (await app.call("changes?since=" + seq)).json();
    assert(page.cursor > seq);
    seq = page.cursor;
  }
  assert.equal(seq, 3000);
  console.log(
    JSON.stringify({
      uniqueBlobs: names.size,
      seq,
      elapsedMs: Date.now() - started,
    }),
  );
} finally {
  await app.cleanup();
}
