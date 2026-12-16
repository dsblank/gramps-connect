// Titles below an edited place follow the edit. Renaming a place (or
// changing its other names, its type or its enclosing places) changes the
// title the place format builds for every place inside it: rename
// "Illinois Territory" to "Illinois", and "Springfield, Sangamon,
// Illinois Territory" is out of date. Places whose stored title was the
// built one get it rebuilt, as a move in the Places hierarchy already does
// (placeMoves.ts's titleUpdatesBelow); a title typed by hand, a blank one
// or one that's just the name is left alone.
//
// The place itself is saved by its own PUT (the editor's record shape,
// which /api/transactions/ can't take as it is), so the titles below are a
// second transaction right after it, with their own Undo notice. The
// work is split around the save: prepareTitlesBelow() reads what to change
// while the Places cache still has the place as it was, and the function
// it hands back saves those titles once the place's own save went through.
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { showUndoNotice } from "../components/undoNotice";
import { notifications } from "@mantine/notifications";
import { titleUpdatesBelow } from "./placeMoves";
import { getViewStore } from "./registry";
import { postTransaction, type TransactionItem } from "./transactionsApi";
import { t } from "../i18n/i18n";

export interface PlaceChange {
  handle: string;
  /** The place as it was read. */
  before: Record<string, unknown>;
  /** The place as it's about to be saved. */
  after: Record<string, unknown>;
}

/** What a place's built title, and so the titles below it, are made of. */
const TITLE_FIELDS = ["name", "alt_names", "place_type", "placeref_list"];

/** Whether `change` can change the titles built for places below it. */
export function changesTitlesBelow({ before, after }: Pick<PlaceChange, "before" | "after">): boolean {
  return TITLE_FIELDS.some((f) => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null));
}

const NOTHING = async () => {};

/** Call before saving `changes`. Resolves to the function to call once
 * they're saved, which saves the rebuilt titles below as one transaction
 * and shows a notice with Undo. Neither ever rejects: titles that can't be
 * worked out or saved are left as they were (with a notice for the
 * latter), since the place itself is saved either way. */
export async function prepareTitlesBelow(changes: PlaceChange[]): Promise<() => Promise<void>> {
  const relevant = changes.filter(changesTitlesBelow);
  if (!relevant.length || !canChangeData()) return NOTHING;
  let items: TransactionItem[];
  try {
    items = await titleUpdatesBelow(new Map(relevant.map((c) => [c.handle, c.after])));
  } catch {
    return NOTHING;
  }
  if (!items.length) return NOTHING;
  return () => saveTitlesBelow(items);
}

async function saveTitlesBelow(items: TransactionItem[]): Promise<void> {
  const store = getViewStore("place");
  const message = `Update ${items.length} place titles below an edited place`;
  try {
    const transaction = await postTransaction(items, { message });
    store.requeryDebounced();
    showUndoNotice({
      message: items.length === 1
        ? t("Updated the title of 1 place inside it.")
        : t("Updated the titles of {count} places inside it.").replace("{count}", items.length.toLocaleString()),
      transaction,
      undoMessage: `Undo: ${message}`,
      undoneMessage: t("Place titles put back."),
      conflictMessage: t("One of these places was changed since, so the titles weren't put back."),
      onUndone: () => store.requeryDebounced(),
    });
  } catch (err) {
    notifications.show({
      color: "red",
      title: t("Saved, but the titles of the places inside it weren't updated"),
      message: err instanceof Error ? err.message : String(err),
    });
  }
}
