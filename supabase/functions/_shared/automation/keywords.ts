/**
 * Keyword matching for automations. Keep in sync with
 * private.normalize_match_text() and private.keyword_matches(), which enforce
 * the same rules in the database.
 */
export type KeywordMatchMode = "exact" | "contains" | "contains_word";

/** Removed, so "what's" equals "whats": apostrophes and invisible characters. */
const DROPPED = /['\u2018\u2019\u200B-\u200D\u2060\uFE0E\uFE0F\uFEFF]/g;
/** Separates words. Currency signs, + and emoji are kept: they carry meaning. */
export const PUNCTUATION = '!"#%&()*,-./:;?@[\\]^_`{|}~“”„«»‹›‐‑‒–—―•·¡¿′।॥、。';
const SEPARATORS = new Set(PUNCTUATION);

/**
 * Normalise a trigger keyword or incoming text for comparison: lowercase,
 * Unicode-normalised, without punctuation, trimmed, single-spaced.
 */
export function normalizeKeyword(value: string): string {
  const text = value.normalize("NFKC").toLowerCase().replace(DROPPED, "");
  return Array.from(text, (char) => (SEPARATORS.has(char) ? " " : char))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalise, drop empties and de-duplicate a keyword list (order kept). */
export function uniqueKeywords(values: readonly string[]): string[] {
  return [...new Set(values.map(normalizeKeyword).filter(Boolean))];
}

/** Does a comment trigger one of the keywords? */
export function matchesKeywords(
  comment: string,
  keywords: readonly string[],
  mode: KeywordMatchMode,
): boolean {
  const text = normalizeKeyword(comment);
  return uniqueKeywords(keywords).some((keyword) => {
    if (mode === "exact") return text === keyword;
    if (mode === "contains") return text.includes(keyword);
    return ` ${text} `.includes(` ${keyword} `);
  });
}

type Trigger = { keywords: readonly string[]; mode: KeywordMatchMode };

/** Keywords that, sent as a comment, would trigger both automations. */
export function sharedTriggers(a: Trigger, b: Trigger): string[] {
  return uniqueKeywords([
    ...a.keywords.filter((keyword) => matchesKeywords(keyword, b.keywords, b.mode)),
    ...b.keywords.filter((keyword) => matchesKeywords(keyword, a.keywords, a.mode)),
  ]);
}
