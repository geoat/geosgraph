import { importPKCS8, SignJWT } from "jose";
import {
  generationLimit,
  meteredSynthesis,
  usageRequest,
} from "./audio-usage.mjs";
import { pronunciationPlan } from "./pronunciation.mjs";

export const articlePath = "/2026/christmas-netherlands/ml";
export const localVoice = "en-Kokoro-v1-q8-af_heart";
const voiceNames = ["Achernar", "Charon", "Kore"];
const languageCodes = { ml: "ml-IN", en: "en-US" };
export function narrationObjectName(path, preview) {
  // Retain the original first-edition object so existing audio isn't lost.
  const key = path === articlePath ? "narration-ml" : `narration:${path}`;
  return preview ? `preview-${key}` : key;
}
async function hash(text) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
// MP3 frames carry their own sample rate, bitrate and sample count. Return
// null for an unrecognized file rather than inventing a duration.
export function mp3Duration(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  let i = 0;
  if (
    bytes[0] === 73 &&
    bytes[1] === 68 &&
    bytes[2] === 51 &&
    bytes.length >= 10
  ) {
    i =
      10 +
      ((bytes[6] & 127) << 21) +
      ((bytes[7] & 127) << 14) +
      ((bytes[8] & 127) << 7) +
      (bytes[9] & 127);
    if (bytes[5] & 16) i += 10;
  }
  let duration = 0;
  const rates1 = [
    0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
  ];
  const rates2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  while (i + 4 <= bytes.length) {
    const a = bytes[i],
      b = bytes[i + 1],
      c = bytes[i + 2];
    const version = (b >> 3) & 3;
    if (a !== 255 || (b & 224) !== 224 || version === 1 || ((b >> 1) & 3) !== 1)
      break;
    const bitrate = (version === 3 ? rates1 : rates2)[c >> 4];
    const sampleRate =
      [44100, 48000, 32000][(c >> 2) & 3] /
      (version === 3 ? 1 : version === 2 ? 2 : 4);
    if (!bitrate || !sampleRate) break;
    const frameLength =
      Math.floor(((version === 3 ? 144000 : 72000) * bitrate) / sampleRate) +
      ((c >> 1) & 1);
    if (i + frameLength > bytes.length) break;
    duration += (version === 3 ? 1152 : 576) / sampleRate;
    i += frameLength;
  }
  return duration > 0 ? Math.round(duration * 1000) / 1000 : null;
}
const json = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
class SynthesisError extends Error {}
function failure(message) {
  return new SynthesisError(message);
}
function credential(env) {
  if (!env?.GOOGLE_TTS_SERVICE_ACCOUNT)
    throw failure(
      "Google credential missing. Add GOOGLE_TTS_SERVICE_ACCOUNT to this preview as a Secret.",
    );
  let key;
  try {
    key = JSON.parse(env.GOOGLE_TTS_SERVICE_ACCOUNT);
  } catch {
    throw failure(
      "Google credential is not valid JSON. Store the complete downloaded service-account JSON file as the secret value.",
    );
  }
  if (
    key?.type !== "service_account" ||
    !key.project_id ||
    typeof key.client_email !== "string" ||
    typeof key.private_key !== "string"
  )
    throw failure(
      "Google credential is not a service-account key. Download a JSON key from IAM → Service Accounts → Keys. OAuth client credentials will not work.",
    );
  return key;
}
let access;
async function authenticate(env, send = fetch) {
  const key = credential(env);
  const endpoint = "https://oauth2.googleapis.com/token";
  if (
    !access ||
    access.email !== key.client_email ||
    access.keyId !== key.private_key_id ||
    access.expires < Date.now()
  ) {
    let assertion;
    try {
      assertion = await new SignJWT({
        scope: "https://www.googleapis.com/auth/cloud-platform",
      })
        .setProtectedHeader({ alg: "RS256" })
        .setIssuer(key.client_email)
        .setAudience(endpoint)
        .setIssuedAt()
        .setExpirationTime("10m")
        .sign(await importPKCS8(key.private_key, "RS256"));
    } catch {
      throw failure(
        "Google private key cannot be read. Use the original service-account JSON, including its private_key field.",
      );
    }
    let token;
    try {
      token = await send(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }),
      });
    } catch {
      throw failure(
        "Could not reach Google's OAuth token service. Try again shortly.",
      );
    }
    if (!token.ok)
      throw failure(
        `Google OAuth authentication failed (HTTP ${token.status}). Check that the service account and its key are active.`,
      );
    const value = await token.json().catch(() => null);
    if (!value?.access_token || !Number.isFinite(value.expires_in))
      throw failure("Google returned an invalid OAuth token response.");
    access = {
      email: key.client_email,
      keyId: key.private_key_id,
      token: value.access_token,
      expires: Date.now() + Math.max(0, value.expires_in - 60) * 1000,
    };
  }
  return {
    Authorization: `Bearer ${access.token}`,
    "x-goog-user-project": key.project_id,
  };
}
async function googleError(response) {
  const value = await response.json().catch(() => null);
  const reasons = Array.isArray(value?.error?.details)
    ? value.error.details.map((d) => d?.reason)
    : [];
  const status = response.status;
  const prefix = `Google Text-to-Speech (HTTP ${status})`;
  if (reasons.includes("SERVICE_DISABLED"))
    return failure(
      `${prefix}: enable the Cloud Text-to-Speech API in the service-account project.`,
    );
  if (reasons.includes("BILLING_DISABLED"))
    return failure(
      `${prefix}: enable billing for the service-account project.`,
    );
  if (status === 403)
    return failure(
      `${prefix}: permission denied. Check API enablement, billing and the Service Usage Consumer role in the service-account project.`,
    );
  if (status === 401)
    return failure(
      `${prefix}: authentication rejected. Check the service-account key.`,
    );
  if (status === 429)
    return failure(
      `${prefix}: Google rate or resource quota exceeded. Check Cloud Console quotas and retry later.`,
    );
  if (status === 400)
    return failure(
      `${prefix}: invalid synthesis or voice settings. Use Test Google connection to check the selected voice.`,
    );
  return failure(
    `${prefix}: request failed. Retry later if the service is temporarily unavailable.`,
  );
}
export async function testGoogleConnection(env, voice, send = fetch) {
  const headers = await authenticate(env, send);
  const language = voice.slice(0, 5);
  let response;
  try {
    response = await send(
      `https://texttospeech.googleapis.com/v1/voices?languageCode=${language}`,
      { headers },
    );
  } catch {
    throw failure("Could not reach the Google Text-to-Speech voices API.");
  }
  if (!response.ok) throw await googleError(response);
  const value = await response.json().catch(() => null);
  if (!Array.isArray(value?.voices))
    throw failure("Google returned an invalid voice list.");
  if (!value.voices.some((v) => v.name === voice))
    throw failure(
      "Google authenticated successfully, but the selected Chirp voice is not listed for this language.",
    );
  try {
    const ledger = await usageRequest(env);
    if (!ledger.ok) throw Error();
  } catch {
    throw failure(
      "Google connection passed, but the Cloudflare audio usage database is unavailable. No audio was generated.",
    );
  }
  return { connected: true };
}
async function synthesize(env, text, voice) {
  const headers = await authenticate(env);
  let response;
  try {
    response = await meteredSynthesis(env, text, () =>
      fetch("https://texttospeech.googleapis.com/v1/text:synthesize", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode: voice.slice(0, 5), name: voice },
          audioConfig: { audioEncoding: "MP3" },
        }),
      }),
    );
  } catch (error) {
    // Only our own fixed diagnostic code is exposed. Never forward provider
    // response bodies, stack traces, service-account IDs or credential data.
    if (error?.message === "Generation limit reached")
      throw failure(
        "Monthly generation limit reached. No synthesis request was sent.",
      );
    if (error?.message === "Could not record usage")
      throw failure(
        "Cloudflare usage recording failed before synthesis. No request was sent to Google.",
      );
    if (error?.message === "Could not confirm usage")
      throw failure(
        "Cloudflare could not confirm Google usage. Check the pending characters before retrying.",
      );
    throw failure(
      "Synthesis request or usage tracking failed. Check Test Google connection and pending usage before retrying.",
    );
  }
  if (!response.ok) throw await googleError(response);
  const value = await response.json().catch(() => null);
  if (typeof value?.audioContent !== "string" || !value.audioContent)
    throw failure(
      "Google responded successfully but returned no audio. Usage may still have been charged.",
    );
  if (value.audioContent.length > 1000000)
    throw failure(
      "Google's audio clip exceeds the storage limit. The article block needs to be shorter.",
    );
  return value.audioContent;
}

function matchesEdition(draft, edition) {
  return (
    edition?.path === draft.path &&
    edition?.lang === draft.language &&
    edition?.segments?.length === draft.segments.length &&
    draft.segments.every(
      (segment, i) =>
        segment.source === edition.segments[i].text &&
        segment.type === edition.segments[i].type,
    )
  );
}

// A separate Durable Object instance holds narration, away from the counts.
export class NarrationStore {
  constructor(sql, env, generate = synthesize, storage) {
    this.storage = storage;
    this.sql = sql;
    this.env = env;
    this.generate = generate;
    this.pending = false;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS narration_state(id TEXT PRIMARY KEY, data TEXT NOT NULL)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS narration_clips(version TEXT, idx INTEGER, mp3 TEXT NOT NULL, PRIMARY KEY(version,idx))",
    );
  }
  atomic(fn) {
    return this.storage ? this.storage.transactionSync(fn) : fn();
  }
  state(id) {
    const row = this.sql
      .exec("SELECT data FROM narration_state WHERE id=?", id)
      .toArray()[0];
    return row ? JSON.parse(row.data) : null;
  }
  save(id, state) {
    this.sql.exec(
      "INSERT OR REPLACE INTO narration_state VALUES(?,?)",
      id,
      JSON.stringify(state),
    );
  }
  count(version) {
    return this.sql
      .exec(
        "SELECT COUNT(*) AS n FROM narration_clips WHERE version=?",
        version,
      )
      .toArray()[0].n;
  }
  audioResponse(version, index, isDraft) {
    const mp3 = this.clip(version, index);
    if (!mp3) return json({ error: "Clip not ready" }, 404);
    return new Response(
      Uint8Array.from(atob(mp3), (c) => c.charCodeAt(0)),
      {
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": isDraft ? "private, no-store" : "public, no-cache",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  }
  clip(version, index) {
    return this.sql
      .exec(
        "SELECT mp3 FROM narration_clips WHERE version=? AND idx=?",
        version,
        index,
      )
      .toArray()[0]?.mp3;
  }
  hasClip(version, index) {
    return (
      this.sql
        .exec(
          "SELECT idx FROM narration_clips WHERE version=? AND idx=?",
          version,
          index,
        )
        .toArray().length > 0
    );
  }
  draftStatus(draft) {
    return draft
      ? {
          ...draft,
          generated: this.count(draft.version),
          readyIndices: this.sql
            .exec(
              "SELECT idx FROM narration_clips WHERE version=?",
              draft.version,
            )
            .toArray()
            .map((row) => row.idx),
        }
      : null;
  }
  async plan(data, published, draft = null) {
    const { edition, voice } = data;
    const code = languageCodes[edition?.lang];
    if (
      !code ||
      (!(edition.lang === "en" && voice === localVoice) &&
        !voiceNames.some((name) => voice === `${code}-Chirp3-HD-${name}`)) ||
      !Array.isArray(edition.segments) ||
      edition.segments.length < 1 ||
      edition.segments.length > 200 ||
      edition.segments.some(
        (s) =>
          typeof s?.text !== "string" ||
          !s.text.trim() ||
          new TextEncoder().encode(s.text).length > 4500,
      ) ||
      edition.segments.reduce((n, s) => n + s.text.length, 0) > 80000
    )
      return null;
    const { rules, changed } = pronunciationPlan(edition, data.rules ?? []);
    const spoken = new Map(changed.map(({ index, text }) => [index, text]));
    const segments = await Promise.all(
      edition.segments.map(async (s, i) => ({
        id: `${s.type}-${i + 1}`,
        type: s.type,
        source: s.text,
        ...(spoken.has(i) ? { text: spoken.get(i) } : {}),
        hash: await hash(
          spoken.has(i) ? JSON.stringify([s.text, spoken.get(i)]) : s.text,
        ),
      })),
    );
    const contentHash = await hash(
      JSON.stringify(segments.map((s) => [s.type, s.hash])),
    );
    const reusable = segments.map((segment) => {
      for (const source of [draft, published]) {
        if (source?.voice !== voice) continue;
        const hashes =
          source === draft ? draft.segments.map((s) => s.hash) : source.hashes;
        const index = hashes?.findIndex(
          (h, i) => h === segment.hash && this.hasClip(source.version, i),
        );
        if (index >= 0)
          return {
            version: source.version,
            index,
            duration: source.durations?.[index] ?? null,
          };
      }
      return null;
    });
    const newCharacters = segments.reduce(
      (n, segment, i) =>
        n +
        (!reusable[i] ? Array.from(segment.text ?? segment.source).length : 0),
      0,
    );
    return {
      path: edition.path,
      language: edition.lang,
      articleDate: edition.date,
      voice,
      segments,
      contentHash,
      reusable,
      newCharacters,
      rules,
      reused: reusable.filter(Boolean).length,
    };
  }
  importBaseline(draft, published) {
    return JSON.stringify([
      draft?.version ?? null,
      draft?.durations ?? [],
      published?.version ?? null,
      this.state("pronunciations") ?? [],
    ]);
  }
  async fetch(request) {
    const url = new URL(request.url);
    const action = url.searchParams.get("action");
    const data =
      request.method === "GET" ? null : await request.json().catch(() => null);
    // Read state after the last await so a concurrent publish cannot invalidate it.
    const published = this.state("published");
    if (request.method === "GET") {
      if (action === "manifest")
        return published ? json(published) : json({ available: false }, 404);
      if (action === "clip" && published) {
        const version = url.searchParams.get("version");
        const index = Number(url.searchParams.get("index"));
        if (!Number.isInteger(index) || index < 0)
          return json({ error: "Invalid clip" }, 404);
        if (version === published.version)
          return this.audioResponse(version, index, false);
      }
      return json({ error: "Not found" }, 404);
    }
    if (!data) return json({ error: "Invalid request" }, 400);
    if (action === "test-connection") {
      const code = languageCodes[data.edition?.lang];
      if (
        !code ||
        !voiceNames.some((name) => data.voice === `${code}-Chirp3-HD-${name}`)
      )
        return json({ error: "Invalid voice selection." }, 400);
      try {
        return json(await testGoogleConnection(this.env, data.voice));
      } catch (error) {
        return json(
          {
            error:
              error instanceof SynthesisError
                ? error.message
                : "Connection test failed unexpectedly.",
          },
          502,
        );
      }
    }
    const draft = this.state("draft");
    if (action === "status")
      return json({
        rules: this.state("pronunciations") ?? [],
        configured:
          generationLimit(this.env) > 0 &&
          !!this.env?.GOOGLE_TTS_SERVICE_ACCOUNT,
        published: !!published,
        publishedInfo: published
          ? {
              version: published.version,
              voice: published.voice,
              generatedAt: published.generatedAt ?? null,
              durationSeconds: published.durationSeconds ?? null,
              contentHash: published.contentHash ?? null,
            }
          : null,
        draft: this.draftStatus(draft),
      });
    // Draft audio is served only via authenticated POSTs forwarded by statsRoute.
    if (action === "preview-manifest") {
      if (!draft) return json({ error: "No draft to preview." }, 409);
      const readyIndices = this.draftStatus(draft).readyIndices.sort(
        (a, b) => a - b,
      );
      if (!readyIndices.length)
        return json(
          { error: "Generate at least one clip before previewing." },
          409,
        );
      return json({
        version: draft.version,
        durations: draft.durations,
        segments: draft.segments.map((s) => s.source),
        readyIndices,
      });
    }
    if (action === "preview-clip") {
      if (!draft || draft.version !== data.version)
        return json({ error: "Draft no longer available" }, 409);
      if (
        !Number.isInteger(data.index) ||
        data.index < 0 ||
        data.index >= draft.segments.length
      )
        return json({ error: "Invalid clip" }, 404);
      return this.audioResponse(draft.version, data.index, true);
    }
    if (["export-manifest", "export-clip"].includes(action)) {
      const source =
        data.source === "draft"
          ? draft
          : data.source === "published"
            ? published
            : null;
      if (!source || this.count(source.version) !== source.segments.length)
        return json({ error: "Select a complete narration to export." }, 409);
      if (action === "export-manifest")
        return json({
          format: "geosgraph-narration-v1",
          rules:
            source === draft
              ? (draft.rules ?? [])
              : (this.state("published-rules") ?? []),
          version: source.version,
          path: source.path,
          language: source.language,
          voice: source.voice,
          contentHash: source.contentHash,
          generatedAt:
            source.generatedAt ?? source.startedAt ?? source.publishedAt,
          total: source.segments.length,
        });
      if (
        data.version !== source.version ||
        !Number.isInteger(data.index) ||
        data.index < 0 ||
        data.index >= source.segments.length
      )
        return json({ error: "Narration changed. Export again." }, 409);
      const mp3 = this.clip(source.version, data.index);
      return mp3
        ? json({
            mp3,
            sha256: await hash(
              JSON.stringify([source.version, data.index, mp3]),
            ),
          })
        : json({ error: "Clip unavailable." }, 409);
    }
    if (this.pending)
      return json(
        { error: "Generation is already running. Try again shortly." },
        409,
      );
    if (action === "remove-published") {
      if (!published || published.version !== data.version)
        return json(
          { error: "Published narration changed. Refresh and try again." },
          409,
        );
      this.atomic(() => {
        this.sql.exec(
          "DELETE FROM narration_clips WHERE version=?",
          published.version,
        );
        this.sql.exec(
          "DELETE FROM narration_state WHERE id IN ('published','published-rules')",
        );
      });
      return json({ published: false });
    }
    if (action === "save-pronunciations") {
      let result;
      try {
        result = pronunciationPlan(data.edition, data.rules);
      } catch (error) {
        return json({ error: error.message }, 400);
      }
      this.save("pronunciations", result.rules);
      return json(result);
    }
    if (action === "import-start") {
      this.pending = true;
      try {
        const manifest = data.manifest;
        if (
          manifest?.format !== "geosgraph-narration-v1" ||
          typeof manifest.version !== "string" ||
          !/^[a-f0-9-]{36}$/.test(manifest.version) ||
          typeof manifest.generatedAt !== "string" ||
          manifest.generatedAt.length > 40 ||
          !Number.isFinite(Date.parse(manifest.generatedAt)) ||
          manifest.path !== data.edition?.path ||
          manifest.language !== data.edition?.lang
        )
          return json(
            { error: "Invalid audio package or wrong article/language." },
            400,
          );
        const plan = await this.plan(
          {
            edition: data.edition,
            voice: manifest.voice,
            rules: manifest.rules,
          },
          null,
        ).catch(() => null);
        if (
          !plan ||
          plan.contentHash !== manifest.contentHash ||
          plan.segments.length !== manifest.total
        )
          return json(
            {
              error:
                "Audio does not match the deployed article. Deploy the matching article first.",
            },
            409,
          );
        const staged = this.state("incoming");
        if (
          draft?.importedFrom === manifest.version &&
          draft.contentHash === plan.contentHash &&
          draft.voice === plan.voice &&
          this.count(draft.version) === draft.segments.length
        )
          return json(this.draftStatus(draft));
        if ((draft?.version ?? null) !== data.expectedDraft)
          return json(
            { error: "The current draft changed. Reload before replacing it." },
            409,
          );
        const { reusable, newCharacters, reused, ...meta } = plan;
        const next = {
          ...meta,
          version: crypto.randomUUID(),
          importedFrom: manifest.version,
          generatedAt: manifest.generatedAt,
          startedAt: new Date().toISOString(),
          durations: plan.segments.map(() => null),
          reused: 0,
        };
        const baseline = this.importBaseline(draft, published);
        if (
          staged?.importedFrom === manifest.version &&
          staged.contentHash === plan.contentHash &&
          staged.voice === plan.voice &&
          staged.baseline === baseline
        )
          return json(this.draftStatus(staged));
        this.atomic(() => {
          this.save("incoming", { ...next, baseline });
          if (staged)
            this.sql.exec(
              "DELETE FROM narration_clips WHERE version=?",
              staged.version,
            );
        });
        return json(this.draftStatus(next));
      } finally {
        this.pending = false;
      }
    }
    if (action === "import-clip") {
      const incoming = this.state("incoming");
      if (
        !incoming?.importedFrom ||
        incoming.version !== data.version ||
        !matchesEdition(incoming, data.edition)
      )
        return json(
          { error: "Imported draft changed. Select the same package again." },
          409,
        );
      if (
        !Number.isInteger(data.index) ||
        data.index < 0 ||
        data.index >= incoming.segments.length ||
        typeof data.mp3 !== "string" ||
        data.mp3.length > 1000000 ||
        !/^[a-f0-9]{64}$/.test(data.sha256 ?? "")
      )
        return json({ error: "Invalid audio clip." }, 400);
      this.pending = true;
      try {
        let duration;
        try {
          if (
            (await hash(
              JSON.stringify([incoming.importedFrom, data.index, data.mp3]),
            )) !== data.sha256
          )
            throw Error();
          duration = mp3Duration(data.mp3);
          if (!duration) throw Error();
        } catch {
          return json({ error: "Invalid or damaged MP3 clip." }, 400);
        }
        const previous = this.clip(incoming.version, data.index);
        if (previous && previous !== data.mp3)
          return json(
            { error: "Clip differs from the previously imported package." },
            409,
          );
        if (incoming.baseline !== this.importBaseline(draft, published))
          return json(
            {
              error: "Draft or rules changed during import. Reload and retry.",
            },
            409,
          );
        this.atomic(() => {
          if (!previous)
            this.sql.exec(
              "INSERT INTO narration_clips VALUES(?,?,?)",
              incoming.version,
              data.index,
              data.mp3,
            );
          incoming.durations[data.index] = duration;
          if (this.count(incoming.version) === incoming.segments.length) {
            const { baseline, ...complete } = incoming;
            this.save("draft", complete);
            this.save("pronunciations", complete.rules);
            this.sql.exec("DELETE FROM narration_state WHERE id='incoming'");
            if (draft && draft.version !== published?.version)
              this.sql.exec(
                "DELETE FROM narration_clips WHERE version=?",
                draft.version,
              );
          } else this.save("incoming", incoming);
        });
        return json(this.draftStatus(incoming));
      } finally {
        this.pending = false;
      }
    }
    if (["quote", "start", "local-start"].includes(action)) {
      // Hold the lock across hashing, so another start or publish can't change
      // the published snapshot while the replacement is being planned.
      this.pending = true;
      try {
        const plan = await this.plan(
          { ...data, rules: this.state("pronunciations") ?? [] },
          published,
          draft,
        ).catch(() => null);
        if (!plan)
          return json({ error: "Invalid voice or article segments" }, 400);
        if (data.expectedHash && data.expectedHash !== plan.contentHash)
          return json(
            {
              error:
                "Article changed. Reload the Audio tab for an updated estimate.",
            },
            409,
          );
        const local = plan.voice === localVoice;
        if (action !== "quote" && local !== (action === "local-start"))
          return json({ error: "Generation engine mismatch" }, 400);
        const matchingDraft =
          draft?.contentHash === plan.contentHash && draft.voice === plan.voice;
        const ready = matchingDraft
          ? new Set(this.draftStatus(draft).readyIndices)
          : null;
        const quote = {
          contentHash: plan.contentHash,
          reused: ready?.size ?? plan.reused,
          total: plan.segments.length,
          newCharacters:
            local || (matchingDraft && draft.importedFrom)
              ? 0
              : ready
                ? plan.segments.reduce(
                    (sum, segment, index) =>
                      sum +
                      (ready.has(index)
                        ? 0
                        : Array.from(segment.text ?? segment.source).length),
                    0,
                  )
                : plan.newCharacters,
          unchanged:
            published?.contentHash === plan.contentHash &&
            published?.voice === plan.voice,
        };
        if (action === "quote")
          return json(
            plan.rules.length
              ? {
                  ...quote,
                  pronunciation: pronunciationPlan(data.edition, plan.rules),
                }
              : quote,
          );
        if (!generationLimit(this.env) && quote.newCharacters > 0)
          return json(
            {
              error:
                "Generation is disabled here. Import a recording from develop.",
            },
            403,
          );
        if (!this.env?.GOOGLE_TTS_SERVICE_ACCOUNT && quote.newCharacters > 0)
          return json(
            {
              error:
                "Configure the Google TTS credential on this preview first.",
            },
            503,
          );
        if (quote.newCharacters > 0 && this.env?.READS) {
          const balance = await usageRequest(this.env);
          if (!balance.ok)
            return json(
              { error: "Unable to confirm generation allowance." },
              503,
            );
          if (quote.newCharacters > (await balance.json()).available)
            return json(
              { error: "This draft exceeds the monthly generation limit." },
              429,
            );
        }
        if (matchingDraft && draft.importedFrom)
          return json(
            {
              error:
                "Resume importing the audio package instead of generating clips.",
            },
            409,
          );
        if (quote.unchanged) return json({ unchanged: true });
        if (matchingDraft)
          return json({ ...this.draftStatus(draft), reused: plan.reused });
        const { reusable, newCharacters, reused, ...meta } = plan;
        const next = {
          ...meta,
          version: crypto.randomUUID(),
          startedAt: new Date().toISOString(),
          durations: reusable.map((clip) => clip?.duration ?? null),
          reused,
        };
        reusable.forEach((clip, index) => {
          if (clip)
            this.sql.exec(
              "INSERT INTO narration_clips SELECT ?,?,mp3 FROM narration_clips WHERE version=? AND idx=?",
              next.version,
              index,
              clip.version,
              clip.index,
            );
        });
        this.save("draft", next);
        if (draft && draft.version !== published?.version)
          this.sql.exec(
            "DELETE FROM narration_clips WHERE version=?",
            draft.version,
          );
        return json(this.draftStatus(next));
      } finally {
        this.pending = false;
      }
    }
    if (!draft || draft.version !== data.version)
      return json({ error: "Draft no longer available" }, 409);
    if (
      ["generate", "local-clip", "publish"].includes(action) &&
      matchesEdition(draft, data.edition)
    ) {
      const rules = this.state("pronunciations") ?? [];
      let current;
      try {
        current = pronunciationPlan(data.edition, rules).changed;
      } catch {
        return json({ error: "Review pronunciation rules first." }, 409);
      }
      const spoken = new Map(current.map(({ index, text }) => [index, text]));
      if (
        draft.segments.some(
          (s, i) => (s.text ?? s.source) !== (spoken.get(i) ?? s.source),
        )
      )
        return json(
          { error: "Pronunciations changed. Refresh and replace the draft." },
          409,
        );
    }
    if (action === "local-clip") {
      const index = data.index;
      if (
        draft.voice !== localVoice ||
        draft.importedFrom ||
        !matchesEdition(draft, data.edition)
      )
        return json({ error: "Local draft changed. Reload and retry." }, 409);
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= draft.segments.length ||
        data.segmentHash !== draft.segments[index].hash ||
        typeof data.mp3 !== "string" ||
        data.mp3.length > 1000000
      )
        return json({ error: "Invalid local clip." }, 400);
      const replacing = data.replace === true;
      const exists = this.hasClip(draft.version, index);
      if (replacing && (!exists || draft.version === published?.version))
        return json(
          { error: "Select a saved private draft clip to regenerate." },
          409,
        );
      if (exists && !replacing)
        return json({ generated: this.count(draft.version) });
      let duration;
      try {
        duration = mp3Duration(data.mp3);
      } catch {}
      if (!duration) return json({ error: "Invalid MP3 clip." }, 400);
      this.atomic(() => {
        this.sql.exec(
          "INSERT OR REPLACE INTO narration_clips VALUES(?,?,?)",
          draft.version,
          index,
          data.mp3,
        );
        draft.durations[index] = duration;
        if (this.count(draft.version) === draft.segments.length)
          draft.generatedAt = new Date().toISOString();
        this.save("draft", draft);
      });
      return json({ generated: this.count(draft.version) });
    }
    if (action === "generate") {
      if (draft.voice === localVoice)
        return json({ error: "Use local synthesis for this voice." }, 400);
      if (!generationLimit(this.env))
        return json({ error: "Generation is disabled here." }, 403);
      if (draft.importedFrom)
        return json(
          {
            error:
              "Resume importing the audio package instead of generating clips.",
          },
          409,
        );
      const index = data.index;
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= draft.segments.length
      )
        return json({ error: "Invalid segment" }, 400);
      if (!matchesEdition(draft, data.edition))
        return json({ error: "Article changed. Start a fresh draft." }, 409);
      const replacing = data.replace === true;
      const exists = this.hasClip(draft.version, index);
      if (replacing && (!exists || draft.version === published?.version))
        return json(
          { error: "Select a saved private draft clip to regenerate." },
          409,
        );
      if (exists && !replacing)
        return json({ generated: this.count(draft.version) });
      this.pending = true;
      try {
        const mp3 = await this.generate(
          this.env,
          draft.segments[index].text ?? draft.segments[index].source,
          draft.voice,
        );
        const duration = mp3Duration(mp3);
        if (!duration)
          throw failure(
            "Google returned an audio clip that could not be decoded as MP3. Check pending and consumed usage before retrying.",
          );
        const generated = this.atomic(() => {
          this.sql.exec(
            "INSERT OR REPLACE INTO narration_clips VALUES(?,?,?)",
            draft.version,
            index,
            mp3,
          );
          draft.durations ??= Array(draft.segments.length).fill(null);
          draft.durations[index] = duration;
          const ready = this.count(draft.version);
          if (ready === draft.segments.length)
            draft.generatedAt = new Date().toISOString();
          this.save("draft", draft);
          return ready;
        });
        return json({ generated });
      } catch (error) {
        return json(
          {
            error:
              error instanceof SynthesisError
                ? error.message
                : "Audio storage or processing failed. The Google request may have consumed characters. Check the usage panel before retrying.",
          },
          502,
        );
      } finally {
        this.pending = false;
      }
    }
    if (action === "publish") {
      if (this.count(draft.version) !== draft.segments.length)
        return json({ error: "Generate every segment before publishing" }, 409);
      if (!matchesEdition(draft, data.edition))
        return json(
          { error: "Article changed. Start a fresh draft before publishing." },
          409,
        );
      const durations = draft.durations ?? draft.segments.map(() => null);
      this.atomic(() => {
        this.sql.exec(
          "DELETE FROM narration_clips WHERE version<>? AND version<>?",
          draft.version,
          this.state("incoming")?.version ?? draft.version,
        );
        this.sql.exec("DELETE FROM narration_state WHERE id='retired'");
        this.save("published-rules", draft.rules ?? []);
        this.save("published", {
          version: draft.version,
          path: draft.path,
          language: draft.language,
          articleDate: draft.articleDate,
          voice: draft.voice,
          generatedAt:
            draft.generatedAt ?? draft.startedAt ?? new Date().toISOString(),
          publishedAt: new Date().toISOString(),
          ...(draft.importedFrom ? { importedFrom: draft.importedFrom } : {}),
          durations,
          durationSeconds: durations.every((d) => d !== null)
            ? Math.round(durations.reduce((sum, d) => sum + d, 0))
            : null,
          contentHash: draft.contentHash,
          hashes: draft.segments.every((s) => s.hash)
            ? draft.segments.map((s) => s.hash)
            : null,
          segments: draft.segments.map((s) => s.source),
        });
        this.sql.exec("DELETE FROM narration_state WHERE id='draft'");
      });
      return json({ published: true });
    }
    return json({ error: "Unknown action" }, 400);
  }
}
