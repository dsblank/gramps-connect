// What a citation says, fact by fact (#82), and what type of source it is.
//
// A citation can hold several facts, each with its own kind of information
// and evidence: a death certificate has primary information about the death
// and secondary information about the birth. So each fact is one "Fact"
// attribute on the citation, repeated as needed, and its value holds the
// fact and, optionally, the rest:
//
//   Fact = "Birth date; Secondary; Direct"
//   Fact = "Parents (I0012, I0013); Secondary; Direct; Low"
//
// The words for information, evidence and confidence don't overlap, so they
// need no labels and may come in any order. They are always stored in
// English and translated when shown, so a tree shared between languages
// still searches the same way. People are named by Gramps ID, which is
// readable in Gramps desktop.
//
// "Source type" (Original, Derivative, Authored) is an ordinary attribute
// on the source; one on a citation overrides its source's.
import shapes from "../../data/grampsRecordShapes.json";
import { N_, t, tx } from "../../i18n/i18n";
import { CONFIDENCE_LABELS } from "../citationFormat";
import { blank, type GrampsRecord, type Records } from "./records";
import { titleOf, typeName, whatsMissing } from "./view";

export const FACT_ATTRIBUTE = "Fact";
/** The people it names were living on the citation's date, or had died by
 * then; estimated dates go by these (store/lifeEstimate/alive.ts). */
export const ALIVE_FACT = "Alive";
export const DECEASED_FACT = "Deceased";
export const SOURCE_TYPE_ATTRIBUTE = "Source type";

export const INFORMATION = ["Primary", "Secondary", "Undetermined"] as const;
export const EVIDENCE = ["Direct", "Indirect", "Negative"] as const;
export const SOURCE_TYPES = ["Original", "Derivative", "Authored"] as const;

export interface Fact {
  /** What it says something about, in English when it's a known fact
   * ("Birth date"), else as typed. */
  name: string;
  /** Gramps IDs of the people it's about, when it names them. */
  people: string[];
  /** One of INFORMATION, EVIDENCE and CONFIDENCE_LABELS, or "". */
  information: string;
  evidence: string;
  confidence: string;
}

type Attribute = { type?: { string?: string } | string; value?: unknown };
const listOf = (v: unknown): Attribute[] => (Array.isArray(v) ? (v as Attribute[]) : []);
const nameOf = (a: Attribute) => (typeof a.type === "string" ? a.type : a.type?.string ?? "");
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const match = (words: readonly string[], text: string) => words.find((w) => same(w, text)) ?? "";

/** Kept, but marked as probably wrong: estimated dates leave it out. */
export const isDoubtful = (fact: Fact): boolean => fact.confidence === "Low" || fact.confidence === "Very Low";

// --- the stored value ---------------------------------------------------------

/** Looks like a Gramps ID: one word with a digit in it. */
const ID = /^[^\s,;()]*\d[^\s,;()]*$/;

/** Reads a "Fact" value. A part that isn't one of the known words stays
 * with the fact's name, so nothing typed elsewhere is lost. */
export function parseFact(value: string): Fact {
  const fact: Fact = { name: "", people: [], information: "", evidence: "", confidence: "" };
  // The labelled form from #82: "Fact:Death,Information:Primary,Evidence:Direct".
  const labelled = /^\s*fact\s*:/i.test(value);
  const parts = value
    .split(labelled ? /[;,](?![^(]*\))/ : ";")
    .map((p) => (labelled ? p.replace(/^\s*(fact|information|evidence|confidence)\s*:/i, "") : p).trim())
    .filter(Boolean);
  const name: string[] = [];
  parts.forEach((part, i) => {
    if (i > 0) {
      for (const [key, words] of [["information", INFORMATION], ["evidence", EVIDENCE], ["confidence", CONFIDENCE_LABELS]] as const) {
        const word = match(words, part);
        if (word && !fact[key]) {
          fact[key] = word;
          return;
        }
      }
    }
    name.push(part);
  });
  fact.name = name.join("; ");
  const who = /^(.*?)\s*\(([^()]*)\)$/.exec(fact.name);
  if (who?.[1]) {
    const ids = who[2].split(",").map((s) => s.trim());
    if (ids.every((id) => ID.test(id))) {
      fact.name = who[1];
      fact.people = ids;
    }
  }
  return fact;
}

export function formatFact(fact: Fact): string {
  const name = fact.people.length ? `${fact.name} (${fact.people.join(", ")})` : fact.name;
  return [name, fact.information, fact.evidence, fact.confidence].filter(Boolean).join("; ");
}

// --- on the records -------------------------------------------------------------

/** A citation's facts, each with its place in `attribute_list`. */
export function factsOf(citation: GrampsRecord | undefined): { index: number; fact: Fact }[] {
  return listOf(citation?.attribute_list).flatMap((a, index) => {
    if (nameOf(a) !== FACT_ATTRIBUTE || typeof a.value !== "string") return [];
    const fact = parseFact(a.value);
    return fact.name ? [{ index, fact }] : [];
  });
}

const newAttribute = (name: string, value: string) =>
  // Gramps' SrcAttributeType has no built-in values: every name is Custom (0).
  blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: 0, string: name }, value });

/** `list` with the attribute at `index` saying `fact` (null removes it);
 * without an index, with the fact added. Other attributes stay as they are. */
export function withFact(list: unknown, index: number | null, fact: Fact | null): unknown[] {
  const now = listOf(list);
  if (index === null) return fact ? [...now, newAttribute(FACT_ATTRIBUTE, formatFact(fact))] : now;
  return now.flatMap((a, i) => (i !== index ? [a] : fact ? [{ ...a, value: formatFact(fact) }] : []));
}

/** The record's own "Source type", or "". */
export function sourceTypeOf(record: GrampsRecord | undefined): string {
  const value = listOf(record?.attribute_list).find((a) => nameOf(a) === SOURCE_TYPE_ATTRIBUTE)?.value;
  const text = typeof value === "string" ? value.trim() : "";
  return match(SOURCE_TYPES, text) || text;
}

/** `list` with its "Source type" set to `value` ("" removes it). */
export function withSourceType(list: unknown, value: string): unknown[] {
  const now = listOf(list);
  const at = now.findIndex((a) => nameOf(a) === SOURCE_TYPE_ATTRIBUTE);
  if (!value) return now.filter((a) => nameOf(a) !== SOURCE_TYPE_ATTRIBUTE);
  if (at < 0) return [...now, newAttribute(SOURCE_TYPE_ATTRIBUTE, value)];
  return now.map((a, i) => (i === at ? { ...a, value } : a));
}

// --- names ----------------------------------------------------------------------

const EVENT_TYPES = Object.entries((shapes.type_names as Record<string, Record<string, string>>).EventType)
  .filter(([code]) => Number(code) > 0)
  .map(([, name]) => name);

/** Facts that aren't an event's date or place. */
const OTHER_FACTS = [N_("Name"), N_("Age"), N_("Parents"), N_("Spouse"), N_("Occupation"), N_("Residence"), N_("Alive"), N_("Deceased")];
/** Events most documents tell about, offered on every citation. */
const COMMON_EVENTS = ["Birth", "Baptism", "Marriage", "Death", "Burial"];

const dateOf = (event: string) => `${event} date`;
const placeOf = (event: string) => `${event} place`;

/** A fact's name in the app's language; one that isn't known, as typed. */
export function factLabel(name: string): string {
  if (OTHER_FACTS.some((f) => f === name)) return t(name);
  for (const event of EVENT_TYPES) {
    if (name === dateOf(event)) return t("{event} date").replace("{event}", t(event));
    if (name === placeOf(event)) return t("{event} place").replace("{event}", t(event));
  }
  return name;
}

/** What to store for a name as typed: a known fact's English name whether
 * it was typed in English or in the app's language, else the text itself. */
export function factName(typed: string): string {
  const text = typed.trim();
  const known = [...OTHER_FACTS, ...EVENT_TYPES.flatMap((e) => [dateOf(e), placeOf(e)])];
  return known.find((n) => same(n, text)) ?? known.find((n) => same(factLabel(n), text)) ?? text;
}

/** Fact names to offer for a citation: first the dates and places of the
 * events it's tied to (among `records`), oldest event first and undated
 * ones last, then the usual ones. */
export function factSuggestions(citation: string, records: Records): { tied: string[]; other: string[] } {
  const when = (r: GrampsRecord) => Number((r.date as { sortval?: unknown } | undefined)?.sortval) || Infinity;
  const events = Object.values(records).filter((r) => r._class === "Event" && Array.isArray(r.citation_list) && r.citation_list.includes(citation));
  const tied = new Set<string>();
  for (const r of events.sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0))) {
    const event = typeName(r.type, "EventType");
    if (event) tied.add(dateOf(event)).add(placeOf(event));
  }
  const other = [...COMMON_EVENTS.flatMap((e) => [dateOf(e), placeOf(e)]), ...OTHER_FACTS];
  return { tied: [...tied], other: other.filter((n) => !tied.has(n)) };
}

/** The people a fact names, by name where the board has them loaded. */
export function peopleLabel(fact: Fact, records: Records): string {
  const all = Object.values(records);
  return fact.people
    .map((id) => {
      const person = all.find((r) => r._class === "Person" && r.gramps_id === id);
      return person ? titleOf(person.handle, records) : id;
    })
    .join(", ");
}

/** A stored word in the app's language. These mean something particular in
 * weighing evidence, so they're translated apart from the same words
 * elsewhere (Gramps' "Primary" is an event role). */
export function evidenceWord(word: string): string {
  switch (word) {
    case "Primary": return tx("evidence analysis", "Primary");
    case "Secondary": return tx("evidence analysis", "Secondary");
    case "Undetermined": return tx("evidence analysis", "Undetermined");
    case "Direct": return tx("evidence analysis", "Direct");
    case "Indirect": return tx("evidence analysis", "Indirect");
    case "Negative": return tx("evidence analysis", "Negative");
    case "Original": return tx("evidence analysis", "Original");
    case "Derivative": return tx("evidence analysis", "Derivative");
    case "Authored": return tx("evidence analysis", "Authored");
    default: return t(word); // a confidence level, or a source type of someone's own
  }
}

/** The record's source type, or for a citation without its own, its source's. */
export function effectiveSourceType(record: GrampsRecord | undefined, records: Records): string {
  return sourceTypeOf(record) || (record?._class === "Citation" ? sourceTypeOf(records[String(record.source_handle ?? "")]) : "");
}

/** A stored word in running text: "primary information", "low confidence". */
export function evidencePhrase(word: string): string {
  switch (word) {
    case "Primary": return t("primary information");
    case "Secondary": return t("secondary information");
    case "Undetermined": return t("undetermined information");
    case "Direct": return t("direct evidence");
    case "Indirect": return t("indirect evidence");
    case "Negative": return t("negative evidence");
    case "Original": return t("original source");
    case "Derivative": return t("derivative source");
    case "Authored": return t("authored source");
    case "Very Low": return t("very low confidence");
    case "Low": return t("low confidence");
    case "Normal": return t("normal confidence");
    case "High": return t("high confidence");
    case "Very High": return t("very high confidence");
    default: return word; // a source type of someone's own
  }
}

/** A fact's name and who it's about: "Parents (Ann Lee, Tom Lee)". */
export function factTitle(fact: Fact, records: Records): string {
  const label = factLabel(fact.name);
  return fact.people.length ? `${label} (${peopleLabel(fact, records)})` : label;
}

/** What a fact rests on, in words: "secondary information, direct evidence". */
export function factPhrase(fact: Fact): string {
  return [fact.information, fact.evidence, fact.confidence].filter(Boolean).map(evidencePhrase).join(", ");
}

/** Gramps IDs of the people an event belongs to: whoever has it, and both
 * partners of a family that does. */
function peopleOfEvent(handle: string, records: Records): Set<string> {
  const out = new Set<string>();
  const add = (p: unknown) => typeof p === "string" && records[p]?.gramps_id && out.add(records[p].gramps_id);
  for (const r of Object.values(records)) {
    if (!Array.isArray(r.event_ref_list) || !r.event_ref_list.some((e) => (e as { ref?: unknown }).ref === handle)) continue;
    if (r._class === "Person") add(r.handle);
    if (r._class === "Family") for (const p of [r.father_handle, r.mother_handle]) add(p);
  }
  return out;
}

/** What better evidence an event's date and place still need: first-hand
 * information when all its facts have is secondary, direct evidence when
 * they're all indirect or negative. Only from what someone said about each
 * of them: a fact with its information or evidence left open, and an event
 * with a citation that isn't loaded (or is private), are never faulted. A
 * fact naming other people isn't about this event. */
export function weakEvidence(event: GrampsRecord | undefined, records: Records): string[] {
  if (event?._class !== "Event") return [];
  const citations = (Array.isArray(event.citation_list) ? (event.citation_list as string[]) : []).map((h) => records[h]);
  if (!citations.length || citations.some((c) => !c)) return [];
  const type = typeName(event.type, "EventType");
  const facts = citations.flatMap((c) => factsOf(c).map((f) => f.fact));
  if (!type || !facts.length) return [];
  const people = peopleOfEvent(event.handle, records);
  const about = (name: string) => facts.filter((f) => same(f.name, name) && (!f.people.length || f.people.some((id) => people.has(id))));
  const out: string[] = [];
  for (const [name, primary, direct] of [
    [dateOf(type), N_("first-hand information on the date"), N_("direct evidence for the date")],
    [placeOf(type), N_("first-hand information on the place"), N_("direct evidence for the place")],
  ]) {
    const found = about(name);
    if (!found.length) continue;
    if (found.every((f) => f.information === "Secondary")) out.push(primary);
    if (found.every((f) => f.evidence === "Indirect" || f.evidence === "Negative")) out.push(direct);
  }
  return out;
}

/** "What's next?" for a record: what's missing (view.ts), then what needs
 * better evidence. English phrases, translated by the caller. */
export function whatsNext(record: GrampsRecord | undefined, records: Records): string[] {
  return [...whatsMissing(record, records), ...weakEvidence(record, records)];
}
