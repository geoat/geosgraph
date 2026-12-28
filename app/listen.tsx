"use client";
import {
  Headphones,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { isAdminAudioPreview } from "./admin-audio-preview";
import { articleListeningTracker } from "./listening-stats";

type Preview = {
  mode: "local" | "published" | "draft";
  voiceURI?: string;
};
type Manifest = {
  version: string;
  segments: string[];
  durations?: number[];
  // A private draft playlist may contain only a subset of the article.
  clipIndices?: number[];
  articleTotal?: number;
};

function draftPlaylist(
  value: Manifest & { readyIndices?: number[] },
  nodes: HTMLElement[],
) {
  // Validate the full article before mapping saved clips onto a compact playlist.
  if (!matchesArticle(value, nodes)) return null;
  const ready = value.readyIndices;
  if (
    !Array.isArray(ready) ||
    !ready.length ||
    ready.some(
      (i, j) =>
        !Number.isInteger(i) ||
        i < 0 ||
        i >= nodes.length ||
        (j > 0 && i <= ready[j - 1]),
    )
  )
    return null;
  const durations = ready.map((i) => value.durations?.[i]);
  if (
    durations.some(
      (d) => typeof d !== "number" || !Number.isFinite(d) || d <= 0,
    )
  )
    return null;
  return {
    nodes: ready.map((i) => nodes[i]),
    manifest: {
      version: value.version,
      segments: ready.map((i) => value.segments[i]),
      durations: durations as number[],
      clipIndices: ready,
      articleTotal: nodes.length,
    },
  };
}
function articleSegments() {
  const body = document.querySelector(".prose");
  const nodes = [
    document.querySelector<HTMLElement>("article h1"),
    document.querySelector<HTMLElement>("article .subtitle"),
    ...Array.from(
      body?.querySelectorAll<HTMLElement>("h2,h3,p,li,blockquote") ?? [],
    ),
  ];
  return nodes.filter(
    (el): el is HTMLElement =>
      !!el &&
      !!el.textContent?.trim() &&
      !el.closest("figure,dialog,button,svg,script,style") &&
      (!body?.contains(el) || !el.parentElement?.closest("p,li,blockquote")),
  );
}
function matchesArticle(value: Manifest, nodes: HTMLElement[]) {
  return (
    typeof value?.version === "string" &&
    !!value.version &&
    Array.isArray(value.segments) &&
    nodes.length > 0 &&
    value.segments.length === nodes.length &&
    value.segments.every(
      (text, i) =>
        text.replace(/\s+/g, " ").trim() ===
        nodes[i].textContent?.replace(/\s+/g, " ").trim(),
    )
  );
}
function clock(seconds: number) {
  return (
    Math.floor(seconds / 60) +
    ":" +
    String(Math.floor(seconds % 60)).padStart(2, "0")
  );
}
const labels = {
  ml: {
    removed: "ഓഡിയോ ഇനി ലഭ്യമല്ല.",
    refresh: "പേജ് പുതുക്കുക",
    updated: "ഓഡിയോ പുതുക്കിയിട്ടുണ്ട്.",
    restart: "പേജ് പുതുക്കി ആദ്യം മുതൽ കേൾക്കാം",
    listen: "ലേഖനം കേൾക്കാം",
    pause: "താൽക്കാലികമായി നിർത്തുക",
    play: "കേൾക്കുക",
    noVoice: "മലയാളം ശബ്ദം ഈ ഉപകരണത്തിൽ ലഭ്യമല്ല.",
    local: "ഉപകരണത്തിലെ ശബ്ദം",
  },
  en: {
    removed: "This recording is no longer available.",
    refresh: "Refresh page",
    updated: "This recording has been updated.",
    restart: "Refresh and start over",
    listen: "Listen to article",
    pause: "Pause narration",
    play: "Play narration",
    noVoice: "No matching local voice is available.",
    local: "Device voice",
  },
};
export function Listen({
  path,
  lang,
  children,
}: {
  path: string;
  lang: "ml" | "en";
  children: (button: ReactNode) => ReactNode;
}) {
  const copy = labels[lang];
  const [preview, setPreview] = useState<Preview | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  const [playing, setPlaying] = useState(false);
  const [index, setIndex] = useState(0);
  const [total, setTotal] = useState(0);
  const offset = useRef(0);
  const [seconds, setSeconds] = useState(0);
  const durations = manifest?.durations;
  const timed =
    durations?.length === total &&
    durations.every((d) => Number.isFinite(d) && d > 0);
  const duration = timed ? durations.reduce((n, d) => n + d, 0) : 0;
  const elapsed = timed
    ? durations.slice(0, index).reduce((n, d) => n + d, 0) + seconds
    : 0;
  const saveTime = useRef<(() => void) | null>(null);
  const listenStats = useRef<ReturnType<typeof articleListeningTracker> | null>(
    null,
  );
  const endListeningSample = useRef<(() => void) | null>(null);
  const warm = useRef<HTMLAudioElement | null>(null);
  const [speed, setSpeed] = useState(1);
  const [follow, setFollow] = useState(true);
  const [replaced, setReplaced] = useState<"updated" | "removed" | null>(null);
  const [error, setError] = useState("");
  const segments = useRef<HTMLElement[]>([]);
  const audio = useRef<HTMLAudioElement | null>(null);
  const objectUrl = useRef<string | null>(null);
  useEffect(() => {
    if (!isAdminAudioPreview()) return;
    function receive(event: MessageEvent) {
      if (
        event.origin !== location.origin ||
        event.source !== window.parent ||
        event.data?.type !== "geosgraph-audio-preview-config" ||
        !["local", "draft", "published"].includes(event.data.mode)
      )
        return;
      setPreview({
        mode: event.data.mode,
        voiceURI: event.data.voiceURI,
      });
    }
    window.addEventListener("message", receive);
    window.parent.postMessage(
      { type: "geosgraph-audio-preview-ready" },
      location.origin,
    );
    return () => window.removeEventListener("message", receive);
  }, []);
  const clearClip = useCallback(() => {
    if (objectUrl.current) {
      URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
    }
  }, []);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const paused = useRef(false);
  const active = useRef(false);
  const position = useRef(0);
  const generation = useRef(0);
  const followRef = useRef(true);
  const speedRef = useRef(1);
  useEffect(() => {
    if (!open || preview?.mode !== "local") return;
    const update = () => {
      const voices =
        window.speechSynthesis
          ?.getVoices()
          .filter(
            (v) =>
              v.localService && v.lang.toLowerCase().split("-")[0] === lang,
          ) ?? [];
      setVoice(
        voices.find((v) => v.voiceURI === preview?.voiceURI) ??
          voices[0] ??
          null,
      );
    };
    update();
    window.speechSynthesis?.addEventListener("voiceschanged", update);
    return () =>
      window.speechSynthesis?.removeEventListener("voiceschanged", update);
  }, [open, lang, preview]);
  useEffect(() => {
    if (!isAdminAudioPreview())
      listenStats.current = articleListeningTracker(path);
    const cleanup = () => {
      saveTime.current?.();
      saveTime.current = null;
      endListeningSample.current?.();
      endListeningSample.current = null;
      listenStats.current?.flush();
      warm.current = null;
      generation.current++;
      active.current = false;
      setPlaying(false);
      setOpen(false);
      audio.current?.pause();
      clearClip();
      if (utterance.current) window.speechSynthesis?.cancel();
      for (const el of segments.current) el.classList.remove("reading-now");
    };
    window.addEventListener("pagehide", cleanup);
    return () => {
      window.removeEventListener("pagehide", cleanup);
      cleanup();
    };
  }, [clearClip, path]);
  const manifestUrl = `/api/audio?${new URLSearchParams({ action: "manifest", path })}`;
  useEffect(() => {
    if (isAdminAudioPreview()) return;
    const controller = new AbortController();
    async function checkPublication() {
      const response = await fetch(manifestUrl, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) return;
      const value = await response.json();
      if (
        !controller.signal.aborted &&
        value?.path === path &&
        value.language === lang &&
        matchesArticle(value, articleSegments())
      ) {
        setManifest(value);
      }
    }
    void checkPublication().catch(() => {
      // Keep the control hidden when availability cannot be confirmed.
    });
    return () => controller.abort();
  }, [manifestUrl, path, lang]);
  const clipUrl = (m: Manifest, i: number) =>
    "/api/audio?" +
    new URLSearchParams({
      action: "clip",
      path,
      version: m.version,
      index: String(i),
    });
  function draftRequest(action: string, data = {}) {
    return fetch(`/api/audio?${new URLSearchParams({ action, path })}`, {
      method: "POST",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
  }
  async function show() {
    setReplaced(null);
    setOpen(true);
    setLoading(true);
    setError("");
    const run = ++generation.current;
    segments.current = articleSegments();
    setTotal(segments.current.length);
    offset.current = 0;
    setSeconds(0);
    let saved = 0;
    try {
      if (!preview) {
        const rate = Number(localStorage.getItem("audio-speed"));
        if ([0.75, 1, 1.25, 1.5, 2].includes(rate)) {
          speedRef.current = rate;
          setSpeed(rate);
        }
        saved = Number(localStorage.getItem(`audio-position:${path}`)) || 0;
      }
    } catch {}
    position.current = Math.min(
      Math.max(0, Math.floor(saved)),
      Math.max(0, segments.current.length - 1),
    );
    setIndex(position.current);
    try {
      if (preview?.mode === "local") {
        setManifest(null);
        setLoading(false);
        return;
      }
      if (preview) {
        setManifest(null);
        const response =
          preview.mode === "draft"
            ? await draftRequest("preview-manifest")
            : await fetch(manifestUrl, { cache: "no-store" });
        const value = response.ok ? await response.json() : null;
        if (generation.current !== run) return;
        if (!value)
          setError(
            "Narration unavailable. Check draft status or sign in again.",
          );
        else if (preview.mode === "draft") {
          const playlist = draftPlaylist(value, segments.current);
          if (!playlist) {
            setError(
              "Draft audio does not match the current article. Reopen the preview.",
            );
          } else {
            segments.current = playlist.nodes;
            setTotal(playlist.nodes.length);
            position.current = 0;
            setIndex(0);
            setManifest(playlist.manifest);
          }
        } else if (matchesArticle(value, segments.current)) setManifest(value);
        else
          setError(
            "Audio does not match the current article. Regenerate the draft.",
          );
      } else if (manifest) {
        try {
          const point = JSON.parse(
            localStorage.getItem(`audio-offset:${path}`) ?? "null",
          );
          if (point?.version && point.version !== manifest.version) {
            position.current = 0;
            setIndex(0);
          } else if (
            point?.version === manifest.version &&
            point.index === position.current &&
            Number.isFinite(point.seconds) &&
            point.seconds > 0 &&
            point.seconds < (manifest.durations?.[point.index] ?? Infinity)
          ) {
            offset.current = point.seconds;
            setSeconds(point.seconds);
          }
        } catch {}
      }
    } catch {
      if (generation.current !== run) return;
      setError("Narration unavailable. Try reopening the preview.");
    }
    setLoading(false);
  }
  function mark(i: number) {
    for (const el of segments.current) el.classList.remove("reading-now");
    const el = segments.current[i];
    if (!el) return;
    el.classList.add("reading-now");
    if (followRef.current) {
      const player = document.querySelector(".listen-player");
      const inset = (player?.getBoundingClientRect().height ?? 0) + 32;
      const rect = el.getBoundingClientRect();
      const spare = Math.max(0, window.innerHeight - inset - rect.height);
      window.scrollBy({
        top: rect.top - inset - spare / 2,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    }
    try {
      if (!preview) localStorage.setItem(`audio-position:${path}`, String(i));
    } catch {}
  }
  function stop(flushListening = true) {
    endListeningSample.current?.();
    endListeningSample.current = null;
    if (flushListening) listenStats.current?.flush();
    saveTime.current?.();
    saveTime.current = null;
    if (audio.current) audio.current.ontimeupdate = null;
    warm.current = null;
    generation.current++;
    active.current = false;
    audio.current?.pause();
    clearClip();
    if (utterance.current) {
      window.speechSynthesis?.cancel();
      utterance.current = null;
    }
    setPlaying(false);
  }
  function clearPosition() {
    if (preview) return;
    try {
      localStorage.removeItem(`audio-position:${path}`);
      localStorage.removeItem(`audio-offset:${path}`);
    } catch {}
  }
  async function playbackFailed(run: number) {
    if (generation.current !== run || paused.current) return;
    stop();
    setError("Playback unavailable. Try again.");
    if (!manifest || preview) return;
    // Media errors don't expose HTTP status. Confirm a replacement before offering a reset.
    const check = generation.current;
    try {
      const response = await fetch(manifestUrl, { cache: "no-store" });
      if (response.status === 404) {
        if (generation.current === check) setReplaced("removed");
        return;
      }
      if (!response.ok) return;
      const latest = await response.json();
      if (
        generation.current === check &&
        typeof latest?.version === "string" &&
        latest.version !== manifest.version
      )
        setReplaced("updated");
    } catch {}
  }
  function playAt(i: number, at = 0) {
    stop(false);
    offset.current = at;
    setSeconds(at);
    if (i < 0 || i >= segments.current.length) {
      listenStats.current?.flush();
      position.current = 0;
      setIndex(0);
      for (const el of segments.current) el.classList.remove("reading-now");
      clearPosition();
      return;
    }
    position.current = i;
    setIndex(i);
    setError("");
    if (!manifest && !voice) {
      setError(copy.noVoice);
      return;
    }
    paused.current = false;
    active.current = true;
    setPlaying(true);
    mark(i);
    const run = generation.current;
    const next = () => {
      if (active.current && !paused.current && generation.current === run)
        playAt(i + 1);
    };
    const failed = () => void playbackFailed(run);
    if (manifest) {
      const a = audio.current ?? new Audio();
      audio.current = a;
      a.onended = next;
      a.onerror = failed;
      const start = (src: string) => {
        // Never collect metrics for the synchronized admin preview, including
        // published audio or private drafts played there.
        let stats = null;
        if (!preview && !isAdminAudioPreview()) {
          listenStats.current ??= articleListeningTracker(path);
          stats = listenStats.current;
        }
        const valid = () => generation.current === run;
        const sample = () => {
          if (valid() && !a.seeking)
            stats?.sample(a.currentTime, performance.now(), a.playbackRate);
        };
        const interrupt = () => {
          if (valid() && !a.seeking)
            stats?.interrupt(a.currentTime, performance.now(), a.playbackRate);
          else stats?.reset();
        };
        endListeningSample.current = interrupt;
        a.onplaying = () => {
          if (valid() && !a.paused)
            stats?.playing(a.currentTime, performance.now(), a.playbackRate);
        };
        a.onwaiting = interrupt;
        a.onseeking = () => stats?.reset();
        a.onseeked = () => {
          if (valid() && !a.paused && a.readyState >= 3)
            stats?.playing(a.currentTime, performance.now(), a.playbackRate);
        };
        a.onratechange = sample;
        a.onpause = () => {
          if (valid() && a.paused) {
            interrupt();
            // Pause at the end of a clip is a normal transition.
            if (!a.ended) stats?.flush();
          }
        };
        a.onended = () => {
          if (!valid()) return;
          interrupt();
          if (i === manifest.segments.length - 1) stats?.finish();
          next();
        };
        a.src = src;
        a.playbackRate = speedRef.current;
        if (at > 0) a.currentTime = at;
        let last = -1;
        const remember = () => {
          if (generation.current !== run || a.readyState === 0) return;
          offset.current = a.currentTime;
          if (!preview)
            try {
              localStorage.setItem(
                `audio-offset:${path}`,
                JSON.stringify({
                  version: manifest.version,
                  index: i,
                  seconds: a.currentTime,
                }),
              );
            } catch {}
        };
        saveTime.current = remember;
        a.ontimeupdate = () => {
          if (generation.current !== run) return;
          sample();
          setSeconds(a.currentTime);
          if (Math.floor(a.currentTime) !== last) {
            last = Math.floor(a.currentTime);
            remember();
          }
        };
        void a.play().catch(failed);
      };
      if (preview?.mode === "draft") {
        void draftRequest("preview-clip", {
          version: manifest.version,
          index: manifest.clipIndices?.[i] ?? i,
        })
          .then(async (response) => {
            if (!response.ok) throw Error();
            const blob = await response.blob();
            if (generation.current !== run || !active.current) return;
            objectUrl.current = URL.createObjectURL(blob);
            start(objectUrl.current);
          })
          .catch(failed);
      } else {
        start(clipUrl(manifest, i));
        if (i + 1 < manifest.segments.length) {
          const preload = new Audio();
          preload.preload = "auto";
          preload.src = clipUrl(manifest, i + 1);
          warm.current = preload;
        }
      }
    } else if (voice) {
      const u = new SpeechSynthesisUtterance(
        segments.current[i].textContent?.trim() ?? "",
      );
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = speedRef.current;
      u.onend = next;
      u.onerror = failed;
      utterance.current = u;
      if (window.speechSynthesis.paused) window.speechSynthesis.resume();
      window.speechSynthesis.speak(u);
    }
  }
  function toggle() {
    if (playing) {
      paused.current = true;
      if (preview?.mode === "draft" && !objectUrl.current) {
        stop();
      } else if (manifest && audio.current) {
        saveTime.current?.();
        endListeningSample.current?.();
        listenStats.current?.flush();
        audio.current.pause();
        setPlaying(false);
      } else if (utterance.current) {
        window.speechSynthesis.pause();
        setPlaying(false);
      }
    } else if (active.current) {
      paused.current = false;
      const run = generation.current;
      if (manifest && audio.current) {
        void audio.current
          .play()
          .then(() => {
            if (run === generation.current && !paused.current) setPlaying(true);
          })
          .catch(() => playbackFailed(run));
      } else {
        window.speechSynthesis.resume();
        setPlaying(true);
      }
    } else playAt(position.current, offset.current);
  }
  function seek(target: number) {
    if (!timed) return;
    let i = 0;
    let at = Math.max(0, Math.min(duration - 0.01, target));
    while (i < durations.length - 1 && at >= durations[i]) {
      at -= durations[i];
      i++;
    }
    jump(i, at);
  }
  function jump(i: number, at = 0) {
    if (playing) return playAt(i, at);
    stop();
    offset.current = at;
    setSeconds(at);
    if (!preview && manifest)
      try {
        localStorage.setItem(
          `audio-offset:${path}`,
          JSON.stringify({ version: manifest.version, index: i, seconds: at }),
        );
      } catch {}
    position.current = i;
    setIndex(i);
    mark(i);
  }
  function close() {
    stop();
    for (const el of segments.current) el.classList.remove("reading-now");
    setOpen(false);
  }
  const canPlay =
    !replaced &&
    !loading &&
    !!(manifest || (voice && preview?.mode === "local"));
  const playSegment = useRef(playAt);
  useEffect(() => {
    playSegment.current = playAt;
  });
  useEffect(() => {
    if (!open || !canPlay) return;
    const nodes = segments.current;
    const listeners = nodes.map((node, i) => {
      const start = (event: MouseEvent) => {
        if (
          (event.target as Element).closest("a,button,input,select") ||
          window.getSelection()?.toString()
        )
          return;
        playSegment.current(i);
      };
      node.classList.add("audio-segment");
      node.addEventListener("click", start);
      return () => {
        node.classList.remove("audio-segment");
        node.removeEventListener("click", start);
      };
    });
    return () => {
      for (const remove of listeners) remove();
    };
  }, [open, canPlay]);
  if (!preview && !manifest) return children(null);
  const heading = children(
    <button
      type="button"
      className="listen-launch"
      lang={lang}
      aria-label={copy.listen}
      title={copy.listen}
      aria-expanded={open}
      onClick={() => (open ? close() : void show())}
    >
      <Headphones aria-hidden="true" />
    </button>,
  );
  return (
    <>
      {heading}
      {open && (
        <section
          className="listen-player"
          lang="en"
          aria-label="Article audio player"
        >
          <div className="listen-top">
            <span>
              {timed ? (
                <small>
                  {clock(elapsed)} / {clock(duration)}
                </small>
              ) : (
                <Headphones size={18} />
              )}
              {loading
                ? "Loading…"
                : manifest
                  ? preview?.mode === "draft"
                    ? "Private draft"
                    : null
                  : copy.local}
            </span>
            <button type="button" onClick={close} aria-label="Close audio">
              <X size={20} />
            </button>
          </div>
          {manifest?.articleTotal != null && total < manifest.articleTotal && (
            <output>
              {total} of {manifest.articleTotal} clips ready. Only saved clips
              play. Reopen the audio player to include new clips.
            </output>
          )}
          {!loading &&
            (replaced ? (
              <div lang={lang} role="alert">
                <p>{replaced === "removed" ? copy.removed : copy.updated}</p>
                <button
                  className="listen-restart"
                  type="button"
                  onClick={() => {
                    clearPosition();
                    window.location.reload();
                  }}
                >
                  {replaced === "removed" ? copy.refresh : copy.restart}
                </button>
              </div>
            ) : canPlay ? (
              <>
                <div className="listen-controls">
                  <button
                    type="button"
                    aria-label="Previous paragraph"
                    disabled={index === 0}
                    onClick={() => jump(Math.max(0, index - 1))}
                  >
                    <SkipBack size={20} />
                  </button>
                  <button
                    type="button"
                    className="listen-play"
                    aria-label={playing ? copy.pause : copy.play}
                    onClick={toggle}
                  >
                    {playing ? <Pause size={21} /> : <Play size={21} />}
                  </button>
                  <button
                    type="button"
                    aria-label="Next paragraph"
                    disabled={index >= total - 1}
                    onClick={() => jump(Math.min(total - 1, index + 1))}
                  >
                    <SkipForward size={20} />
                  </button>
                  <label>
                    Speed{" "}
                    <select
                      value={speed}
                      onChange={(e) => {
                        const value = Number(e.target.value);
                        speedRef.current = value;
                        setSpeed(value);
                        if (!preview)
                          try {
                            localStorage.setItem("audio-speed", String(value));
                          } catch {}
                        if (audio.current) audio.current.playbackRate = value;
                        if (playing && !manifest) playAt(index);
                      }}
                    >
                      {[0.75, 1, 1.25, 1.5, 2].map((n) => (
                        <option key={n} value={n}>
                          {n}×
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="listen-progress">
                  {timed ? (
                    <>
                      <button
                        type="button"
                        aria-label="Back 10 seconds"
                        onClick={() => seek(elapsed - 10)}
                      >
                        −10
                      </button>
                      <input
                        type="range"
                        min={0}
                        step={0.1}
                        max={duration}
                        value={Math.min(duration, elapsed)}
                        aria-label="Narration time"
                        aria-valuetext={clock(elapsed)}
                        onChange={(e) => seek(Number(e.target.value))}
                      />
                      <button
                        type="button"
                        aria-label="Forward 10 seconds"
                        onClick={() => seek(elapsed + 10)}
                      >
                        +10
                      </button>
                    </>
                  ) : (
                    <>
                      <input
                        aria-label="Narration paragraph"
                        type="range"
                        min={0}
                        max={Math.max(0, total - 1)}
                        value={index}
                        onChange={(e) => jump(Number(e.target.value))}
                      />
                      <small>
                        {index + 1} / {total}
                      </small>
                    </>
                  )}{" "}
                </div>
                <label className="listen-follow">
                  <input
                    type="checkbox"
                    checked={follow}
                    onChange={(e) => {
                      followRef.current = e.target.checked;
                      setFollow(e.target.checked);
                    }}
                  />{" "}
                  Follow text
                </label>
              </>
            ) : (
              <p lang={lang}>
                {preview && preview.mode !== "local"
                  ? "No matching saved narration."
                  : copy.noVoice}
              </p>
            ))}
          {error && !replaced && <output>{error}</output>}
        </section>
      )}
    </>
  );
}
