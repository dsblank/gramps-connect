// "Got a lead?" started from a Media file (#126): the file's own panel opens
// a new Evidence Board with the guide already on that file, so someone who
// has the photo or document in the tree already doesn't start by finding it
// again. The hand-off is kept in memory only until the board picks it up;
// from then on the guide is saved with the board's draft like any other.
import { BOARD_KEY, formatHash, newBoardHandle } from "../../hash";

const pending = new Map<string, string>();

/** Opens a new board whose "Got a lead?" starts on Media `media`. */
export function startLeadFromMedia(media: string): void {
  const handle = newBoardHandle();
  pending.set(handle, media);
  window.location.hash = formatHash({ viewKey: BOARD_KEY, handle });
}

/** The Media handle a board opened by startLeadFromMedia() should start
 * its guide on, once: null for any other board, or when already taken. */
export function takeLeadMedia(caseKey: string): string | null {
  const media = pending.get(caseKey) ?? null;
  pending.delete(caseKey);
  return media;
}
