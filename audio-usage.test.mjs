import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  audioUsage,
  meteredSynthesis,
  productionUsageRequest,
  syncLegacyUsage,
  usageRequest,
} from "./audio-usage.mjs";

test("main and develop share one limit and migrate historical records without double counting", async () => {
  const dbs = new Map();
  const now = new Date("2026-12-28T12:00:00Z");
  const namespace = (prefix) => ({
    getByName(name) {
      const key = prefix + name;
      if (!dbs.has(key)) dbs.set(key, new DatabaseSync(":memory:"));
      const db = dbs.get(key);
      return {
        fetch(url, opts) {
          return audioUsage(
            {
              exec(sql, ...params) {
                const rows = db.prepare(sql).all(...params);
                return { toArray: () => rows };
              },
            },
            new Request(url, opts),
            now,
            100,
          );
        },
      };
    },
  });
  const main = { READS: namespace("main:"), CHIRP_SHARED: "1" };
  const dev = { READS: namespace("dev:"), IS_PREVIEW: "1", CHIRP_SHARED: "1" };
  // Populate the old independently tracked ledgers before sharing is enabled.
  const legacyMain = { ...main, CHIRP_SHARED: "0" };
  const legacyDev = { ...dev, CHIRP_SHARED: "0" };
  const begin = (env, id, characters) =>
    usageRequest(env, "begin", { id, characters });
  const confirm = (env, id) => usageRequest(env, "confirmed", { id });
  assert.equal((await begin(legacyMain, "main-old", 20)).status, 204);
  await confirm(legacyMain, "main-old");
  assert.equal((await begin(legacyDev, "dev-old", 30)).status, 204);
  await confirm(legacyDev, "dev-old");
  assert.equal((await begin(legacyDev, "dev-pending", 15)).status, 204);
  assert.equal((await usageRequest(main)).status, 503);
  assert.equal((await usageRequest(dev)).status, 503);
  assert.equal((await begin(main, "before-sync", 1)).status, 503);
  dev.CHIRP_LEDGER = {
    async fetch(_url, opts) {
      const { action, ...data } = JSON.parse(opts.body);
      return productionUsageRequest(main, action, data);
    },
  };
  await syncLegacyUsage(dev);
  await syncLegacyUsage(dev);
  const a = await (await usageRequest(main)).json();
  const b = await (await usageRequest(dev)).json();
  assert.deepEqual(a, b);
  assert.equal(a.consumed, 50);
  assert.equal(a.pending, 15);
  assert.equal(a.available, 35);

  // The pending request was accepted by Google after the initial migration.
  await confirm(legacyDev, "dev-pending");
  await syncLegacyUsage(dev);
  assert.equal((await (await usageRequest(main)).json()).consumed, 65);
  assert.equal((await (await usageRequest(dev)).json()).pending, 0);
  // Two callers compete for the same remaining quota, not two separate limits.
  const responses = await Promise.all([
    begin(main, "new-main", 25),
    begin(dev, "new-dev", 25),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [204, 429]);
  const after = await (await usageRequest(dev)).json();
  assert.equal(after.available, 10);
  let invoked = false;
  await assert.rejects(
    meteredSynthesis(dev, "x".repeat(11), async () => {
      invoked = true;
      return new Response("mock");
    }),
    /Generation limit reached/,
  );
  assert.equal(invoked, false);
  assert.equal(
    (await meteredSynthesis(dev, "hello", async () => new Response("mock")))
      .status,
    200,
  );
  const finalMain = await (await usageRequest(main)).json();
  assert.deepEqual(finalMain, await (await usageRequest(dev)).json());
  assert.equal(finalMain.consumed, 70);
  assert.equal(finalMain.available, 5);
  for (const db of dbs.values()) db.close();
});
