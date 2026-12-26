import { importPKCS8, SignJWT } from "jose";

export const articlePath = "/2026/christmas-netherlands/ml";
const voices = [
  "ml-IN-Chirp3-HD-Achernar",
  "ml-IN-Chirp3-HD-Charon",
  "ml-IN-Chirp3-HD-Kore",
];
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
        voice: { languageCode: "ml-IN", name: voice },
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
        draft: draft
          ? { ...draft, generated: this.count(draft.version) }
          : null,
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
    if (action === "start") {
      if (!this.env?.GOOGLE_TTS_SERVICE_ACCOUNT)
        return json(
          {
            error: "Configure the Google TTS credential on this preview first.",
          },
          503,
        );
      if (
        !voices.includes(data.voice) ||
        !Array.isArray(data.segments) ||
        !data.segments.length ||
        data.segments.length > 80 ||
        data.segments.some(
          (s) =>
            typeof s?.source !== "string" ||
            typeof s.text !== "string" ||
            !s.source.trim() ||
            !s.text.trim() ||
            new TextEncoder().encode(s.text).length > 4500 ||
            s.source.length > 4500,
        ) ||
        data.segments.reduce((n, s) => n + s.text.length, 0) > 30000
      )
        return json({ error: "Invalid narration segments" }, 400);
      if (draft && draft.version !== published?.version)
        this.sql.exec(
          "DELETE FROM narration_clips WHERE version=?",
          draft.version,
        );
      const next = {
        version: crypto.randomUUID(),
        voice: data.voice,
        segments: data.segments,
      };
      this.save("draft", next);
      return json({ version: next.version });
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
          draft.segments[index].text,
          draft.voice,
        );
        this.sql.exec(
          "INSERT INTO narration_clips VALUES(?,?,?)",
          draft.version,
          index,
          mp3,
        );
        return json({ generated: this.count(draft.version) });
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
      this.save("published", {
        version: draft.version,
        voice: draft.voice,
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
