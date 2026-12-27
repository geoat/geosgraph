import { Mp3Encoder } from "@breezystack/lamejs";
import { env as transformersEnv } from "@huggingface/transformers";
import { env, KokoroTTS } from "kokoro-js";

import {
  modelBytes,
  modelFile,
  modelID,
  partBytes,
  revision,
} from "./speech-model.mjs";

const modelRoot = new URL("./model/", self.location.href).href;
transformersEnv.remoteHost = modelRoot;
transformersEnv.remotePathTemplate = `${revision}/`;
transformersEnv.allowLocalModels = false;
// Cache chunks individually to avoid caching a second copy of the large model.
transformersEnv.useBrowserCache = false;
env.wasmPaths = new URL("./", self.location.href).href;
const originalFetch = self.fetch.bind(self);
const modelURL = new URL(`${revision}/${modelFile}`, modelRoot).href;
async function modelPart(index) {
  const url = `${modelURL}.part-${index}`;
  const expected = Math.min(partBytes, modelBytes - index * partBytes);
  const cache = await self.caches
    ?.open(`geosgraph-kokoro-${revision}`)
    .catch(() => null);
  const saved = await cache?.match(url).catch(() => null);
  if (saved) {
    const bytes = await saved.arrayBuffer();
    if (bytes.byteLength === expected) return bytes;
    await cache.delete(url).catch(() => {});
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await originalFetch(url, {
        cache: attempt ? "reload" : "default",
      });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength !== expected)
        throw Error("Incomplete model download");
      await cache?.put(url, new Response(bytes)).catch(() => {});
      return bytes;
    } catch (error) {
      if (attempt === 2)
        throw Error(
          `Model download part ${index + 1} failed. ${error.message}`,
        );
    }
  }
}
function modelResponse() {
  let index = 0;
  return new Response(
    new ReadableStream({
      async pull(controller) {
        try {
          if (index * partBytes >= modelBytes) {
            controller.close();
            return;
          }
          const bytes = await modelPart(index++);
          controller.enqueue(new Uint8Array(bytes));
        } catch (error) {
          controller.error(error);
        }
      },
    }),
    {
      headers: {
        "Content-Length": String(modelBytes),
        "Content-Type": "application/octet-stream",
      },
    },
  );
}
self.fetch = (input, options) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url === modelURL) return Promise.resolve(modelResponse());
  if (
    url === `https://huggingface.co/${modelID}/resolve/main/voices/af_heart.bin`
  )
    return originalFetch(
      new URL("af_heart.bin", self.location.href).href,
      options,
    );
  return originalFetch(input, options);
};
let model;
function pieces(text) {
  const chunks = [];
  const maxPartLength = 140;
  for (const { segment } of new Intl.Segmenter("en", {
    granularity: "sentence",
  }).segment(text)) {
    let part = "";
    for (const word of segment.trim().split(/\s+/)) {
      if (word.length > maxPartLength)
        throw Error(
          "A word is too long. Shorten it with a pronunciation override.",
        );
      if (part && part.length + 1 + word.length > maxPartLength) {
        chunks.push(part);
        part = "";
      }
      part = part ? `${part} ${word}` : word;
    }
    if (part) chunks.push(part);
  }
  return chunks;
}
async function render(text) {
  const encoder = new Mp3Encoder(1, 24000, 64);
  const bytes = [];
  const parts = pieces(text);
  for (const [index, part] of parts.entries()) {
    self.postMessage({
      status: `Synthesizing section ${index + 1} of ${parts.length}…`,
    });
    const { audio } = await model.generate(part, { voice: "af_heart" });
    if (!audio?.length) throw Error("Kokoro produced no samples.");
    for (let i = 0; i < audio.length; i += 1152) {
      bytes.push(
        encoder.encodeBuffer(
          Int16Array.from(audio.subarray(i, i + 1152), (v) =>
            Math.round(32767 * Math.max(-1, Math.min(1, v))),
          ),
        ),
      );
    }
  }
  self.postMessage({ status: "Finishing MP3 clip…" });
  bytes.push(encoder.flush());
  const buffer = await new Blob(bytes).arrayBuffer();
  if (!buffer.byteLength || buffer.byteLength > 750000)
    throw Error("Clip size outside the supported range. Split this paragraph.");
  return buffer;
}
self.onmessage = async ({ data }) => {
  try {
    if (!model) {
      self.postMessage({ status: "Preparing local model…" });
      model = await KokoroTTS.from_pretrained(modelID, {
        dtype: "q8",
        device: "wasm",
        progress_callback: (event) => {
          if (event.status === "progress" && event.file.endsWith(".onnx"))
            self.postMessage({ progress: Math.round(event.progress) });
        },
      });
    }
    self.postMessage({ status: "Synthesizing locally…" });
    const buffer = await render(data.text);
    self.postMessage({ buffer }, [buffer]);
  } catch (error) {
    self.postMessage({ error: error.message || "Unable to run Kokoro." });
  }
};
