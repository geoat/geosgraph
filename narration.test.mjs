import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { articlePath, NarrationStore } from "./narration.mjs";
import worker from "./worker.mjs";

test("drafts resume, publish only when complete and serve synchronized clips", async () => {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(q, ...args) {
      const rows = db.prepare(q).all(...args);
      return { toArray: () => rows };
    },
  };
  let calls = 0;
  const store = new NarrationStore(
    sql,
    { GOOGLE_TTS_SERVICE_ACCOUNT: "test" },
    async () => {
      calls++;
      return btoa("test audio");
    },
  );
  const route = (action, body, extra = "") =>
    store.fetch(
      new Request(
        `https://internal/narration?action=${action}${extra}`,
        body ? { method: "POST", body: JSON.stringify(body) } : {},
      ),
    );
  const segments = [
    { source: "Heading", text: "Heading" },
    { source: "Original", text: "Pronunciation adjusted" },
  ];
  assert.equal((await route("manifest")).status, 404);
  const { version } = await (
    await route("start", { voice: "ml-IN-Chirp3-HD-Charon", segments })
  ).json();
  assert.equal((await route("publish", { version })).status, 409);
  await route("generate", { version, index: 0 });
  await route("generate", { version, index: 0 });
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
  await route("generate", { version, index: 1 });
  const preview = await (await route("preview-manifest", {})).json();
  assert.deepEqual(preview.segments, ["Heading", "Original"]);
  const privateClip = await route("preview-clip", { version, index: 0 });
  assert.equal(privateClip.headers.get("cache-control"), "private, no-store");
  assert.equal(await privateClip.text(), "test audio");
  assert.equal((await route("manifest")).status, 404);
  assert.equal((await route("publish", { version })).status, 200);
  const manifest = await (await route("manifest")).json();
  assert.deepEqual(manifest.segments, ["Heading", "Original"]);
  const clip = await route("clip", null, `&version=${version}&index=1`);
  assert.equal(clip.headers.get("content-type"), "audio/mpeg");
  assert.equal(await clip.text(), "test audio");
  await route("start", { voice: "ml-IN-Chirp3-HD-Charon", segments });
  assert.equal((await (await route("manifest")).json()).version, version);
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
