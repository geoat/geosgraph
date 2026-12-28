type ListeningEvent = "listen-start" | "listen-time" | "listen-finish";

// Only real media progress counts. Use wall time as a ceiling so seeks,
// buffering and faster playback cannot inflate the listening duration.
export function createListeningTracker(
  send: (event: ListeningEvent, seconds?: number) => void,
) {
  let started = false;
  let finished = false;
  let pending = 0;
  let last: { media: number; now: number; rate: number } | null = null;
  function flush() {
    while (pending >= 1) {
      const seconds = Math.min(300, Math.floor(pending));
      pending -= seconds;
      send("listen-time", seconds);
    }
  }
  function sample(media: number, now: number, rate: number) {
    if (!last || !Number.isFinite(media) || !Number.isFinite(now)) return;
    const wall = Math.max(0, (now - last.now) / 1000);
    const played = Math.max(0, (media - last.media) / last.rate);
    pending += Math.min(wall, played);
    last = { media, now, rate: rate > 0 ? rate : 1 };
    if (pending >= 30) flush();
  }
  return {
    playing(media: number, now: number, rate: number) {
      if (!started) {
        started = true;
        send("listen-start");
      }
      last = { media, now, rate: rate > 0 ? rate : 1 };
    },
    sample,
    interrupt(media: number, now: number, rate: number) {
      sample(media, now, rate);
      last = null;
    },
    reset() {
      last = null;
    },
    flush,
    finish() {
      flush();
      if (started && !finished) {
        finished = true;
        send("listen-finish");
      }
    },
  };
}

export function articleListeningTracker(path: string) {
  return createListeningTracker((event, seconds) => {
    void fetch("/api/read", {
      method: "POST",
      credentials: "same-origin",
      referrerPolicy: "origin",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, event, ...(seconds ? { seconds } : {}) }),
    }).catch(() => {});
  });
}
