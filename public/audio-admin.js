window.setupAudioAdmin = () => {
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
      script.value = parts
        .filter(
          (el) =>
            el &&
            (!body.contains(el) ||
              !el.parentElement.closest("p,li,blockquote")),
        )
        .map((el) => el.textContent.trim())
        .filter(Boolean)
        .join("\n\n");
      if (!script.value) throw Error();
      script.disabled = false;
      $("#copy-script").disabled = $("#download-script").disabled = false;
      $("#narration-status").textContent =
        `${script.value.length.toLocaleString()} characters extracted. Edits are local to this session.`;
      loaded = true;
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
  script.oninput = refreshVoices;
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
  audition.onplay = stopSpeech;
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
