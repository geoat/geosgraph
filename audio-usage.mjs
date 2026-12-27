// One counter for all editions in this environment, independent of clip retention.
const allowance = 1_000_000;
export function generationLimit(env) {
  const value = Number(env?.CHIRP_MONTHLY_LIMIT ?? 900000);
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}
export function usageRequest(env, action = "summary", input = {}) {
  const name = env.IS_PREVIEW === "1" ? "preview-chirp-usage" : "chirp-usage";
  return env.READS.getByName(name).fetch("https://internal/audio-usage", {
    method: "POST",
    body: JSON.stringify({ action, ...input }),
  });
}

export async function meteredSynthesis(env, text, send) {
  const id = crypto.randomUUID();
  let begin;
  try {
    begin = await usageRequest(env, "begin", {
      id,
      characters: Array.from(text).length,
    });
  } catch {
    throw Error("Could not record usage");
  }
  if (begin.status === 429) throw Error("Generation limit reached");
  if (!begin.ok) throw Error("Could not record usage");
  // A network interruption leaves an unresolved entry. Never assume a refund.
  const response = await send();
  if (
    response.ok ||
    (response.status >= 400 && response.status < 500 && response.status !== 408)
  ) {
    let result;
    try {
      result = await usageRequest(env, response.ok ? "confirmed" : "rejected", {
        id,
      });
    } catch {
      throw Error("Could not confirm usage");
    }
    if (!result.ok) throw Error("Could not confirm usage");
  }
  return response;
}

export async function audioUsage(
  sql,
  request,
  now = new Date(),
  limit = 900000,
) {
  const { action, id, characters } = await request.json();
  const timestamp = now.toISOString();
  const month = timestamp.slice(0, 7);
  const options = { headers: { "Cache-Control": "private, no-store" } };
  sql.exec(
    "CREATE TABLE IF NOT EXISTS chirp_requests(id TEXT PRIMARY KEY, month TEXT, characters INTEGER, state TEXT)",
  );
  sql.exec("CREATE INDEX IF NOT EXISTS chirp_month ON chirp_requests(month)");
  sql.exec(
    "CREATE TABLE IF NOT EXISTS chirp_tracking(id INTEGER PRIMARY KEY, started TEXT)",
  );
  sql.exec("INSERT OR IGNORE INTO chirp_tracking VALUES(1,?)", timestamp);
  if (action === "begin") {
    if (!id || !Number.isSafeInteger(characters) || characters < 1)
      return new Response(null, { status: 400 });
    const [{ used }] = sql
      .exec(
        "SELECT COALESCE(SUM(characters),0) AS used FROM chirp_requests WHERE month=? AND state IN ('pending','confirmed')",
        month,
      )
      .toArray();
    if (used + characters > limit) return new Response(null, { status: 429 });
    sql.exec(
      "INSERT OR IGNORE INTO chirp_requests VALUES(?,?,?,'pending')",
      id,
      month,
      characters,
    );
  } else if (action === "confirmed" || action === "rejected") {
    sql.exec(
      "UPDATE chirp_requests SET state=? WHERE id=? AND state='pending'",
      action,
      id,
    );
  } else if (action === "summary") {
    const [{ started }] = sql
      .exec("SELECT started FROM chirp_tracking WHERE id=1")
      .toArray();
    const counts = Object.fromEntries(
      sql
        .exec(
          "SELECT state, SUM(characters) AS n FROM chirp_requests WHERE month=? GROUP BY state",
          month,
        )
        .toArray()
        .map((row) => [row.state, row.n]),
    );
    const consumed = counts.confirmed ?? 0;
    const pending = counts.pending ?? 0;
    return Response.json(
      {
        month,
        started,
        updated: timestamp,
        allowance,
        limit,
        available: Math.max(0, limit - consumed - pending),
        consumed,
        pending,
        remaining: Math.max(0, allowance - consumed - pending),
        overage: Math.max(0, consumed - allowance),
      },
      options,
    );
  } else return new Response(null, { status: 400 });
  return new Response(null, { status: 204 });
}
