window.setupAudioAdmin = (credential) => {
  const $ = (selector) => document.querySelector(selector);
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const script = $("#narration");
  const story = $("#audio-story");
  const voice = $("#local-voice");
  const speak = $("#speak");
  const stop = $("#stop-speech");
  const audition = $("#audition");
  const synth = window.speechSynthesis;
  let loaded = false;
  let sourceSegments = [];
  let draft = null;
  let configured = false;
  let running = false;
  const gen = $("#generate"),
    resume = $("#resume-gen"),
    publish = $("#publish-audio"),
    progress = $("#generation-progress"),
    cloudNotice = $("#cloud-notice");
  const previewFrame = $("#preview-frame");
  const previewSource = $("#preview-source");
  const openPreview = $("#open-preview");
  const closePreview = $("#close-preview");
  let published = false;
  function hidePreview() {
    previewFrame.hidden = true;
    previewFrame.removeAttribute("src");
    closePreview.hidden = true;
    $("#preview-notice").textContent = "";
  }
  openPreview.onclick = () => {
    stopSpeech();
    audition.pause();
    const url = new URL(story.value, location.origin);
    url.searchParams.set("admin-audio-preview", "1");
    previewFrame.src = url.href;
    previewFrame.hidden = false;
    closePreview.hidden = false;
    $("#preview-notice").textContent = "Loading the article player…";
  };
  closePreview.onclick = hidePreview;
  previewSource.onchange = hidePreview;
  window.addEventListener("message", (e) => {
    if (
      previewFrame.hidden ||
      e.origin !== location.origin ||
      e.source !== previewFrame.contentWindow ||
      e.data?.type !== "geosgraph-audio-preview-ready"
    )
      return;
    // The credential stays in memory and is sent only to our same-origin reader.
    e.source.postMessage(
      {
        type: "geosgraph-audio-preview-config",
        mode: previewSource.value,
        ...(previewSource.value === "draft" ? { credential } : {}),
      },
      location.origin,
    );
    $("#preview-notice").textContent =
      "Press Listen in the article to start the preview.";
  });
  async function api(action, data = {}) {
    const url = `/api/audio?${new URLSearchParams({ action, path: story.value })}`;
    const response = await fetch(url, {
      method: "POST",
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${credential}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
    const result = await response
      .json()
      .catch(() => ({ error: "Please sign in again." }));
    if (!response.ok) throw Error(result.error || "Request failed");
    return result;
  }
  function estimate() {
    const chars = Array.from(script.value).length;
    $("#cost-estimate").textContent =
      `${chars.toLocaleString()} characters · $${(chars * 0.00003).toFixed(2)} at list price, potentially $0 within the monthly free allowance.`;
  }
  function updateGeneration() {
    estimate();
    previewSource.options[1].disabled =
      running || !draft || draft.generated !== draft.segments.length;
    previewSource.options[2].disabled = !published;
    if (previewSource.selectedOptions[0].disabled) {
      hidePreview();
      previewSource.value = "local";
    }
    openPreview.disabled = !loaded;
    gen.disabled = !configured || !loaded || running;
    resume.hidden = !draft || draft.generated === draft.segments.length;
    resume.disabled = running || !configured;
    publish.disabled =
      running || !draft || draft.generated !== draft.segments.length;
    progress.hidden = !draft;
    if (draft) {
      progress.max = draft.segments.length;
      progress.value = draft.generated;
    }
  }
  async function loadStatus() {
    try {
      const data = await api("status");
      configured = data.configured;
      draft = data.draft;
      published = data.published;
      cloudNotice.textContent = !configured
        ? "Google TTS is not configured. Add the GOOGLE_TTS_SERVICE_ACCOUNT secret in the development preview."
        : draft
          ? `Draft: ${draft.generated}/${draft.segments.length} clips ready.`
          : data.published
            ? "Published narration is available."
            : "Ready to generate a draft.";
      updateGeneration();
    } catch {
      cloudNotice.textContent = "Unable to check generation configuration.";
    }
  }
  async function generate() {
    running = true;
    updateGeneration();
    try {
      for (let i = 0; i < draft.segments.length; i++) {
        cloudNotice.textContent = `Generating clip ${i + 1} of ${draft.segments.length}…`;
        const result = await api("generate", {
          version: draft.version,
          index: i,
        });
        draft.generated = result.generated;
        updateGeneration();
      }
      cloudNotice.textContent =
        "All clips are ready. Publish when you want readers on this preview to hear them.";
    } catch (e) {
      cloudNotice.textContent = `${e.message} Resume to retry this draft.`;
    } finally {
      running = false;
      updateGeneration();
    }
  }
  gen.onclick = async () => {
    const edited = script.value.trim().split(/\n\s*\n/);
    if (edited.length !== sourceSegments.length) {
      cloudNotice.textContent =
        "Keep the original number of title, heading and paragraph blocks to preserve synchronization.";
      return;
    }
    if (
      !confirm(
        "Generate audio using Google Cloud Text-to-Speech? Usage counts toward your Google quota.",
      )
    )
      return;
    running = true;
    updateGeneration();
    try {
      const segments = sourceSegments.map((source, i) => ({
        source,
        text: edited[i],
      }));
      const data = await api("start", {
        voice: $("#cloud-voice").value,
        segments,
      });
      draft = { version: data.version, segments, generated: 0 };
    } catch (e) {
      cloudNotice.textContent = e.message;
      running = false;
      updateGeneration();
      return;
    }
    await generate();
  };
  resume.onclick = generate;
  publish.onclick = async () => {
    if (!confirm("Publish this narration on the current environment?")) return;
    running = true;
    updateGeneration();
    try {
      await api("publish", { version: draft.version });
      draft = null;
      published = true;
      cloudNotice.textContent =
        "Narration published. Open the article to listen.";
    } catch (e) {
      cloudNotice.textContent = e.message;
    } finally {
      running = false;
      updateGeneration();
    }
  };
  let voices = [];
  let activeSpeech;
  let fileUrl;
  function refreshVoices() {
    const current = voice.value;
    voices = (synth?.getVoices() || []).filter(
      (v) => v.localService && /^ml(?:-|$)/i.test(v.lang),
    );
    voice.replaceChildren(...voices.map((v) => new Option(v.name, v.voiceURI)));
    if (voices.some((v) => v.voiceURI === current)) voice.value = current;
    voice.disabled = !voices.length;
    speak.disabled = !voices.length || !script.value.trim() || !!activeSpeech;
    $("#voice-notice").textContent = voices.length
      ? "Uses an installed Malayalam voice."
      : "No local Malayalam voice available in this browser. You can still prepare the script or audition an audio file.";
  }
  async function loadScript() {
    $("#narration-status").textContent = "Preparing narration…";
    try {
      const response = await fetch(story.value, { cache: "no-cache" });
      if (!response.ok) throw Error();
      const doc = new DOMParser().parseFromString(
        await response.text(),
        "text/html",
      );
      const body = doc.querySelector(".prose");
      if (!body) throw Error();
      body
        .querySelectorAll("figure,dialog,button,svg,script,style")
        .forEach((el) => {
          el.remove();
        });
      const parts = [
        doc.querySelector("article h1"),
        doc.querySelector("article .subtitle"),
        ...body.querySelectorAll("h2,h3,p,li,blockquote"),
      ];
      const blocks = parts
        .filter(
          (el) =>
            el &&
            (!body.contains(el) ||
              !el.parentElement.closest("p,li,blockquote")),
        )
        .filter((el) => el.textContent.trim());
      sourceSegments = blocks.map((el) => el.textContent.trim());
      const headingCount = blocks.filter((el) =>
        /^H[23]$/.test(el.tagName),
      ).length;
      const bodyCount = blocks.filter(
        (el) => body.contains(el) && !/^H[23]$/.test(el.tagName),
      ).length;
      $("#segment-breakdown").textContent =
        `Title and subtitle · ${headingCount} section headings · ${bodyCount} text blocks · Captions excluded`;
      script.value = sourceSegments.join("\n\n");
      if (!script.value) throw Error();
      script.disabled = false;
      $("#copy-script").disabled = $("#download-script").disabled = false;
      $("#narration-status").textContent =
        `${script.value.length.toLocaleString()} characters extracted. Edits are local to this session.`;
      loaded = true;
      updateGeneration();
      void loadStatus();
      refreshVoices();
    } catch {
      $("#narration-status").textContent =
        "Could not load the article text. Switch tabs and try again.";
    }
  }
  function stopSpeech() {
    if (activeSpeech) {
      activeSpeech.onend = activeSpeech.onerror = null;
      synth.cancel();
      activeSpeech = undefined;
    }
    stop.disabled = true;
    refreshVoices();
  }
  function select(index) {
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(index === i));
      tab.tabIndex = index === i ? 0 : -1;
      document.getElementById(tab.getAttribute("aria-controls")).hidden =
        index !== i;
    });
    if (index === 1) {
      refreshVoices();
      if (!loaded) void loadScript();
    } else {
      hidePreview();
      stopSpeech();
      audition.pause();
    }
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => select(i);
    tab.onkeydown = (e) => {
      const next = { ArrowLeft: 1 - i, ArrowRight: 1 - i, Home: 0, End: 1 }[
        e.key
      ];
      if (next !== undefined) {
        e.preventDefault();
        select(next);
        tabs[next].focus();
      }
    };
  });
  synth?.addEventListener("voiceschanged", refreshVoices);
  script.oninput = () => {
    refreshVoices();
    estimate();
  };
  $("#copy-script").onclick = async () => {
    try {
      await navigator.clipboard.writeText(script.value);
      $("#script-notice").textContent = "Copied.";
    } catch {
      $("#script-notice").textContent =
        "Copy unavailable. Select and copy the text manually.";
    }
  };
  $("#download-script").onclick = () => {
    const url = URL.createObjectURL(
      new Blob([script.value], { type: "text/plain;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "christmas-netherlands-ml.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  speak.onclick = () => {
    const selected = voices.find((v) => v.voiceURI === voice.value);
    if (!selected || !synth) return;
    const words = script.value.trim().split(/\s+/).slice(0, 32).join(" ");
    hidePreview();
    audition.pause();
    const u = new SpeechSynthesisUtterance(words);
    u.voice = selected;
    u.lang = selected.lang;
    activeSpeech = u;
    stop.disabled = false;
    speak.disabled = true;
    u.onend = () => {
      activeSpeech = undefined;
      stop.disabled = true;
      refreshVoices();
    };
    u.onerror = () => {
      activeSpeech = undefined;
      stop.disabled = true;
      refreshVoices();
      $("#voice-notice").textContent = "The device could not play this voice.";
    };
    synth.speak(u);
  };
  stop.onclick = stopSpeech;
  $("#audio-file").onchange = (e) => {
    audition.pause();
    stopSpeech();
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    const file = e.target.files[0];
    if (!file) {
      audition.hidden = true;
      audition.removeAttribute("src");
      return;
    }
    fileUrl = URL.createObjectURL(file);
    audition.src = fileUrl;
    audition.hidden = false;
    $("#file-notice").textContent = `${file.name} · Local preview only`;
  };
  audition.onplay = () => {
    hidePreview();
    stopSpeech();
  };
  audition.onerror = () => {
    $("#file-notice").textContent =
      "This audio format could not be played in this browser.";
  };
  window.addEventListener(
    "pagehide",
    () => {
      stopSpeech();
      if (fileUrl) URL.revokeObjectURL(fileUrl);
    },
    { once: true },
  );
};
