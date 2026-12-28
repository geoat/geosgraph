import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  articlePath,
  mp3Duration,
  NarrationStore,
  narrationObjectName,
} from "./narration.mjs";
import worker from "./worker.mjs";

test("drafts resume, publish only when complete and serve synchronized clips", async () => {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(q, ...args) {
      const rows = db.prepare(q).all(...args);
      return { toArray: () => rows };
    },
  };
  const audio = Buffer.alloc(417);
  audio.set([0xff, 0xfb, 0x90, 0]);
  let calls = 0;
  let invalidAudio = false;
  let synthesisGate;
  const store = new NarrationStore(
    sql,
    { GOOGLE_TTS_SERVICE_ACCOUNT: "test" },
    async () => {
      calls++;
      if (synthesisGate) {
        synthesisGate.started();
        await synthesisGate.wait;
      }
      return invalidAudio ? btoa("invalid") : audio.toString("base64");
    },
  );
  const route = (action, body, extra = "") =>
    store.fetch(
      new Request(
        `https://internal/narration?action=${action}${extra}`,
        body ? { method: "POST", body: JSON.stringify(body) } : {},
      ),
    );
  const edition = {
    path: articlePath,
    lang: "ml",
    date: "2026-12-24",
    segments: [
      { type: "heading", text: "Heading" },
      { type: "paragraph", text: "Original" },
    ],
  };
  const voice = "ml-IN-Chirp3-HD-Charon";
  const request = { edition, voice };
  const quote = await (await route("quote", request)).json();
  assert.match(quote.contentHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(quote, {
    contentHash: quote.contentHash,
    reused: 0,
    total: 2,
    newCharacters: 15,
    unchanged: false,
  });
  assert.equal((await route("manifest")).status, 404);
  const { version } = await (await route("start", request)).json();
  assert.equal((await route("publish", { version, edition })).status, 409);
  assert.equal((await route("preview-manifest", {})).status, 409);
  await route("generate", { version, edition, index: 0 });
  await route("generate", { version, edition, index: 0 });
  assert.equal(calls, 1);
  const resumed = await (await route("quote", request)).json();
  assert.equal(resumed.reused, 1);
  assert.equal(resumed.newCharacters, 8);
  assert.equal(
    (await route("start", { ...request, expectedHash: "old" })).status,
    409,
  );
  assert.equal(
    (
      await route("generate", {
        version,
        index: 1,
        edition: { ...edition, segments: [] },
      })
    ).status,
    409,
  );
  assert.equal(calls, 1);
  assert.equal(
    (await route("clip", null, `&version=${version}&index=0`)).status,
    404,
  );
  const partial = await (await route("preview-manifest", {})).json();
  assert.deepEqual(partial.readyIndices, [0]);
  assert.deepEqual(partial.segments, ["Heading", "Original"]);
  assert.equal(partial.durations[1], null);
  assert.equal((await route("publish", { version, edition })).status, 409);
  assert.equal(
    (await route("preview-clip", { version, index: 1 })).status,
    404,
  );
  assert.equal(
    (await route("preview-clip", { version, index: 0 })).status,
    200,
  );
  assert.equal(
    (await route("preview-clip", null, `&version=${version}&index=0`)).status,
    404,
  );
  // Read-only clip playback and status refresh must remain available during
  // a pending synthesis request, without permitting concurrent mutations.
  const started = Promise.withResolvers();
  const gate = Promise.withResolvers();
  synthesisGate = { started: started.resolve, wait: gate.promise };
  const inflight = route("generate", { version, edition, index: 1 });
  await started.promise;
  try {
    const status = await (await route("status", {})).json();
    assert.deepEqual(status.draft.readyIndices, [0]);
    const savedClip = await route("preview-clip", { version, index: 0 });
    assert.equal(savedClip.status, 200);
    assert.deepEqual(Buffer.from(await savedClip.arrayBuffer()), audio);
    assert.equal(
      (await route("preview-clip", { version, index: 1 })).status,
      404,
    );
    assert.equal((await route("publish", { version, edition })).status, 409);
  } finally {
    gate.resolve();
    synthesisGate = null;
  }
  assert.equal((await inflight).status, 200);
  const updatedStatus = await (await route("status", {})).json();
  assert.deepEqual(updatedStatus.draft.readyIndices.sort(), [0, 1]);
  const preview = await (await route("preview-manifest", {})).json();
  assert.deepEqual(preview.segments, ["Heading", "Original"]);
  assert.deepEqual(preview.readyIndices, [0, 1]);
  const privateClip = await route("preview-clip", { version, index: 0 });
  assert.equal(privateClip.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await privateClip.arrayBuffer()), audio);
  assert.equal((await route("manifest")).status, 404);
  assert.equal((await route("publish", { version, edition })).status, 200);
  const manifest = await (await route("manifest")).json();
  assert.deepEqual(manifest.segments, ["Heading", "Original"]);
  const clip = await route("clip", null, `&version=${version}&index=1`);
  assert.equal(clip.headers.get("content-type"), "audio/mpeg");
  assert.deepEqual(Buffer.from(await clip.arrayBuffer()), audio);
  assert.ok(manifest.generatedAt);
  assert.ok(manifest.contentHash);
  assert.equal(manifest.language, "ml");
  assert.deepEqual(await (await route("start", request)).json(), {
    unchanged: true,
  });
  const changed = {
    ...edition,
    segments: [
      ...edition.segments.slice(0, 1),
      { type: "paragraph", text: "Changed" },
    ],
  };
  const replacement = { edition: changed, voice };
  const changedQuote = await (await route("quote", replacement)).json();
  assert.deepEqual(changedQuote, {
    contentHash: changedQuote.contentHash,
    reused: 1,
    total: 2,
    newCharacters: 7,
    unchanged: false,
  });
  const next = await (await route("start", replacement)).json();
  assert.equal(next.generated, 1);
  assert.equal((await (await route("manifest")).json()).version, version);
  await route("generate", {
    version: next.version,
    edition: changed,
    index: 0,
  });
  assert.equal(calls, 2);
  assert.equal((await route("publish", { version: next.version })).status, 409);
  await route("generate", {
    version: next.version,
    edition: changed,
    index: 1,
  });
  assert.equal(calls, 3);
  assert.equal(
    (await route("publish", { version: next.version, edition })).status,
    409,
  );
  assert.equal(
    (await route("publish", { version: next.version, edition: changed }))
      .status,
    200,
  );
  assert.equal((await (await route("manifest")).json()).version, next.version);
  assert.deepEqual(
    db
      .prepare("SELECT DISTINCT version FROM narration_clips")
      .all()
      .map((row) => row.version),
    [next.version],
  );
  assert.equal(
    (await route("clip", null, `&version=${version}&index=0`)).status,
    404,
  );
  const otherVoice = await (
    await route("quote", { edition: changed, voice: "ml-IN-Chirp3-HD-Kore" })
  ).json();
  assert.equal(otherVoice.reused, 0);
  const retry = await (
    await route("start", { edition: changed, voice: "ml-IN-Chirp3-HD-Kore" })
  ).json();
  invalidAudio = true;
  const job = { version: retry.version, edition: changed, index: 0 };
  assert.equal((await route("generate", job)).status, 502);
  assert.equal((await (await route("status", {})).json()).draft.generated, 0);
  assert.equal((await (await route("manifest")).json()).version, next.version);
  invalidAudio = false;
  assert.equal((await route("generate", job)).status, 200);
  // Removing the current publication cannot remove a newer one or a private draft.
  assert.equal((await route("remove-published", { version })).status, 409);
  assert.equal((await route("manifest")).status, 200);
  assert.equal(
    (await route("remove-published", { version: next.version })).status,
    200,
  );
  assert.equal((await route("manifest")).status, 404);
  assert.equal(
    (await route("clip", null, `&version=${next.version}&index=0`)).status,
    404,
  );
  assert.equal(
    (await route("preview-clip", { version: retry.version, index: 0 })).status,
    200,
  );
  assert.equal(store.state("published-rules"), null);
  assert.equal(store.state("draft").version, retry.version);
  assert.deepEqual(
    db
      .prepare("SELECT DISTINCT version FROM narration_clips")
      .all()
      .map((row) => row.version),
    [retry.version],
  );
  db.close();
});
test("audio mutation requires Google authorization", async () => {
  const origin = "https://develop-geosgraph.test.workers.dev";
  const env = {
    IS_PREVIEW: "1",
    GOOGLE_CLIENT_ID: "test",
    READS: {
      getByName() {
        throw Error("unauthorized");
      },
    },
  };
  const url = `${origin}/api/audio?action=start&path=${encodeURIComponent(articlePath)}`;
  const res = await worker.fetch(
    new Request(url, {
      method: "POST",
      headers: { Origin: origin },
      body: "{}",
    }),
    env,
  );
  assert.equal(res.status, 401);
  for (const action of [
    "remove-published",
    "local-start",
    "local-clip",
    "preview-manifest",
    "preview-clip",
    "export-manifest",
    "save-pronunciations",
    "export-clip",
    "import-start",
    "import-clip",
  ]) {
    const previewUrl = `${origin}/api/audio?action=${action}&path=${encodeURIComponent(articlePath)}`;
    assert.equal(
      (await worker.fetch(new Request(previewUrl), env)).status,
      404,
    );
    assert.equal(
      (
        await worker.fetch(
          new Request(previewUrl, {
            method: "POST",
            headers: { Origin: origin },
            body: "{}",
          }),
          env,
        )
      ).status,
      401,
    );
  }
});

test("audio namespaces and MP3 duration metadata", () => {
  assert.notEqual(
    narrationObjectName(articlePath, false),
    narrationObjectName(articlePath, true),
  );
  assert.notEqual(
    narrationObjectName(articlePath, true),
    narrationObjectName("/2026/christmas-netherlands/en", true),
  );
  assert.notEqual(
    narrationObjectName(articlePath, true),
    narrationObjectName("/2026/other/ml", true),
  );
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  assert.equal(
    mp3Duration(Buffer.concat([frame, frame]).toString("base64")),
    0.052,
  );
  assert.equal(mp3Duration(btoa("not an mp3")), null);
});

test("public audio only allocates known, independently keyed editions", async () => {
  const origin = "https://develop-geosgraph.test.workers.dev";
  const names = [];
  let loads = 0;
  const env = {
    IS_PREVIEW: "1",
    ASSETS: {
      fetch: () => {
        loads++;
        return Response.json([
          { path: articlePath },
          { path: "/2026/christmas-netherlands/en" },
        ]);
      },
    },
    READS: {
      getByName: (name) => {
        names.push(name);
        return { fetch: () => new Response(null, { status: 404 }) };
      },
    },
  };
  for (const path of [
    articlePath,
    "/2026/christmas-netherlands/en",
    "/2026/unknown/ml",
  ])
    assert.equal(
      (
        await worker.fetch(
          new Request(
            `${origin}/api/audio?action=manifest&path=${encodeURIComponent(path)}`,
          ),
          env,
        )
      ).status,
      404,
    );
  assert.equal(loads, 1);
  assert.deepEqual(names, [
    narrationObjectName(articlePath, true),
    narrationObjectName("/2026/christmas-netherlands/en", true),
  ]);
});

test("transfer between isolated environments preserves synchronization without synthesis", async () => {
  const makeStore = (generate) => {
    const db = new DatabaseSync(":memory:");
    const store = new NarrationStore(
      {
        exec(q, ...args) {
          const rows = db.prepare(q).all(...args);
          return { toArray: () => rows };
        },
      },
      { GOOGLE_TTS_SERVICE_ACCOUNT: "test" },
      generate,
      {
        transactionSync(fn) {
          db.exec("BEGIN");
          try {
            const result = fn();
            db.exec("COMMIT");
            return result;
          } catch (error) {
            db.exec("ROLLBACK");
            throw error;
          }
        },
      },
    );
    const route = (action, body, extra = "") =>
      store.fetch(
        new Request(
          `https://internal/narration?action=${action}${extra}`,
          body === undefined
            ? {}
            : { method: "POST", body: JSON.stringify(body) },
        ),
      );
    return { db, route };
  };
  const edition = {
    path: articlePath,
    lang: "ml",
    date: "2026-12-24",
    segments: [
      { type: "heading", text: "Heading" },
      { type: "paragraph", text: "Article" },
    ],
  };
  const voice = "ml-IN-Chirp3-HD-Kore";
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0]);
  const mp3 = frame.toString("base64");
  let synthCalls = 0;
  const source = makeStore(async () => {
    synthCalls++;
    return mp3;
  });
  const target = makeStore(async () => {
    synthCalls++;
    return mp3;
  });
  const prepare = async (route) => {
    const { version } = await (await route("start", { edition, voice })).json();
    assert.equal(
      (await route("export-manifest", { source: "draft" })).status,
      409,
    );
    for (let index = 0; index < edition.segments.length; index++)
      assert.equal(
        (await route("generate", { edition, version, index })).status,
        200,
      );
    return version;
  };
  try {
    const original = await prepare(target.route);
    await target.route("publish", { edition, version: original });
    const version = await prepare(source.route);
    const manifest = await (
      await source.route("export-manifest", { source: "draft" })
    ).json();
    assert.equal(manifest.contentHash.length, 64);
    assert.equal(manifest.version, version);
    assert.equal(manifest.total, 2);
    const clips = [];
    for (let index = 0; index < manifest.total; index++)
      clips.push(
        await (
          await source.route("export-clip", { source: "draft", version, index })
        ).json(),
      );
    await source.route("publish", { edition, version });
    assert.equal(
      (
        await (
          await source.route("export-manifest", { source: "published" })
        ).json()
      ).version,
      version,
    );
    const oldRules = [{ written: "Heading", spoken: "Title" }];
    await target.route("save-pronunciations", { edition, rules: oldRules });
    const oldDraft = await (
      await target.route("start", { edition, voice })
    ).json();
    const start = { manifest, edition, expectedDraft: oldDraft.version };
    assert.equal(
      (
        await target.route("import-start", {
          ...start,
          edition: {
            ...edition,
            segments: [{ type: "heading", text: "Changed" }],
          },
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await target.route("import-start", {
          ...start,
          manifest: { ...manifest, language: "en" },
        })
      ).status,
      400,
    );
    const imported = await (await target.route("import-start", start)).json();
    assert.equal(imported.importedFrom, version);
    assert.notEqual(imported.version, version);
    const upload = (index, override = {}) =>
      target.route("import-clip", {
        ...clips[index],
        edition,
        version: imported.version,
        index,
        ...override,
      });
    assert.equal((await upload(0, { sha256: "0".repeat(64) })).status, 400);
    assert.equal((await upload(0, clips[1])).status, 400);
    const unchanged = await (await target.route("status", {})).json();
    assert.equal(unchanged.draft.version, oldDraft.version);
    assert.deepEqual(unchanged.rules, oldRules);
    assert.equal((await upload(0)).status, 200);
    assert.equal((await upload(0)).status, 200);
    assert.equal(
      (
        await target.route("generate", {
          edition,
          version: imported.version,
          index: 1,
        })
      ).status,
      409,
    );
    assert.equal(
      (await target.route("publish", { edition, version: imported.version }))
        .status,
      409,
    );
    assert.equal(
      (await (await target.route("manifest")).json()).version,
      original,
    );
    const resumed = await (await target.route("import-start", start)).json();
    assert.equal(resumed.version, imported.version);
    assert.equal(resumed.generated, 1);
    target.db.exec(
      "CREATE TRIGGER fail_swap BEFORE DELETE ON narration_state WHEN OLD.id='incoming' BEGIN SELECT RAISE(ABORT,'simulated storage failure'); END",
    );
    await assert.rejects(upload(1), /simulated storage failure/);
    const rolledBack = await (await target.route("status", {})).json();
    assert.equal(rolledBack.draft.version, oldDraft.version);
    assert.deepEqual(rolledBack.rules, oldRules);
    target.db.exec("DROP TRIGGER fail_swap");
    assert.equal((await upload(1)).status, 200);
    const complete = await (await target.route("status", {})).json();
    assert.equal(complete.draft.version, imported.version);
    assert.deepEqual(complete.rules, []);
    const previousUsage = synthCalls;
    assert.equal(
      (await target.route("publish", { edition, version: imported.version }))
        .status,
      200,
    );
    const published = await (await target.route("manifest")).json();
    assert.equal(published.version, imported.version);
    assert.equal(published.generatedAt, manifest.generatedAt);
    assert.equal(published.contentHash, manifest.contentHash);
    assert.deepEqual(
      published.segments,
      edition.segments.map((x) => x.text),
    );
    assert.deepEqual(published.durations, [mp3Duration(mp3), mp3Duration(mp3)]);
    assert.equal(synthCalls, previousUsage);
    assert.equal(synthCalls, 4);
    const result = await target.route(
      "clip",
      undefined,
      `&version=${published.version}&index=1`,
    );
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), frame);
  } finally {
    source.db.close();
    target.db.close();
  }
});

test("Kokoro clips use the draft workflow without Google credentials or usage", async () => {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(q, ...args) {
      const rows = db.prepare(q).all(...args);
      return { toArray: () => rows };
    },
  };
  const store = new NarrationStore(
    sql,
    { CHIRP_MONTHLY_LIMIT: "0" },
    async () => {
      throw Error("Google must never be invoked");
    },
  );
  const edition = {
    path: "/2026/christmas-netherlands/en",
    lang: "en",
    date: "2026-12-24",
    segments: [
      { type: "paragraph", text: "Welcome to Delft." },
      { type: "paragraph", text: "Happy Christmas." },
    ],
  };
  const voice = "en-Kokoro-v1-q8-af_heart";
  const send = (action, body) =>
    store.fetch(
      new Request(
        `https://internal/narration?action=${action}`,
        body ? { method: "POST", body: JSON.stringify(body) } : {},
      ),
    );
  const req = { edition, voice };
  await send("save-pronunciations", {
    edition,
    rules: [{ written: "Delft", spoken: "Delft City" }],
  });
  const quote = await (await send("quote", req)).json();
  assert.equal(quote.newCharacters, 0);
  assert.equal((await send("start", req)).status, 400);
  const draft = await (await send("local-start", req)).json();
  assert.equal(draft.segments[0].text, "Welcome to Delft City.");
  assert.equal(
    (await send("generate", { edition, version: draft.version, index: 0 }))
      .status,
    400,
  );
  const mp3 = Buffer.concat([
    Buffer.from([255, 251, 144, 0]),
    Buffer.alloc(413),
  ]).toString("base64");
  const clip = {
    edition,
    version: draft.version,
    index: 0,
    segmentHash: draft.segments[0].hash,
    mp3,
  };
  assert.equal(
    (await send("local-clip", { ...clip, segmentHash: "wrong" })).status,
    400,
  );
  assert.equal(
    (
      await send("local-clip", {
        ...clip,
        index: 1,
        segmentHash: draft.segments[1].hash,
      })
    ).status,
    200,
  );
  const sparsePreview = await (await send("preview-manifest", {})).json();
  assert.deepEqual(sparsePreview.readyIndices, [1]);
  assert.equal(
    (await send("preview-clip", { version: draft.version, index: 0 })).status,
    404,
  );
  assert.equal(
    (await send("preview-clip", { version: draft.version, index: 1 })).status,
    200,
  );
  assert.equal((await (await send("local-start", req)).json()).generated, 1);
  assert.equal((await send("local-clip", clip)).status, 200);
  assert.equal(
    (await send("publish", { edition, version: draft.version })).status,
    200,
  );
  const manifest = await (await send("manifest")).json();
  assert.equal(manifest.voice, voice);
  assert.deepEqual(
    manifest.segments,
    edition.segments.map((s) => s.text),
  );
  assert.equal(
    (await (await send("export-manifest", { source: "published" })).json())
      .voice,
    voice,
  );
  await send("save-pronunciations", {
    edition,
    rules: [{ written: "Delft", spoken: "Del ft" }],
  });
  const changed = await (await send("quote", req)).json();
  assert.equal(changed.reused, 1);
  assert.equal(changed.newCharacters, 0);
  assert.equal(
    (await send("local-start", { ...req, edition: { ...edition, lang: "ml" } }))
      .status,
    400,
  );
  db.close();
});

test("single-clip regeneration replaces only validated private audio", async () => {
  for (const local of [false, true]) {
    const db = new DatabaseSync(":memory:");
    const sql = {
      exec(q, ...args) {
        const rows = db.prepare(q).all(...args);
        return { toArray: () => rows };
      },
    };
    const original = Buffer.alloc(417);
    original.set([255, 251, 144, 0]);
    const replacement = Buffer.concat([original, original]);
    let generated = original.toString("base64");
    let calls = 0;
    const store = new NarrationStore(
      sql,
      { GOOGLE_TTS_SERVICE_ACCOUNT: "test" },
      async () => {
        calls++;
        return generated;
      },
    );
    const edition = {
      path: "/2026/christmas-netherlands/en",
      lang: "en",
      date: "2026-12-24",
      segments: [
        { type: "heading", text: "Heading" },
        { type: "paragraph", text: "Original" },
      ],
    };
    const voice = local ? "en-Kokoro-v1-q8-af_heart" : "en-US-Chirp3-HD-Charon";
    const route = (action, data) =>
      store.fetch(
        new Request(`https://internal/narration?action=${action}`, {
          method: "POST",
          body: JSON.stringify(data),
        }),
      );
    const draft = await (
      await route(local ? "local-start" : "start", { edition, voice })
    ).json();
    const save = (index, replace = false, mp3 = generated) =>
      route(local ? "local-clip" : "generate", {
        edition,
        version: draft.version,
        index,
        replace,
        segmentHash: draft.segments[index].hash,
        mp3,
      });
    assert.equal((await save(0, true)).status, 409);
    assert.equal((await save(0)).status, 200);
    assert.equal((await save(1)).status, 200);
    const before = store.state("draft").durations;
    generated = btoa("invalid");
    assert.equal((await save(0, true)).status, local ? 400 : 502);
    assert.equal(store.clip(draft.version, 0), original.toString("base64"));
    assert.deepEqual(store.state("draft").durations, before);
    // A failed replacement leaves the saved clip available for private playback.
    const preview = () =>
      route("preview-clip", { version: draft.version, index: 0 });
    const saved = await preview();
    assert.equal(saved.headers.get("Content-Type"), "audio/mpeg");
    assert.equal(saved.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(Buffer.from(await saved.arrayBuffer()), original);
    generated = replacement.toString("base64");
    // Ordinary generation is idempotent and skips this already saved clip.
    assert.equal((await save(0)).status, 200);
    assert.deepEqual(
      Buffer.from(await (await preview()).arrayBuffer()),
      original,
    );
    assert.equal((await save(0, true)).status, 200);
    assert.deepEqual(
      Buffer.from(await (await preview()).arrayBuffer()),
      replacement,
    );
    assert.equal(store.count(draft.version), 2);
    assert.equal(store.clip(draft.version, 0), generated);
    assert.equal(store.clip(draft.version, 1), original.toString("base64"));
    assert.deepEqual(store.state("draft").durations, [
      mp3Duration(generated),
      before[1],
    ]);
    assert.equal(
      (await route("publish", { edition, version: draft.version })).status,
      200,
    );
    assert.equal((await save(0, true)).status, 409);
    assert.equal(store.clip(draft.version, 0), generated);
    assert.equal(calls, local ? 0 : 4);
    db.close();
  }
});
