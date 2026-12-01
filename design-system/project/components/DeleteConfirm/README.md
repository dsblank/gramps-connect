# DeleteConfirm

The dialog before deleting a single record. It names the record and says
what else goes with it.

- Title asks the question with the record's kind ("Delete this person?");
  the body names the record in bold and says what else is affected
  (records that depend on it, a place's enclosed places, a discussion's
  messages).
- Cancel (default) on the left, Delete (`gc-danger`) on the right.
- It ends "You can undo this right after.": once deleted, an UndoNotice
  ("Deleted Lincoln, Edward Baker." · Undo) brings the record back with
  every reference that was cleaned up, as one step. Deleting a place also
  puts back the places it enclosed.
- Discussions and Outputs can't be undone this way (their messages and
  report notes are deleted separately), so for them the dialog still says
  "This cannot be undone from here."
- Deleting more than 500 records at once asks for the person's password.

Static rendition of `DeleteButton`'s dialog
(`app/src/components/related/DeleteButton.tsx`). Text copied from the app,
including its "--".
