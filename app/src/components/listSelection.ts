// Selecting several records in a list, the same in the table (DataTable.tsx)
// and the cards (CardList.tsx): Ctrl/Cmd+click, Shift+click and Ctrl/Cmd+A.
import { useEffect } from "react";
import { noteMultiSelectUsed } from "../store/rowHint";
import type { ViewStore } from "../store/viewStore";

type Modifiers = { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean };

/** A click on the record at `index`. */
export function selectByClick(store: ViewStore, index: number, e: Modifiers): void {
  if (e.shiftKey || e.ctrlKey || e.metaKey) noteMultiSelectUsed();
  if (e.shiftKey) store.selectRange(index);
  else if (e.ctrlKey || e.metaKey) store.toggleSelect(index);
  else store.select(index);
}

/** Shift+click's native browser behavior (extending a text selection across
 * everything between the last click and this one) fires on mousedown, before
 * a click handler ever runs, so it has to be stopped there. */
export function preventTextSelection(e: { shiftKey: boolean; preventDefault: () => void }): void {
  if (e.shiftKey) e.preventDefault();
}

/** Ctrl/Cmd+A selects every record the list shows (its search/filter
 * included) -- ViewStore.selectAll() waits for all of them to load first.
 * Not while typing, so the search box keeps its own select-all, and not
 * inside a dialog either. */
export function useSelectAllKey(store: ViewStore): void {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key.toLowerCase() !== "a" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (target?.closest?.("[role='dialog']")) return;
      e.preventDefault();
      void store.selectAll();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [store]);
}
