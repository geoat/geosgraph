window.setupAudioAdmin = (credential) => {
  const $ = (selector) => document.querySelector(selector);
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const story = $("#audio-story");
  let loaded = false;
  let catalog = [];
  let edition = null;
  let quote = null;
  let quoteRequest = 0;
  let quoteFailed = false;
  let loading = false;
  const cloudVoice = $("#cloud-voice");
  const localVoice = "en-Kokoro-v1-q8-af_heart";
  const canLocal =
    location.hostname === "develop-geosgraph.arungeothomas-144.workers.dev";
  const isLocal = () => cloudVoice.value === localVoice;
  let speechWorker;
  let cancelLocalClip;
  let pauseRequested = false;
  const pauseLocal = $("#pause-local");
  pauseLocal.onclick = () => {
    pauseRequested = true;
    pauseLocal.disabled = true;
    cancelLocalClip?.();
  };
  function localClip(text) {
    return new Promise((resolve, reject) => {
      speechWorker ??= new Worker("/local-speech/worker.js?v=5", {
        type: "module",
      });
      const status = $("#model-status");
      let phase = "Preparing local model…";
      let lastUpdate = Date.now();
      let watchdog;
      const timer = setInterval(() => {
        const elapsed = Math.floor((Date.now() - lastUpdate) / 1000);
        status.textContent = `${phase} · ${elapsed}s`;
      }, 1000);
      const cleanup = () => {
        clearTimeout(watchdog);
        clearInterval(timer);
        cancelLocalClip = undefined;
        speechWorker.onmessage = null;
        speechWorker.onerror = null;
        speechWorker.onmessageerror = null;
      };
      const fail = (message) => {
        cleanup();
        speechWorker.terminate();
        speechWorker = null;
        reject(Error(message));
      };
      function updatePhase(message) {
        phase = message;
        lastUpdate = Date.now();
        status.textContent = message;
        clearTimeout(watchdog);
        watchdog = setTimeout(
          () =>
            fail(
              `Local generation stalled during "${phase}". Keep this tab open or try a desktop browser.`,
            ),
          180000,
        );
      }
      cancelLocalClip = () => fail("Generation paused.");
      speechWorker.onerror = () =>
        fail("Local speech worker failed. Try a desktop browser.");
      speechWorker.onmessageerror = () => fail("Unable to read local audio.");
      speechWorker.onmessage = ({ data }) => {
        if (data.progress !== undefined) {
          updatePhase(`Downloading model · ${data.progress}%`);
        } else if (data.status) {
          updatePhase(data.status);
        } else if (data.error) fail(data.error);
        else if (data.buffer) {
          cleanup();
          status.textContent = "Local model ready";
          try {
            const bytes = new Uint8Array(data.buffer);
            let binary = "";
            for (let i = 0; i < bytes.length; i += 8192)
              binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
            resolve(btoa(binary));
          } catch (error) {
            reject(error);
          }
        }
      };
      updatePhase(phase);
      speechWorker.postMessage({ text });
    });
  }
  let draft = null;
  let configured = false;
  let running = false;
  let regenerating = false;
  const gen = $("#generate"),
    resume = $("#resume-gen"),
    publish = $("#publish-audio"),
    removePublished = $("#remove-published"),
    progress = $("#generation-progress"),
    cloudNotice = $("#cloud-notice");
  const previewFrame = $("#preview-frame");
  const previewSource = $("#preview-source");
  const openPreview = $("#open-preview");
  const closePreview = $("#close-preview");
  const ruleList = $("#pronunciation-list");
  const ruleNotice = $("#pronunciation-notice");
  const rulePreview = $("#pronunciation-preview");
  let dirty = false;
  let savedRules = [];
  function editRules() {
    dirty = true;
    $("#audio-advanced").open = true;
    rulePreview.replaceChildren();
    ruleNotice.textContent = "Save changes to update the generation estimate.";
    updateGeneration();
  }
  function addRule(rule = {}) {
    const row = document.createElement("div");
    row.className = "pronunciation-row";
    for (const [key, label] of [
      ["written", "Written as"],
      ["spoken", "Read as"],
    ]) {
      const field = document.createElement("label");
      field.textContent = label;
      const input = document.createElement("input");
      input.type = "text";
      input.name = key;
      input.maxLength = 120;
      input.value = rule[key] ?? "";
      input.oninput = editRules;
      field.append(input);
      row.append(field);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.onclick = () => {
      row.remove();
      editRules();
    };
    row.append(remove);
    ruleList.append(row);
    return row;
  }
  function displayRules(rules) {
    savedRules = rules;
    dirty = false;
    ruleList.replaceChildren();
    for (const rule of rules) addRule(rule);
    ruleNotice.textContent = "";
    rulePreview.replaceChildren();
  }
  function showMatches(plan) {
    if (dirty) return;
    rulePreview.replaceChildren();
    if (!plan) return;
    const unused = plan.rules
      .filter((_, i) => !plan.matches[i])
      .map((r) => r.written);
    const count = plan.matches.reduce((n, x) => n + x, 0);
    const total = plan.changed.length;
    ruleNotice.textContent =
      `${count} ${count === 1 ? "match" : "matches"} in ${total} ${total === 1 ? "clip" : "clips"}.` +
      (unused.length ? ` No match for ${unused.join(", ")}.` : "");
    for (const { index, text } of plan.changed) {
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = `Clip ${index + 1} · ${edition.segments[index].type}`;
      const original = document.createElement("p");
      original.textContent = `Written · ${edition.segments[index].text}`;
      const spoken = document.createElement("p");
      spoken.textContent = `Read as · ${text}`;
      details.append(summary, original, spoken);
      rulePreview.append(details);
    }
  }
  $("#add-pronunciation").onclick = () => {
    const row = addRule();
    editRules();
    row.querySelector("input").focus();
  };
  $("#undo-pronunciations").onclick = () => {
    displayRules(savedRules);
    showMatches(quote?.pronunciation);
    updateGeneration();
  };
  $("#save-pronunciations").onclick = async () => {
    const rules = Array.from(ruleList.children, (row) => ({
      written: row.querySelector('[name="written"]').value,
      spoken: row.querySelector('[name="spoken"]').value,
    }));
    running = true;
    updateGeneration();
    try {
      const result = await api("save-pronunciations", { rules });
      displayRules(result.rules);
      hidePreview();
      await loadQuote();
      if (!result.rules.length) ruleNotice.textContent = "Overrides cleared.";
    } catch (error) {
      ruleNotice.textContent = error.message;
    } finally {
      running = false;
      updateGeneration();
    }
  };
  let published = false;
  let publishedVersion = null;
  const exportSource = $("#export-source");
  const exportAudio = $("#export-audio");
  const importFile = $("#import-audio-file");
  const importAudio = $("#import-audio");
  const transferProgress = $("#transfer-progress");
  const transferNotice = $("#transfer-notice");
  const packageLimit = 64 * 1024 * 1024;
  function updateTransfer() {
    const busy = loading || running || testing || !loaded;
    exportSource.options[0].disabled = !published;
    exportSource.options[1].disabled =
      !draft || draft.generated !== draft.segments.length;
    if (exportSource.selectedOptions[0]?.disabled)
      exportSource.value = published ? "published" : "draft";
    exportSource.disabled =
      busy || (!published && exportSource.options[1].disabled);
    exportAudio.disabled = exportSource.disabled;
    importFile.disabled = busy;
    importAudio.disabled = busy || !importFile.files.length;
  }
  importFile.onchange = updateTransfer;
  exportAudio.onclick = async () => {
    const source = exportSource.value;
    running = true;
    updateGeneration();
    transferProgress.hidden = false;
    transferProgress.value = 0;
    try {
      const manifest = await api("export-manifest", { source });
      const clips = [];
      transferProgress.max = manifest.total;
      let size = 0;
      for (let index = 0; index < manifest.total; index++) {
        transferNotice.textContent = `Downloading clip ${index + 1} of ${manifest.total}…`;
        const clip = await api("export-clip", {
          source,
          version: manifest.version,
          index,
        });
        size += clip.mp3.length;
        if (size > packageLimit - 100000)
          throw Error(
            "This narration exceeds the 64 MB transfer package limit.",
          );
        clips.push(clip);
        transferProgress.value = index + 1;
      }
      const blob = new Blob([JSON.stringify({ manifest, clips })], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${manifest.path.slice(1).replaceAll("/", "-")}-${manifest.version.slice(0, 8)}.geosgraph-audio.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      transferNotice.textContent =
        "Package downloaded. Import it in the target environment's Audio tab.";
    } catch (error) {
      transferNotice.textContent = error.message;
    } finally {
      running = false;
      transferProgress.hidden = true;
      updateGeneration();
    }
  };
  importAudio.onclick = async () => {
    const file = importFile.files[0];
    if (!file) return;
    running = true;
    updateGeneration();
    transferProgress.hidden = false;
    transferProgress.value = 0;
    try {
      if (file.size > packageLimit)
        throw Error("Audio package exceeds the 64 MB limit.");
      const { manifest, clips } = JSON.parse(await file.text());
      if (
        manifest?.format !== "geosgraph-narration-v1" ||
        !Array.isArray(clips) ||
        clips.length !== manifest.total ||
        clips.length !== edition.segments.length ||
        manifest.path !== edition.path ||
        manifest.language !== edition.lang ||
        clips.some(
          (clip) =>
            typeof clip?.mp3 !== "string" ||
            clip.mp3.length > 1000000 ||
            !/^[a-f0-9]{64}$/.test(clip.sha256 ?? ""),
        )
      )
        throw Error("Invalid audio package or wrong article/language.");
      if (
        !confirm(
          `Import ${clips.length} clips into ${location.hostname}? ${draft && draft.importedFrom !== manifest.version ? "The current private draft will be replaced. " : ""}Package pronunciations will replace saved overrides. Published audio will not change until you publish.`,
        )
      )
        return;
      transferNotice.textContent = "Checking article compatibility…";
      const incoming = await api("import-start", {
        manifest,
        expectedDraft: draft?.version ?? null,
      });
      cloudVoice.value = incoming.voice;
      hidePreview();
      transferProgress.max = clips.length;
      const ready = new Set(incoming.readyIndices ?? []);
      transferProgress.value = ready.size;
      for (let index = 0; index < clips.length; index++) {
        if (ready.has(index)) continue;
        transferNotice.textContent = `Importing clip ${index + 1} of ${clips.length}…`;
        await api("import-clip", {
          version: incoming.version,
          index,
          mp3: clips[index].mp3,
          sha256: clips[index].sha256,
        });
        transferProgress.value++;
      }
      await loadStatus();
      transferNotice.textContent =
        "Import complete. Open the generated draft in the synchronized preview, then publish when ready.";
      importFile.value = "";
    } catch (error) {
      await loadStatus();
      transferNotice.textContent = `${error.message} Select the same package to retry an interrupted import.`;
    } finally {
      running = false;
      transferProgress.hidden = true;
      updateGeneration();
      if (draft?.importedFrom && draft.generated === draft.segments.length)
        previewSource.value = "draft";
    }
  };
  function hidePreview() {
    previewFrame.hidden = true;
    previewFrame.removeAttribute("src");
    closePreview.hidden = true;
    $("#preview-notice").textContent = "";
  }
  openPreview.onclick = () => {
    clearClipPlayback();
    updateGeneration();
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
      signal: action === "generate" ? undefined : AbortSignal.timeout(90000),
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
  let usage = null;
  let usageSerial = 0;
  const number = new Intl.NumberFormat("en-US");
  const count = (n) => number.format(n);
  function forecast() {
    const node = $("#usage-forecast");
    node.textContent = "";
    if (isLocal() || !usage || !quote || running || loading || dirty) return;
    if (usage.limit === 0) return;
    if (quote.newCharacters > usage.available) {
      node.textContent =
        "This draft exceeds the monthly generation limit. Reduce the draft or wait for the next UTC month.";
      node.style.color = "#954121";
      return;
    }
    const after = usage.remaining - quote.newCharacters;
    node.textContent =
      after >= 0
        ? `Selected draft needs ${count(quote.newCharacters)} new characters. Estimated balance afterwards is ${count(after)}.`
        : `This draft exceeds the estimated balance by ${count(-after)} characters. Google may charge for generation.`;
    node.style.color = after < 0 ? "#954121" : "";
  }
  async function refreshUsage() {
    const serial = ++usageSerial;
    $("#refresh-usage").disabled = true;
    try {
      const result = await api("usage");
      if (serial !== usageSerial) return;
      if (
        !Number.isSafeInteger(result.consumed) ||
        !Number.isSafeInteger(result.remaining) ||
        !result.allowance
      )
        throw Error();
      usage = result;
      $("#usage-limit").textContent =
        result.limit === 0
          ? "Generation disabled here. Use Advanced to import a recording."
          : Number.isSafeInteger(result.limit)
            ? `Generation limit: ${count(result.available)} of ${count(result.limit)} characters available this UTC month.`
            : "";
      const date = new Date(result.updated);
      const month = date.toLocaleDateString("en-GB", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      });
      const start =
        result.started.slice(0, 7) === result.month
          ? ` · Tracking since ${result.started.slice(0, 16).replace("T", " ")} UTC`
          : "";
      $("#usage-period").textContent =
        `${month} · Updated ${result.updated.slice(11, 19)} UTC${start}`;
      for (const key of ["consumed", "remaining", "allowance"])
        $(`#${key}`).textContent = count(result[key]);
      const meter = $("#usage-meter");
      meter.hidden = false;
      meter.max = result.allowance;
      meter.value = result.allowance - result.remaining;
      const warnings = [];
      if (result.pending)
        warnings.push(
          `${count(result.pending)} characters pending or unconfirmed, reserved in the estimate.`,
        );
      if (result.overage)
        warnings.push(
          `${count(result.overage)} confirmed characters above the free allowance.`,
        );
      else if (!result.remaining)
        warnings.push("Free allowance may be exhausted.");
      $("#usage-warning").textContent = warnings.join(" ");
    } catch {
      if (serial !== usageSerial) return;
      usage = null;
      $("#usage-limit").textContent = "";
      $("#usage-meter").hidden = true;
      for (const key of ["consumed", "remaining", "allowance"])
        $(`#${key}`).textContent = "—";
      $("#usage-period").textContent = "Usage unavailable";
      $("#usage-warning").textContent =
        "Refresh or sign in again to check the balance.";
    } finally {
      if (serial === usageSerial) {
        $("#refresh-usage").disabled = false;
        updateGeneration();
      }
    }
  }
  $("#refresh-usage").onclick = refreshUsage;
  function usageWarning(characters = quote?.newCharacters) {
    if (isLocal()) return "";
    if (!usage) return "The remaining free allowance is unknown. ";
    if (characters > usage.remaining)
      return "This exceeds the estimated free allowance and may incur charges. ";
    return "";
  }
  let testing = false;
  const testGoogle = $("#test-google");
  testGoogle.onclick = async () => {
    testing = true;
    updateGeneration();
    $("#connection-result").textContent =
      "Checking service-account authentication, voice and usage storage…";
    try {
      await api("test-connection", { voice: cloudVoice.value });
      $("#connection-result").textContent =
        "Google authentication, selected voice and usage storage passed. No synthesis characters were used.";
    } catch (error) {
      $("#connection-result").textContent = error.message;
    } finally {
      testing = false;
      updateGeneration();
    }
  };
  const regenPanel = $("#clip-regeneration");
  const regenSelect = $("#regenerate-clip-select");
  const regenButton = $("#regenerate-clip");
  const regenNotice = $("#regenerate-clip-notice");
  const listenClip = $("#listen-clip");
  const refreshClips = $("#refresh-clips");
  const clipRefreshNotice = $("#clip-refresh-notice");
  let refreshingClips = false;
  const clipPlayer = $("#saved-clip-player");
  const clipNotice = $("#saved-clip-notice");
  let clipRequest = null;
  let clipUrl = null;
  let clipKey = null;

  function clearClipPlayback() {
    clipRequest?.abort();
    clipRequest = null;
    clipKey = null;
    clipPlayer.pause();
    clipPlayer.removeAttribute("src");
    clipPlayer.load();
    clipPlayer.hidden = true;
    if (clipUrl) URL.revokeObjectURL(clipUrl);
    clipUrl = null;
    clipNotice.textContent = "";
  }

  window.addEventListener("pagehide", clearClipPlayback);
  regenPanel.addEventListener("toggle", () => {
    if (!regenPanel.open) {
      clearClipPlayback();
      updateGeneration();
    }
  });

  listenClip.onclick = async () => {
    const selected = selectedClip();
    if (!selected || listenClip.disabled) return;
    hidePreview();
    clearClipPlayback();
    const controller = new AbortController();
    clipRequest = controller;
    clipKey = `${draft.version}:${selected.index}`;
    clipNotice.textContent = "Loading saved audio…";
    updateGeneration();
    try {
      const url = `/api/audio?${new URLSearchParams({ action: "preview-clip", path: story.value })}`;
      const response = await fetch(url, {
        method: "POST",
        cache: "no-store",
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(90000),
        ]),
        headers: {
          Authorization: `Bearer ${credential}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ version: draft.version, index: selected.index }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw Error(
          result.error ||
            "Unable to load saved audio. Please sign in again or retry.",
        );
      }
      const blob = await response.blob();
      if (clipRequest !== controller) return;
      if (!blob.size || !blob.type.startsWith("audio/"))
        throw Error("The saved clip is not valid audio.");
      const playbackUrl = URL.createObjectURL(blob);
      clipUrl = playbackUrl;
      clipPlayer.src = playbackUrl;
      clipPlayer.hidden = false;
      clipNotice.textContent = `Saved clip ${selected.index + 1}`;
      // On mobile, the fetch may outlast the initial user gesture.
      void clipPlayer.play().catch(() => {
        if (clipUrl === playbackUrl)
          clipNotice.textContent = `Saved clip ${selected.index + 1} · Press play to listen.`;
      });
    } catch (error) {
      if (clipRequest === controller) clipNotice.textContent = error.message;
    } finally {
      if (clipRequest === controller) {
        clipRequest = null;
        updateGeneration();
      }
    }
  };
  refreshClips.onclick = async () => {
    if (!draft || refreshClips.disabled) return;
    const currentDraft = draft;
    const path = story.value;
    refreshingClips = true;
    clipRefreshNotice.textContent = "Refreshing saved clips…";
    updateGeneration();
    try {
      const status = await api("status");
      if (draft !== currentDraft || story.value !== path) return;
      if (status.draft?.version !== currentDraft.version)
        throw Error(
          "The draft changed. Reload the page to see the latest audio.",
        );
      // Saved clips are only added or overwritten within a draft version.
      // Merge rather than overwrite so a concurrent generation response is not lost.
      draft.readyIndices = Array.from(
        new Set([...draft.readyIndices, ...status.draft.readyIndices]),
      );
      draft.generated = Math.max(draft.generated, draft.readyIndices.length);
      clipRefreshNotice.textContent = "Saved clips refreshed.";
    } catch (error) {
      if (draft === currentDraft && story.value === path)
        clipRefreshNotice.textContent = error.message;
    } finally {
      refreshingClips = false;
      updateGeneration();
    }
  };

  function selectedClip() {
    const index = Number(regenSelect.value);
    return regenSelect.value !== "" && draft?.readyIndices?.includes(index)
      ? { index, segment: draft.segments[index] }
      : null;
  }
  function updateClipRegeneration(available) {
    regenPanel.hidden = !available;
    const previouslySelected = regenSelect.value;
    const ready = available
      ? [...draft.readyIndices].sort((a, b) => a - b)
      : [];
    if (
      ready.join(",") !==
      Array.from(regenSelect.options, (o) => o.value).join(",")
    ) {
      regenSelect.replaceChildren(
        ...ready.map((index) => {
          const segment = draft.segments[index];
          return new Option(
            `Clip ${index + 1} · ${segment.type} · ${segment.source.slice(0, 60)}${segment.source.length > 60 ? "…" : ""}`,
            String(index),
          );
        }),
      );
      if (
        previouslySelected !== "" &&
        ready.includes(Number(previouslySelected))
      )
        regenSelect.value = previouslySelected;
    }
    const selected = selectedClip();
    const text = selected?.segment.text ?? selected?.segment.source ?? "";
    const characters = isLocal() ? 0 : Array.from(text).length;
    $("#regenerate-clip-text").textContent = text;
    $("#regenerate-clip-text").lang = edition?.lang ?? "en";
    $("#regenerate-clip-cost").textContent = !selected
      ? ""
      : isLocal()
        ? "No Google characters · $0.00 synthesis cost"
        : `${count(characters)} Google characters · $${(characters * 0.00003).toFixed(2)} estimated cost before free allowance`;
    $("#clip-list-count").textContent = available
      ? `${ready.length} of ${draft.segments.length} clips available to listen`
      : "";
    const canInspect = available && !loading && !testing && !dirty;
    regenSelect.disabled = !canInspect || !ready.length;
    refreshClips.disabled = !canInspect || refreshingClips;
    if (!available && !refreshingClips) clipRefreshNotice.textContent = "";
    const canListen = canInspect && selected;
    if (
      clipKey &&
      (!canListen || clipKey !== `${draft.version}:${selected.index}`)
    )
      clearClipPlayback();
    listenClip.disabled = !canListen || !!clipRequest;
    regenButton.disabled =
      !available ||
      !selected ||
      running ||
      loading ||
      testing ||
      dirty ||
      (!isLocal() && (!configured || (usage && characters > usage.available)));
  }
  regenSelect.onchange = () => {
    clearClipPlayback();
    regenNotice.textContent = "";
    updateGeneration();
  };
  function updateGeneration() {
    const overLimit =
      !isLocal() && !!usage && !!quote && quote.newCharacters > usage.available;
    const local = isLocal();
    const locked = local ? !canLocal : usage?.limit === 0;
    $("#model-status").hidden = !local || !canLocal;
    if (local && !speechWorker && !running)
      $("#model-status").textContent =
        "Runs on this device. First use downloads about 92 MB of model data plus runtime from geosgraph.";
    pauseLocal.hidden = !local || !running;
    pauseLocal.disabled = pauseRequested;
    $("#generation-hint").textContent = locked
      ? "Import a package under Advanced, then preview and publish the draft here."
      : "Only changed text needs new audio. Changing the voice regenerates every clip.";
    $("#pronunciations").hidden = !canLocal && locked;
    testGoogle.closest("article").hidden = locked || local;
    $("#audio-advanced summary span").textContent = locked
      ? "Transfer narration"
      : "Transfer, pronunciation and diagnostics";
    $("#usage dl").hidden = !canLocal && locked;
    $("#usage-meter").hidden = (!canLocal && locked) || !usage;
    testGoogle.disabled =
      local || locked || loading || running || testing || !loaded;
    updateTransfer();
    $("#rule-fields").disabled = running || testing || loading || !loaded;
    $("#save-pronunciations").disabled = !dirty;
    $("#undo-pronunciations").hidden = !dirty;
    $("#add-pronunciation").disabled = ruleList.children.length >= 100;
    if (dirty) importAudio.disabled = true;

    forecast();
    $("#cost-estimate").textContent = dirty
      ? "Save pronunciation edits to refresh the estimate."
      : draft?.importedFrom &&
          draft.voice === cloudVoice.value &&
          draft.contentHash === quote?.contentHash
        ? `${draft.generated} of ${draft.segments.length} clips imported · No Google synthesis required.`
        : quote && local
          ? `${quote.reused} of ${quote.total} clips ready · 0 Google characters · $0.00 synthesis cost`
          : quote
            ? `${quote.reused} of ${quote.total} clips ready · ${quote.newCharacters.toLocaleString()} new characters · $${(quote.newCharacters * 0.00003).toFixed(2)} estimated synthesis cost before free allowance.`
            : quoteFailed
              ? "Estimate unavailable. Reload to try again."
              : "Checking which clips can be reused…";
    if (locked && !draft) $("#cost-estimate").textContent = "";
    const matches =
      !!draft &&
      draft.voice === cloudVoice.value &&
      !!quote &&
      quote.contentHash === draft.contentHash;
    const complete = matches && draft.generated === draft.segments.length;
    updateClipRegeneration(
      !locked &&
        !!draft &&
        draft.voice === cloudVoice.value &&
        !draft.importedFrom &&
        (matches || (running && !quote)),
    );
    gen.textContent = draft ? "Replace draft" : "Generate draft";
    publish.textContent = published
      ? "Replace published audio"
      : "Publish audio";
    gen.hidden = matches || locked;
    const previewReady =
      !regenerating &&
      draft?.generated > 0 &&
      draft.voice === cloudVoice.value &&
      (matches || (running && !quote));
    previewSource.options[1].disabled = !previewReady;
    previewSource.options[1].textContent = previewReady
      ? `Generated draft (${draft.generated}/${draft.segments.length} ready)`
      : "Generated draft";
    previewSource.options[2].disabled = !published;
    if (previewSource.selectedOptions[0].disabled) {
      hidePreview();
      previewSource.value = "local";
    }
    openPreview.disabled = !loaded || loading;
    story.disabled = dirty || testing || loading || running || !catalog.length;
    cloudVoice.disabled = dirty || testing || loading || running || !loaded;
    gen.disabled =
      overLimit ||
      dirty ||
      !loaded ||
      loading ||
      running ||
      testing ||
      !quote ||
      quote.unchanged ||
      (!local && !configured && quote.newCharacters > 0);
    resume.hidden = locked || !matches || complete || !!draft?.importedFrom;
    resume.disabled =
      overLimit ||
      dirty ||
      testing ||
      running ||
      loading ||
      (!local && !configured);
    removePublished.hidden = !published;
    removePublished.disabled =
      !publishedVersion || dirty || testing || running || loading || !loaded;
    publish.hidden = !complete;
    publish.disabled = dirty || testing || running || loading || !complete;
    progress.hidden = !matches;
    if (draft) {
      progress.max = draft.segments.length;
      progress.value = draft.generated;
    }
  }
  async function loadQuote() {
    const id = ++quoteRequest;
    quote = null;
    quoteFailed = false;
    updateGeneration();
    try {
      const result = await api("quote", { voice: cloudVoice.value });
      if (id !== quoteRequest) return;
      quote = result;
      showMatches(result.pronunciation);
      if (draft && draft.voice !== cloudVoice.value)
        cloudNotice.textContent = `The existing draft uses ${draft.voice.split("-").pop()}. Select that voice to resume or preview it.`;
      else if (draft && draft.contentHash !== quote.contentHash)
        cloudNotice.textContent =
          "Article text or pronunciation changed. Replace the outdated draft.";
      else if (draft)
        cloudNotice.textContent =
          draft.generated === draft.segments.length
            ? "Draft ready for private preview."
            : draft.importedFrom
              ? `Import paused at ${draft.generated} of ${draft.segments.length} clips. Select the same package to resume.`
              : `Draft paused at ${draft.generated} of ${draft.segments.length} clips.`;
      else if (quote.unchanged)
        cloudNotice.textContent = "Published audio is up to date.";
      else
        cloudNotice.textContent =
          isLocal() && canLocal
            ? "Ready to generate locally."
            : usage?.limit === 0
              ? ""
              : configured
                ? "Ready to generate a draft."
                : "Cloud generation requires the GOOGLE_TTS_SERVICE_ACCOUNT secret.";
    } catch (e) {
      if (id === quoteRequest) {
        quoteFailed = true;
        cloudNotice.textContent = e.message;
      }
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
      displayRules(data.rules ?? []);
      configured = data.configured;
      draft = data.draft;
      published = data.published;
      publishedVersion = data.publishedInfo?.version ?? null;
      showPublished(data.publishedInfo);
      const preferred = draft?.voice ?? data.publishedInfo?.voice;
      if (Array.from(cloudVoice.options).some((o) => o.value === preferred))
        cloudVoice.value = preferred;
      await Promise.all([loadQuote(), refreshUsage()]);
      if (usage?.limit === 0 && !draft) cloudNotice.textContent = "";
    } catch {
      quoteFailed = true;
      await refreshUsage();
      cloudNotice.textContent = "Unable to check generation configuration.";
    }
  }
  async function generateClip(index, replace = false) {
    const data = { version: draft.version, index, replace };
    if (!isLocal()) return api("generate", data);
    const segment = draft.segments[index];
    const mp3 = await localClip(segment.text ?? segment.source);
    $("#model-status").textContent = "Saving generated clip…";
    try {
      const result = await api("local-clip", {
        ...data,
        segmentHash: segment.hash,
        mp3,
      });
      $("#model-status").textContent = "Local model ready";
      return result;
    } catch (error) {
      throw Error(`Could not save clip ${index + 1}: ${error.message}`);
    }
  }
  regenButton.onclick = async () => {
    const selected = selectedClip();
    if (!selected || regenButton.disabled) return;
    const characters = Array.from(
      selected.segment.text ?? selected.segment.source,
    ).length;
    if (
      !confirm(
        `${usageWarning(characters)}Regenerate clip ${selected.index + 1}? The other clips and published narration stay unchanged.`,
      )
    )
      return;
    hidePreview();
    clearClipPlayback();
    pauseRequested = false;
    running = true;
    regenerating = true;
    regenNotice.textContent = "";
    cloudNotice.textContent = `Regenerating clip ${selected.index + 1}…`;
    updateGeneration();
    try {
      const result = await generateClip(selected.index, true);
      // If the administrator listened to the old clip while replacing it,
      // discard that playback only when the replacement has been saved.
      if (clipKey === `${draft.version}:${selected.index}`) clearClipPlayback();
      draft.generated = Math.max(draft.generated, result.generated);
      await Promise.all([loadQuote(), refreshUsage()]);
      regenerateFinished(
        `Clip ${selected.index + 1} regenerated. Listen to the saved clip to check it.`,
      );
    } catch (error) {
      await Promise.all([loadQuote(), refreshUsage()]);
      regenerateFinished(
        error.message === "Generation paused."
          ? "Regeneration paused. The previous clip was kept. Retry this clip individually."
          : `${error.message} Retry this clip individually. Bulk generation skips saved clips. Refresh the draft first if the save was interrupted.`,
      );
    } finally {
      regenerating = false;
      running = false;
      updateGeneration();
      if (!previewSource.options[1].disabled) previewSource.value = "draft";
    }
  };
  function regenerateFinished(message) {
    regenNotice.textContent = message;
  }
  async function generate() {
    pauseRequested = false;
    running = true;
    updateGeneration();
    try {
      for (let i = 0; i < draft.segments.length; i++) {
        if (draft.readyIndices.includes(i)) continue;
        cloudNotice.textContent = `Generating clip ${i + 1} of ${draft.segments.length}…`;
        if (pauseRequested) break;
        const result = await generateClip(i);
        // Preserve clips discovered by a read-only refresh during synthesis.
        draft.readyIndices = Array.from(new Set([...draft.readyIndices, i]));
        draft.generated = Math.max(
          draft.generated,
          result.generated,
          draft.readyIndices.length,
        );
        if (!isLocal()) void refreshUsage();
        updateGeneration();
      }
      await Promise.all([loadQuote(), refreshUsage()]);
      running = false;
      updateGeneration();
      if (!previewSource.options[1].disabled && previewFrame.hidden) {
        previewSource.value = "draft";
      }
    } catch (e) {
      await Promise.all([loadQuote(), refreshUsage()]);
      cloudNotice.textContent = pauseRequested
        ? "Generation paused. Resume to continue this draft."
        : `${e.message} Resume to retry this draft.`;
    } finally {
      running = false;
      updateGeneration();
    }
  }
  gen.onclick = async () => {
    if (
      !quote ||
      !confirm(
        `${usageWarning()}${draft ? "This will discard the existing private draft. " : ""}Generate ${quote.total - quote.reused} clips with ${cloudVoice.selectedOptions[0].text}? Published audio stays live until approval.`,
      )
    )
      return;
    hidePreview();
    running = true;
    updateGeneration();
    try {
      const data = await api(isLocal() ? "local-start" : "start", {
        voice: cloudVoice.value,
        expectedHash: quote.contentHash,
      });
      if (data.unchanged) {
        running = false;
        cloudNotice.textContent =
          "The published narration is already up to date.";
        await loadQuote();
        return;
      }
      clearClipPlayback();
      clipRefreshNotice.textContent = "";
      draft = data;
      regenSelect.replaceChildren();
      regenNotice.textContent = "";
    } catch (e) {
      cloudNotice.textContent = e.message;
      running = false;
      updateGeneration();
      return;
    }
    await generate();
  };
  resume.onclick = () => {
    const warning = usageWarning();
    if (!warning || confirm(`${warning}Resume generation?`)) void generate();
  };
  publish.onclick = async () => {
    if (
      !confirm(
        published
          ? "Replace the published narration? Listeners may need to refresh and restart."
          : "Publish this narration for readers?",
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
      previewSource.value = "published";
      cloudNotice.textContent = "Narration published.";
    } catch (e) {
      cloudNotice.textContent = e.message;
    } finally {
      running = false;
      updateGeneration();
    }
  };
  removePublished.onclick = async () => {
    if (
      !publishedVersion ||
      !confirm(
        `Permanently remove published audio for ${edition.path} on ${location.hostname}? Readers will lose access. Any private draft will remain. To restore this recording, import a saved package or generate it again.`,
      )
    )
      return;
    running = true;
    updateGeneration();
    try {
      await api("remove-published", { version: publishedVersion });
      if (previewSource.value === "published") hidePreview();
      published = false;
      publishedVersion = null;
      showPublished(null);
      await loadStatus();
      cloudNotice.textContent = "Published audio removed.";
    } catch (error) {
      await loadStatus();
      cloudNotice.textContent = error.message;
    } finally {
      running = false;
      updateGeneration();
    }
  };
  async function selectEdition() {
    $("#connection-result").textContent = "";
    importFile.value = "";
    transferNotice.textContent =
      "No Google synthesis is used. Reading statistics and quota records are not transferred.";
    hidePreview();
    clearClipPlayback();
    edition = catalog.find((item) => item.path === story.value);
    if (!edition) return;
    displayRules([]);
    ++quoteRequest;
    draft = null;
    clipRefreshNotice.textContent = "";
    regenNotice.textContent = "";
    regenSelect.replaceChildren();
    showPublished(null);
    published = false;
    publishedVersion = null;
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
    if (edition.lang === "en") {
      cloudVoice.prepend(
        new Option("Kokoro · Heart (local, free)", localVoice),
      );
      cloudVoice.value = canLocal ? localVoice : cloudVoice.options[1].value;
    }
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
  const refreshIfVisible = () => {
    if (loaded && !$("#audio-panel").hidden && !document.hidden && !running)
      void refreshUsage();
  };
  window.setInterval(refreshIfVisible, 60000);
  document.addEventListener("visibilitychange", refreshIfVisible);
  story.onchange = () => void selectEdition();
  cloudVoice.onchange = () => {
    $("#connection-result").textContent = "";
    void loadQuote();
  };
  function select(index) {
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(index === i));
      tab.tabIndex = index === i ? 0 : -1;
      document.getElementById(tab.getAttribute("aria-controls")).hidden =
        index !== i;
    });
    if (index === 1) {
      if (!loaded) void loadCatalog();
      else void refreshUsage();
    } else {
      hidePreview();
      clearClipPlayback();
      updateGeneration();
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
};
