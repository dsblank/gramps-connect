// "Got a lead?" on the Evidence Board: a guide that turns one document or
// photo into records that cite it, by asking plain questions (what is it,
// where did it come from, who is in it, what was the occasion, what part
// did the others play). Pickers only, no AI.
//
// Every answer is staged as a loose end through these builders, like any
// other board action, so it shows on the board straight away and nothing
// reaches the tree until Save (the uploaded file itself is the exception:
// an upload always creates its Media record at once).
//
// Pure module: the records it reads are passed in, so the guide's UI loads
// what it needs (the Home person's family) and tests use small trees.
import type { ChangeBuilder } from "./changes";
import { applyDetails, type DetailValue } from "./citationDetails";
import { addEventRef, addMediaRef, addRepoRef, cite, linkParentChild, linkPartners, linkSiblings, newCitation, newEvent, newPerson, newPlace, newRepository, newSource, removeEventRef, setEventPlace } from "./links";
import { GENDER, isType, type GrampsRecord, type Records } from "./records";

import { N_ } from "../../i18n/i18n";
/** What the document is: its kinds, as chips; the chosen one prefills the title. */
export const DOC_KINDS = [N_("Photo"), N_("Birth certificate"), N_("Marriage certificate"), N_("Death certificate"), N_("Census page"), N_("Letter"), N_("Newspaper clipping"), N_("Other")];

/** What the file can be attached to: the source the document is, its
 * citation, the occasion it records, and the people in it. */
export type AttachTarget = "source" | "citation" | "event" | "people";
export const ATTACH_TARGETS: AttachTarget[] = ["source", "citation", "event", "people"];

/** Where the file goes for each kind of document, before anyone changes
 * it. A photo goes everywhere (it's a picture of these people at this
 * occasion); a record such as a census page or a certificate goes on its
 * citation only, so it doesn't become everyone's picture or fill their
 * galleries (#100). Kinds not listed, and no kind, go everywhere. */
const KIND_ATTACH: Record<string, AttachTarget[]> = {
  "Birth certificate": ["citation"],
  "Marriage certificate": ["citation"],
  "Death certificate": ["citation"],
  "Census page": ["citation"],
  "Newspaper clipping": ["citation"],
  Letter: ["source", "citation", "people"],
};

export function attachDefaults(kind: string | null): AttachTarget[] {
  return [...(kind && KIND_ATTACH[kind] ? KIND_ATTACH[kind] : ATTACH_TARGETS)];
}

/** The document a guide step works from: its file, its citation, and what
 * the file is attached to (everything, when not said). */
export interface LeadDoc {
  media: string | null;
  citation: string | null;
  attach?: AttachTarget[];
}

/** The file to attach to a record of kind `target`, or null. */
export function fileFor(lead: { media: string | null; attach?: AttachTarget[] }, target: AttachTarget): string | null {
  return lead.media && (!lead.attach || lead.attach.includes(target)) ? lead.media : null;
}

/** The occasions a document records, in plain words, with their Gramps
 * event type (CUSTOM ones carry their own name). */
export const OCCASIONS: { label: string; type: string; custom?: string }[] = [
  { label: N_("Wedding"), type: "MARRIAGE" },
  { label: N_("Birth"), type: "BIRTH" },
  { label: N_("Baptism"), type: "BAPTISM" },
  { label: N_("Graduation"), type: "GRADUATION" },
  { label: N_("Death"), type: "DEATH" },
  { label: N_("Funeral"), type: "BURIAL" },
  { label: N_("Census"), type: "CENSUS" },
  { label: N_("Reunion"), type: "CUSTOM", custom: "Reunion" },
  { label: N_("Other"), type: "CUSTOM" },
];

/** The occasion a kind of document is usually about, chosen ahead of time
 * on "What's the occasion?" (it can still be changed there). */
export const KIND_OCCASION: Record<string, string> = {
  "Birth certificate": "Birth",
  "Marriage certificate": "Wedding",
  "Death certificate": "Death",
  "Census page": "Census",
};

/** The part someone else played at the occasion, with its Gramps event role
 * (CUSTOM ones carry their own name) and how a loose end says it. */
export const PART_ROLES: { label: string; role: string; custom?: string; /** The staged change's wording, with {person} and {event}. */
  phrase: string; weddingOnly?: boolean }[] = [
  { label: N_("Witness"), role: "WITNESS", phrase: N_("{person} was a witness: {event}") },
  { label: N_("Bridesmaid"), role: "CUSTOM", custom: "Bridesmaid", phrase: N_("{person} was a bridesmaid: {event}"), weddingOnly: true },
  { label: N_("Best man"), role: "CUSTOM", custom: "Best man", phrase: N_("{person} was the best man: {event}"), weddingOnly: true },
  { label: N_("Guest"), role: "CUSTOM", custom: "Guest", phrase: N_("{person} was a guest: {event}") },
  { label: N_("Officiant"), role: "CLERGY", phrase: N_("{person} was the officiant: {event}") },
  { label: N_("Family Member"), role: "FAMILY", phrase: N_("{person} was there as family: {event}") },
  { label: N_("Other"), role: "UNKNOWN", phrase: N_("{person} was there: {event}") },
];

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const childrenOf = (f: GrampsRecord | undefined): string[] =>
  Array.isArray(f?.child_ref_list) ? (f!.child_ref_list as { ref?: string }[]).map((c) => c.ref).filter((h): h is string => !!h) : [];
const parentsOf = (f: GrampsRecord | undefined): string[] =>
  [f?.father_handle, f?.mother_handle].filter((h): h is string => typeof h === "string" && !!h);

/** Handles to load, round by round, to work out the Home person's close
 * family: the person, then their families, then those families' people,
 * then the parents' own parent families and their people. */
export function familyToLoad(home: string, records: Records): string[] {
  const want = new Set<string>([home]);
  const h = records[home];
  if (h) {
    for (const f of [...list(h.parent_family_list), ...list(h.family_list)]) {
      want.add(f);
      const fam = records[f];
      for (const p of [...parentsOf(fam), ...childrenOf(fam)]) want.add(p);
    }
    for (const f of list(h.parent_family_list)) {
      for (const parent of parentsOf(records[f])) {
        for (const gf of list(records[parent]?.parent_family_list)) {
          want.add(gf);
          for (const p of [...parentsOf(records[gf]), ...childrenOf(records[gf])]) want.add(p);
        }
      }
    }
  }
  return [...want].filter((x) => !records[x]);
}

/** How someone is related to the Home person, as a key for a translated
 * label ("Your mother"). */
export type RelativeKey =
  | "You" | "Your father" | "Your mother" | "Your parent" | "Your brother" | "Your sister" | "Your sibling"
  | "Your partner" | "Your son" | "Your daughter" | "Your child" | "Your grandfather" | "Your grandmother"
  | "Your grandparent" | "Your uncle" | "Your aunt" | "Your aunt or uncle";

const gendered = (r: GrampsRecord | undefined, m: RelativeKey, f: RelativeKey, u: RelativeKey): RelativeKey =>
  r?.gender === GENDER.MALE ? m : r?.gender === GENDER.FEMALE ? f : u;

/** The Home person and their close family (parents, siblings, partners,
 * children, grandparents, aunts and uncles), closest first, from the
 * records loaded. Also their parents, for "X's sibling" choices. */
export function relativesOf(home: string, records: Records): { list: { handle: string; rel: RelativeKey }[]; parents: string[] } {
  const out: { handle: string; rel: RelativeKey }[] = [];
  const seen = new Set<string>();
  const add = (h: string | undefined, rel: RelativeKey) => {
    if (h && records[h] && !seen.has(h)) {
      seen.add(h);
      out.push({ handle: h, rel });
    }
  };
  const me = records[home];
  if (!me) return { list: out, parents: [] };
  add(home, N_("You"));
  const parents: string[] = [];
  for (const f of list(me.parent_family_list)) {
    const fam = records[f];
    if (fam?.father_handle) add(fam.father_handle as string, N_("Your father"));
    if (fam?.mother_handle) add(fam.mother_handle as string, N_("Your mother"));
    parents.push(...parentsOf(fam));
    for (const c of childrenOf(fam)) add(c, gendered(records[c], N_("Your brother"), N_("Your sister"), N_("Your sibling")));
  }
  for (const f of list(me.family_list)) {
    const fam = records[f];
    for (const p of parentsOf(fam)) add(p, N_("Your partner"));
    for (const c of childrenOf(fam)) add(c, gendered(records[c], N_("Your son"), N_("Your daughter"), N_("Your child")));
  }
  for (const parent of parents) {
    for (const gf of list(records[parent]?.parent_family_list)) {
      const fam = records[gf];
      for (const p of parentsOf(fam)) add(p, gendered(records[p], N_("Your grandfather"), N_("Your grandmother"), N_("Your grandparent")));
      for (const c of childrenOf(fam)) if (c !== parent) add(c, gendered(records[c], N_("Your uncle"), N_("Your aunt"), N_("Your aunt or uncle")));
    }
  }
  return { list: out, parents };
}

/** A way a new person found in the document could be related, to tie
 * them in: "Anna's parent", "John's sibling", "Ruth's partner". */
export interface RelationChoice {
  /** The person they're related to, and how ("parent" of them, etc.). */
  to: string;
  how: "parent" | "sibling" | "child" | "partner";
  build: (b: ChangeBuilder) => void;
}

/** The ways new person `x` can be tied in: a parent, child, sibling or
 * partner of anyone else in the document (`others`), of the Home person,
 * or of the Home person's parents -- in that order, each person once. A
 * child of someone with a partner goes into their family (linkParentChild). */
export function relationChoices(home: string | null, x: string, others: string[], records: Records): RelationChoice[] {
  const targets: string[] = [];
  const add = (q: string | null | undefined) => {
    if (q && q !== x && records[q] && !targets.includes(q)) targets.push(q);
  };
  for (const q of others) add(q);
  if (home) {
    add(home);
    for (const p of relativesOf(home, records).parents) add(p);
  }
  return targets.flatMap((q): RelationChoice[] => [
    { to: q, how: "child", build: (b) => void linkParentChild(b, q, x) },
    { to: q, how: "parent", build: (b) => void linkParentChild(b, x, q) },
    { to: q, how: "sibling", build: (b) => void linkSiblings(b, x, q) },
    { to: q, how: "partner", build: (b) => void linkPartners(b, x, q) },
  ]);
}

/** Handles to load, round by round, for closeFamilyOf(): the person, their
 * families, and those families' people. */
export function closeFamilyToLoad(person: string, records: Records): string[] {
  const want = new Set<string>([person]);
  const r = records[person];
  if (r) {
    for (const f of [...list(r.parent_family_list), ...list(r.family_list)]) {
      want.add(f);
      for (const p of [...parentsOf(records[f]), ...childrenOf(records[f])]) want.add(p);
    }
  }
  return [...want].filter((h) => !records[h]);
}

/** Someone's parents, siblings, partners and children, from the records
 * loaded, with what each is to them ("father", "sister", ...). */
export function closeFamilyOf(person: string, records: Records): { handle: string; word: string }[] {
  const out: { handle: string; word: string }[] = [];
  const add = (h: string, word: string) => {
    if (h !== person && records[h] && !out.some((o) => o.handle === h)) out.push({ handle: h, word });
  };
  const word = (h: string, m: string, f: string, u: string) =>
    records[h]?.gender === GENDER.MALE ? m : records[h]?.gender === GENDER.FEMALE ? f : u;
  const r = records[person];
  if (!r) return out;
  for (const f of list(r.parent_family_list)) {
    for (const p of parentsOf(records[f])) add(p, word(p, "father", "mother", "parent"));
    for (const c of childrenOf(records[f])) add(c, word(c, "brother", "sister", "sibling"));
  }
  for (const f of list(r.family_list)) {
    for (const p of parentsOf(records[f])) add(p, "partner");
    for (const c of childrenOf(records[f])) add(c, word(c, "son", "daughter", "child"));
  }
  return out;
}

/** An event already in the tree that may be the occasion the document
 * records: the couple's wedding (from a family with both), or someone's
 * own (primary) event of that type. `records` must hold the people, their
 * families and their events. */
export function existingEvent(occasion: { type: string; custom?: string }, who1: string | null, who2: string | null, records: Records): { event: string; family?: string } | null {
  if (occasion.type === "CUSTOM") return null;
  const ofType = (h: string) => isType(records[h]?.type, "EventType", occasion.type);
  const evRefs = (r: GrampsRecord | undefined) => (Array.isArray(r?.event_ref_list) ? (r!.event_ref_list as { ref: string; role?: unknown }[]) : []);
  if (occasion.type === "MARRIAGE") {
    if (!who1 || !who2) return null;
    for (const f of list(records[who1]?.family_list)) {
      const fam = records[f];
      if (!fam || !parentsOf(fam).includes(who2)) continue;
      const hit = evRefs(fam).find((r) => ofType(r.ref));
      if (hit) return { event: hit.ref, family: f };
    }
    return null;
  }
  if (!who1) return null;
  const hit = evRefs(records[who1]).find((r) => ofType(r.ref) && isType(r.role, "EventRoleType", "PRIMARY"));
  return hit ? { event: hit.ref } : null;
}

/** Events to load for existingEvent(): those of `who1` and of the
 * families they're a parent in. */
export function eventsToLoad(who1: string | null, records: Records): string[] {
  if (!who1) return [];
  const evs = (r: GrampsRecord | undefined) => (Array.isArray(r?.event_ref_list) ? (r!.event_ref_list as { ref: string }[]).map((x) => x.ref) : []);
  const out = [...evs(records[who1]), ...list(records[who1]?.family_list).flatMap((f) => evs(records[f]))];
  return out.filter((h) => !records[h]);
}

// --- the changes each step makes ------------------------------------------------

/** "What is it?", part of a source already in the tree: a new citation of
 * `source` (`page`: where in it), with the file attached to the citation
 * only -- the source stands for the whole census or register, not this page. */
export function addLeadCitation(b: ChangeBuilder, source: string, page: string, media: string | null, attach?: AttachTarget[], details: DetailValue[] = []): string {
  const citation = newCitation(b, source, page);
  // The source is someone else's record already in the tree: only the citation's details.
  applyDetails(b, { source: null, citation }, details);
  const file = fileFor({ media, attach }, "citation");
  if (file) addMediaRef(b, citation, file);
  return citation;
}

/** "What is it?": the source the document is, and a citation of it that
 * every fact from it will cite. The file (if any) goes on each of them
 * that `attach` names (both, when not said). `details`: "More details for
 * the citation"; `format`: the citation format chosen for the source, when
 * it isn't the tree's own. */
export function addLeadSource(
  b: ChangeBuilder,
  title: string,
  media: string | null,
  attach?: AttachTarget[],
  details: DetailValue[] = [],
  format: string | null = null,
): { source: string; citation: string } {
  const source = newSource(b, title);
  const citation = newCitation(b, source);
  applyDetails(b, { source, citation }, details, format);
  const onSource = fileFor({ media, attach }, "source");
  const onCitation = fileFor({ media, attach }, "citation");
  if (onSource) addMediaRef(b, source, onSource);
  if (onCitation) addMediaRef(b, citation, onCitation);
  return { source, citation };
}

/** "Where did you get it?": where the source is kept, a repository in the
 * tree or a new one (a family collection, unless said otherwise). */
export function addLeadRepository(b: ChangeBuilder, source: string, repo: { handle: string } | { name: string }): string {
  const handle = "handle" in repo ? repo.handle : newRepository(b, repo.name, "COLLECTION");
  addRepoRef(b, source, handle);
  return handle;
}

/** "Who is in it?": someone in the tree, or a new person, now in the
 * photo (when there's one, and it goes on people) and citing the document. */
export function addLeadPerson(b: ChangeBuilder, lead: LeadDoc, who: { handle: string } | { first: string; surname: string; gender: "F" | "M" | "U" }): string {
  const person = "handle" in who ? who.handle : newPerson(b, who);
  const record = b.get(person);
  const has = (field: string, h: string) => Array.isArray(record?.[field]) && (record![field] as unknown[]).some((x) => x === h || (x as { ref?: string })?.ref === h);
  const file = fileFor(lead, "people");
  if (file && !has("media_list", file)) addMediaRef(b, person, file);
  if (lead.citation && !has("citation_list", lead.citation)) cite(b, person, lead.citation);
  return person;
}

/** "What's the occasion?", when it's already in the tree: the document
 * becomes evidence for it. Nothing else about it changes. */
export function citeExistingEvent(b: ChangeBuilder, event: string, lead: LeadDoc): void {
  if (lead.citation) cite(b, event, lead.citation);
  const file = fileFor(lead, "event");
  if (file) addMediaRef(b, event, file);
}

/** "What's the occasion?", when it's new: the event, citing the document,
 * with its date and place, tied to the couple's family (a wedding; the
 * family is made if there isn't one) or to the person whose it is. */
export function addLeadEvent(
  b: ChangeBuilder,
  lead: LeadDoc,
  occasion: { type: string; custom?: string },
  fields: { who1: string | null; who2: string | null; date: Record<string, unknown> | null; place: { handle: string } | { name: string } | null; otherName?: string },
): { event: string; family?: string; place?: string } {
  // "Other" with nothing typed for what it was: Gramps' own Unknown type,
  // rather than a custom type with no name.
  const custom = occasion.type === "CUSTOM" ? (occasion.custom ?? fields.otherName?.trim() ?? "") : undefined;
  const type = occasion.type === "CUSTOM" && !custom ? "UNKNOWN" : occasion.type;
  const event = newEvent(b, type, { ...(fields.date ? { date: fields.date } : {}), ...(custom ? { custom } : {}) });
  let place: string | undefined;
  if (fields.place) {
    place = "handle" in fields.place ? fields.place.handle : newPlace(b, fields.place.name);
    setEventPlace(b, event, place);
  }
  citeExistingEvent(b, event, lead);
  if (occasion.type === "MARRIAGE" && fields.who1 && fields.who2 && fields.who1 !== fields.who2) {
    const family = linkPartners(b, fields.who1, fields.who2);
    addEventRef(b, family, event);
    return { event, family, place };
  }
  if (fields.who1) addEventRef(b, fields.who1, event);
  return { event, place };
}

/** "What part did the others play?": `person`'s role at `event`, replacing
 * the one given before, if any. */
export function setLeadRole(b: ChangeBuilder, person: string, event: string, role: { role: string; custom?: string }, hadRole: boolean): void {
  if (hadRole) removeEventRef(b, person, event);
  addEventRef(b, person, event, role.role, role.custom ?? "");
}
