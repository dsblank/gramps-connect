# DeleteConfirm

The dialog before deleting a single record. It names the record and says
what else goes with it.

- Title asks the question with the record's kind ("Delete this person?");
  the body names the record in bold and says what else is affected
  (records that depend on it, a place's enclosed places, a discussion's
  messages).
- Cancel (default) on the left, Delete (`gc-danger`) on the right.
- Today it ends "This cannot be undone from here." The design direction is
  an UndoNotice after the delete instead: the brand book's *Every change
  can be taken back*. When that lands, this dialog should shrink or go.
- Deleting more than 500 records at once asks for the person's password.

Static rendition of `DeleteButton`'s dialog
(`app/src/components/related/DeleteButton.tsx`). Text copied from the app,
including its "--".
