import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { articlePath, testGoogleConnection } from "./narration.mjs";
import worker from "./worker.mjs";

const voice = "ml-IN-Chirp3-HD-Achernar";

test("connection tests distinguish missing, malformed and wrong credential types", async () => {
  const never = () => {
    throw Error("No network expected");
  };
  await assert.rejects(
    testGoogleConnection({}, voice, never),
    /credential missing/,
  );
  await assert.rejects(
    testGoogleConnection(
      { GOOGLE_TTS_SERVICE_ACCOUNT: "not-json" },
      voice,
      never,
    ),
    /not valid JSON/,
  );
  await assert.rejects(
    testGoogleConnection(
      { GOOGLE_TTS_SERVICE_ACCOUNT: '{"web":{}}' },
      voice,
      never,
    ),
    /not a service-account key/,
  );
  await assert.rejects(
    testGoogleConnection(
      {
        GOOGLE_TTS_SERVICE_ACCOUNT: JSON.stringify({
          type: "service_account",
          project_id: "test",
          client_email: "test@example.com",
          private_key: "not-a-key",
        }),
      },
      voice,
      never,
    ),
    /private key cannot be read/,
  );
});

test("connection checks OAuth, voice availability and ledger without synthesis", async () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  let ledgerOk = true;
  const env = {
    GOOGLE_TTS_SERVICE_ACCOUNT: JSON.stringify({
      type: "service_account",
      project_id: "test-project",
      client_email: "test@example.com",
      private_key_id: "test",
      private_key: privateKey,
    }),
    READS: {
      getByName: () => ({
        fetch: () => new Response(null, { status: ledgerOk ? 200 : 503 }),
      }),
    },
  };
  let mode = "token-error";
  let tokenRequests = 0;
  let voiceRequests = 0;
  const send = async (url, init) => {
    if (url.includes("oauth2.googleapis.com")) {
      tokenRequests++;
      assert.equal(
        init.headers["Content-Type"],
        "application/x-www-form-urlencoded",
      );
      if (mode === "token-error")
        return Response.json({ error: "private-detail" }, { status: 400 });
      return Response.json({ access_token: "test-token", expires_in: 3600 });
    }
    voiceRequests++;
    assert.match(url, /\/v1\/voices\?languageCode=ml-IN$/);
    assert.equal(init.headers["x-goog-user-project"], "test-project");
    if (mode === "disabled")
      return Response.json(
        {
          error: {
            message: "private-detail",
            details: [{ reason: "SERVICE_DISABLED" }],
          },
        },
        { status: 403 },
      );
    if (mode === "billing")
      return Response.json(
        { error: { details: [{ reason: "BILLING_DISABLED" }] } },
        { status: 403 },
      );
    return Response.json({
      voices: mode === "missing-voice" ? [] : [{ name: voice }],
    });
  };
  await assert.rejects(
    testGoogleConnection(env, voice, send),
    /OAuth authentication failed \(HTTP 400\)/,
  );
  mode = "disabled";
  await assert.rejects(
    testGoogleConnection(env, voice, send),
    /enable the Cloud Text-to-Speech API/,
  );
  mode = "billing";
  await assert.rejects(
    testGoogleConnection(env, voice, send),
    /enable billing/,
  );
  mode = "missing-voice";
  await assert.rejects(
    testGoogleConnection(env, voice, send),
    /selected Chirp voice is not listed/,
  );
  mode = "ok";
  ledgerOk = false;
  await assert.rejects(
    testGoogleConnection(env, voice, send),
    /usage database is unavailable/,
  );
  ledgerOk = true;
  assert.deepEqual(await testGoogleConnection(env, voice, send), {
    connected: true,
  });
  assert.equal(tokenRequests, 2);
  assert.equal(voiceRequests, 5);
});

test("connection check is owner-only", async () => {
  const origin = "https://geosgraph.org";
  const url = `${origin}/api/audio?action=test-connection&path=${encodeURIComponent(articlePath)}`;
  assert.equal((await worker.fetch(new Request(url), {})).status, 404);
  assert.equal(
    (
      await worker.fetch(
        new Request(url, { method: "POST", headers: { Origin: origin } }),
        {},
      )
    ).status,
    401,
  );
});
