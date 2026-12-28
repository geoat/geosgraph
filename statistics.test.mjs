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
    ASSETS: {
      fetch: () =>
        Response.json([
          { path: "/2026/christmas-netherlands/ml" },
          { path: "/2026/christmas-netherlands/en" },
        ]),
    },
    READS: {
      getByName: () => ({
        fetch: (url, opts) => store.fetch(new Request(url, opts)),
      }),
    },
  };
  const origin = "https://geosgraph.org";
  const path = "/2026/christmas-netherlands/ml";
  const post = (url, event, from = origin, cf, cookie = "", extra = {}) => {
    const body = JSON.stringify({
      event,
      path,
      country: "US",
      region: "Fake",
      ...extra,
    });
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
  const en = "/2026/christmas-netherlands/en";
  const location = { country: "NL", region: "Utrecht" };
  const listening = (event, extra = {}, preference = "") =>
    post("/api/read", event, origin, location, preference, {
      path: en,
      ...extra,
    });
  assert.equal((await listening("listen-start")).status, 204);
  assert.equal((await listening("listen-time", { seconds: 30 })).status, 204);
  assert.equal((await listening("listen-time", { seconds: 45 })).status, 204);
  assert.equal((await listening("listen-finish")).status, 204);
  assert.equal((await listening("listen-start", {}, cookie)).status, 204);
  assert.equal(
    (await listening("listen-time", { seconds: 100 }, cookie)).status,
    204,
  );
  assert.equal((await listening("listen-finish", {}, cookie)).status, 204);
  for (const seconds of [0, -1, 0.1, 301, "30", null])
    assert.equal((await listening("listen-time", { seconds })).status, 400);
  assert.equal((await listening("listen-start", { seconds: 5 })).status, 400);
  assert.equal(
    (await listening("listen-time", { seconds: 10, path: "/2026/fake/en" }))
      .status,
    400,
  );
  assert.equal((await listening("view")).status, 204);
  const combined = await (
    await store.fetch(new Request("https://internal/report"))
  ).json();
  const audio = combined.find((r) => r.path === en);
  assert.deepEqual(
    [
      audio.country,
      audio.region,
      audio.views,
      audio.listens,
      audio.listening_seconds,
      audio.listen_finishes,
    ],
    ["NL", "Utrecht", 1, 1, 75, 1],
  );
  assert.equal(combined.find((r) => r.path === path).listens, 0);
  db.close();
});

test("preview requests stay on the preview and cannot use production storage", async () => {
  const preview = "https://develop-geosgraph.example.workers.dev";
  const prod = "https://geosgraph.org";
  const calls = [];
  const bindings = {
    ASSETS: {
      fetch: () => Response.json([{ path: "/2026/christmas-netherlands/ml" }]),
    },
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

test("admin sessions persist, expire, revoke and enable narration in both environments", async () => {
  const stores = new Map();
  const edition = {
    path: "/2026/christmas-netherlands/en",
    lang: "en",
    date: "2026-12-24",
    segments: [{ type: "paragraph", text: "Sample narration" }],
  };
  const assets = { fetch: () => Response.json([edition]) };
  function binding(env) {
    return {
      getByName(name) {
        if (!stores.has(name)) {
          const db = new DatabaseSync(":memory:");
          const store = new ReadCounts(
            {
              storage: {
                sql: {
                  exec(sql, ...params) {
                    const rows = db.prepare(sql).all(...params);
                    return { toArray: () => rows };
                  },
                },
              },
            },
            env,
          );
          stores.set(name, { db, store });
        }
        const { store } = stores.get(name);
        return { fetch: (url, opts) => store.fetch(new Request(url, opts)) };
      },
    };
  }
  for (const preview of [false, true]) {
    const origin = preview
      ? "https://develop-geosgraph.arungeothomas-144.workers.dev"
      : "https://geosgraph.org";
    const env = {
      GOOGLE_CLIENT_ID: "test.apps.googleusercontent.com",
      CHIRP_MONTHLY_LIMIT: "900000",
      GOOGLE_TTS_SERVICE_ACCOUNT: "test",
      IS_PREVIEW: preview ? "1" : "0",
      ASSETS: assets,
    };
    env.READS = binding(env);
    const token = Buffer.from(
      crypto.getRandomValues(new Uint8Array(32)),
    ).toString("base64url");
    const cookie = `__Host-geosgraph-admin=${token}`;
    const call = (path, body = {}, from = origin, value = cookie) =>
      worker.fetch(
        new Request(origin + path, {
          method: "POST",
          headers: {
            Origin: from,
            Cookie: value,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        }),
        env,
      );
    assert.equal((await call("/api/admin-session?action=login")).status, 401);
    assert.equal((await call("/api/stats")).status, 401);
    // Simulate the private session creation step after Google verification.
    const name = preview ? "preview-admin-sessions" : "admin-sessions";
    assert.equal(
      (
        await env.READS.getByName(name).fetch(
          "https://internal/admin-session",
          {
            method: "POST",
            body: JSON.stringify({ action: "create", token, origin }),
          },
        )
      ).status,
      204,
    );
    const row = stores
      .get(name)
      .db.prepare("SELECT * FROM admin_sessions")
      .get();
    assert.notEqual(row.digest, token);
    assert.equal((await call("/api/stats")).status, 200);
    assert.equal(
      (await call("/api/stats", {}, "https://other.example")).status,
      403,
    );
    assert.equal(
      (await call("/api/stats", {}, origin, `${cookie}x`)).status,
      401,
    );
    const audio = (action, data) =>
      call(
        `/api/audio?action=${action}&path=${encodeURIComponent(edition.path)}`,
        data,
      );
    const usage = await (await audio("usage")).json();
    assert.equal(usage.limit, 900000);
    const status = await (await audio("status")).json();
    assert.equal(status.configured, true);
    const voice = "en-Kokoro-v1-q8-af_heart";
    const start = await audio("local-start", { voice });
    assert.equal(start.status, 200, await start.clone().text());
    assert.equal((await start.json()).voice, voice);
    assert.equal(
      (await audio("start", { voice: "en-US-Chirp3-HD-Charon" })).status,
      200,
    );
    // Check an expired session and then revoke a valid one.
    stores.get(name).db.prepare("UPDATE admin_sessions SET expires=0").run();
    assert.equal((await call("/api/stats")).status, 401);
    stores
      .get(name)
      .db.prepare("UPDATE admin_sessions SET expires=?")
      .run(Math.floor(Date.now() / 1000) + 60);
    assert.equal((await call("/api/stats")).status, 200);
    const logout = await call("/api/admin-session?action=logout");
    assert.equal(logout.status, 204);
    assert.match(
      logout.headers.get("set-cookie"),
      /Max-Age=0; Path=\/; Secure; HttpOnly; SameSite=Strict/,
    );
    assert.equal((await call("/api/stats")).status, 401);
  }
  for (const { db } of stores.values()) db.close();
});
