export function adminPage(id, preview = false) {
  const ready = /^[\w-]+\.apps\.googleusercontent\.com$/.test(id);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Admin | geosgraph</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#fbfaf6;color:#24271f;font:16px/1.55 system-ui}
main{max-width:1080px;margin:auto;padding:32px 5%}header{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #dedcd5;padding-bottom:18px}
header a{color:inherit;text-decoration:none;font:bold 29px Georgia;letter-spacing:-1px}
h1{font:normal clamp(30px,5vw,46px) Georgia;margin:44px 0 12px}
p{color:#606357}button{background:none;border:1px solid #ccc;border-radius:20px;padding:8px 16px;cursor:pointer}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:26px 0}
.cards div{padding:14px 8px;border:1px solid #ddd9ce;border-radius:10px;text-align:center;font-size:14px}
strong{display:block;color:#a54726;font:32px Georgia}
table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
th,td{text-align:right;border-bottom:1px solid #dedcd5;padding:12px 3px}
th:first-child,td:first-child{text-align:left;overflow-wrap:anywhere;width:45%}
small{display:block;color:#606357}footer{margin-top:24px;font-size:14px;color:#606357}

[hidden]{display:none!important}
.tabs{display:flex;gap:8px;margin:22px 0;border-bottom:1px solid #dedcd5}
.tabs button{font:600 16px system-ui;border:0;border-bottom:3px solid transparent;border-radius:0;padding:12px 18px}
.tabs button[aria-selected=true]{border-bottom-color:#a54726;color:#a54726}
.audio-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;margin-top:16px}
.audio-grid article{min-width:0}
#audio-panel audio{width:100%;margin-top:16px}
#audio-panel input[type=file]{max-width:100%;font:inherit;margin-top:8px}
.audio-actions{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
#audio-panel label{display:block}
#audio-panel button:disabled{opacity:.55;cursor:default}
#audio-panel :is(#generate,#resume-gen,#publish-audio,#open-preview):enabled{background:#954121;color:white;border-color:#954121}
#clip-regeneration{border-top:1px solid #dedcd5;margin-top:16px;padding-top:8px}
#regenerate-clip-text{max-height:160px;overflow:auto;white-space:pre-wrap}
#remove-published{color:#a12727;border-color:currentColor}
#audio-panel small{margin-top:8px;overflow-wrap:anywhere}
#audio-panel select{min-width:0;max-width:100%}
#audio-advanced article{border:0;border-top:1px solid #dedcd5;border-radius:0;background:transparent}
#pronunciations{overflow-wrap:anywhere}
#pronunciations fieldset{border:0;padding:0;margin:0;min-width:0}
.pronunciation-row{display:grid;grid-template-columns:1fr 1fr auto;align-items:end;gap:12px;margin:12px 0}
.pronunciation-row input{min-width:0;width:100%;display:block;padding:10px;border:1px solid #dcd7ca;border-radius:8px;font:16px system-ui}
.pronunciation-row label{min-width:0}
@media(max-width:540px){.pronunciation-row{grid-template-columns:1fr;gap:6px;border-bottom:1px solid #dedcd5;padding-bottom:12px}.pronunciation-row button{justify-self:end}}
#usage{margin-bottom:24px}
#usage .summary{display:flex;align-items:center;justify-content:space-between;gap:12px}
#usage h2{margin:0}
#usage dl{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:18px 0 10px}
#usage dt{font-size:14px;color:#55594c}
#usage dd{margin:0;font:600 clamp(19px,3vw,30px) system-ui;font-variant-numeric:tabular-nums}
#remaining{color:#286357}
#usage progress{width:100%;height:14px;accent-color:#286357}
#audio-panel a{color:#874122;text-decoration:underline;text-underline-offset:3px}
#audio-advanced{margin-top:20px;border:1px solid #dedcd5;border-radius:14px;background:white}
#audio-advanced>summary{padding:16px;line-height:1.5}
#audio-advanced>summary span{font-size:14px;color:#606357;font-weight:400;margin-left:8px}
#audio-transfer{padding:0 16px 16px;overflow-wrap:anywhere}
#audio-transfer p{margin-top:0}
#usage-warning{color:#954121;font-weight:600}
@media(max-width:540px){#usage dl{display:block}#usage dl div{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:6px 0}}
#stats-status{margin:0 0 16px}
#sync-preview{margin:20px 0}
#preview-frame{display:block;width:100%;height:min(78vh,900px);min-height:450px;border:1px solid #dedcd5;border-radius:10px;background:#fbfaf6}
.preview-controls{display:flex;align-items:end;gap:12px;flex-wrap:wrap;margin:12px 0}
.preview-controls label{flex:1;min-width:160px}
@media(max-width:720px){.audio-grid{grid-template-columns:1fr}}

h2{font:24px Georgia;margin:0 0 12px}
form,.charts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr)) auto;gap:12px;align-items:end}
label{color:#55594c;font-size:13px;font-weight:600}
select{display:block;width:100%;margin-top:5px;border:1px solid #dcd7ca;border-radius:8px;background:white;padding:10px 6px;color:#24271f;font:16px system-ui}
button{color:inherit;min-height:42px}
.charts{grid-template-columns:1.4fr 1fr;align-items:stretch;margin-bottom:24px}
article{min-width:0;background:white;border:1px solid #dedcd5;border-radius:14px;padding:20px}
.cards button{background:white;border-radius:12px;padding:16px 2px;font-size:15px;border-color:#dedcd5}
.stats-table{overflow-x:auto}.stats-table table{min-width:660px}.cards button[aria-pressed=true]{background:#f9eee6;border-color:#a54726}
#trend{display:flex;align-items:stretch;height:175px;border-bottom:1px solid #dedcd5;background:repeating-linear-gradient(to top,#edece7 0 1px,transparent 1px 25%)}
#trend button{display:flex;align-items:end;justify-content:center;flex:1;min-width:0;border:0;padding:0;border-radius:0}
#trend span{background:#b55634;width:80%;max-width:44px;border-radius:4px 4px 0 0}
#trend button:is(:hover,:focus){background:#f9eee6}
#trend button:is(:hover,:focus) span{background:#753417}
.axis,.rank{display:flex;justify-content:space-between;font-size:13px;gap:6px;margin-top:8px}
.rank span{overflow-wrap:anywhere}
meter{width:100%;height:13px;display:block;accent-color:#286357}
meter::-webkit-meter-optimum-value{background:#286357}
#places{max-height:236px;overflow:auto;padding-right:5px}
#point{font-size:14px;margin:6px 0 14px;color:#874122}
summary{cursor:pointer;font-weight:600;padding:10px 0}
@media(max-width:720px){form{grid-template-columns:repeat(2,minmax(0,1fr))}.charts{grid-template-columns:1fr}article{padding:14px}form button{grid-column:span 2}th,td{font-size:12px}strong{font-size:25px}}
</style></head>
<body><main><header><a href="/">geosgraph</a><button type="button" hidden>Sign out</button></header>
<h1>Admin</h1>
${preview ? "<p><b>Preview</b> · Only visits to this preview are counted here.</p>" : ""}
<p role="status">${ready ? "Sign in with the administrator Google account." : "Google sign-in is awaiting configuration."}</p>
${
  ready
    ? `<div id="login"><div id="g_id_onload" data-client_id="${id}" data-callback="showReport" data-auto_prompt="false"></div>
<div class="g_id_signin" data-type="standard"></div></div>
<div id="admin-content" hidden>
<nav class="tabs" role="tablist" aria-label="Admin sections">
<button type="button" role="tab" id="stats-tab" aria-controls="stats-panel" aria-selected="true">Statistics</button>
<button type="button" role="tab" id="audio-tab" aria-controls="audio-panel" aria-selected="false" tabindex="-1">Audio</button>
</nav>
<section id="stats-panel" role="tabpanel" aria-labelledby="stats-tab">
<p id="stats-status"></p>
<div style="margin-bottom:20px"><label style="display:inline-flex;align-items:center;gap:8px;min-height:44px;font-size:15px"><input type="checkbox" id="exclude" style="width:20px;height:20px;accent-color:#a54726">Exclude my visits in this browser</label>
<small id="preference" aria-live="polite"></small></div>
<form>
<label>Period<select id="period"><option value="1">Today</option><option value="7">Last 7 days</option><option value="30" selected>Last 30 days</option></select></label>
<label>Country<select id="country"></select></label>
<label>Region<select id="region"></select></label>
<label>Article<select id="story"></select></label>
<button type="reset">Reset</button>
</form>
<div class="cards" role="group" aria-label="Choose a metric for both charts">
<button type="button" data-key="views"><strong></strong>Views</button>
<button type="button" data-key="reads"><strong></strong>Reads</button>
<button type="button" data-key="finishes"><strong></strong>Read finishes</button>
<button type="button" data-key="listens"><strong></strong>Audio starts</button>
<button type="button" data-key="listening_seconds"><strong></strong>Listen time</button>
<button type="button" data-key="listen_finishes"><strong></strong>Audio finishes</button>
</div>
<p id="empty" hidden>No activity for these filters.</p>
<div class="charts">
<article><h2 id="metric"></h2><p id="point" aria-live="polite"></p><div id="trend"></div><div class="axis"><span></span><span></span></div></article>
<article><h2 id="group"></h2><div id="places"></div></article>
</div>
<details><summary>Daily breakdown</summary>
<div class="stats-table"><table><thead><tr><th>Day / article</th><th>Views</th><th>Reads</th><th>Read finishes</th><th>Audio starts</th><th>Listen time</th><th>Audio finishes</th></tr></thead><tbody></tbody></table></div>
</details>
<footer>Dates use UTC. Locations are approximate. Unknown includes visits before location tracking began and visits without location data. A read means 30 visible seconds. A finish also requires reaching 90% of the article. Audio starts and finishes count once per page; a finish means playback naturally reached the end (including after resuming). Listen time estimates active playback time, excluding pauses and buffering. Reloads count separately.</footer>
</section>
<section id="audio-panel" role="tabpanel" aria-labelledby="audio-tab" hidden>
<article id="usage" aria-label="Monthly audio generation usage">
<div class="summary"><h2>Chirp 3 HD usage</h2><button type="button" id="refresh-usage">Refresh</button></div>
<small id="usage-period">Loading monthly usage…</small>
<dl>
<div><dt>Combined consumption</dt><dd id="consumed">—</dd></div>
<div><dt>Estimated remaining</dt><dd id="remaining">—</dd></div>
<div><dt>Free characters</dt><dd id="allowance">—</dd></div>
</dl>
<progress id="usage-meter" aria-label="Monthly allowance used or pending" hidden></progress>
<small role="status" id="usage-warning"></small>
<small id="usage-limit"></small>
<small id="usage-forecast"></small>
<small>Shared by main and develop, all articles and languages. This tracks geosgraph synthesis requests. Google usage outside geosgraph or before tracking began may reduce the actual balance. <a href="https://console.cloud.google.com/billing" target="_blank" rel="noopener noreferrer">Check Google Cloud Billing</a></small>
</article>
<h2>Article narration</h2>
<label>Article and language<select id="audio-story" disabled><option>Loading articles…</option></select></label>
<p id="narration-status" role="status">Open this tab to load available articles.</p>
<div class="audio-grid">
<article>
<h2>Narration</h2>
<p id="generation-hint">Only changed text needs new audio. Changing the voice regenerates every clip.</p>
<label>Narration voice<select id="cloud-voice" disabled></select></label>
<small id="published-info"></small>
<div class="audio-actions"><button type="button" id="remove-published" hidden disabled>Remove published audio</button></div>
<small id="segment-breakdown"></small>
<small id="cost-estimate"></small>
<small id="model-status" role="status" hidden></small>
<div class="audio-actions"><button type="button" id="generate" disabled>Generate draft</button><button type="button" id="resume-gen" hidden>Resume draft</button><button type="button" id="pause-local" hidden>Pause</button><button type="button" id="publish-audio" disabled>Publish audio</button></div>
<progress id="generation-progress" value="0" max="1" style="width:100%" hidden></progress>
<small id="cloud-notice" aria-live="polite">Checking generation configuration…</small>
<details id="clip-regeneration" hidden>
<summary>Regenerate a single clip</summary>
<label>Saved draft clip<select id="regenerate-clip-select"></select></label>
<div class="audio-actions"><button type="button" id="refresh-clips" disabled>Refresh clips</button></div>
<small id="clip-list-count"></small>
<small id="clip-refresh-notice" role="status"></small>
<small id="regenerate-clip-text" lang="en"></small>
<small id="regenerate-clip-cost"></small>
<div class="audio-actions"><button type="button" id="listen-clip" disabled>Listen to saved clip</button><button type="button" id="regenerate-clip" disabled>Regenerate selected clip</button></div>
<audio id="saved-clip-player" controls preload="none" aria-label="Saved draft clip" hidden></audio>
<small id="saved-clip-notice" role="status"></small>
<small id="regenerate-clip-notice" aria-live="polite"></small>
</details>
</article>
</div>
<article id="sync-preview">
<h2>Synchronized article preview</h2>
<p>Preview saved draft clips at any time. Playback is private and excluded from reading statistics.</p>
<div class="preview-controls">
<label>Playback source<select id="preview-source"><option value="local">Device voice (free)</option><option value="draft" disabled>Generated draft</option><option value="published" disabled>Published narration</option></select></label>
<button id="open-preview" type="button" disabled>Open preview</button>
<button id="close-preview" type="button" hidden>Close preview</button>
</div>
<small id="preview-notice" aria-live="polite"></small>
<iframe id="preview-frame" title="Synchronized article preview" hidden></iframe>
</article>
<details id="audio-advanced">
<summary>Advanced <span>Transfer, pronunciation and diagnostics</span></summary>

<div id="audio-transfer">
<h2>Transfer narration</h2>
<p>${preview ? 'Download the package here, then import it in the <a href="https://geosgraph.org/admin" target="_blank" rel="noopener noreferrer">production admin</a> once the same article is deployed.' : "Import a preview package as a private draft. Review it before publishing."}</p>
<label>Export source<select id="export-source"><option value="published" disabled>Published narration</option><option value="draft" disabled>Completed draft</option></select></label>
<div class="audio-actions"><button type="button" id="export-audio" disabled>Download audio package</button></div>
<hr style="border:0;border-top:1px solid #dedcd5;margin:20px 0">
<label for="import-audio-file">Import audio package</label>
<small id="package-hint">Choose the .geosgraph-audio.json file from Downloads (up to 64 MB).</small>
<input id="import-audio-file" type="file" aria-describedby="package-hint" style="max-width:100%">
<div class="audio-actions"><button type="button" id="import-audio" disabled>Import as private draft</button></div>
<progress id="transfer-progress" max="1" value="0" style="width:100%" hidden></progress>
<small id="transfer-notice" role="status">No Google synthesis is used. Reading statistics and quota records are not transferred.</small>
</div>
<article id="pronunciations">
<h2>Pronunciation overrides</h2>
<p>Enter a word or phrase exactly as it appears, then spell it the way you want the Google voice to say it. Rules apply to this article and language only. Matches are case-sensitive and use whole words.</p>
<fieldset id="rule-fields" disabled>
<div id="pronunciation-list"></div>
<div class="audio-actions"><button type="button" id="add-pronunciation">Add pronunciation</button><button type="button" id="save-pronunciations" disabled>Save and check matches</button><button type="button" id="undo-pronunciations" hidden>Undo edits</button></div>
</fieldset>
<small id="pronunciation-notice" role="status"></small>
<div id="pronunciation-preview"></div>
<small>Saving uses no synthesis characters. Generate a draft to hear the changes.</small>
</article>
<article><h2>Google connection</h2><div class="audio-actions"><button type="button" id="test-google" disabled>Test Google connection</button></div><small id="connection-result" role="status"></small></article>
</details>
</section>
</div>
<script src="/audio-admin.js?v=24"></script>
<script src="/reading-report.js?v=6"></script><script src="https://accounts.google.com/gsi/client" async></script>`
    : ""
}
</main></body></html>`;
}
