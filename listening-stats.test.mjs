import assert from "node:assert/strict";
import test from "node:test";
import { createListeningTracker } from "./app/listening-stats.ts";

test("listening time uses real playback, batches progress and counts one start and end", () => {
  const events = [];
  const tracker = createListeningTracker((event, seconds) =>
    events.push([event, seconds]),
  );
  tracker.playing(0, 0, 1);
  tracker.sample(15, 15000, 1);
  assert.deepEqual(events, [["listen-start", undefined]]);
  tracker.sample(30, 30000, 1);
  assert.deepEqual(events.at(-1), ["listen-time", 30]);
  tracker.interrupt(32, 32000, 1);
  tracker.flush();
  assert.deepEqual(events.at(-1), ["listen-time", 2]);
  tracker.sample(32, 60000, 1); // paused
  tracker.playing(100, 60000, 2); // seek and resume at 2x
  tracker.sample(120, 70000, 2);
  tracker.interrupt(120, 80000, 2); // stalled
  tracker.playing(0, 90000, 1); // next clip
  tracker.sample(5, 95000, 1);
  tracker.finish();
  tracker.finish();
  assert.deepEqual(events, [
    ["listen-start", undefined],
    ["listen-time", 30],
    ["listen-time", 2],
    ["listen-time", 15],
    ["listen-finish", undefined],
  ]);
});

test("seeking is reset and elapsed wall time caps media progress", () => {
  const events = [];
  const tracker = createListeningTracker((event, seconds) =>
    events.push([event, seconds]),
  );
  tracker.playing(0, 0, 1);
  tracker.sample(200, 2000, 1);
  tracker.reset();
  tracker.sample(250, 3000, 1);
  tracker.playing(250, 4000, 1);
  tracker.sample(251, 5000, 1);
  tracker.flush();
  assert.deepEqual(events, [
    ["listen-start", undefined],
    ["listen-time", 3],
  ]);
});
