// "Help translate" sees only what is on screen; this finds which of the
// app's texts it is. Usually the words match exactly. Two things get in the
// way: text the app filled in ("Written with the tree's template
// (Enhanced)." is "...template ({name})."), and what a label is dressed in
// ("+ Upload photo", "Title:", "Open questions (3)").

/** A text of the app: its catalog key, and what it reads as on screen now
 * (still with its {placeholders}). */
export interface ShownText {
  key: string;
  shown: string;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** The label without a leading "+ ", a trailing ":" or a trailing count. */
function undressed(shown: string): string {
  return shown.replace(/^\+\s+/, "").replace(/\s*:$/, "").replace(/\s*\(\s*[\d.,\s]+\)$/, "").trim();
}

// With fewer letters of its own than this ("{a}: {b}", "{n} of {total}"),
// a text would match almost anything.
const MIN_LETTERS = 4;

/** The keys whose text, with something in each {placeholder}, reads as
 * `shown`: those with the most words of their own, as the closest fit. */
function filledIn(shown: string, texts: readonly ShownText[]): string[] {
  let best = MIN_LETTERS;
  let keys: string[] = [];
  for (const { key, shown: text } of texts) {
    if (!text.includes("{")) continue;
    const pieces = squash(text).split(/\{[^{}]*\}/);
    if (pieces.length < 2) continue;
    const letters = pieces.join("").replace(/[^\p{L}]/gu, "").length;
    if (letters < best) continue;
    const pattern = pieces.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+?");
    if (!new RegExp(`^${pattern}$`, "su").test(shown)) continue;
    if (letters > best) keys = [];
    best = letters;
    keys.push(key);
  }
  return keys;
}

/** The catalog keys that `shown` on screen can be: exact matches, or else
 * the closest ones; empty when it isn't the app's own text. */
export function findEnglish(shown: string, texts: readonly ShownText[]): string[] {
  const plain = squash(shown);
  const bare = undressed(plain);
  const tries = bare && bare !== plain ? [plain, bare] : [plain];
  for (const find of [
    (s: string) => texts.filter((x) => x.shown === s).map((x) => x.key),
    (s: string) => filledIn(s, texts),
  ]) {
    for (const s of tries) {
      const keys = find(s);
      if (keys.length > 0) return keys;
    }
  }
  return [];
}

/** The {placeholders} in a text, sorted, so two wordings can be compared. */
export function placeholdersIn(text: string): string[] {
  return (text.match(/\{[^{}]*\}/g) ?? []).sort();
}
