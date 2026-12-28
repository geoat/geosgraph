# Geosgraph

Run `npm ci` and `npm run dev` for local development. Run `npm run lint` and `npm run build:worker` before publishing. After Cloudflare login, use `npm run deploy` to publish the static export. Set NEXT_PUBLIC_SITE_URL to the permanent HTTPS origin at build time for absolute sharing metadata.

## Articles

The homepage shows the first story in app/stories.tsx. Each edition has a stable /{year}/{slug}/{lang} URL. Add content/christmas-netherlands/en.md to enable English, then rebuild. Use a single # heading, a subtitle, and blank lines between paragraphs. Use ## for section titles. Use a Markdown image title for a caption. Place two or three images on consecutive lines without a blank line for a gallery, with a separate title for each image. Alt text is the fallback caption. Numbers start at 1 for the cover and follow Markdown order. For verified places, use location for the cover and a locations map keyed by image path in app/stories.tsx. Omit unknown locations. To add a new article, register its metadata and create a matching content folder with ml.md.

## Future advertising

No advertising or tracking scripts are loaded. The article renderer separates section headings from text and figures. A future placement can go between sections, with reserved height for each screen size to prevent layout shifts. Check language eligibility, privacy disclosures and consent requirements before enabling ads.

## Reading theme

[Tailwind Typography](https://github.com/tailwindlabs/tailwindcss-typography) provides the Stone prose theme and its dark variant. Local styles adjust the Malayalam line height, fonts and galleries. Articles use react-markdown with remark-gfm, including tables, footnotes and task lists. Reading time uses reading-time with estimates of 135 Malayalam or 210 English words per minute.

## Reading statistics

The production Worker records daily UTC totals in a SQLite Durable Object.
A visible visit counts once per page load, a read after 30 visible seconds
and a finish after both a read and reaching 90% of the article body.
Counts are estimates. Reloads and automated requests can affect them.
Listening metrics count the first actual audio playback per page, cumulative
active listening seconds (batched approximately every 30 seconds, with a final
flush on pause or exit), and the first natural end of the last clip per page.
A finish may follow playback resumed partway through an article. Seeking,
buffering and pauses do not add listening time. Admin previews and the reading
exclusion preference apply to listening events. The article catalog validates
both English and Malayalam editions for all events. The report shows the most
recent 30 days; older reading data is preserved, and listening starts at deployment.

For /admin, create a Google Identity Services Web application with
https://geosgraph.org as an authorized JavaScript origin. Set GOOGLE_CLIENT_ID
in the vars section of wrangler.jsonc.
Only the public client ID is needed. The Worker verifies the Google signature,
issuer, audience, lifetime and verified email against the owner digest.
No Google credentials are stored in the database. Without configuration the
report stays inaccessible and collection continues. Each successful Google login
creates an opaque seven-day, origin-bound admin session. Only its SHA-256 digest
is stored in the private SQLite Durable Object. The host-only Secure, HttpOnly,
SameSite=Strict cookie is revoked on sign-out.

Run node --test statistics.test.mjs with TEST_OWNER set to the authorized
email to include the positive token test.

The Worker uses request.cf.country and request.cf.region for approximate
location. It stores daily counts by article, country and region without
saving IP addresses, coordinates or reader IDs. Older counts remain in
totals and appear under Unknown alongside events with missing location.
New events go only to regional_totals. Both tables feed the 30-day report.
Select a country for regional rankings or a metric to switch both charts.

Signing in as the owner defaults to excluding visits in this browser profile.
The dashboard switch persists across sign-outs in a signed HttpOnly cookie
for 180 days from sign-in or a change. Clearing cookies removes this preference.
The Durable Object generates and persists one signing key in preferences_key.
The cookie only controls counting. Access to reports still requires Google
authentication. The preference affects future events only.

## Cloudflare branch previews

Use develop for testing and keep main as the production branch. In the
geosgraph Worker build settings, enable Preview Builds for develop.
Use npm run build as the build command (Workers Builds sets WORKERS_CI=1),
npx wrangler preview --config wrangler.jsonc for previews, and
npx wrangler deploy for production only.

The blog uses worker.mjs and Next.js assets in out/. Each Cloudflare Preview has
a separate READS namespace. Only the preview configuration enables
analytics on HTTPS branch hosts. Register the exact trusted branch origin
(scheme and hostname only) under Authorized JavaScript origins in Google
Auth Platform before signing in to /admin. Only sign in to reviewed code.
Remove the origin before retiring or repurposing the branch.
Preview URLs can be public. Share only content suitable for review.

Run npm ci, npm run lint, node --test statistics.test.mjs and npm run
build:worker locally. Check the bundle with npx wrangler deploy --dry-run.
Use npm run preview:local for local testing. After wrangler login, run
npm run preview from develop to publish a branch preview. Open the URL
reported by Cloudflare and check / and /2026/christmas-netherlands/ml.

The admin dashboard has Statistics and Audio tabs. The Audio tab uses the
actual article reader to preview the narration, including synchronized text
highlighting. Voice samples use only installed matching voices. Local audio
audition uses a temporary browser URL; files are not uploaded.

## Synchronized narration

The static `/narration-catalog.json` is produced from the same registered
markdown editions as the website. It identifies the article path, language,
publication date and typed text blocks (title, subtitle, headings, paragraphs,
quotations and lists). Image-only paragraphs, captions, credits and controls
are excluded. The admin does not maintain a separate script. The Worker uses
the deployed catalog rather than accepting arbitrary narration text from
the browser. English becomes available automatically when its edition exists.

Each article and language has its own SQLite Durable Object, isolated from
statistics and from other preview environments. The existing first article's
object key is preserved. Each edition has one current publication, one private draft and space for one staged import. The unique generation ID is an internal cache
key, not a version history. SHA-256 segment hashes and the selected voice
determine clip reuse, including when paragraphs move. The admin estimate excludes completed draft clips and unchanged published
clips. Select the draft voice to resume or publish it. A changed article requires
a fresh draft. During playback readers can select a paragraph or heading to
jump to it, or use the keyboard-accessible progress slider. The admin can permanently remove the published recording for an edition while keeping its private draft. Publishing replaces the recording and deletes the previous clips in one transaction.
If playback fails after a replacement, listeners can refresh and start over with the new clips.
Recorded narration remembers the clip and time offset on this browser.
The offset is ignored for a different version. Readers see the headphones icon only when published audio matches the selected article, language and text. Device voices are available only in the admin preview. Metadata
includes article date, language, text hash, generation and publication dates,
voice and duration (when MP3 frame duration is available).
The current storage uses the already configured Durable Object; no additional
R2 bucket is required for this initial implementation.

Production and previews support the same narration features. Configure
GOOGLE_TTS_SERVICE_ACCOUNT as a secret in each environment where Chirp is needed.
Kokoro requires no Google TTS credential. The authorized Google sign-in origins
must include each admin hostname in use. Sessions last seven days on each origin
and can be revoked using Sign out. Drafts, published audio and statistics remain
isolated between preview and production.
Enable Cloud Text-to-Speech on the Google Cloud project and configure billing.
Use a dedicated service account with only the permissions required to synthesize
speech and consume the API. Do not commit credentials or transmit them in chat.
For production, use the Worker secret UI or `npx wrangler secret put GOOGLE_TTS_SERVICE_ACCOUNT`.
For the develop preview, use the Preview secret UI or (after wrangler login):
npx wrangler preview secret put GOOGLE_TTS_SERVICE_ACCOUNT --name develop < /secure/path/service-account.json

Generate a draft, resume any interrupted generation, then explicitly publish
it. Draft clips are not public. The current published audio stays intact until
the full new draft is published. Stored clips and manifests are isolated per
Cloudflare Preview. List-price estimation assumes $30 per million characters
before the free allowance. Check the provider's current quota and pricing.
Run node --test narration.test.mjs statistics.test.mjs listening-stats.test.mjs to test authorization,
draft persistence, listening metrics and publication with simulated audio.

## Monthly Chirp 3 HD allowance

Admin → Audio displays a combined UTC calendar-month estimate for main and develop.
A private Cloudflare service binding routes preview quota reservations and summaries
to the production Chirp ledger. The existing develop ledger is imported by request
ID when its updated admin page opens. Imports are idempotent and preserve the
earliest tracking date, confirmed usage and unresolved reservations. Google
generation fails closed until the existing ledger has synchronized. Preview
audio, sessions and reading statistics remain isolated.

Each Google synthesis attempt reserves its Unicode character count in the shared
ledger before sending. HTTP success confirms usage even when the returned recording
cannot be saved. Rejected 4xx requests except timeouts release the reservation.
Ambiguous requests remain reserved for the month. Replaying, reusing, publishing
and device speech do not consume new characters. The estimate excludes other
apps and usage before tracking began. Check Google Cloud Billing for account-wide
charges. The displayed monthly free allowance is a pricing threshold.
CHIRP_MONTHLY_LIMIT in production wrangler.jsonc sets one shared generation cap
of 900,000. Confirmed and pending requests count toward it.

### Transfer narration between preview and production

After generating all clips on develop, sign in to **Admin → Audio → Advanced → Transfer narration**.
Choose **Completed draft** or **Published narration**, then download the audio package
(`.geosgraph-audio.json`, up to 64 MiB). The package contains only narration metadata,
clip data and checksums, not Google credentials, usage or reading statistics.

Deploy the matching article and audio functionality to the destination (e.g. main),
then sign in to that environment's admin and select the same article/language.
Choose the package and click **Import as private draft**. The current draft and
pronunciation settings are replaced together only after all clips validate.
An interrupted import remains staged until completed or replaced. Existing
published audio remains live. The server verifies the content hash against the destination's article,
validates the clip checksums and recalculates durations without calling Google.
Resume an interrupted import by selecting the same package again.
Preview the imported draft in the synchronized article player, then click Publish.
Import creates only a draft in the selected environment; it never changes the
source environment. Replacing an existing draft requires confirmation.

### Pronunciation overrides

In Admin → Audio, select the article and language, open Advanced, then add a written word
or phrase and its spoken spelling. Save and check matches to inspect the
resulting Google synthesis text before generating a draft. Saving is free.
Rules use case-sensitive Unicode whole words, with the longest phrase
winning at each position. Replacements are applied once. Use ordinary
spelling, not SSML or IPA. Up to 100 rules are saved per edition.

The original article remains the synchronization source. Changed clips
use the spoken spelling for generation and character estimates. Matching
clips from the same voice can be reused from the draft or published audio.
Transfer packages include the recording's rules and replace the destination
edition's saved rules on import. Older packages have no overrides.
Device voice playback reads the original article.

### Local English narration

On the admin page, select the English article edition and Kokoro Heart (local, free). First use downloads the pinned quantized Kokoro model (about 92 MB) and the bundled WASM runtime. The browser caches model data where available. Inference and MP3 encoding run on the administrator's device in a Web Worker. A desktop browser is recommended, and the tab should remain open while generating. Pause generation at any time or resume a saved draft. The local worker keeps short paragraphs intact, and groups whole sentences. Long sentences are never split; inputs exceeding the model token limit fail explicitly instead of being truncated. It displays progress within each clip and stops if a single phase makes no progress for three minutes. Completed clips remain stored. No Google characters are consumed, and there is no automatic cloud fallback. Pronunciation substitutions are applied to the text returned from the existing draft plan. Publishing and transferring use the existing MP3 storage and manifest format. The build downloads and checks the pinned model weights by SHA-256, then serves them from the site in individually cacheable 12 MiB chunks. The browser does not need to access Hugging Face. The model weights stay outside Git; dependencies and model revision are pinned. The local runtime is generated by the prebuild scripts and is not required by readers.




Private synchronized draft preview is available once a clip has been saved. The player snapshots available clip indices when opened, skips missing clips, and highlights the corresponding article paragraphs. Reopen the audio player to include newly saved clips. Publishing and exporting still require complete drafts.

A saved private draft clip can be regenerated independently from the narration panel. The previous clip remains available until validated replacement audio is stored; published audio and the other draft clips remain unchanged. Kokoro uses no Google characters, and Chirp regeneration follows the usual usage ledger.
