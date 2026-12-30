// The name a new relative starts with, by the tree's "Surname guessing"
// setting: Gramps' own (its editfamily.py and preset_name()), so a tree's
// new people start the same way in both. Only ever a start: it fills in an
// unsaved form, where it can be changed. A partner's surname is never
// guessed, here or in Gramps.
import { getToken } from "../auth/auth";
import { getDisplaySettings, loadDisplaySettings } from "./displaySettings";
import type { ParentRole } from "./familyLinks";
import { fetchPlainObject } from "./objectsApi";
import type { SurnameGuessing } from "./surnameGuessing";
import { PERSON_VIEW } from "./views";

type Surname = Record<string, unknown> & { surname?: string; primary?: boolean; origintype?: unknown };
/** A person's record, as much of it as matters here. */
export type NamedPerson = Record<string, unknown>;
/** The parts of a Name that a family shares. */
export type StartingName = Record<string, unknown> & { surname_list: Surname[] };

/** NameOriginType.PATRONYMIC and MATRONYMIC: made from the parent's own
 * given name, so never handed down. */
const FROM_GIVEN_NAME = new Set<unknown>(["Patronymic", "Matronymic", 5, 6]);

function originOf(s: Surname): unknown {
  const type = s.origintype as { value?: unknown } | string | undefined;
  return typeof type === "object" && type ? type.value : type;
}

const hasText = (s: Surname) => !!(s.surname?.trim() || (s.prefix as string | undefined)?.trim());

/** The same surnames with exactly one of them primary. */
function onePrimary(list: Surname[]): Surname[] {
  const at = Math.max(0, list.findIndex((s) => s.primary));
  return list.map((s, i) => ({ ...s, _class: "Surname", primary: i === at }));
}

/** What `person` shares with their parents and children: their surnames
 * without patronymics, and how the family is grouped and sorted. null when
 * there's no surname to share. */
function familyName(person: NamedPerson | null | undefined): StartingName | null {
  const name = person?.primary_name as Record<string, unknown> | undefined;
  const surnames = ((name?.surname_list as Surname[] | undefined) ?? []).filter((s) => hasText(s) && !FROM_GIVEN_NAME.has(originOf(s)));
  if (!name || !surnames.length) return null;
  const shared = Object.fromEntries(["famnick", "group_as", "sort_as"].filter((key) => name[key] !== undefined).map((key) => [key, name[key]]));
  return { ...shared, surname_list: onePrimary(surnames) };
}

/** A new child's name in the family of `father` and `mother`. */
export function childName(style: SurnameGuessing, father: NamedPerson | null, mother: NamedPerson | null): StartingName | null {
  if (style === "none") return null;
  const his = familyName(father);
  if (style === "father") return his;
  const hers = familyName(mother);
  if (!his || !hers) return his ?? hers;
  return { ...his, surname_list: onePrimary([{ ...his.surname_list[0], primary: true }, { ...hers.surname_list[0], primary: false }]) };
}

/** The name of a new father or mother of `child`; null when the child has
 * none to go by. */
export function parentName(style: SurnameGuessing, role: ParentRole, child: NamedPerson): StartingName | null {
  if (style === "none" || (style === "father" && role === "mother")) return null;
  const theirs = familyName(child);
  if (!theirs || style === "father") return theirs;
  const list = theirs.surname_list;
  return { ...theirs, surname_list: onePrimary([{ ...(role === "father" ? list[0] : list[list.length - 1]), primary: true }]) };
}

/** `name` with `start` put in, unless a surname was typed meanwhile. */
export function withStartingName(name: Record<string, unknown> | undefined, start: StartingName): Record<string, unknown> {
  const typed = ((name?.surname_list as Surname[] | undefined) ?? []).some(hasText);
  return typed ? { ...name } : { ...name, ...start };
}

/** Where a relative's record comes from: the server, unless a caller has
 * one that isn't saved yet. */
export type PersonSource = (handle: string) => Promise<NamedPerson | null>;
const fromServer: PersonSource = async (handle) => fetchPlainObject(await getToken(), PERSON_VIEW, handle);

async function currentStyle(): Promise<SurnameGuessing> {
  return (await loadDisplaySettings().catch(getDisplaySettings)).name.surnames;
}

/** childName() for parents known by handle. */
export async function loadChildName(parents: { father?: string | null; mother?: string | null }, person: PersonSource = fromServer): Promise<StartingName | null> {
  const style = await currentStyle();
  if (style === "none") return null;
  const load = (handle: string | null | undefined) => (handle ? person(handle) : null);
  const [father, mother] = await Promise.all([load(parents.father), style === "combined" ? load(parents.mother) : null]);
  return childName(style, father, mother);
}

/** parentName() from the first of `children` with a surname. */
export async function loadParentName(role: ParentRole, children: string[], person: PersonSource = fromServer): Promise<StartingName | null> {
  const style = await currentStyle();
  if (style === "none" || (style === "father" && role === "mother")) return null;
  for (const handle of children) {
    const child = await person(handle);
    const name = child && parentName(style, role, child);
    if (name) return name;
  }
  return null;
}
