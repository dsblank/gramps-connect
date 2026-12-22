// What's selected on the Evidence Board, and how a click or a selection
// box changes it. Kept apart from the canvas so the rules can be tested.

/** One card, one yarn, two people (Ctrl/Cmd+click the second) to see how
 * they're related, or several cards and sticky notes at once ("group",
 * by their keys among the board's positions: a record handle, or a note's
 * stickyKey()) to move, resize or unpin together. */
export type BoardSelection =
  | { kind: "card"; id: string }
  | { kind: "yarn"; id: string }
  | { kind: "pair"; ids: [string, string] }
  | { kind: "sticky"; id: string }
  | { kind: "group"; ids: string[] }
  | null;

/** A sticky note's key among the board's positions (never a record handle). */
export const stickyKey = (id: string) => `sticky:${id}`;
export const isStickyKey = (key: string) => key.startsWith("sticky:");

/** The position keys (card handles, stickyKey()s) a selection covers. */
export function selectedKeys(selection: BoardSelection): string[] {
  switch (selection?.kind) {
    case "card":
      return [selection.id];
    case "sticky":
      return [stickyKey(selection.id)];
    case "pair":
    case "group":
      return [...selection.ids];
    default:
      return [];
  }
}

/** The selection for these position keys: one card or note, two people
 * (shown as how they're related), or a group to move, resize or unpin
 * together. `isPerson` says which keys are people's cards. */
export function selectionOf(keys: string[], isPerson: (key: string) => boolean): BoardSelection {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return null;
  if (unique.length === 1) return isStickyKey(unique[0]) ? { kind: "sticky", id: unique[0].slice("sticky:".length) } : { kind: "card", id: unique[0] };
  if (unique.length === 2 && unique.every(isPerson)) return { kind: "pair", ids: [unique[0], unique[1]] };
  return { kind: "group", ids: unique };
}

/** After a click on a card or note (`clicked`): with Ctrl/Cmd or Shift held
 * (`additive`), it's added to what's selected, or taken out if it was
 * there; without, it's selected on its own. */
export function afterClick(current: BoardSelection, clicked: BoardSelection, additive: boolean, isPerson: (key: string) => boolean): BoardSelection {
  if (!additive || (clicked?.kind !== "card" && clicked?.kind !== "sticky")) return clicked;
  const key = selectedKeys(clicked)[0];
  const keys = selectedKeys(current);
  return selectionOf(keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key], isPerson);
}

/** Whether a key press belongs to an open menu or dialog, which closes
 * itself on Escape: what's selected on the board then stays selected. */
export function inMenuOrDialog(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('[role="menu"], [role="dialog"]');
}
