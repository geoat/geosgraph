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
  const store = new NarrationStore(
    sql,
    { GOOGLE_TTS_SERVICE_ACCOUNT: "test" },
    async () => {
      calls++;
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
  assert.equal((await route("preview-manifest", {})).status, 409);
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
  await route("generate", { version, edition, index: 1 });
  const preview = await (await route("preview-manifest", {})).json();
  assert.deepEqual(preview.segments, ["Heading", "Original"]);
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
  for (const action of ["preview-manifest", "preview-clip"]) {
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
