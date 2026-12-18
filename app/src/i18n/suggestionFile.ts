// What "Copy my suggestions" puts on the clipboard: one entry per suggested
// text, with its language in the file and, where the same English needs
// different wording for a different meaning, the context. scripts/
// i18n-extract.mjs --merge reads this (and the older flat {english: text}
// form, which had a second "_seen_on" map repeating every English text).
import { splitKey } from "./marker";

export interface SuggestionEntry {
  english: string;
  /** Only for text that means something else elsewhere: tx(context, english). */
  context?: string;
  text: string;
  /** The screen the person was on, a hint for whoever reads it. */
  seen_on?: string;
}

export interface SuggestionFile {
  language: string;
  suggestions: SuggestionEntry[];
}

/** `own` and `places` are keyed by catalog key ("context<EOT>english" or plain english). */
export function suggestionFile(language: string, own: Record<string, string>, places: Record<string, string>): SuggestionFile {
  return {
    language,
    suggestions: Object.entries(own).map(([key, text]) => {
      const { context, english } = splitKey(key);
      return { english, ...(context ? { context } : {}), text, ...(places[key] ? { seen_on: places[key] } : {}) };
    }),
  };
}
