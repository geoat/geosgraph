"use client";
import {
  Headphones,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { isAdminAudioPreview } from "./admin-audio-preview";

type Preview = { mode: "local" | "published" | "draft"; credential?: string };
type Manifest = { version: string; segments: string[] };
const labels = {
  ml: {
    listen: "ലേഖനം കേൾക്കാം",
    pause: "താൽക്കാലികമായി നിർത്തുക",
    play: "കേൾക്കുക",
    noVoice: "മലയാളം ശബ്ദം ഈ ഉപകരണത്തിൽ ലഭ്യമല്ല.",
    local: "ഉപകരണത്തിലെ ശബ്ദം",
    recorded: "AI വിവരണം",
  },
  en: {
    listen: "Listen to article",
    pause: "Pause narration",
    play: "Play narration",
    noVoice: "No matching local voice is available.",
    local: "Device voice",
    recorded: "AI narration",
  },
};
export function Listen({ path, lang }: { path: string; lang: "ml" | "en" }) {
  const copy = labels[lang];
  const [preview, setPreview] = useState<Preview | null>(null);
  const [awaitingPreview, setAwaitingPreview] = useState(false);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  const [playing, setPlaying] = useState(false);
  const [index, setIndex] = useState(0);
  const [total, setTotal] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [follow, setFollow] = useState(true);
  const [error, setError] = useState("");
  const segments = useRef<HTMLElement[]>([]);
  const audio = useRef<HTMLAudioElement | null>(null);
  const objectUrl = useRef<string | null>(null);
  useEffect(() => {
    if (!isAdminAudioPreview()) return;
    setAwaitingPreview(true);
    function receive(event: MessageEvent) {
      if (
        event.origin !== location.origin ||
        event.source !== window.parent ||
        event.data?.type !== "geosgraph-audio-preview-config" ||
        !["local", "draft", "published"].includes(event.data.mode) ||
        (event.data.mode === "draft" &&
          typeof event.data.credential !== "string")
      )
        return;
      setPreview({ mode: event.data.mode, credential: event.data.credential });
      setAwaitingPreview(false);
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
  const active = useRef(false);
  const position = useRef(0);
  const generation = useRef(0);
  const followRef = useRef(true);
  const speedRef = useRef(1);
  function refreshVoice() {
    setVoice(
      window.speechSynthesis
        ?.getVoices()
        .find(
          (v) => v.localService && v.lang.toLowerCase().split("-")[0] === lang,
        ) ?? null,
    );
  }
  useEffect(() => {
    if (!open) return;
    const update = () =>
      setVoice(
        window.speechSynthesis
          ?.getVoices()
          .find(
            (v) =>
              v.localService && v.lang.toLowerCase().split("-")[0] === lang,
          ) ?? null,
      );
    update();
    window.speechSynthesis?.addEventListener("voiceschanged", update);
    return () =>
      window.speechSynthesis?.removeEventListener("voiceschanged", update);
  }, [open, lang]);
  useEffect(() => {
    const cleanup = () => {
      generation.current++;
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
  }, [clearClip]);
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
        Authorization: `Bearer ${preview?.credential}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
  }
  async function show() {
    setOpen(true);
    setLoading(true);
    setError("");
    refreshVoice();
    const body = document.querySelector(".prose");
    const nodes = [
      document.querySelector<HTMLElement>("article h1"),
      document.querySelector<HTMLElement>("article .subtitle"),
      ...Array.from(
        body?.querySelectorAll<HTMLElement>("h2,h3,p,li,blockquote") ?? [],
      ),
    ];
    segments.current = nodes.filter(
      (el): el is HTMLElement =>
        !!el &&
        !!el.textContent?.trim() &&
        !el.closest("figure,dialog,button,svg,script,style") &&
        (!body?.contains(el) || !el.parentElement?.closest("p,li,blockquote")),
    );
    setTotal(segments.current.length);
    let saved = 0;
    try {
      if (!preview)
        saved = Number(localStorage.getItem(`audio-position:${path}`)) || 0;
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
      const response =
        preview?.mode === "draft"
          ? await draftRequest("preview-manifest")
          : await fetch(
              `/api/audio?${new URLSearchParams({ action: "manifest", path })}`,
            );
      if (response.ok) {
        const value: Manifest = await response.json();
        if (
          value.segments.length === segments.current.length &&
          value.segments.every(
            (text, i) => text === segments.current[i].textContent?.trim(),
          )
        )
          setManifest(value);
        else {
          setManifest(null);
          if (preview)
            setError(
              "Audio does not match the current article. Regenerate the draft.",
            );
        }
      } else {
        setManifest(null);
        if (preview)
          setError(
            "Narration unavailable. Check draft status or sign in again.",
          );
      }
    } catch {
      setManifest(null);
      if (preview)
        setError("Narration unavailable. Try reopening the preview.");
    }
    setLoading(false);
  }
  function mark(i: number) {
    for (const el of segments.current) el.classList.remove("reading-now");
    const el = segments.current[i];
    if (!el) return;
    el.classList.add("reading-now");
    if (followRef.current)
      el.scrollIntoView({ block: "center", behavior: "smooth" });
    try {
      if (!preview) localStorage.setItem(`audio-position:${path}`, String(i));
    } catch {}
  }
  function stop() {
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
  function playAt(i: number) {
    stop();
    if (i < 0 || i >= segments.current.length) {
      position.current = 0;
      setIndex(0);
      for (const el of segments.current) el.classList.remove("reading-now");
      try {
        if (!preview) localStorage.removeItem(`audio-position:${path}`);
      } catch {}
      return;
    }
    position.current = i;
    setIndex(i);
    setError("");
    if (!manifest && !voice) {
      setError(copy.noVoice);
      return;
    }
    active.current = true;
    setPlaying(true);
    mark(i);
    const run = generation.current;
    const next = () => {
      if (active.current && generation.current === run) playAt(i + 1);
    };
    const failed = () => {
      if (generation.current === run) {
        stop();
        setError("Playback unavailable. Try again.");
      }
    };
    if (manifest) {
      const a = audio.current ?? new Audio();
      audio.current = a;
      a.onended = next;
      a.onerror = failed;
      const start = (src: string) => {
        a.src = src;
        a.playbackRate = speedRef.current;
        void a.play().catch(failed);
      };
      if (preview?.mode === "draft") {
        void draftRequest("preview-clip", {
          version: manifest.version,
          index: i,
        })
          .then(async (response) => {
            if (!response.ok) throw Error();
            const blob = await response.blob();
            if (generation.current !== run || !active.current) return;
            objectUrl.current = URL.createObjectURL(blob);
            start(objectUrl.current);
          })
          .catch(failed);
      } else start(clipUrl(manifest, i));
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
      window.speechSynthesis.speak(u);
    }
  }
  function toggle() {
    if (playing) {
      if (preview?.mode === "draft" && !objectUrl.current) {
        stop();
      } else if (manifest && audio.current) {
        audio.current.pause();
        setPlaying(false);
      } else if (utterance.current) {
        window.speechSynthesis.pause();
        setPlaying(false);
      }
    } else if (active.current) {
      if (manifest && audio.current) {
        void audio.current
          .play()
          .then(() => setPlaying(true))
          .catch(() => {
            stop();
            setError("Playback unavailable. Try again.");
          });
      } else {
        window.speechSynthesis.resume();
        setPlaying(true);
      }
    } else playAt(position.current);
  }
  function jump(i: number) {
    const wasPlaying = playing;
    stop();
    position.current = i;
    setIndex(i);
    mark(i);
    if (wasPlaying) playAt(i);
  }
  function close() {
    stop();
    for (const el of segments.current) el.classList.remove("reading-now");
    setOpen(false);
  }
  if (!open)
    return (
      <button
        type="button"
        className="listen-launch"
        disabled={awaitingPreview}
        onClick={() => void show()}
      >
        <Headphones size={19} />
        {copy.listen}
      </button>
    );
  return (
    <section
      className="listen-player"
      lang="en"
      aria-label="Article audio player"
    >
      <div className="listen-top">
        <span>
          <Headphones size={18} />
          {loading
            ? "Loading…"
            : manifest
              ? preview?.mode === "draft"
                ? "Private draft"
                : copy.recorded
              : copy.local}
        </span>
        <button type="button" onClick={close} aria-label="Close audio">
          <X size={20} />
        </button>
      </div>
      {!loading &&
        (manifest || (voice && (!preview || preview.mode === "local")) ? (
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
      {error && <output>{error}</output>}
    </section>
  );
}
