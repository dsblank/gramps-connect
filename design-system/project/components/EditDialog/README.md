# EditDialog

The dialog for editing one record, short form first: the few fields most
people need, with the rest one click away.

- Title names the action and record type ("Edit Person", "New Person").
- Fields stack with `gc-spacing-md` between them; each has a `text-sm`
  label above a 36px input. The first field has focus when it opens.
- Everyday fields come first (a person's given name, surname, gender), then
  a **Details** toggle for birth and death, privacy, citations, notes,
  media, tags and the Gramps ID. A » button beside a field opens its full
  editor (all the parts of a name).
- Cancel (default) and Save (filled) at the bottom right.
- Opening a linked record from inside a dialog stacks a second dialog on
  top; closing it returns to the first.

Static rendition of `PersonEditDialog` (`app/src/components/PersonEditDialog.tsx`).
The app's birth and death fields sit inside the Details section, which the
preview shows open.
