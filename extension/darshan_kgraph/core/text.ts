/** Folds text for matching: lower case, no accents, punctuation and runs of spaces become one space. */
export function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Replaces lone UTF-16 surrogates with U+FFFD. The engine refuses parameters that are not well-formed
 * Unicode, so every text that can reach it goes through this.
 */
export function wellFormed(text: string): string {
  return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
}

/** The first `max` UTF-16 units of a text, never ending in the first half of a surrogate pair. */
export function cutAt(text: string, max: number): string {
  let end = Math.max(0, max);
  const code = text.charCodeAt(end - 1);
  if (end > 0 && end < text.length && code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

export function clip(text: string, max: number): string {
  const flat = wellFormed(text).replace(/\s+/g, " ").trim();
  return flat.length > max ? `${cutAt(flat, max - 1)}…` : flat;
}

export function topicId(label: string): string {
  return fold(label).replace(/ /g, "-");
}
