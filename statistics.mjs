import { createRemoteJWKSet, jwtVerify } from "jose";
import { adminPage } from "./admin.mjs";

const origin = "https://geosgraph.org";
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

export async function statsRoute(request, env) {
  const url = new URL(request.url);
  if (url.origin !== origin) return empty(404);
  const id = env.GOOGLE_CLIENT_ID;
  if (url.pathname.startsWith("/admin")) {
    return new Response(adminPage(id), {
      headers: {
        ...headers,
        "Content-Type": "text/html; charset=utf-8",
        "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
      },
    });
  }
  if (request.method !== "POST") return empty(405);
  if (request.headers.get("Origin") !== origin) return empty(403);
  const counts = () => env.READS.getByName("articles");
  if (url.pathname === "/api/stats") {
    const token = request.headers
      .get("Authorization")
      ?.match(/^Bearer (\S+)$/)?.[1];
    if (!(await authorized(token, id))) return empty(401);
    const report = await counts().fetch("https://internal/report");
    return new Response(report.body, {
      status: report.status,
      headers: { ...headers, "Content-Type": "application/json" },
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
  if (
    !["view", "read", "finish"].includes(data?.event) ||
    data.path !== "/2026/christmas-netherlands/ml"
  )
    return empty(400);
  return counts().fetch("https://internal/count", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

// Only accessible through the Worker's private binding.
export class ReadCounts {
  constructor(state) {
    this.sql = state.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS totals(day TEXT, path TEXT, views INTEGER, reads INTEGER, finishes INTEGER, PRIMARY KEY(day,path))",
    );
  }
  async fetch(request) {
    if (request.method === "POST") {
      const { path, event } = await request.json();
      this.sql.exec(
        `INSERT INTO totals VALUES(date('now'),?,?,?,?)
        ON CONFLICT(day,path) DO UPDATE SET views=views+excluded.views,
        reads=reads+excluded.reads, finishes=finishes+excluded.finishes`,
        path,
        Number(event === "view"),
        Number(event === "read"),
        Number(event === "finish"),
      );
      return empty(204);
    }
    return Response.json(
      this.sql
        .exec(
          "SELECT * FROM totals WHERE day >= date('now','-29 days') ORDER BY day DESC,path",
        )
        .toArray(),
    );
  }
}
