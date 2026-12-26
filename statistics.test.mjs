import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import { authorized, ReadCounts } from "./statistics.mjs";
import worker from "./worker.mjs";

test("only verified Google owner tokens for this client pass", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const claims = {
    email: process.env.TEST_OWNER || "other@example.com",
    email_verified: true,
    sub: "123",
    iss: "https://accounts.google.com",
    aud: "client",
    exp: Math.floor(Date.now() / 1000) + 600,
  };
  const check = async (overrides) =>
    authorized(
      await new SignJWT({ ...claims, ...overrides })
        .setProtectedHeader({ alg: "RS256" })
        .setIssuedAt()
        .sign(privateKey),
      "client",
      publicKey,
    );
  if (process.env.TEST_OWNER) assert.equal(await check({}), true);
  for (const invalid of [
    { email: "other@example.com" },
    { email_verified: false },
    { iss: "other" },
    { aud: "other" },
    { exp: 1 },
  ])
    assert.equal(await check(invalid), false);
});
test("private statistics and write-only counters", async () => {
  const db = new DatabaseSync(":memory:");
  const store = new ReadCounts({
    storage: {
      sql: {
        exec(sql, ...params) {
          const rows = db.prepare(sql).all(...params);
          return { toArray: () => rows };
        },
      },
    },
  });
  const env = {
    READS: {
      getByName: () => ({
        fetch: (url, opts) => store.fetch(new Request(url, opts)),
      }),
    },
  };
  const origin = "https://geosgraph.org";
  const path = "/2026/christmas-netherlands/ml";
  const post = (url, event, from = origin, cf, cookie = "") => {
    const body = JSON.stringify({ event, path, country: "US", region: "Fake" });
    const req = new Request(origin + url, {
      method: "POST",
      body,
      headers: {
        Origin: from,
        Cookie: cookie,
        "Content-Length": String(body.length),
        "Content-Type": "application/json",
        Authorization: "Bearer invalid",
      },
    });
    req.cf = cf;
    return worker.fetch(req, env);
  };
  assert.equal((await post("/api/stats", "view")).status, 401);
  assert.equal(
    (await post("/api/read", "view", "https://example.com")).status,
    403,
  );
  assert.equal((await post("/api/read", "invalid")).status, 400);
  for (const event of ["view", "view", "read", "finish"])
    assert.equal((await post("/api/read", event)).status, 204);
  const [row] = await (
    await store.fetch(new Request("https://internal/report"))
  ).json();
  assert.deepEqual(
    [row.path, row.views, row.reads, row.finishes],
    [path, 2, 1, 1],
  );
  assert.equal(row.country, "");
  assert.equal(row.region, "");
  db.prepare("INSERT INTO totals VALUES(date('now'),?,5,4,3)").run(path);
  db.prepare(
    "INSERT INTO totals VALUES(date('now','-30 days'),?,50,40,30)",
  ).run(path);
  for (const [country, region] of [
    ["IN", "Kerala"],
    ["NL", "Utrecht"],
    ["IN", "Kerala"],
    ["IN", null],
  ]) {
    await post("/api/read", "view", origin, { country, region });
  }
  const report = await (
    await store.fetch(new Request("https://internal/report"))
  ).json();
  assert.equal(
    report.reduce((sum, r) => sum + r.views, 0),
    11,
  );
  assert.equal(
    report.find((r) => r.country === "IN" && r.region === "Kerala").views,
    2,
  );
  assert.equal(report.find((r) => r.country === "IN" && !r.region).views, 1);
  assert.equal(report.find((r) => r.country === "NL").views, 1);
  const issued = await store.fetch(new Request("https://internal/report"));
  const value = issued.headers.get("set-cookie");
  assert.match(value, /Secure; HttpOnly; SameSite=Strict/);
  const cookie = value.split(";")[0];
  const send = (event, c) => post("/api/read", event, origin, undefined, c);
  const totals = () =>
    db
      .prepare(
        "SELECT sum(views),sum(reads),sum(finishes) FROM regional_totals",
      )
      .get();
  const before = totals();
  store.key = undefined;
  for (const event of ["view", "read", "finish"])
    assert.equal((await send(event, cookie)).status, 204);
  assert.deepEqual(totals(), before);
  assert.equal(
    (await post("/api/stats", "view", origin, undefined, cookie)).status,
    401,
  );
  const counted = await store.fetch(
    new Request("https://internal/report", {
      headers: { "X-Reading-Mode": "count" },
    }),
  );
  const countCookie = counted.headers.get("set-cookie").split(";")[0];
  for (const c of [
    countCookie,
    `${cookie}x`,
    "__Host-geosgraph-reads=true",
    "",
  ]) {
    const res = await send("view", c);
    assert.equal(res.headers.has("set-cookie"), false);
  }
  assert.equal(totals()["sum(views)"], before["sum(views)"] + 4);
  db.close();
});

test("preview requests stay on the preview and cannot use production storage", async () => {
  const preview = "https://develop-geosgraph.example.workers.dev";
  const prod = "https://geosgraph.org";
  const calls = [];
  const bindings = {
    GOOGLE_CLIENT_ID: "test.apps.googleusercontent.com",
    READS: {
      getByName(name) {
        return {
          fetch() {
            calls.push(name);
            return new Response(null, { status: 204 });
          },
        };
      },
    },
  };
  const env = { ...bindings, IS_PREVIEW: "1" };
  const get = (host, path, config = env) =>
    worker.fetch(new Request(host + path), config);
  const post = (host, path, from, config = env) => {
    const body = JSON.stringify({
      event: "view",
      path: "/2026/christmas-netherlands/ml",
    });
    return worker.fetch(
      new Request(host + path, {
        method: "POST",
        headers: {
          Origin: from,
          "Content-Type": "application/json",
          "Content-Length": String(body.length),
        },
        body,
      }),
      config,
    );
  };
  assert.match(
    await (await get(preview, "/admin")).text(),
    /Only visits to this preview/,
  );
  assert.equal((await get(preview, "/admin", bindings)).status, 404);
  assert.equal((await get(prod, "/admin")).status, 404);
  assert.equal((await get(`${preview}.example.org`, "/admin")).status, 404);
  assert.equal(
    (
      await get(preview, "/articles/christmas-in-the-netherlands/ml")
    ).headers.get("location"),
    `${preview}/2026/christmas-netherlands/ml`,
  );
  assert.equal((await post(preview, "/api/stats", preview)).status, 401);
  assert.equal((await post(preview, "/api/read", prod)).status, 403);
  assert.equal((await post(prod, "/api/read", preview, bindings)).status, 403);
  assert.equal((await post(preview, "/api/read", preview)).status, 204);
  assert.equal((await post(prod, "/api/read", prod, bindings)).status, 204);
  assert.deepEqual(calls, ["preview-articles", "articles"]);
});
