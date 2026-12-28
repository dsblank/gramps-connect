// Marking someone's face in a photo straight from the full-size photo view
// (ImageLightbox), anywhere in the app outside the Evidence Board (which
// stages the same change as a loose end instead). It's written at once as
// ONE transaction, through the board's own save path, so it's one entry in
// History and the notice's Undo takes all of it back, including a person
// created for the face.
import { applyChanges, ChangeBuilder } from "./board/changes";
import { addMediaRef, newPerson, removeMediaRef, setMediaRegion, type Region } from "./board/links";
import { loadRecords, NAMESPACE, type GrampsClass, type Records } from "./board/records";
import { saveBoard, undoSave, type SavedBoard } from "./board/save";
import { titleOf } from "./board/view";

import { N_, t } from "../i18n/i18n";
/** Who the box is: someone in the tree, or a new person by name. */
export type FaceWho = { handle: string; label: string } | { first: string; surname: string; gender?: "F" | "M" | "U" };

export function faceWhoLabel(who: FaceWho): string {
  return "handle" in who ? who.label : [who.first, who.surname].filter(Boolean).join(" ");
}

/** Builds the change: `who` (made first, when new) is in photo `media`,
 * with their face at `rect`. `base` must hold an existing person's record. */
export function buildFace(b: ChangeBuilder, media: string, rect: number[], who: FaceWho): string {
  const person = "handle" in who ? who.handle : newPerson(b, { first: who.first, surname: who.surname, gender: who.gender });
  setMediaRegion(b, person, media, rect as Region);
  return person;
}

/** Writes the face now. Resolves to the saved transaction, for Undo. */
export async function markFaceNow(media: string, rect: number[], who: FaceWho): Promise<SavedBoard | null> {
  const base: Records = "handle" in who ? await loadRecords("Person", [who.handle]) : {};
  if ("handle" in who && !base[who.handle]) throw new Error(t("That person isn't in the tree any more, or you can't see them."));
  const b = new ChangeBuilder(base);
  const person = buildFace(b, media, rect, who);
  const change = b.change("face");
  const name = titleOf(person, applyChanges(base, [change]));
  return saveBoard(base, [change], `Identify in a photo: ${name}`);
}

/** What to do with a box already in an image: put it elsewhere, take it away
 * (the record keeps the image), or take the image off the record too. */
export type BoxChange = { rect: number[] } | "clear" | "detach";

/** The record class behind a region's `type` ("person"). */
export function regionClass(type: string): GrampsClass | null {
  const cls = type.charAt(0).toUpperCase() + type.slice(1);
  return cls in NAMESPACE ? (cls as GrampsClass) : null;
}

/** Builds the change. `base` must hold the record. */
export function buildBoxChange(b: ChangeBuilder, media: string, handle: string, change: BoxChange): void {
  if (change === "detach") removeMediaRef(b, handle, media);
  else setMediaRegion(b, handle, media, change === "clear" ? null : (change.rect as Region));
}

const BOX_MESSAGE = { move: "Change the box in an image", clear: "Remove the box in an image", detach: "Not in an image" };

/** Writes the change now. Resolves to the saved transaction, for Undo. */
export async function changeBoxNow(media: string, type: string, handle: string, change: BoxChange): Promise<SavedBoard | null> {
  const cls = regionClass(type);
  const base: Records = cls ? await loadRecords(cls, [handle]) : {};
  if (!base[handle]) throw new Error(t("That record isn't in the tree any more, or you can't see it."));
  const b = new ChangeBuilder(base);
  buildBoxChange(b, media, handle, change);
  return saveBoard(base, [b.change("box")], `${BOX_MESSAGE[typeof change === "string" ? change : "move"]}: ${titleOf(handle, base)}`);
}

/** What an image can be added to besides a person. */
export type ImageHolder = "Event" | "Place";
/** Said once it's done, here and on the board. */
export const IMAGE_ADDED: Record<ImageHolder, string> = { Event: N_("Image added to the event"), Place: N_("Image added to the place") };

/** Puts the image on a record of its own, unless it's there already. `base`
 * must hold the record. */
export function buildAddImage(b: ChangeBuilder, media: string, handle: string): void {
  const list = (b.get(handle)?.media_list ?? []) as { ref?: string }[];
  if (!list.some((m) => m.ref === media)) addMediaRef(b, handle, media);
}

/** Writes that now. Resolves to the saved transaction, for Undo. */
export async function addImageNow(media: string, cls: ImageHolder, handle: string): Promise<SavedBoard | null> {
  const base = await loadRecords(cls, [handle]);
  if (!base[handle]) throw new Error(t("That record isn't in the tree any more, or you can't see it."));
  const b = new ChangeBuilder(base);
  buildAddImage(b, media, handle);
  return saveBoard(base, [b.change("add image")], `Add an image to ${cls === "Event" ? "an event" : "a place"}: ${titleOf(handle, base)}`);
}

export { undoSave as undoMarkFace };
