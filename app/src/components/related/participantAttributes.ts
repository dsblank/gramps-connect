// What each participant of an event has recorded about their part in it (age,
// occupation, ...): the attributes on their own reference to the event. The
// Forms addon for Gramps keeps a form's answers there, one per column.
import type { ObjectDetail, RawRef } from "../../store/objectDetail";
import { attributeTypeLabel } from "../../store/familySearch";
import type { Attribute } from "../EmbeddedListFields";

/** The Forms addon's name for the attribute numbering the people on a form:
 * "Order" in the language Gramps was running in when the form was saved, so a
 * tree can have any of these (addons-source/Form/po). Spelled out rather than
 * translated here, as it's what is stored, whatever language the app is in. */
const ORDER_NAMES = new Set([
  "Order", "Ordre", "Rækkefølge", "Reihenfolge", "Ordenación", "Järjestys", "Rang", "סדר", "Redoslijed",
  "Ordine", "Volgorde", "Kolejność", "Ordem", "Порядок", "Poradie", "Ordning",
]);

/** The person's line on the form, if this is the attribute that says so. A
 * value that isn't a whole number is someone's own attribute of that name. */
function formLine(attr: Attribute): number | null {
  const value = (attr.value ?? "").trim();
  return ORDER_NAMES.has(attr.type ?? "") && /^\d+$/.test(value) ? Number(value) : null;
}

/** "Age: 34 · Occupation: Dressmaker", with 🔒 after a private one. */
function attributesText(attributes: Attribute[]): string {
  return attributes
    .filter((a) => (a.value ?? "").trim() && formLine(a) === null)
    .map((a) => `${attributeTypeLabel(a.type ?? "")}: ${(a.value ?? "").trim()}${a.private ? " 🔒" : ""}`)
    .join(" · ");
}

/** `participants` (the profile's people or families, each with its `handle`
 * and `role`) with the text of their attributes, in the order they're on the
 * form if they came from one.
 *
 * The profile has no attributes, but the same response has each participant's
 * whole record among the event's backlinks. Someone in the event twice (as
 * two roles) is in the profile once for each of their references, in the
 * order of their list, so the nth goes with the nth.
 *
 * `role` becomes the stored one ("Primary"): the profile's is already in the
 * app's language, so "Primary" couldn't be told apart to leave off the row.
 *
 * Forms numbers each section of a form from 1, and a section is a role, so
 * the order is within a role; roles stay in the order they were in. */
export function withAttributes<T extends { handle: string; role: string }>(
  detail: ObjectDetail,
  type: "person" | "family",
  participants: T[],
): (T & { attributes: string })[] {
  const records = (detail.extended?.backlinks as Record<string, ({ handle?: string; event_ref_list?: RawRef[] } | null)[]> | undefined)?.[type] ?? [];
  const refsOf = new Map(records.filter((r) => !!r).map((r) => [r.handle, (r.event_ref_list ?? []).filter((ref) => ref.ref === detail.handle)]));
  const seen = new Map<string, number>();
  const roles: string[] = [];
  const rows = participants.map((participant) => {
    const { handle } = participant;
    const nth = seen.get(handle) ?? 0;
    seen.set(handle, nth + 1);
    const ref = refsOf.get(handle)?.[nth] as (RawRef & { attribute_list?: Attribute[] }) | undefined;
    const role = ref?.role ?? participant.role;
    if (!roles.includes(role)) roles.push(role);
    const attributes = ref?.attribute_list ?? [];
    const line = attributes.map(formLine).find((n) => n !== null) ?? null;
    return { row: { ...participant, role, attributes: attributesText(attributes) }, line, role };
  });
  if (rows.some((r) => r.line !== null)) {
    // Anyone added to the event outside the form goes after those on it.
    const last = Number.MAX_SAFE_INTEGER;
    rows.sort((a, b) => roles.indexOf(a.role) - roles.indexOf(b.role) || (a.line ?? last) - (b.line ?? last));
  }
  return rows.map((r) => r.row);
}
