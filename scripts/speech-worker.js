import { Mp3Encoder } from "@breezystack/lamejs";
import { env as transformersEnv } from "@huggingface/transformers";
import { env, KokoroTTS } from "kokoro-js";

const modelID = "onnx-community/Kokoro-82M-v1.0-ONNX";
const revision = "1939ad2a8e416c0acfeecc08a694d14ef25f2231";
transformersEnv.remotePathTemplate = `{model}/resolve/${revision}/`;
transformersEnv.allowLocalModels = false;
env.wasmPaths = new URL("./", self.location.href).href;
// Serve the pinned npm voice asset alongside the worker.
const originalFetch = self.fetch.bind(self);
self.fetch = (input, options) =>
  originalFetch(
    typeof input === "string" &&
      input ===
        "https://huggingface.co/" +
          modelID +
          "/resolve/main/voices/af_heart.bin"
      ? new URL("af_heart.bin", self.location.href).href
      : input,
    options,
  );
let model;
function pieces(text) {
  const chunks = [];
  for (const { segment } of new Intl.Segmenter("en", {
    granularity: "sentence",
  }).segment(text)) {
    let part = "";
    for (const word of segment.trim().split(/\s+/)) {
      if (word.length > 200)
        throw Error(
          "A word is too long. Shorten it with a pronunciation override.",
        );
      if (part && part.length + word.length > 200) {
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
  for (const part of pieces(text)) {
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
  bytes.push(encoder.flush());
  const buffer = await new Blob(bytes).arrayBuffer();
  if (!buffer.byteLength || buffer.byteLength > 750000)
    throw Error("Clip size outside the supported range. Split this paragraph.");
  return buffer;
}
self.onmessage = async ({ data }) => {
  try {
    if (!model)
      model = await KokoroTTS.from_pretrained(modelID, {
        dtype: "q8",
        device: "wasm",
        progress_callback: (event) => {
          if (event.status === "progress" && event.file.endsWith(".onnx"))
            self.postMessage({ progress: Math.round(event.progress) });
        },
      });
    const buffer = await render(data.text);
    self.postMessage({ buffer }, [buffer]);
  } catch (error) {
    self.postMessage({ error: error.message || "Unable to run Kokoro." });
  }
};
