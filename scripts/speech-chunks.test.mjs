import assert from "node:assert/strict";
import test from "node:test";
import { maxNarrationChunk, splitNarrationText } from "./speech-chunks.mjs";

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

test("a long sentence prefers a clause boundary", () => {
  const first = `${"The families gathered together for the holiday ".repeat(3).trim()};`;
  const second = `${"they enjoyed the lights and the music outside ".repeat(3).trim()}.`;
  assert.deepEqual(splitNarrationText(`${first} ${second}`), [first, second]);
});

test("unusually long unpunctuated text falls back to word boundaries", () => {
  const text = "a rather long sentence without punctuation ".repeat(20).trim();
  const parts = splitNarrationText(text);
  assert.equal(parts.join(" "), text);
  assert.ok(parts.every((part) => part.length <= maxNarrationChunk));
  assert.throws(() => splitNarrationText("x".repeat(300)), /word is too long/);
});
