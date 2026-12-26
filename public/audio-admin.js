window.setupAudioAdmin = (credential) => {
  const $ = (selector) => document.querySelector(selector);
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const story = $("#audio-story");
  const voice = $("#local-voice");
  const speak = $("#speak");
  const stop = $("#stop-speech");
  const audition = $("#audition");
  const synth = window.speechSynthesis;
  let loaded = false;
  let catalog = [];
  let edition = null;
  let quote = null;
  let quoteRequest = 0;
  let loading = false;
  const cloudVoice = $("#cloud-voice");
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
  function updateGeneration() {
    $("#cost-estimate").textContent = quote
      ? `${quote.reused} of ${quote.total} clips reused · ${quote.newCharacters.toLocaleString()} new characters · $${(quote.newCharacters * 0.00003).toFixed(2)} estimated synthesis cost before free allowance.`
      : "Checking which clips can be reused…";
    previewSource.options[1].disabled =
      running || !draft || draft.generated !== draft.segments.length;
    previewSource.options[2].disabled = !published;
    if (previewSource.selectedOptions[0].disabled) {
      hidePreview();
      previewSource.value = "local";
    }
    openPreview.disabled = !loaded || loading;
    story.disabled = loading || running || !catalog.length;
    cloudVoice.disabled = loading || running || !loaded;
    gen.disabled =
      !loaded ||
      loading ||
      running ||
      !quote ||
      quote.unchanged ||
      (!configured && quote.newCharacters > 0);
    resume.hidden = !draft || draft.generated === draft.segments.length;
    resume.disabled = running || loading || !configured;
    publish.disabled =
      running || loading || !draft || draft.generated !== draft.segments.length;
    progress.hidden = !draft;
    if (draft) {
      progress.max = draft.segments.length;
      progress.value = draft.generated;
    }
  }
  async function loadQuote() {
    const id = ++quoteRequest;
    quote = null;
    updateGeneration();
    try {
      const result = await api("quote", { voice: cloudVoice.value });
      if (id !== quoteRequest) return;
      quote = result;
      if (quote.unchanged && !draft)
        cloudNotice.textContent =
          "The published narration already matches this article and voice.";
    } catch (e) {
      if (id === quoteRequest) cloudNotice.textContent = e.message;
    } finally {
      if (id === quoteRequest) updateGeneration();
    }
  }
  function showPublished(info) {
    const node = $("#published-info");
    node.textContent = info
      ? `Published · ${info.generatedAt ? new Date(info.generatedAt).toLocaleString() : "Generation date unavailable"} · ${info.voice || "Unknown voice"}${info.durationSeconds == null ? "" : ` · ${Math.floor(info.durationSeconds / 60)}m ${info.durationSeconds % 60}s`}`
      : "No published narration yet.";
  }
  async function loadStatus() {
    try {
      const data = await api("status");
      configured = data.configured;
      draft = data.draft;
      published = data.published;
      showPublished(data.publishedInfo);
      cloudNotice.textContent = !configured
        ? "Google TTS is not configured. Add the GOOGLE_TTS_SERVICE_ACCOUNT secret in the development preview."
        : draft
          ? `Draft: ${draft.generated}/${draft.segments.length} clips ready.`
          : data.published
            ? "Published narration is available."
            : "Ready to generate a replacement.";
      await loadQuote();
    } catch {
      cloudNotice.textContent = "Unable to check generation configuration.";
    }
  }
  async function generate() {
    running = true;
    updateGeneration();
    try {
      const ready = new Set(draft.readyIndices || []);
      for (let i = 0; i < draft.segments.length; i++) {
        if (ready.has(i)) continue;
        cloudNotice.textContent = `Generating clip ${i + 1} of ${draft.segments.length}…`;
        const result = await api("generate", {
          version: draft.version,
          index: i,
        });
        draft.generated = result.generated;
        ready.add(i);
        draft.readyIndices = Array.from(ready);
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
    if (
      !quote ||
      !confirm(
        `Generate ${quote.total - quote.reused} new clips using Google Cloud Text-to-Speech? Existing published audio is kept until you publish the replacement.`,
      )
    )
      return;
    running = true;
    updateGeneration();
    try {
      const data = await api("start", { voice: cloudVoice.value });
      if (data.unchanged) {
        running = false;
        cloudNotice.textContent =
          "The published narration is already up to date.";
        await loadQuote();
        return;
      }
      draft = data;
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
    if (
      !confirm(
        "Replace the published narration? The previous audio will be removed.",
      )
    )
      return;
    running = true;
    updateGeneration();
    try {
      await api("publish", { version: draft.version });
      draft = null;
      published = true;
      await loadStatus();
      cloudNotice.textContent =
        "Replacement published. Previous audio was removed.";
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
      (v) =>
        v.localService && v.lang.toLowerCase().split("-")[0] === edition?.lang,
    );
    voice.replaceChildren(...voices.map((v) => new Option(v.name, v.voiceURI)));
    if (voices.some((v) => v.voiceURI === current)) voice.value = current;
    voice.disabled = !voices.length;
    speak.disabled =
      !voices.length || !edition?.segments.length || !!activeSpeech;
    $("#voice-notice").textContent = voices.length
      ? "Uses an installed voice for this article language."
      : "No matching local voice is available in this browser.";
  }
  async function selectEdition() {
    hidePreview();
    stopSpeech();
    audition.pause();
    edition = catalog.find((item) => item.path === story.value);
    if (!edition) return;
    draft = null;
    published = false;
    configured = false;
    quote = null;
    loading = true;
    updateGeneration();
    const prefix = edition.lang === "ml" ? "ml-IN" : "en-US";
    cloudVoice.replaceChildren(
      ...["Achernar", "Charon", "Kore"].map(
        (name) =>
          new Option(`Chirp HD · ${name}`, `${prefix}-Chirp3-HD-${name}`),
      ),
    );
    const counts = edition.segments.reduce((out, segment) => {
      out[segment.type] = (out[segment.type] || 0) + 1;
      return out;
    }, {});
    $("#segment-breakdown").textContent =
      `${edition.segments.length} clips · ${counts.heading || 0} headings · ${counts.paragraph || 0} paragraphs · Captions excluded`;
    $("#narration-status").textContent =
      `Article published ${edition.date} · Narration uses the current article text automatically.`;
    await loadStatus();
    loading = false;
    refreshVoices();
    updateGeneration();
  }
  async function loadCatalog() {
    if (loading) return;
    loading = true;
    $("#narration-status").textContent = "Loading articles…";
    try {
      const response = await fetch("/narration-catalog.json", {
        cache: "no-cache",
      });
      if (!response.ok) throw Error();
      catalog = await response.json();
      if (!catalog.length) throw Error();
      story.replaceChildren(
        ...catalog.map(
          (item) =>
            new Option(
              `${item.date} · ${item.title} · ${item.lang === "ml" ? "Malayalam" : "English"}`,
              item.path,
            ),
        ),
      );
      loaded = true;
      await selectEdition();
    } catch {
      $("#narration-status").textContent =
        "Could not load articles. Switch tabs and try again.";
    } finally {
      loading = false;
      updateGeneration();
    }
  }
  story.onchange = () => void selectEdition();
  cloudVoice.onchange = () => void loadQuote();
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
      if (!loaded) void loadCatalog();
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
  speak.onclick = () => {
    const selected = voices.find((v) => v.voiceURI === voice.value);
    if (!selected || !synth) return;
    const words = edition.segments
      .map((s) => s.text)
      .join(" ")
      .split(/\s+/)
      .slice(0, 32)
      .join(" ");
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
