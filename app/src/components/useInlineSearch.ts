import { useEffect, useRef, useState } from "react";

/** Whether a field's inline RecordPicker is showing, in place of or under
 * the button that opens it. `cancel` (the picker's onEscape) also puts the
 * focus back on that button, so the keyboard carries on from there. */
export function useInlineSearch(startSearching = false) {
  const [state, setState] = useState<"closed" | "open" | "cancelled">(startSearching ? "open" : "closed");
  const buttonRef = useRef<HTMLButtonElement>(null);

  // After the render that brings the button back.
  useEffect(() => {
    if (state === "cancelled") buttonRef.current?.focus();
  }, [state]);

  return {
    searching: state === "open",
    open: () => setState("open"),
    close: () => setState("closed"),
    cancel: () => setState("cancelled"),
    buttonRef,
  };
}
