import { copyFile, mkdir } from "node:fs/promises";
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
