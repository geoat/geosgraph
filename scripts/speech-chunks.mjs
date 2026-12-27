// Group short sentences for continuity. A long sentence always stays intact.
// The limit is a conservative character budget, not the model's token limit.
export const maxNarrationChunk = 240;

// Kokoro 1.2.1 normally tokenizes with truncation enabled. Reject text that
// exceeds its 512-token input (including boundary tokens) instead of losing words.
export function guardNarrationTokenizer(tokenizer) {
  return (text, options) => {
    const encoded = tokenizer(text, { ...options, truncation: false });
    if (encoded.input_ids.dims.at(-1) > 512)
      throw Error(
        "This passage exceeds Kokoro's model limit. No sentence was split or truncated. Review the text or use Chirp.",
      );
    return encoded;
  };
}

// Intl.Segmenter can treat a title or a name initial as a sentence ending.
// In ambiguous cases keep the neighboring fragments together.
const abbreviationEnd =
  /(?:^|[\s(])(?:mr|mrs|ms|mx|dr|prof|rev|fr|sr|jr|st|mt|gen|lt|col|capt|sgt|hon|pres|sen|rep|gov|e\.g|i\.e|etc|vs|no|fig|vol|dept|inc|ltd|co|[a-z]|(?:[a-z]\.)+[a-z])\.$/iu;

function sentenceUnits(text) {
  const units = [];
  for (const { segment } of new Intl.Segmenter("en", {
    granularity: "sentence",
  }).segment(text)) {
    const sentence = segment.trim();
    if (!sentence) continue;
    if (units.length && abbreviationEnd.test(units.at(-1)))
      units[units.length - 1] += ` ${sentence}`;
    else units.push(sentence);
  }
  return units;
}

export function splitNarrationText(text) {
  const normalized = text.trim().replace(/\s+/gu, " ");
  if (!normalized) return [];
  if (normalized.length <= maxNarrationChunk) return [normalized];

  const chunks = [];
  let current = "";
  for (const sentence of sentenceUnits(normalized)) {
    if (sentence.length > maxNarrationChunk) {
      if (current) chunks.push(current);
      chunks.push(sentence);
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
