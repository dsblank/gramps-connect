# UndoNotice

A short notice after a change that can be taken back, with an Undo link
right where the change happened.

- Shown after deletes, moves, merges and bulk edits. Say what happened with
  counts and names ("3 files moved to “Census records”."), then **Undo**.
- It stays up for about 12 seconds, long enough to reach Undo (the default
  4 seconds isn't).
- Undo reverses the whole action as one step. If someone changed one of the
  records since, say so plainly ("One of these files was changed since the
  move, so it wasn't undone.").
- Prefer this to a "This cannot be undone" confirmation. When an action
  truly can't be undone, the confirmation names what will be lost instead.

Static rendition of the app's Mantine notification (see
`moveFilesWithUndo` in `app/src/components/MoveToFolder.tsx`).
