/** Marks text that is kept somewhere (a list of labels, a setting) and shown
 * later through t(variable): returns it unchanged, but lets
 * scripts/i18n-extract.mjs find it. The same convention as gettext's N_().
 * Re-exported by i18n.ts; kept here, importing nothing, so a module that
 * i18n.ts itself imports can use it as it loads. */
export function N_<S extends string>(s: S): S {
  return s;
}
