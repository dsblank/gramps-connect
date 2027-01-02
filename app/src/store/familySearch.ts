// A person's profile in FamilySearch's shared tree, found from the person's
// "_FSFTID" attribute, which holds the profile's ID ("KWCX-1AB"). It's an
// ordinary attribute, added and changed like any other; it's also the one
// Gramps 6.1's FamilySearch support uses and GEDCOM files carry. Nothing is
// fetched from FamilySearch.

import { t } from "../i18n/i18n";
import { ATTRIBUTE_TYPE_VALUES } from "../data/grampsTypeTables";

/** The attribute type's stored name. */
export const FAMILYSEARCH_ID = "_FSFTID";
/** The names the ID is found under, the usual one first (Gramps 6.1's list). */
const LINK_TYPES: readonly string[] = [FAMILYSEARCH_ID, "_FSTID", "FamilySearch ID"];

const ID = "[A-Z0-9]{4}-[A-Z0-9]{2,4}";
const ONLY_ID = new RegExp(`^${ID}$`, "i");
/** A person's page in the tree: /tree/person/details/ID and its tabs,
 * /tree/pedigree/landscape/ID, or the permanent /ark:/61903/4:1:ID. */
const PERSON_PATH = new RegExp(`(?:/tree/(?:persons?|pedigree)/(?:[a-z-]+/)?|/ark:/61903/4:1:)(${ID})(?:/|$)`, "i");
/** ancestors.familysearch.org's public pages: /en/ID/some-name-1811-1877 */
const ANCESTORS_PATH = new RegExp(`^/(?:[a-z-]+/)?(${ID})(?:/|$)`, "i");

/** What to call an attribute type: Gramps' own types in the app's language,
 * and a tree's custom types as they were written, except the one nobody could
 * be expected to know. */
export function attributeTypeLabel(name: string): string {
  if (name === FAMILYSEARCH_ID) return t("FamilySearch ID");
  return name in ATTRIBUTE_TYPE_VALUES ? t(name) : name;
}

/** The profile ID in an attribute's value: the ID itself, or the address of
 * one of the person's pages. Null for anything else, including the address of
 * a historical record (/ark:/61903/1:1:ID), whose ID has the same form but
 * isn't a person's. */
export function profileIdIn(text: string): string | null {
  const trimmed = text.trim();
  if (ONLY_ID.test(trimmed)) return trimmed.toUpperCase();
  let host: string;
  let path: string;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    host = url.hostname;
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (host !== "familysearch.org" && !host.endsWith(".familysearch.org")) return null;
  const id = (host === "ancestors.familysearch.org" ? ANCESTORS_PATH : PERSON_PATH).exec(path)?.[1];
  return id?.toUpperCase() ?? null;
}

interface AnyAttribute {
  type?: unknown;
  value?: unknown;
}

/** A word in the REST form, an object in Gramps' own (the Evidence Board). */
function typeName({ type }: AnyAttribute): string {
  return typeof type === "string" ? type : String((type as { string?: unknown } | null)?.string ?? "");
}

const attributes = (list: unknown): AnyAttribute[] => (Array.isArray(list) ? (list as AnyAttribute[]) : []);
const isLink = (attr: AnyAttribute) => LINK_TYPES.includes(typeName(attr));

/** The profile a person's `attribute_list` links to, or null. */
export function profileIdOf(list: unknown): string | null {
  const links = attributes(list).filter(isLink);
  links.sort((a, b) => LINK_TYPES.indexOf(typeName(a)) - LINK_TYPES.indexOf(typeName(b)));
  for (const link of links) {
    const id = profileIdIn(String(link.value ?? ""));
    if (id) return id;
  }
  return null;
}

export type ProfilePage = "details" | "sources" | "tree";

export function profileUrl(id: string, page: ProfilePage = "details"): string {
  const path = page === "tree" ? "pedigree/portrait" : `person/${page}`;
  return `https://www.familysearch.org/tree/${path}/${id}`;
}
