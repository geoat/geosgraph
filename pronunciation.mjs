// Treat combining marks and joiners as part of a word in Malayalam.
export function pronunciationPlan(edition, input) {
  if (!Array.isArray(input) || input.length > 100)
    throw Error("Use up to 100 pronunciation rules.");
  const seen = new Set();
  const rules = input.map((item) => {
    const clean = (value) => {
      if (
        typeof value !== "string" ||
        !value.trim() ||
        value.length > 120 ||
        /[\r\n\t]/u.test(value)
      )
        throw Error("Enter both spellings, up to 120 characters each.");
      return value.trim().normalize("NFC");
    };
    const written = clean(item?.written);
    const spoken = clean(item?.spoken);
    if (written === spoken || seen.has(written))
      throw Error(
        "Use a different spoken spelling and only one rule per phrase.",
      );
    seen.add(written);
    return { written, spoken };
  });
  const matches = rules.map(() => 0);
  const changed = [];
  if (!rules.length) return { rules, matches, changed };
  const indices = new Map(rules.map((r, i) => [r.written, i]));
  const phrases = [...indices.keys()]
    .sort((a, b) => b.length - a.length)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const word = String.raw`[\p{L}\p{M}\p{N}_\u200c\u200d]`;
  const pattern = new RegExp(
    `(?<!${word})(?:${phrases.join("|")})(?!${word})`,
    "gu",
  );
  let length = 0;
  for (const [index, segment] of edition.segments.entries()) {
    const original = segment.text.normalize("NFC");
    const text = original.replace(pattern, (phrase) => {
      const i = indices.get(phrase);
      matches[i]++;
      return rules[i].spoken;
    });
    if (text !== original) {
      if (new TextEncoder().encode(text).length > 4500)
        throw Error(
          `Clip ${index + 1} is too long. Shorten its spoken spelling.`,
        );
      changed.push({ index, text });
    }
    length += text.length;
    if (length > 80000) throw Error("Spoken text exceeds the article limit.");
  }
  return { rules, matches, changed };
}
