import { importPKCS8, SignJWT } from "jose";

export const articlePath = "/2026/christmas-netherlands/ml";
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
let access;
async function synthesize(env, text, voice) {
  const key = JSON.parse(env.GOOGLE_TTS_SERVICE_ACCOUNT);
  const endpoint = "https://oauth2.googleapis.com/token";
  if (
    !access ||
    access.email !== key.client_email ||
    access.expires < Date.now()
  ) {
    const assertion = await new SignJWT({
      scope: "https://www.googleapis.com/auth/cloud-platform",
    })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(key.client_email)
      .setAudience(endpoint)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(await importPKCS8(key.private_key, "RS256"));
    const token = await fetch(endpoint, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
    if (!token.ok) throw Error("Google authentication failed");
    const result = await token.json();
    access = {
      email: key.client_email,
      token: result.access_token,
      expires: Date.now() + Math.max(0, result.expires_in - 60) * 1000,
    };
  }
  const response = await fetch(
    "https://texttospeech.googleapis.com/v1/text:synthesize",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${access.token}`,
        "Content-Type": "application/json",
        "x-goog-user-project": key.project_id,
      },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode: voice.slice(0, 5), name: voice },
        audioConfig: { audioEncoding: "MP3" },
      }),
    },
  );
  if (!response.ok) throw Error(`Google TTS returned HTTP ${response.status}`);
  const result = await response.json();
  if (
    typeof result.audioContent !== "string" ||
    !result.audioContent ||
    result.audioContent.length > 1000000
  )
    throw Error("Invalid or oversized audio segment");
  return result.audioContent;
}

// A separate Durable Object instance holds narration, away from the counts.
export class NarrationStore {
  constructor(sql, env, generate = synthesize) {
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
  async plan(data, published) {
    const { edition, voice } = data;
    const code = languageCodes[edition?.lang];
    if (
      !code ||
      !voiceNames.some((name) => voice === `${code}-Chirp3-HD-${name}`) ||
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
    const segments = await Promise.all(
      edition.segments.map(async (s, i) => ({
        id: `${s.type}-${i + 1}`,
        type: s.type,
        source: s.text,
        hash: await hash(s.text),
      })),
    );
    const contentHash = await hash(
      JSON.stringify(segments.map((s) => [s.type, s.hash])),
    );
    const reusable = segments.map((segment) => {
      if (published?.voice !== voice || !published.hashes) return -1;
      const idx = published.hashes.indexOf(segment.hash);
      return idx >= 0 && this.hasClip(published.version, idx) ? idx : -1;
    });
    const newCharacters = segments.reduce(
      (n, segment, i) =>
        n + (reusable[i] < 0 ? Array.from(segment.source).length : 0),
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
      reused: reusable.filter((i) => i >= 0).length,
    };
  }
  async fetch(request) {
    const url = new URL(request.url);
    const action = url.searchParams.get("action");
    const published = this.state("published");
    if (request.method === "GET") {
      if (action === "manifest")
        return published ? json(published) : json({ available: false }, 404);
      if (
        action === "clip" &&
        published &&
        url.searchParams.get("version") === published.version
      ) {
        const index = Number(url.searchParams.get("index"));
        if (
          !Number.isInteger(index) ||
          index < 0 ||
          index >= published.segments.length
        )
          return json({ error: "Invalid clip" }, 404);
        const row = this.sql
          .exec(
            "SELECT mp3 FROM narration_clips WHERE version=? AND idx=?",
            published.version,
            index,
          )
          .toArray()[0];
        if (row)
          return new Response(
            Uint8Array.from(atob(row.mp3), (c) => c.charCodeAt(0)),
            {
              headers: {
                "Content-Type": "audio/mpeg",
                "Cache-Control": "public,max-age=86400",
                "X-Content-Type-Options": "nosniff",
              },
            },
          );
      }
      return json({ error: "Not found" }, 404);
    }
    const data = await request.json().catch(() => null);
    if (!data) return json({ error: "Invalid request" }, 400);
    const draft = this.state("draft");
    if (action === "status")
      return json({
        configured: !!this.env?.GOOGLE_TTS_SERVICE_ACCOUNT,
        published: !!published,
        publishedInfo: published
          ? {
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
      if (!draft || this.count(draft.version) !== draft.segments.length)
        return json({ error: "Complete the draft before previewing it." }, 409);
      return json({
        version: draft.version,
        segments: draft.segments.map((s) => s.source),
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
      const row = this.sql
        .exec(
          "SELECT mp3 FROM narration_clips WHERE version=? AND idx=?",
          draft.version,
          data.index,
        )
        .toArray()[0];
      if (!row) return json({ error: "Clip not ready" }, 404);
      return new Response(
        Uint8Array.from(atob(row.mp3), (c) => c.charCodeAt(0)),
        {
          headers: {
            "Content-Type": "audio/mpeg",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }
    if (this.pending)
      return json(
        { error: "Generation is already running. Try again shortly." },
        409,
      );
    if (action === "quote" || action === "start") {
      // Hold the lock across hashing, so another start or publish can't change
      // the published snapshot while the replacement is being planned.
      this.pending = true;
      try {
        const plan = await this.plan(data, published);
        if (!plan)
          return json({ error: "Invalid voice or article segments" }, 400);
        const quote = {
          reused: plan.reused,
          total: plan.segments.length,
          newCharacters: plan.newCharacters,
          unchanged:
            published?.contentHash === plan.contentHash &&
            published?.voice === plan.voice,
        };
        if (action === "quote") return json(quote);
        if (!this.env?.GOOGLE_TTS_SERVICE_ACCOUNT && quote.newCharacters > 0)
          return json(
            {
              error:
                "Configure the Google TTS credential on this preview first.",
            },
            503,
          );
        if (quote.unchanged) return json({ unchanged: true });
        if (
          draft?.contentHash === plan.contentHash &&
          draft.voice === plan.voice
        )
          return json({ ...this.draftStatus(draft), reused: plan.reused });
        if (draft && draft.version !== published?.version)
          this.sql.exec(
            "DELETE FROM narration_clips WHERE version=?",
            draft.version,
          );
        const { reusable, newCharacters, reused, ...meta } = plan;
        const next = {
          ...meta,
          version: crypto.randomUUID(),
          startedAt: new Date().toISOString(),
          durations: reusable.map((idx) =>
            idx >= 0 ? (published.durations?.[idx] ?? null) : null,
          ),
          reused,
        };
        reusable.forEach((previousIndex, index) => {
          if (previousIndex >= 0)
            this.sql.exec(
              "INSERT INTO narration_clips SELECT ?,?,mp3 FROM narration_clips WHERE version=? AND idx=?",
              next.version,
              index,
              published.version,
              previousIndex,
            );
        });
        this.save("draft", next);
        return json(this.draftStatus(next));
      } finally {
        this.pending = false;
      }
    }
    if (!draft || draft.version !== data.version)
      return json({ error: "Draft no longer available" }, 409);
    if (action === "generate") {
      const index = data.index;
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= draft.segments.length
      )
        return json({ error: "Invalid segment" }, 400);
      if (
        this.sql
          .exec(
            "SELECT idx FROM narration_clips WHERE version=? AND idx=?",
            draft.version,
            index,
          )
          .toArray().length
      )
        return json({ generated: this.count(draft.version) });
      this.pending = true;
      try {
        const mp3 = await this.generate(
          this.env,
          draft.segments[index].text ?? draft.segments[index].source,
          draft.voice,
        );
        this.sql.exec(
          "INSERT INTO narration_clips VALUES(?,?,?)",
          draft.version,
          index,
          mp3,
        );
        draft.durations ??= Array(draft.segments.length).fill(null);
        draft.durations[index] = mp3Duration(mp3);
        const generated = this.count(draft.version);
        if (generated === draft.segments.length)
          draft.generatedAt = new Date().toISOString();
        this.save("draft", draft);
        return json({ generated });
      } catch (error) {
        return json(
          {
            error: error.message?.startsWith("Google")
              ? error.message
              : "Audio generation failed. Check the preview credential and API configuration.",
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
      if (data.edition) {
        this.pending = true;
        try {
          const plan = await this.plan(
            { edition: data.edition, voice: draft.voice },
            published,
          );
          if (!plan || plan.contentHash !== draft.contentHash)
            return json(
              {
                error:
                  "Article has changed. Generate a new replacement before publishing.",
              },
              409,
            );
        } finally {
          this.pending = false;
        }
      }
      const durations = draft.durations ?? draft.segments.map(() => null);
      this.save("published", {
        version: draft.version,
        path: draft.path,
        language: draft.language,
        articleDate: draft.articleDate,
        voice: draft.voice,
        generatedAt:
          draft.generatedAt ?? draft.startedAt ?? new Date().toISOString(),
        publishedAt: new Date().toISOString(),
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
      this.sql.exec(
        "DELETE FROM narration_clips WHERE version<>?",
        draft.version,
      );
      this.sql.exec("DELETE FROM narration_state WHERE id='draft'");
      return json({ published: true });
    }
    return json({ error: "Unknown action" }, 400);
  }
}
