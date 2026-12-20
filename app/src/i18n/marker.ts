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

/** What stands for CONTEXT_SEPARATOR in the app's catalog files
 * (app/public/lang/app/*.json): "␄", the visible symbol for the same
 * character. Translation tools such as Weblate refuse a control character
 * in a key, so the files hold "source code␄Code", and reading a file turns
 * it back into the key the app looks up. */
export const FILE_CONTEXT_SEPARATOR = "\u2404";

/** A catalog file's entries with the keys the app looks up. */
export function fromCatalogFile(entries: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(entries).map(([key, text]) => [key.split(FILE_CONTEXT_SEPARATOR).join(CONTEXT_SEPARATOR), text]),
  );
}

/** A catalog key as { context, english }; the context is "" for plain text. */
export function splitKey(key: string): { context: string; english: string } {
  const at = key.indexOf(CONTEXT_SEPARATOR);
  return at < 0 ? { context: "", english: key } : { context: key.slice(0, at), english: key.slice(at + 1) };
}
