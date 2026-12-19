// Adding parents, partners and children in plain words. In Gramps these
// are all memberships of a Family (father/mother, child_ref_list); these
// helpers make or change that Family so the person page can say "Add a
// father" instead of asking someone to build the Family first. Each is
// one request, so one transaction to undo. The Gramps Web API server
// updates each person's own family_list/parent_family_list to match.

import { attachRefListEntry, detachRefListEntry, setRefField } from "./refListApi";
import { createHandle, createObjects, fetchPlainObject } from "./objectsApi";
import { FAMILY_VIEW, PERSON_VIEW } from "./views";

/** Person.gender values. */
export const FEMALE = 0;
export const MALE = 1;

export type ParentRole = "father" | "mother";

function childRef(handle: string) {
  return { _class: "ChildRef", ref: handle, frel: "Birth", mrel: "Birth" };
}

/** Makes `parent` the father or mother of `child`: in `familyHandle` (a
 * family the child is already in, missing that parent), or else in a new
 * family holding just the two of them. */
export async function addParent(
  token: string, child: string, role: ParentRole, parent: string, familyHandle?: string,
): Promise<void> {
  const field = role === "father" ? "father_handle" : "mother_handle";
  if (familyHandle) {
    await setRefField(token, FAMILY_VIEW, familyHandle, field, parent);
    return;
  }
  await createObjects(token, [{
    _class: "Family", handle: createHandle(), [field]: parent, child_ref_list: [childRef(child)],
  }]);
}

/** Which of a new couple's family slots each takes: by their own genders,
 * since a family has nothing else to go by. Either can be moved in the
 * family's editor afterward. */
export function coupleSlots(person: string, personGender: unknown, partner: string, partnerGender: unknown) {
  const personIsMother = personGender === FEMALE || (personGender !== MALE && partnerGender === MALE);
  return personIsMother
    ? { father_handle: partner, mother_handle: person }
    : { father_handle: person, mother_handle: partner };
}

/** A new family for `person` and `partner`. */
export async function addPartner(token: string, person: string, personGender: unknown, partner: string): Promise<void> {
  const other = await fetchPlainObject(token, PERSON_VIEW, partner);
  await createObjects(token, [{
    _class: "Family", handle: createHandle(), ...coupleSlots(person, personGender, partner, other.gender),
  }]);
}

/** Adds `child` to `familyHandle`, or, with none, to a new family with
 * `parent` as its only parent so far. */
export async function addChild(
  token: string, child: string, familyHandle: string | null, parent: string, parentGender: unknown,
): Promise<void> {
  if (familyHandle) {
    await attachRefListEntry(token, FAMILY_VIEW, familyHandle, "child_ref_list", childRef(child));
    return;
  }
  const field = parentGender === FEMALE ? "mother_handle" : "father_handle";
  await createObjects(token, [{
    _class: "Family", handle: createHandle(), [field]: parent, child_ref_list: [childRef(child)],
  }]);
}

/** Takes `child` out of `familyHandle`'s children. Nobody is deleted. */
export async function removeChild(token: string, child: string, familyHandle: string): Promise<void> {
  await detachRefListEntry(token, FAMILY_VIEW, familyHandle, "child_ref_list", child);
}
