// Keep the local WASM workload bounded while preserving natural phrasing.
// The limit is a conservative character budget, not the model's token limit.
export const maxNarrationChunk = 240;

function splitLongSentence(sentence) {
  const parts = [];
  let remaining = sentence;

  while (remaining.length > maxNarrationChunk) {
    // Prefer a clause boundary and keep its punctuation with the preceding text.
    const window = remaining.slice(0, maxNarrationChunk + 1);
    const boundaries = [...window.matchAll(/(?:[;:—–,])\s+/gu)];
    const clause = boundaries
      .map((match) => match.index + 1)
      .filter((index) => index >= maxNarrationChunk / 3)
      .at(-1);
    const cut = clause ?? window.lastIndexOf(" ");
    if (cut <= 0)
      throw Error(
        "A word is too long. Shorten it with a pronunciation override.",
      );
    parts.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

export function splitNarrationText(text) {
  const normalized = text.trim().replace(/\s+/gu, " ");
  if (!normalized) return [];
  if (normalized.length <= maxNarrationChunk) return [normalized];

  const chunks = [];
  let current = "";
  for (const { segment } of new Intl.Segmenter("en", {
    granularity: "sentence",
  }).segment(normalized)) {
    const sentence = segment.trim();
    if (!sentence) continue;
    if (sentence.length > maxNarrationChunk) {
      if (current) chunks.push(current);
      chunks.push(...splitLongSentence(sentence));
      current = "";
    } else if (
      current &&
      current.length + 1 + sentence.length > maxNarrationChunk
    ) {
      chunks.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}
