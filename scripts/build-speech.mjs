import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";
import {
  modelBytes,
  modelFile,
  modelFiles,
  modelID,
  partBytes,
  revision,
} from "./speech-model.mjs";

const execFileAsync = promisify(execFile);

import { build } from "esbuild";

const dir = "public/local-speech";
await mkdir(dir, { recursive: true });
await build({
  entryPoints: ["scripts/speech-worker.js"],
  outfile: `${dir}/worker.js`,
  bundle: true,
  format: "esm",
  platform: "browser",
  minify: true,
});
for (const ext of ["mjs", "wasm"]) {
  const name = `ort-wasm-simd-threaded.jsep.${ext}`;
  await copyFile(`node_modules/onnxruntime-web/dist/${name}`, `${dir}/${name}`);
}
await copyFile(
  "node_modules/kokoro-js/voices/af_heart.bin",
  `${dir}/af_heart.bin`,
);

// Download authenticated-by-hash, pinned model data during the build. Cloudflare
// limits individual static assets to 25 MiB, so split the ONNX file.
const cacheDir = `node_modules/.cache/kokoro/${revision}`;
const modelDir = `${dir}/model/${revision}`;
for (const [file, digest] of Object.entries(modelFiles)) {
  const cached = `${cacheDir}/${file}`;
  const target = `${modelDir}/${file}`;
  await mkdir(dirname(cached), { recursive: true });
  await mkdir(dirname(target), { recursive: true });
  let bytes = await readFile(cached).catch(() => null);
  const valid = (value) =>
    value && createHash("sha256").update(value).digest("hex") === digest;
  if (!valid(bytes)) {
    const source = `https://huggingface.co/${modelID}/resolve/${revision}/${file}`;
    console.log(`Downloading pinned Kokoro asset ${file}`);
    // curl follows Hugging Face's CDN redirects and retries transient failures.
    await execFileAsync("curl", [
      "--fail",
      "--location",
      "--silent",
      "--show-error",
      "--retry",
      "3",
      "--max-time",
      "180",
      "--output",
      cached,
      source,
    ]);
    bytes = await readFile(cached);
    if (!valid(bytes)) throw Error(`Invalid checksum for Kokoro asset ${file}`);
  }
  if (file === modelFile) {
    if (bytes.length !== modelBytes)
      throw Error("Unexpected Kokoro model size");
    for (let i = 0; i < bytes.length; i += partBytes) {
      await writeFile(
        `${target}.part-${i / partBytes}`,
        bytes.subarray(i, i + partBytes),
      );
    }
  } else await writeFile(target, bytes);
}
