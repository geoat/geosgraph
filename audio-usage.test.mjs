import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { audioUsage, meteredSynthesis, usageRequest } from "./audio-usage.mjs";
import worker from "./worker.mjs";

test("Chirp totals distinguish successful, rejected and ambiguous requests across months", async () => {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(q, ...args) {
      const rows = db.prepare(q).all(...args);
      return { toArray: () => rows };
    },
  };
  let limit = 900000;
  let now = new Date("2026-12-30T00:00:00Z");
  const env = {
    IS_PREVIEW: "1",
    READS: {
      getByName(name) {
        assert.equal(name, "preview-chirp-usage");
        return {
          fetch: (url, init) =>
            audioUsage(sql, new Request(url, init), now, limit),
        };
      },
    },
  };
  const summary = async () => (await usageRequest(env)).json();
  assert.equal((await summary()).remaining, 1000000);
  await meteredSynthesis(env, "ക 😀\n", async () => new Response("ok"));
  await meteredSynthesis(
    env,
    "rejected",
    async () => new Response("", { status: 429 }),
  );
  await assert.rejects(
    meteredSynthesis(env, "lost", async () => {
      throw Error("timeout");
    }),
  );
  const first = await summary();
  assert.equal(first.consumed, 4);
  assert.equal(first.pending, 4);
  assert.equal(first.remaining, 999992);
  assert.equal(first.available, 899992);
  limit = 8;
  let sent = false;
  await assert.rejects(
    meteredSynthesis(env, "a", async () => {
      sent = true;
      return new Response("ok");
    }),
    /limit reached/,
  );
  assert.equal(sent, false);
  assert.equal((await summary()).available, 0);
  limit = 2000000;
  for (let i = 0; i < 2; i++) {
    await usageRequest(env, "begin", { id: "same", characters: 1000000 });
    await usageRequest(env, "confirmed", { id: "same" });
  }
  assert.equal((await summary()).overage, 4);
  assert.equal((await summary()).remaining, 0);
  now = new Date("2027-01-01T00:00:00Z");
  assert.equal((await summary()).remaining, 1000000);
  db.close();
});
test("usage is admin only", async () => {
  const origin = "https://geosgraph.org";
  const url = `${origin}/api/audio?action=usage&path=/2026/christmas-netherlands/ml`;
  assert.equal((await worker.fetch(new Request(url), {})).status, 404);
  assert.equal(
    (
      await worker.fetch(
        new Request(url, { method: "POST", headers: { Origin: origin } }),
        {},
      )
    ).status,
    401,
  );
});
