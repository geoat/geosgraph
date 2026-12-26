import { useEffect } from "react";
import { isAdminAudioPreview } from "./admin-audio-preview";

export function useReads(path: string) {
  useEffect(() => {
    if (isAdminAudioPreview()) return;
    const article = document.querySelector(".prose");
    if (!article) return;
    let visibleMs = 0;
    let start: number | null = null;
    let reachedEnd = false;
    const sent = new Set<string>();
    function send(event: string) {
      if (sent.has(event)) return;
      sent.add(event);
      void fetch("/api/read", {
        method: "POST",
        credentials: "same-origin",
        referrerPolicy: "origin",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, event }),
      }).catch(() => {});
    }
    let timer: number | undefined;
    function update() {
      const now = performance.now();
      if (start !== null) visibleMs += now - start;
      start = document.visibilityState === "visible" ? now : null;
      window.clearTimeout(timer);
      if (start !== null) {
        send("view");
        const rect = article?.getBoundingClientRect();
        if (rect?.height && rect.top + rect.height * 0.9 <= window.innerHeight)
          reachedEnd = true;
        if (visibleMs < 30000)
          timer = window.setTimeout(update, Math.ceil(30000 - visibleMs));
      }
      if (visibleMs >= 30000) {
        send("read");
        if (reachedEnd) send("finish");
      }
    }
    timer = window.setTimeout(update, 0);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("scroll", update);
    };
  }, [path]);
}
