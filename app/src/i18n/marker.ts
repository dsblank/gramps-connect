/** Marks text that is kept somewhere (a list of labels, a setting) and shown
 * later through t(variable): returns it unchanged, but lets
 * scripts/i18n-extract.mjs find it. The same convention as gettext's N_().
 * Re-exported by i18n.ts; kept here, importing nothing, so a module that
 * i18n.ts itself imports can use it as it loads. */
export function N_<S extends string>(s: S): S {
  return s;
}

/** What gettext puts between a context and its text in a compiled catalog,
 * and what this app puts there for a text that needs one: "paper size" +
 * this + "Letter". The same string is the key in the app's catalogs, in the
 * "Help translate" suggestions, and in what is asked of the server. */
export const CONTEXT_SEPARATOR = "\u0004";

/** The catalog key for `text` in `context`. */
export function contextKey(context: string, text: string): string {
  return context + CONTEXT_SEPARATOR + text;
}

/** A catalog key as { context, english }; the context is "" for plain text. */
export function splitKey(key: string): { context: string; english: string } {
  const at = key.indexOf(CONTEXT_SEPARATOR);
  return at < 0 ? { context: "", english: key } : { context: key.slice(0, at), english: key.slice(at + 1) };
}
