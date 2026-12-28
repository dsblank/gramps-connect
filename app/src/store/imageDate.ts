// Saving when an image was made, as typed in "Who is this?" on the full-size
// view, to the image's own date. One transaction, with the board's save path
// (as markFace.ts), so the notice's Undo puts the old date back.
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { t } from "../i18n/i18n";
import { applyChanges, ChangeBuilder } from "./board/changes";
import { loadRecords } from "./board/records";
import { saveBoard, undoSave, type SavedBoard } from "./board/save";
import { titleOf } from "./board/view";

/** `date` in the form records are stored in. One read with a record from the
 * REST API (an event's, offered for the image) has no `_class`, which the
 * server refuses to save, and a `year` worked out from it. */
export function storedDate(date: GrampsDate): GrampsDate {
  const { year: _year, ...stored } = date as GrampsDate & { year?: number };
  return { ...stored, _class: "Date" } as GrampsDate;
}

/** Resolves to the saved transaction, for Undo, and the date it replaced. */
export async function saveImageDate(media: string, date: GrampsDate): Promise<{ saved: SavedBoard | null; before: GrampsDate | null }> {
  const base = await loadRecords("Media", [media]);
  if (!base[media]) throw new Error(t("That record isn't in the tree any more, or you can't see it."));
  const b = new ChangeBuilder(base);
  b.set(media, "date", storedDate(date));
  const change = b.change("date");
  const saved = await saveBoard(base, [change], `Date an image: ${titleOf(media, applyChanges(base, [change]))}`);
  return { saved, before: (base[media].date as GrampsDate | undefined) ?? null };
}

export { undoSave as undoImageDate };
