import assert from "node:assert/strict";
import test from "node:test";
import {
  guardNarrationTokenizer,
  maxNarrationChunk,
  splitNarrationText,
} from "./speech-chunks.mjs";

test("short paragraphs use one synthesis call", () => {
  const text = "The winter sky was clear. The streets were quiet.";
  assert.deepEqual(splitNarrationText(text), [text]);
});

test("long paragraphs preserve whole sentences within the budget", () => {
  const first = `${"A beautiful winter morning brought everyone outside. ".repeat(3).trim()}`;
  const sentence = `${"The bells rang across the city and the streets filled with laughter ".repeat(3).trim()}.`;
  const parts = splitNarrationText(`${first} ${sentence}`);
  assert.equal(parts.at(-1), sentence);
  assert.equal(parts.join(" "), `${first} ${sentence}`);
  assert.ok(parts.every((part) => part.length <= maxNarrationChunk));
});

test("even long sentences and clauses stay intact", () => {
  const text = `${"The families gathered together for the holiday ".repeat(3).trim()}; ${"they enjoyed the lights and the music outside ".repeat(3).trim()}.`;
  assert.ok(text.length > maxNarrationChunk);
  assert.deepEqual(splitNarrationText(text), [text]);
});

test("unpunctuated text stays intact without a word boundary fallback", () => {
  const text = "a rather long sentence without punctuation ".repeat(20).trim();
  assert.deepEqual(splitNarrationText(text), [text]);
  assert.deepEqual(splitNarrationText("x".repeat(300)), ["x".repeat(300)]);
});

test("tokenizer refuses over-limit input instead of truncating it", () => {
  let options;
  const guard = guardNarrationTokenizer((text, opts) => {
    options = opts;
    return { input_ids: { dims: [1, text.length] } };
  });
  assert.equal(
    guard("x".repeat(512), { truncation: true }).input_ids.dims[1],
    512,
  );
  assert.equal(options.truncation, false);
  assert.throws(
    () => guard("x".repeat(513), { truncation: true }),
    /model limit/,
  );
});

test("titles, initials and dotted abbreviations do not split a sentence", () => {
  const first = `${"A beautiful winter morning brought everyone outside. ".repeat(4).trim()}`;
  for (const name of ["Dr. Smith", "Arun G. Thomas", "The U.S. Army"]) {
    const sentence = `${name} ${"walked through the streets with the crowd listening to the music and watching the lights ".repeat(3).trim()}.`;
    const parts = splitNarrationText(`${first} ${sentence}`);
    assert.equal(parts.at(-1), sentence);
  }
});
