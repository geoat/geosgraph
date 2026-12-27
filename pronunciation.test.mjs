import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { articlePath, NarrationStore } from "./narration.mjs";
import { pronunciationPlan } from "./pronunciation.mjs";

const rules = [{ written: "Delft", spoken: "ഡെൽഫ്റ്റ്" }];
const edition = {
  path: articlePath,
  lang: "ml",
  date: "2026-12-24",
  segments: [
    { type: "heading", text: "കേരളം" },
    { type: "paragraph", text: "Delft, Delft." },
  ],
};
test("whole words, Malayalam combining marks, literal phrases, longest match and no recursion", () => {
  const plan = pronunciationPlan(
    { segments: [{ text: "മല മലയിൽ Delft Delft City C++ delft" }] },
    [
      { written: "മല", spoken: "Delft" },
      ...rules,
      { written: "Delft City", spoken: "city" },
      { written: "C++", spoken: "C plus plus" },
    ],
  );
  assert.deepEqual(plan.matches, [1, 1, 1, 1]);
  assert.equal(
    plan.changed[0].text,
    "Delft മലയിൽ ഡെൽഫ്റ്റ് city C plus plus delft",
  );
  assert.throws(() => pronunciationPlan(edition, [...rules, ...rules]));
  assert.throws(() =>
    pronunciationPlan(edition, [{ written: "a", spoken: " " }]),
  );
  assert.throws(() =>
    pronunciationPlan({ segments: [{ text: "x ".repeat(100) }] }, [
      { written: "x", spoken: "y".repeat(100) },
    ]),
  );
});
test("spoken input controls quote, draft reuse, publication and transfer while displayed text stays original", async () => {
  const calls = [];
  function instance() {
    const db = new DatabaseSync(":memory:");
    const store = new NarrationStore(
      {
        exec(q, ...args) {
          const rows = db.prepare(q).all(...args);
          return { toArray: () => rows };
        },
      },
      { GOOGLE_TTS_SERVICE_ACCOUNT: "test" },
      async (_, text) => {
        calls.push(text);
        const frame = Buffer.alloc(417);
        frame.set([255, 251, 144, 0]);
        return frame.toString("base64");
      },
    );
    return async (action, body = {}) => {
      const res = await store.fetch(
        new Request(
          `https://internal/narration?action=${action}`,
          action === "manifest"
            ? {}
            : {
                method: "POST",
                body: JSON.stringify({
                  edition,
                  voice: "ml-IN-Chirp3-HD-Kore",
                  ...body,
                }),
              },
        ),
      );
      return { status: res.status, ...(await res.json()) };
    };
  }
  const route = instance();
  const first = await route("start");
  for (const index of [0, 1])
    await route("generate", { version: first.version, index });
  assert.deepEqual(
    (await route("save-pronunciations", { rules })).matches,
    [2],
  );
  assert.deepEqual((await route("status")).rules, rules);
  assert.equal(
    (await route("publish", { version: first.version })).status,
    409,
  );
  const quote = await route("quote");
  assert.equal(quote.reused, 1);
  const spoken = "ഡെൽഫ്റ്റ്, ഡെൽഫ്റ്റ്.";
  assert.equal(quote.newCharacters, Array.from(spoken).length);
  const { version, generated } = await route("start", {
    expectedHash: quote.contentHash,
  });
  assert.equal(generated, 1);
  await route("generate", { version, index: 1 });
  assert.deepEqual(calls, ["കേരളം", "Delft, Delft.", spoken]);
  assert.equal((await route("publish", { version })).status, 200);
  const live = await route("manifest");
  assert.deepEqual(
    live.segments,
    edition.segments.map((x) => x.text),
  );
  assert.equal(live.rules, undefined);
  assert.equal((await route("quote")).unchanged, true);
  const manifest = await route("export-manifest", { source: "published" });
  assert.deepEqual(manifest.rules, rules);
  const target = instance();
  const staged = await target("import-start", {
    manifest,
    expectedDraft: null,
  });
  assert.equal(staged.status, 200);
  assert.deepEqual((await target("status")).rules, []);
  for (let index = 0; index < 2; index++) {
    const clip = await route("export-clip", {
      source: "published",
      version,
      index,
    });
    assert.equal(
      (
        await target("import-clip", {
          version: staged.version,
          index,
          mp3: clip.mp3,
          sha256: clip.sha256,
        })
      ).status,
      200,
    );
  }
  assert.deepEqual((await target("status")).rules, rules);
  await route("save-pronunciations", { rules: [] });
  assert.equal(
    (await route("quote")).newCharacters,
    Array.from("Delft, Delft.").length,
  );
});
