// Live translation of the Gramps desktop-app string vocabulary, via gramps-
// web-api's existing POST /api/translations/<lang> endpoint (translations.py
// -- no trailing slash on the route, unlike most gramps-web-api endpoints --
// runs each string through the installed `gramps` package's own gettext
// catalog, gramps_locale.translation.sgettext(s)). No static copy to keep in
// sync: this is exactly the mechanism ../gramps-web uses for its own
// `grampsStrings` corpus (GrampsJs.js's _loadStrings), reused unchanged here.
import { API_BASE } from "../config";
import { getToken } from "../auth/auth";
import { contextKey } from "../i18n/marker";
import { apiFetch } from "./apiFetch";

/** Gramps keeps a few words only under a gettext context (the calendar names,
 * "Bookmarks"). A compiled catalog stores those as "context<EOT>text", and the
 * endpoint looks the string it is given up as it is, so asking for
 * "calendar\x04Julian" finds Gramps' translation of the calendar's name. */
/** `contexts` maps an English text to the Gramps context its translation lives
 * under; the result is still keyed by the plain English text. */
export async function fetchTranslations(
  strings: string[],
  lang: string,
  contexts: Record<string, string> = {},
): Promise<Record<string, string>> {
  const token = await getToken();
  // A string that already carries its context ("paper size<EOT>Letter") is asked
  // as it is and answered under that same key; one the table gives a context
  // is asked under it and answered under its plain English.
  const asked = strings.map((s) => (contexts[s] ? contextKey(contexts[s], s) : s));
  const answeredAs = new Map(strings.map((s, i) => [asked[i], s]));
  const res = await apiFetch(`${API_BASE}/api/translations/${lang}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ strings: asked }),
  });
  if (!res.ok) return {};
  const data: { original: string; translation: string }[] = await res.json();
  // sgettext falls back to echoing the original string when it has no
  // translation for it -- drop those rather than let a real miss stomp a
  // genuine static-corpus translation for the same string (see i18n.ts's
  // "desktop wins on collision" merge).
  return Object.fromEntries(
    data
      .filter(({ original, translation }) => translation !== original)
      .map(({ original, translation }) => [answeredAs.get(original) ?? original, translation]),
  );
}

/** Every language this server's installed `gramps` build has a compiled
 * catalog for, each labeled with its own native name -- gramps-web asks the
 * same GET /api/translations/ endpoint for exactly this (see its
 * GrampsjsViewSettingsUser.js's _fetchDataLang(), which renders `native`
 * directly) rather than hardcoding language names client-side. */
export async function fetchLanguages(): Promise<{ language: string; native: string }[]> {
  const token = await getToken();
  const res = await apiFetch(`${API_BASE}/api/translations/?sort=native`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return [];
  return res.json();
}
