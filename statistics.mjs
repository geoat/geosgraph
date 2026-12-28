import { base64url, createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import { adminPage } from "./admin.mjs";
import {
  audioUsage,
  generationLimit,
  syncLegacyUsage,
  usageRequest,
} from "./audio-usage.mjs";
import { NarrationStore, narrationObjectName } from "./narration.mjs";

const productionOrigin = "https://geosgraph.org";
const keys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);
const owner =
  "e00885c23c8a320b8c703b29920b56521a7ba7f517880d2b89dc53c593f08454";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};
const cookieName = "__Host-geosgraph-reads";
const lifetime = 180 * 86400;
const sessionCookie = "__Host-geosgraph-admin";
const sessionLifetime = 7 * 86400;
const sessionValue = /^[A-Za-z0-9_-]{43}$/;
function cookie(request, name) {
  return request.headers
    .get("Cookie")
    ?.split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}
function sessionHeader(token, age) {
  return `${sessionCookie}=${token}; Max-Age=${age}; Path=/; Secure; HttpOnly; SameSite=Strict`;
}
async function sessionDigest(token) {
  return base64url.encode(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
    ),
  );
}
function sessions(env, preview) {
  return env.READS.getByName(
    preview ? "preview-admin-sessions" : "admin-sessions",
  );
}
async function sessionRequest(env, preview, origin, action, token) {
  return sessions(env, preview).fetch("https://internal/admin-session", {
    method: "POST",
    body: JSON.stringify({ action, origin, token }),
  });
}
function bearer(request) {
  return request.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
}
async function adminAuthorized(request, env, preview, origin) {
  if (await authorized(bearer(request), env.GOOGLE_CLIENT_ID)) return true;
  const token = cookie(request, sessionCookie);
  return (
    !!token &&
    sessionValue.test(token) &&
    (await sessionRequest(env, preview, origin, "check", token)).ok
  );
}
const empty = (status) => new Response(null, { status, headers });

export async function authorized(token, clientId, keySet = keys) {
  if (!clientId || !token) return false;
  try {
    const { payload } = await jwtVerify(token, keySet, {
      algorithms: ["RS256"],
      issuer: ["accounts.google.com", "https://accounts.google.com"],
      audience: clientId,
      requiredClaims: ["exp", "sub", "iat"],
      maxTokenAge: "1h",
    });
    if (payload.email_verified !== true || typeof payload.email !== "string")
      return false;
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(payload.email.toLowerCase()),
    );
    return (
      Array.from(new Uint8Array(digest), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("") === owner
    );
  } catch {
    return false;
  }
}

// Cache only completed asset reads. Worker isolates cannot share in-flight
// request I/O, and each deployment gets its own asset binding.
const catalogs = new WeakMap();
async function getCatalog(assets, origin) {
  const cached = catalogs.get(assets);
  if (cached) return cached;
  const response = await assets.fetch(
    new Request(new URL("/narration-catalog.json", origin)),
  );
  if (!response.ok) return null;
  const entries = await response.json();
  const catalog = new Map(entries.map((entry) => [entry.path, entry]));
  catalogs.set(assets, catalog);
  return catalog;
}

export async function statsRoute(request, env) {
  const url = new URL(request.url);
  const preview = env.IS_PREVIEW === "1";
  if (preview) {
    if (
      url.protocol !== "https:" ||
      url.port ||
      !/^[a-z0-9-]+-geosgraph\.[a-z0-9-]+\.workers\.dev$/.test(url.hostname)
    )
      return empty(404);
  } else if (url.origin !== productionOrigin) return empty(404);
  const origin = url.origin;
  const id = env.GOOGLE_CLIENT_ID;
  const stableDevelop =
    preview &&
    url.hostname === "develop-geosgraph.arungeothomas-144.workers.dev";
  if (url.pathname.startsWith("/admin")) {
    // Migrate old develop usage once the new preview is deployed. The import
    // is idempotent and only makes already recorded usage visible to main.
    let sync;
    if (stableDevelop && env.CHIRP_SHARED === "1") {
      try {
        await syncLegacyUsage(env);
        sync = "complete";
      } catch {
        sync = "unavailable";
      }
    }
    return new Response(adminPage(id, preview), {
      headers: {
        ...headers,
        ...(sync ? { "X-Chirp-Ledger-Sync": sync } : {}),
        "Content-Type": "text/html; charset=utf-8",
        "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
      },
    });
  }
  if (url.pathname === "/api/admin-session") {
    if (request.method !== "POST") return empty(405);
    if (request.headers.get("Origin") !== origin) return empty(403);
    const action = url.searchParams.get("action");
    if (action === "login") {
      if (!(await authorized(bearer(request), id))) return empty(401);
      const old = cookie(request, sessionCookie);
      if (old && sessionValue.test(old))
        await sessionRequest(env, preview, origin, "revoke", old);
      const token = base64url.encode(
        crypto.getRandomValues(new Uint8Array(32)),
      );
      const created = await sessionRequest(
        env,
        preview,
        origin,
        "create",
        token,
      );
      if (!created.ok) return empty(503);
      return new Response(null, {
        status: 204,
        headers: {
          ...headers,
          "Set-Cookie": sessionHeader(token, sessionLifetime),
        },
      });
    }
    if (action === "logout") {
      const token = cookie(request, sessionCookie);
      if (token && sessionValue.test(token)) {
        const revoked = await sessionRequest(
          env,
          preview,
          origin,
          "revoke",
          token,
        );
        if (!revoked.ok) return empty(503);
      }
      return new Response(null, {
        status: 204,
        headers: {
          ...headers,
          "Set-Cookie": sessionHeader("", 0),
        },
      });
    }
    return empty(404);
  }
  if (url.pathname === "/api/audio") {
    const path = url.searchParams.get("path");
    if (!/^\/\d{4}\/[a-z0-9-]+\/(ml|en)$/.test(path || "")) return empty(404);
    const action = url.searchParams.get("action");
    const bodyLimit = ["import-clip", "local-clip"].includes(action)
      ? 1010000
      : 100000;
    if (request.method === "GET") {
      if (!["manifest", "clip"].includes(action)) return empty(404);
    } else {
      if (request.method !== "POST") return empty(405);
      if (request.headers.get("Origin") !== origin) return empty(403);
      if (!(await adminAuthorized(request, env, preview, origin)))
        return empty(401);
      if (Number(request.headers.get("Content-Length")) > bodyLimit)
        return empty(413);
    }
    if (
      !generationLimit(env) &&
      ["generate", "start", "test-connection"].includes(action)
    )
      return Response.json(
        {
          error:
            "Google narration generation is disabled by the monthly limit.",
        },
        { status: 403, headers },
      );
    if (action === "usage") {
      try {
        const response = await usageRequest(env);
        if (!response.ok && stableDevelop && env.CHIRP_SHARED === "1") {
          await syncLegacyUsage(env);
          return await usageRequest(env);
        }
        return response;
      } catch {
        return Response.json(
          {
            error:
              "Shared Chirp usage is unavailable. Try refreshing in a moment.",
          },
          { status: 503, headers },
        );
      }
    }
    let body = request.method === "POST" ? await request.text() : undefined;
    if (body && new TextEncoder().encode(body).length > bodyLimit)
      return empty(413);
    // Only article editions present in this deployed build can allocate storage.
    const catalog = await getCatalog(env.ASSETS, origin);
    if (!catalog) return empty(503);
    const edition = catalog.get(path);
    if (!edition) return empty(404);
    if (
      request.method === "POST" &&
      [
        "save-pronunciations",
        "quote",
        "start",
        "generate",
        "local-start",
        "local-clip",
        "publish",
        "test-connection",
        "import-start",
        "import-clip",
      ].includes(action)
    ) {
      const input = await new Response(body || "{}").json().catch(() => null);
      if (!input || typeof input !== "object") return empty(400);
      // The article, not the admin's browser, supplies the text to synthesize.
      body = JSON.stringify({
        voice: input.voice,
        version: input.version,
        index: input.index,
        expectedHash: input.expectedHash,
        ...(["generate", "local-clip"].includes(action)
          ? { replace: input.replace === true }
          : {}),
        ...(action === "save-pronunciations" ? { rules: input.rules } : {}),
        ...(action === "import-start"
          ? {
              manifest: input.manifest,
              expectedDraft: input.expectedDraft,
            }
          : {}),
        ...(action === "local-clip"
          ? { mp3: input.mp3, segmentHash: input.segmentHash }
          : {}),
        ...(action === "import-clip"
          ? {
              mp3: input.mp3,
              sha256: input.sha256,
            }
          : {}),
        edition,
      });
    }
    const target = new URL("https://internal/narration");
    target.search = url.search;
    return env.READS.getByName(narrationObjectName(path, preview)).fetch(
      target.href,
      {
        method: request.method,
        ...(request.method === "POST"
          ? {
              body,
              headers: { "Content-Type": "application/json" },
            }
          : {}),
      },
    );
  }
  if (request.method !== "POST") return empty(405);
  if (request.headers.get("Origin") !== origin) return empty(403);
  const tokenCookie = request.headers
    .get("Cookie")
    ?.split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  const preferenceHeaders = new Headers();
  if (
    tokenCookie &&
    tokenCookie.length <= 512 &&
    /^[A-Za-z0-9_.-]+$/.test(tokenCookie)
  )
    preferenceHeaders.set("X-Preference", tokenCookie);
  const counts = () =>
    env.READS.getByName(preview ? "preview-articles" : "articles");
  if (url.pathname === "/api/stats") {
    if (!(await adminAuthorized(request, env, preview, origin)))
      return empty(401);
    const mode = request.headers.get("X-Reading-Mode");
    if (mode && !["exclude", "count"].includes(mode)) return empty(400);
    if (mode) preferenceHeaders.set("X-Reading-Mode", mode);
    return counts().fetch("https://internal/report", {
      headers: preferenceHeaders,
    });
  }
  if (
    request.headers.get("Content-Type") !== "application/json" ||
    !(
      Number(request.headers.get("Content-Length")) > 0 &&
      Number(request.headers.get("Content-Length")) <= 512
    )
  )
    return empty(400);
  const data = await request.json().catch(() => null);
  const reading = ["view", "read", "finish"].includes(data?.event);
  const listening = ["listen-start", "listen-time", "listen-finish"].includes(
    data?.event,
  );
  if (
    (!reading && !listening) ||
    !/^\/\d{4}\/[a-z0-9-]+\/(ml|en)$/.test(data?.path || "") ||
    (data.event === "listen-time" &&
      (!Number.isInteger(data.seconds) ||
        data.seconds < 1 ||
        data.seconds > 300)) ||
    (data.event !== "listen-time" && data.seconds !== undefined)
  )
    return empty(400);
  const catalog = await getCatalog(env.ASSETS, origin);
  if (!catalog) return empty(503);
  if (!catalog.has(data.path)) return empty(400);
  // Only accept geography from Cloudflare, never from the browser.
  const cf = request.cf;
  const country =
    /^[A-Z]{2}$/.test(cf?.country) && cf.country !== "XX" ? cf.country : "";
  const region =
    country && typeof cf.region === "string"
      ? cf.region.trim().slice(0, 100)
      : "";
  return counts().fetch("https://internal/count", {
    method: "POST",
    headers: preferenceHeaders,
    body: JSON.stringify({
      path: data.path,
      event: data.event,
      ...(data.event === "listen-time" ? { seconds: data.seconds } : {}),
      country,
      region,
    }),
  });
}

// Only accessible through the Worker's private binding.
export class ReadCounts {
  constructor(state, env) {
    this.env = env;
    this.storage = state.storage;
    this.sql = state.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS totals(day TEXT, path TEXT, views INTEGER, reads INTEGER, finishes INTEGER, PRIMARY KEY(day,path))",
    );
    this.sql.exec(`CREATE TABLE IF NOT EXISTS regional_totals(
      day TEXT, path TEXT, country TEXT, region TEXT,
      views INTEGER, reads INTEGER, finishes INTEGER,
      PRIMARY KEY(day,path,country,region))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS listening_totals(
      day TEXT, path TEXT, country TEXT, region TEXT,
      listens INTEGER, listening_seconds INTEGER, listen_finishes INTEGER,
      PRIMARY KEY(day,path,country,region))`);
  }
  signingKey() {
    if (!this.key) {
      this.sql.exec(
        "CREATE TABLE IF NOT EXISTS preferences_key(id INTEGER PRIMARY KEY, secret TEXT NOT NULL)",
      );
      const [row] = this.sql
        .exec("SELECT secret FROM preferences_key WHERE id=1")
        .toArray();
      const key = row
        ? base64url.decode(row.secret)
        : crypto.getRandomValues(new Uint8Array(32));
      if (!row)
        this.sql.exec(
          "INSERT INTO preferences_key VALUES(1,?)",
          base64url.encode(key),
        );
      this.key = key;
    }
    return this.key;
  }
  async preference(token) {
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, this.signingKey(), {
        algorithms: ["HS256"],
        audience: "reading-preference",
        requiredClaims: ["exp"],
      });
      return ["exclude", "count"].includes(payload.mode) ? payload.mode : null;
    } catch {
      return null;
    }
  }
  narrationStore() {
    this.narrations ??= new NarrationStore(
      this.sql,
      this.env,
      undefined,
      this.storage,
    );
    return this.narrations;
  }
  async adminSession(request) {
    const { action, origin, token } = await request.json();
    if (typeof origin !== "string" || !sessionValue.test(token || ""))
      return empty(400);
    const digest = await sessionDigest(token);
    const now = Math.floor(Date.now() / 1000);
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS admin_sessions(digest TEXT PRIMARY KEY, origin TEXT NOT NULL, expires INTEGER NOT NULL)",
    );
    if (action === "create") {
      this.sql.exec("DELETE FROM admin_sessions WHERE expires <= ?", now);
      this.sql.exec(
        "INSERT INTO admin_sessions VALUES(?,?,?)",
        digest,
        origin,
        now + sessionLifetime,
      );
      return empty(204);
    }
    if (action === "revoke") {
      this.sql.exec(
        "DELETE FROM admin_sessions WHERE digest=? AND origin=?",
        digest,
        origin,
      );
      return empty(204);
    }
    if (action === "check") {
      const [row] = this.sql
        .exec(
          "SELECT expires FROM admin_sessions WHERE digest=? AND origin=? AND expires>?",
          digest,
          origin,
          now,
        )
        .toArray();
      return empty(row ? 204 : 401);
    }
    return empty(400);
  }
  async fetch(request) {
    if (new URL(request.url).pathname === "/admin-session")
      return this.adminSession(request);
    if (new URL(request.url).pathname === "/audio-usage")
      return audioUsage(
        this.sql,
        request,
        new Date(),
        generationLimit(this.env),
      );
    if (new URL(request.url).pathname === "/narration") {
      return this.narrationStore().fetch(request);
    }
    const current = await this.preference(request.headers.get("X-Preference"));
    if (request.method === "POST") {
      if (current === "exclude") return empty(204);
      const { path, event, country, region, seconds } = await request.json();
      if (["listen-start", "listen-time", "listen-finish"].includes(event)) {
        this.sql.exec(
          `INSERT INTO listening_totals VALUES(date('now'),?,?,?,?,?,?)
          ON CONFLICT(day,path,country,region) DO UPDATE SET
          listens=listens+excluded.listens,
          listening_seconds=listening_seconds+excluded.listening_seconds,
          listen_finishes=listen_finishes+excluded.listen_finishes`,
          path,
          country,
          region,
          Number(event === "listen-start"),
          event === "listen-time" ? seconds : 0,
          Number(event === "listen-finish"),
        );
        return empty(204);
      }
      this.sql.exec(
        `INSERT INTO regional_totals VALUES(date('now'),?,?,?,?,?,?)
        ON CONFLICT(day,path,country,region) DO UPDATE SET views=views+excluded.views,
        reads=reads+excluded.reads, finishes=finishes+excluded.finishes`,
        path,
        country,
        region,
        Number(event === "view"),
        Number(event === "read"),
        Number(event === "finish"),
      );
      return empty(204);
    }
    // The Worker only calls this branch after verifying the owner's Google ID.
    const change = request.headers.get("X-Reading-Mode");
    const mode = change || current || "exclude";
    const token = await new SignJWT({ mode })
      .setProtectedHeader({ alg: "HS256" })
      .setAudience("reading-preference")
      .setExpirationTime(Math.floor(Date.now() / 1000) + lifetime)
      .sign(this.signingKey());
    const options = {
      headers: {
        ...headers,
        "X-Reading-Mode": mode,
        "Set-Cookie": `${cookieName}=${token}; Max-Age=${lifetime}; Path=/; Secure; HttpOnly; SameSite=Strict`,
      },
    };
    if (change) return new Response(null, { ...options, status: 204 });
    return Response.json(
      this.sql
        .exec(
          `SELECT day,path,country,region,SUM(views) AS views,SUM(reads) AS reads,
           SUM(finishes) AS finishes,SUM(listens) AS listens,
           SUM(listening_seconds) AS listening_seconds,SUM(listen_finishes) AS listen_finishes
           FROM (
             SELECT day,path,'' AS country,'' AS region,views,reads,finishes,
             0 AS listens,0 AS listening_seconds,0 AS listen_finishes
             FROM totals WHERE day >= date('now','-29 days')
             UNION ALL
             SELECT day,path,country,region,views,reads,finishes,0,0,0
             FROM regional_totals WHERE day >= date('now','-29 days')
             UNION ALL
             SELECT day,path,country,region,0,0,0,listens,listening_seconds,listen_finishes
             FROM listening_totals WHERE day >= date('now','-29 days')
           )
           GROUP BY day,path,country,region
           ORDER BY day DESC,path,country,region`,
        )
        .toArray(),
      options,
    );
  }
}
