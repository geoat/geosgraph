(() => {
  const $ = (selector) => document.querySelector(selector);
  const statusLine = $("[role=status]"),
    signout = $("header button");
  const clearReport = () => location.replace("/admin");
  signout.onclick = async () => {
    signout.disabled = true;
    try {
      const result = await fetch("/api/admin-session?action=logout", {
        method: "POST",
        cache: "no-store",
      });
      if (!result.ok) throw Error();
      clearReport();
    } catch {
      signout.disabled = false;
      alert("Sign-out failed. Please try again.");
    }
  };
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) clearReport();
  });
  async function loadReport(restore = false) {
    statusLine.textContent = "Loading…";
    try {
      const response = await fetch("/api/stats", {
        method: "POST",
        cache: "no-store",
      });
      if (!response.ok) {
        statusLine.textContent =
          response.status === 401
            ? restore
              ? "Sign in with the administrator Google account."
              : "Access denied. Sign in with the administrator account."
            : "Statistics unavailable. Please try again.";
        return false;
      }
      const rows = await response.json();
      const toggle = $("#exclude"),
        notice = $("#preference");
      function updatePreference(result) {
        const mode = result.headers.get("X-Reading-Mode");
        toggle.disabled = !mode;
        toggle.checked = mode === "exclude";
        notice.textContent = !mode
          ? "Preference unavailable."
          : toggle.checked
            ? "Visits stay excluded after sign-out for up to 180 days."
            : "Visits in this browser will count.";
      }
      updatePreference(response);
      toggle.onchange = async () => {
        const desired = toggle.checked;
        toggle.disabled = true;
        notice.textContent = "Saving…";
        try {
          const saved = await fetch("/api/stats", {
            method: "POST",
            cache: "no-store",
            headers: { "X-Reading-Mode": desired ? "exclude" : "count" },
          });
          if (!saved.ok) throw Error();
          updatePreference(saved);
        } catch {
          toggle.checked = !desired;
          toggle.disabled = false;
          notice.textContent =
            "Could not confirm the change. Sign in again to check.";
        }
      };
      dashboard(rows, response.headers.get("Date"));
      $("#login").hidden = true;
      $("#admin-content").hidden = signout.hidden = false;
      statusLine.hidden = true;
      window.setupAudioAdmin();
      return true;
    } catch {
      statusLine.textContent = "Statistics unavailable. Please try again.";
      return false;
    }
  }
  const restoring = loadReport(true);
  let signingIn = false;
  window.showReport = async ({ credential }) => {
    if (signingIn) return;
    signingIn = true;
    try {
      if (await restoring) return;
      statusLine.textContent = "Signing in…";
      const result = await fetch("/api/admin-session?action=login", {
        method: "POST",
        cache: "no-store",
        headers: { Authorization: `Bearer ${credential}` },
      });
      if (!result.ok) {
        statusLine.textContent =
          result.status === 401
            ? "Access denied. Sign in with the administrator account."
            : "Sign-in unavailable. Please try again.";
        return;
      }
      await loadReport();
    } catch {
      statusLine.textContent = "Sign-in unavailable. Please try again.";
    } finally {
      signingIn = false;
    }
  };
  function dashboard(rows, date) {
    const now = Date.parse(date) || Date.now();
    const day = (i) => new Date(now - i * 86400000).toISOString().slice(0, 10);
    const short = (d) =>
      new Date(d).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      });
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    const countryName = (c) => (c ? names.of(c) : "Unknown");
    const regionName = (r) =>
      `${r.region || "Unknown"} · ${countryName(r.country)}`;
    const period = $("#period"),
      country = $("#country"),
      region = $("#region"),
      story = $("#story");
    const buttons = Array.from(document.querySelectorAll(".cards button"));
    let metric = "views";
    const metricLabels = {
      views: "views",
      reads: "reads",
      finishes: "read finishes",
      listens: "audio starts",
      listening_seconds: "listening time",
      listen_finishes: "audio finishes",
    };
    const emptyTotals = () =>
      Object.fromEntries(Object.keys(metricLabels).map((key) => [key, 0]));
    function format(key, value) {
      if (key !== "listening_seconds") return value.toLocaleString();
      const hours = Math.floor(value / 3600);
      const minutes = Math.floor((value % 3600) / 60);
      const seconds = value % 60;
      return [
        hours ? `${hours}h` : "",
        minutes ? `${minutes}m` : "",
        seconds || (!hours && !minutes) ? `${seconds}s` : "",
      ]
        .filter(Boolean)
        .join(" ");
    }
    function options(select, all, items) {
      const previous = select.value;
      const values = new Map(items);
      select.replaceChildren(new Option(all, ""));
      for (const [key, name] of [...values].sort((a, b) =>
        a[1].localeCompare(b[1]),
      ))
        select.add(new Option(name, key));
      if (values.has(previous)) select.value = previous;
    }
    options(
      country,
      "All countries",
      rows.map((r) => [r.country || "?", countryName(r.country)]),
    );
    options(
      story,
      "All articles",
      rows.map((r) => [r.path, r.path.slice(1).replaceAll("-", " ")]),
    );
    function updateRegions() {
      options(
        region,
        "All regions",
        rows.filter(inCountry).map((r) => [regionName(r), regionName(r)]),
      );
    }
    function inCountry(r) {
      return !country.value || (r.country || "?") === country.value;
    }
    updateRegions();
    $("form").onchange = (e) => {
      if (e.target === country) {
        region.value = "";
        updateRegions();
      }
      render();
    };
    $("form").onreset = (e) => {
      e.preventDefault();
      period.value = "30";
      country.value = region.value = story.value = "";
      metric = "views";
      updateRegions();
      render();
    };
    for (const button of buttons)
      button.onclick = () => {
        metric = button.dataset.key;
        render();
      };
    function render() {
      const days = Array.from({ length: Number(period.value) }, (_, i) =>
        day(i),
      ).reverse();
      const filtered = rows.filter(
        (r) =>
          r.day >= days[0] &&
          r.day <= days.at(-1) &&
          inCountry(r) &&
          (!region.value || region.value === regionName(r)) &&
          (!story.value || story.value === r.path),
      );
      const totals = emptyTotals();
      const daily = new Map(days.map((d) => [d, 0])),
        places = new Map(),
        table = new Map();
      const regional = !!(country.value || region.value);
      for (const r of filtered) {
        const place = regional ? regionName(r) : countryName(r.country);
        places.set(place, (places.get(place) || 0) + (r[metric] ?? 0));
        daily.set(r.day, daily.get(r.day) + (r[metric] ?? 0));
        const key = r.day + r.path;
        if (!table.has(key))
          table.set(key, {
            day: r.day,
            path: r.path,
            ...emptyTotals(),
          });
        for (const k of Object.keys(totals)) {
          totals[k] += r[k] ?? 0;
          table.get(key)[k] += r[k] ?? 0;
        }
      }
      $("#stats-status").textContent =
        short(days[0]) +
        (days.length > 1 ? ` – ${short(days.at(-1))}` : "") +
        " · UTC · Select a metric to update both charts.";
      for (const button of buttons) {
        const key = button.dataset.key;
        button.setAttribute("aria-pressed", String(metric === key));
        button.querySelector("strong").textContent = format(key, totals[key]);
      }
      $("#empty").hidden = !!filtered.length;
      $(".charts").hidden = $("details").hidden = !filtered.length;
      $("#metric").textContent = `Daily ${metricLabels[metric]}`;
      $("#group").textContent =
        `${regional ? "Regions" : "Countries"} by ${metricLabels[metric]}`;
      const trend = $("#trend"),
        point = $("#point");
      trend.replaceChildren();
      const max = Math.max(1, ...daily.values());
      for (const [d, n] of daily) {
        const bar = document.createElement("button"),
          fill = document.createElement("span");
        const label = `${short(d)} · ${format(metric, n)}${metric === "listening_seconds" ? " listened" : ` ${metricLabels[metric]}`}`;
        bar.type = "button";
        bar.setAttribute("aria-label", label);
        bar.onclick =
          bar.onfocus =
          bar.onmouseenter =
            () => {
              point.textContent = label;
            };
        fill.style.height = `${(n / max) * 100}%`;
        bar.append(fill);
        trend.append(bar);
        point.textContent = label;
      }
      $(".axis span").textContent = short(days[0]);
      $(".axis span:last-child").textContent =
        days.length > 1 ? short(days.at(-1)) : "";
      const list = $("#places");
      list.replaceChildren();
      if (!totals[metric])
        list.textContent = `No ${metricLabels[metric]} in this selection.`;
      for (const [name, n] of [...places].sort((a, b) => b[1] - a[1])) {
        if (!n) continue;
        const row = document.createElement("div"),
          title = document.createElement("span"),
          count = document.createElement("b"),
          meter = document.createElement("meter");
        row.className = "rank";
        title.textContent = name;
        count.textContent =
          format(metric, n) +
          " (" +
          Math.round((n / totals[metric]) * 100) +
          "%)";
        meter.max = totals[metric];
        meter.value = n;
        meter.setAttribute("aria-label", name);
        row.append(title, count);
        list.append(row, meter);
      }
      const body = $("tbody");
      body.replaceChildren();
      for (const r of table.values()) {
        const row = body.insertRow(),
          cell = row.insertCell();
        cell.textContent = r.day;
        const caption = document.createElement("small");
        caption.textContent = r.path;
        cell.append(caption);
        for (const key of Object.keys(totals))
          row.insertCell().textContent = format(key, r[key]);
      }
    }
    render();
  }
})();
