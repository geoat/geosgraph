// Shared counter for all editions, independent of clip retention.
const allowance = 1_000_000;
export function generationLimit(env) {
  const value = Number(env?.CHIRP_MONTHLY_LIMIT ?? 900000);
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}
function ledgerRequest(env, name, action, input = {}) {
  return env.READS.getByName(name).fetch("https://internal/audio-usage", {
    method: "POST",
    body: JSON.stringify({ ...input, action }),
  });
}
export function productionUsageRequest(env, action = "summary", input = {}) {
  return ledgerRequest(env, "chirp-usage", action, {
    ...input,
    requireMigration: env.CHIRP_SHARED === "1",
  });
}
function sharedUnavailable() {
  return Response.json(
    {
      error:
        "Shared Chirp usage is unavailable. Try again after the develop ledger has synchronized.",
    },
    { status: 503, headers: { "Cache-Control": "private, no-store" } },
  );
}
export function usageRequest(env, action = "summary", input = {}) {
  if (env.IS_PREVIEW !== "1") return productionUsageRequest(env, action, input);
  if (env.CHIRP_SHARED === "1") {
    if (!env.CHIRP_LEDGER) return sharedUnavailable();
    return env.CHIRP_LEDGER.fetch("https://internal/chirp-ledger", {
      method: "POST",
      body: JSON.stringify({ ...input, action }),
    });
  }
  return ledgerRequest(env, "preview-chirp-usage", action, input);
}

// Existing preview records live in a different Durable Object namespace.
// Merge them by request ID, so repeated synchronization cannot double count.
export async function syncLegacyUsage(env) {
  if (env.IS_PREVIEW !== "1" || env.CHIRP_SHARED !== "1") return;
  if (!env.CHIRP_LEDGER) throw Error("Shared Chirp binding unavailable.");
  const old = await ledgerRequest(
    env,
    "preview-chirp-usage",
    "legacy-snapshot",
  );
  if (!old.ok) throw Error("Unable to read existing Chirp usage.");
  const snapshot = await old.json();
  const result = await env.CHIRP_LEDGER.fetch("https://internal/chirp-ledger", {
    method: "POST",
    body: JSON.stringify({ action: "import-legacy", snapshot }),
  });
  if (!result.ok) throw Error("Unable to merge existing Chirp usage.");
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
  const { action, id, characters, snapshot, requireMigration } =
    await request.json();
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
  sql.exec(
    "CREATE TABLE IF NOT EXISTS chirp_migration(source TEXT PRIMARY KEY)",
  );
  if (action === "legacy-snapshot") {
    const [{ started }] = sql
      .exec("SELECT started FROM chirp_tracking WHERE id=1")
      .toArray();
    return Response.json(
      {
        started,
        rows: sql
          .exec("SELECT id,month,characters,state FROM chirp_requests")
          .toArray(),
      },
      options,
    );
  }
  if (action === "import-legacy") {
    if (
      typeof snapshot?.started !== "string" ||
      !Number.isFinite(Date.parse(snapshot.started)) ||
      !Array.isArray(snapshot.rows) ||
      snapshot.rows.some(
        (row) =>
          typeof row.id !== "string" ||
          !row.id ||
          row.id.length > 128 ||
          !/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month) ||
          !Number.isSafeInteger(row.characters) ||
          row.characters < 1 ||
          !["pending", "confirmed", "rejected"].includes(row.state),
      )
    )
      return new Response(null, { status: 400 });
    for (const row of snapshot.rows) {
      sql.exec(
        `INSERT INTO chirp_requests VALUES(?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET state=excluded.state
         WHERE chirp_requests.state='pending'
         AND chirp_requests.month=excluded.month
         AND chirp_requests.characters=excluded.characters
         AND excluded.state IN ('confirmed','rejected')`,
        row.id,
        row.month,
        row.characters,
        row.state,
      );
    }
    sql.exec(
      "UPDATE chirp_tracking SET started=min(started,?) WHERE id=1",
      snapshot.started,
    );
    sql.exec("INSERT OR IGNORE INTO chirp_migration VALUES('develop')");
    return new Response(null, { status: 204 });
  }
  if (
    requireMigration &&
    ["begin", "summary"].includes(action) &&
    !sql
      .exec("SELECT source FROM chirp_migration WHERE source='develop'")
      .toArray().length
  )
    return sharedUnavailable();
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
