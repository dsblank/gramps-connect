// Type suggestions for the select-or-enter Type fields (GrampsTypeInput.tsx):
// gramps-web-api's GET /api/types/default/ (Gramps' built-in names, per
// type kind -- the same English strings a draft stores and the server
// maps back to a value) and GET /api/types/custom/ (custom types this
// tree's records already use).
//
// Built-ins never change, so they're fetched once per session. Custom
// types grow as people save new ones, so they're refetched at most every
// CUSTOM_MAX_AGE_MS -- each Type field asks again when it mounts.
import { useEffect, useState } from "react";
import { getToken } from "../auth/auth";
import { API_BASE } from "../config";
import { getI18nSnapshot, t } from "../i18n/i18n";
import { apiFetch } from "./apiFetch";
import { attributeTypeLabel, FAMILYSEARCH_ID } from "./familySearch";
import { isEstimate } from "./lifeEstimate/attributes";

/** A /api/types/default/ list. */
export type GrampsTypeKind =
  | "place_types" | "event_types" | "note_types" | "repository_types"
  | "attribute_types" | "source_attribute_types" | "source_media_types";

/** A /api/types/custom/ list: the same names, except attributes, whose
 * custom types are kept per record kind ("person_attribute_types", ...)
 * while their built-ins are one shared "attribute_types" list. */
export type CustomTypeKind =
  | Exclude<GrampsTypeKind, "attribute_types">
  | "person_attribute_types" | "family_attribute_types" | "event_attribute_types" | "media_attribute_types";

type TypeLists = Partial<Record<string, string[]>>;

const CUSTOM_MAX_AGE_MS = 30_000;

let defaults: Promise<TypeLists> | null = null;
let custom: { at: number; lists: Promise<TypeLists> } | null = null;

/** Asks for the custom types again next time, after one may have been added. */
export function forgetCustomTypes(): void {
  custom = null;
}

async function fetchLists(path: string): Promise<TypeLists> {
  const token = await getToken();
  const res = await apiFetch(`${API_BASE}/api/types/${path}/`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`types/${path}: ${res.status}`);
  return (await res.json()) as TypeLists;
}

function load(): { defaults: Promise<TypeLists>; custom: Promise<TypeLists> } {
  if (!defaults) {
    defaults = fetchLists("default").catch(() => {
      defaults = null; // try again next time
      return {};
    });
  }
  if (!custom || Date.now() - custom.at > CUSTOM_MAX_AGE_MS) {
    const entry = {
      at: Date.now(),
      lists: fetchLists("custom").catch(() => {
        if (custom === entry) custom = null;
        return {};
      }),
    };
    custom = entry;
  }
  return { defaults, custom: custom.lists };
}

export interface TypeOptions {
  /** Gramps' built-in names, "Unknown" last. For a person's attributes, also
   * the FamilySearch ID, which isn't built in but has a set name. */
  builtIn: string[];
  /** Custom types already used in this tree, not repeating a built-in. */
  custom: string[];
  /** List the built-ins alphabetically, as shown, rather than in Gramps' own
   * order: attributes, whose order there says nothing (a place's or event's
   * starts with the ones used most). */
  alphabetical?: boolean;
}

const EMPTY: TypeOptions = { builtIn: [], custom: [] };

/** The suggestions for one kind of type; empty until they've loaded (or if
 * they can't be -- the field still takes any text). `customKind` defaults
 * to `kind` (see CustomTypeKind for when it differs). */
export function useGrampsTypeOptions(kind: GrampsTypeKind, customKind: CustomTypeKind = kind as CustomTypeKind): TypeOptions {
  const [options, setOptions] = useState<TypeOptions>(EMPTY);
  useEffect(() => {
    let cancelled = false;
    const { defaults: d, custom: c } = load();
    void Promise.all([d, c]).then(([dl, cl]) => {
      if (cancelled) return;
      const all = dl[kind] ?? [];
      const extra = customKind === "person_attribute_types" ? [FAMILYSEARCH_ID] : [];
      const builtIn = [...all.filter((n) => n !== "Unknown"), ...extra, ...all.filter((n) => n === "Unknown")];
      const known = new Set(builtIn.map((n) => n.toLowerCase()));
      const customNames = [...new Set(cl[customKind] ?? [])]
        .filter((n) => n.trim() !== "" && !isEstimate({ type: n }) && !known.has(n.toLowerCase()))
        .sort((a, b) => a.localeCompare(b));
      setOptions({ builtIn, custom: customNames, alphabetical: kind === "attribute_types" });
    });
    return () => {
      cancelled = true;
    };
  }, [kind, customKind]);
  return options;
}

export interface TypeChoices {
  builtIn: string[];
  custom: string[];
  /** What to show for a stored type name. */
  labelOf: (name: string) => string;
  /** The type name to store for what was picked or typed. */
  nameOf: (text: string) => string;
}

const fold = (text: string) => text.trim().toLowerCase();

/** The lists to show for `options`, in the app's language, while what is
 * stored stays Gramps' English name: the server only knows that one.
 *
 * Text matches a choice ignoring case and surrounding space ("county " ->
 * "County"), so it can't become a near-duplicate custom type; a built-in type
 * also matches by its English name. Anything else is a new custom type. */
export function typeChoices(options: TypeOptions): TypeChoices {
  const labels = new Map<string, string>(); // stored name -> label
  const names = new Map<string, string>(); // folded label -> stored name
  for (const name of options.builtIn) {
    let label = name === FAMILYSEARCH_ID ? attributeTypeLabel(name) : t(name);
    // Some languages have one word for two types (Spanish "Distrito" is both
    // District and Borough), and a list can't hold the same text twice.
    if (names.has(fold(label))) label = `${label} (${name})`;
    labels.set(name, label);
    names.set(fold(label), name);
  }
  // A custom type spelled like a built-in one's translation (a tree's own
  // "Land" in Danish, where Country is "Land") isn't offered beside it.
  const custom = options.custom.filter((name) => !names.has(fold(name)));
  for (const name of [...options.builtIn, ...custom]) {
    if (!names.has(fold(name))) names.set(fold(name), name);
  }
  let builtIn = options.builtIn;
  if (options.alphabetical) {
    const lang = getI18nSnapshot().lang.split(/[^a-z]/i)[0];
    const last = (name: string) => Number(name === "Unknown");
    builtIn = [...builtIn].sort((a, b) => last(a) - last(b) || labels.get(a)!.localeCompare(labels.get(b)!, lang));
  }
  return {
    builtIn: builtIn.map((name) => labels.get(name)!),
    custom,
    labelOf: (name) => labels.get(name) ?? name,
    nameOf: (text) => names.get(fold(text)) ?? text,
  };
}
