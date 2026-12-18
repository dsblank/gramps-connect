// Whole phrases per record type, for wording that names a type: "New
// Person", "Edit Event", "Add a new place". Built from the type's name in
// English ("New " + label), they can't be translated: other languages
// change the words around a noun with its gender ("Neue Person", "Neues
// Ereignis", "Neuer Ort").
import type { DraftType } from "../store/draftStack";
import { N_, t } from "./i18n";

const NEW_TITLE: Record<DraftType, string> = {
  person: N_("New Person"), family: N_("New Family"), event: N_("New Event"), place: N_("New Place"),
  repository: N_("New Repository"), source: N_("New Source"), citation: N_("New Citation"), note: N_("New Note"),
  tag: N_("New Tag"), story: N_("New Story"),
};

const EDIT_TITLE: Record<DraftType, string> = {
  person: N_("Edit Person"), family: N_("Edit Family"), event: N_("Edit Event"), place: N_("Edit Place"),
  repository: N_("Edit Repository"), source: N_("Edit Source"), citation: N_("Edit Citation"), note: N_("Edit Note"),
  tag: N_("Edit Tag"), story: N_("Edit Story"),
};

const ADD_ONE: Record<DraftType, string> = {
  person: N_("Add a new person"), family: N_("Add a new family"), event: N_("Add a new event"), place: N_("Add a new place"),
  repository: N_("Add a new repository"), source: N_("Add a new source"), citation: N_("Add a new citation"), note: N_("Add a new note"),
  tag: N_("Add a new tag"), story: N_("Add a new story"),
};

/** "New Person" -- a create dialog's title, or the menu item (plus "…"). */
export function newTitle(type: DraftType): string {
  return t(NEW_TITLE[type]);
}

/** "Edit Person" -- an edit dialog's title. */
export function editTitle(type: DraftType): string {
  return t(EDIT_TITLE[type]);
}

/** "Add a new person" -- a list view's Add button. */
export function addOne(type: DraftType): string {
  return t(ADD_ONE[type]);
}

/** A record named by its kind, for a sentence about it: "this person". */
const THIS_ONE: Record<string, string> = {
  person: N_("this person"), family: N_("this family"), event: N_("this event"), place: N_("this place"),
  repository: N_("this repository"), source: N_("this source"), citation: N_("this citation"),
  media: N_("this media item"), note: N_("this note"), story: N_("this story"), topics: N_("this discussion"),
  tag: N_("this tag"), generated: N_("this output"), casefile: N_("this case file"), blog: N_("this blog post"),
};

/** The same after "from": "Remove {item} from {record}?". Kept apart from
 * THIS_ONE because some languages change the words there (German: "this
 * person" is "diese Person", "from this person" is "von dieser Person"). */
const FROM_THIS: Record<string, string> = {
  person: N_("from this person"), family: N_("from this family"), event: N_("from this event"), place: N_("from this place"),
  repository: N_("from this repository"), source: N_("from this source"), citation: N_("from this citation"),
  media: N_("from this media item"), note: N_("from this note"),
};

/** "this person" -- what a confirmation names when a record has no title. */
export function thisOne(kind: string): string {
  return THIS_ONE[kind] ? t(THIS_ONE[kind]) : `this ${kind}`;
}

/** "from this person" -- for "Remove {item} {from}?". */
export function fromThis(kind: string): string {
  return FROM_THIS[kind] ? t(FROM_THIS[kind]) : `from this ${kind}`;
}

const CREATE_ONE: Record<string, string> = {
  person: N_("Create Person"),
  family: N_("Create Family"),
  event: N_("Create Event"),
  place: N_("Create Place"),
  repository: N_("Create Repository"),
  source: N_("Create Source"),
  citation: N_("Create Citation"),
  note: N_("Create Note"),
  tag: N_("Create Tag"),
  story: N_("Create Story"),
  media: N_("Create Media"),
};
const SELECT_EXISTING: Record<string, string> = {
  person: N_("Select existing Person"),
  family: N_("Select existing Family"),
  event: N_("Select existing Event"),
  place: N_("Select existing Place"),
  repository: N_("Select existing Repository"),
  source: N_("Select existing Source"),
  citation: N_("Select existing Citation"),
  note: N_("Select existing Note"),
  tag: N_("Select existing Tag"),
  story: N_("Select existing Story"),
  media: N_("Select existing Media"),
};
const PLUS_NEW: Record<string, string> = {
  person: N_("+ New Person"),
  family: N_("+ New Family"),
  event: N_("+ New Event"),
  place: N_("+ New Place"),
  repository: N_("+ New Repository"),
  source: N_("+ New Source"),
  citation: N_("+ New Citation"),
  note: N_("+ New Note"),
  tag: N_("+ New Tag"),
  story: N_("+ New Story"),
  media: N_("+ New Media"),
};
const TO_THIS: Record<string, string> = {
  person: N_("to this person"),
  family: N_("to this family"),
  event: N_("to this event"),
  place: N_("to this place"),
  repository: N_("to this repository"),
  source: N_("to this source"),
  citation: N_("to this citation"),
  note: N_("to this note"),
  tag: N_("to this tag"),
  story: N_("to this story"),
  media: N_("to this media item"),
};

const byName = (table: Record<string, string>, label: string, english: string) => {
  const key = label.toLowerCase();
  return table[key] ? t(table[key]) : english;
};

/** "Create Person" -- a picker's create button. `label` is the type's
 * English name, in either case ("Person", "person"). */
export function createOne(label: string): string {
  return byName(CREATE_ONE, label, `Create ${label}`);
}

/** "Select existing Person" -- a picker's heading. */
export function selectExisting(label: string): string {
  return byName(SELECT_EXISTING, label, `Select existing ${label}`);
}

/** "+ New Person" -- a reference field's create link. */
export function plusNew(label: string): string {
  return byName(PLUS_NEW, label, `+ New ${label}`);
}

/** "to this person" -- for "Saved, but couldn't add it {to}". */
export function toThis(label: string): string {
  return byName(TO_THIS, label, `to this ${label}`);
}
