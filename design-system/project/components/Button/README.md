# Button

A button runs one action; the app uses Mantine's Button at size "sm".

- **Filled** (`gc-accent` with `gc-on-accent` text) for the one main action
  in a dialog or panel: Save, Add, Upload. One per view.
- **Default** (`gc-surface`, `gc-border` outline) for the other actions
  beside it: Cancel, Close.
- **Light** (`gc-accent-tint` with `gc-on-accent-tint` text) for buttons that
  show the same record another way: Map, Timeline, Graphs.
- **Subtle** (`gc-link` text, no box) for small, optional actions inside a
  section: "Add the birth", "Add column".
- **Disabled** buttons stay visible; say nearby why the action isn't
  available.

Labels are short verbs in sentence case, naming what happens ("Move to
folder…" with an ellipsis when it opens a dialog first). A destructive
action says what it removes and offers Undo afterwards (see UndoNotice)
rather than asking "Are you sure?".

A block with several lines of content that opens something is a CardButton.

Static rendition: drawn with this system's tokens, not the app's React
component.
