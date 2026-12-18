// What the FilterBar's "i" button explains, per view: which fields that
// view's rows can be matched on, what a path can reach from them, and a
// handful of working examples.
//
// Data, not code -- SearchHelpDialog renders whatever is here, and the
// shared half of the explanation (operators, and/or/not, like/regex/in,
// Date(...)) lives in the dialog itself since it's the same for every view.
//
// Everything here describes gramps-object-query-language, which is what
// actually parses a where_expr server-side -- see its
// README-query-language.md (plain language) and docs/where_expr.md (the
// field/relationship/collection reference these lists are drawn from). The
// examples are the *bare* expression, with no leading `Person`/`Family`
// type name and no surrounding quotes: the view's own endpoint already
// fixes the type, so the search box only ever holds the condition.
import type { ViewConfig } from "./views";

import { N_ } from "../i18n/i18n";
export interface HelpEntry {
  /** A field path, relationship name, or collection name, as typed. */
  name: string;
  description: string;
}

export interface HelpExample {
  /** A complete, runnable search expression -- clicking it in the dialog
   * puts exactly this in the search box. */
  expr: string;
  description: string;
}

export interface SearchHelp {
  /** The object type as the query language names it ("Person"), which is
   * also what its docs are indexed by. Shown so a reader can carry a
   * doc example over to the right list. */
  typeName: string;
  /** For a view that isn't the whole table -- Topics and Output are both
   * a fixed filter over one (see ViewConfig.baseFilter) -- what the search
   * is narrowing down, since the user's expression is AND-ed onto that
   * filter rather than replacing it. */
  scopeNote?: string;
  examples: HelpExample[];
  /** Fields on the row itself. Not exhaustive (anything stored on the
   * record is reachable as a path); the ones worth searching by. */
  fields: HelpEntry[];
  /** One-to-one hops a path can cross into another record. */
  relationships?: HelpEntry[];
  /** One-to-many lists, usable only via any(...)/len(...) -- e.g.
   * `any(x for x in name if ...)` -- never as a path segment. */
  collections?: HelpEntry[];
}

// Repeated across most types, so written once. Each is a collection in
// gramps-object-query-language's registry, not a plain field: which of them
// a given type has follows Gramps' own object model (a Source has no
// citations, a Repository has neither citations nor media, a Tag has none
// at all).
const NOTES: HelpEntry = { name: "notes", description: N_("Notes attached to the record") };
const CITATIONS: HelpEntry = { name: "citations", description: N_("Citations attached to the record") };
const MEDIA: HelpEntry = { name: "media", description: N_("Photos and other media attached to the record") };
const TAGS: HelpEntry = { name: "tags", description: N_("Tags on the record, e.g. any(t.name == 'todo' for t in tags)") };

const PRIVATE: HelpEntry = { name: "private", description: N_("True for a record marked private") };
const CHANGE: HelpEntry = { name: "change", description: N_("When the record was last edited, as a number (larger is more recent)") };
const GRAMPS_ID: HelpEntry = { name: "gramps_id", description: N_("The Gramps ID shown in the first column, e.g. 'I0044'") };

// Media's own fields, shared by the Media view and the Output view (which
// is the same table under a fixed report/export tag filter).
const MEDIA_FIELDS: HelpEntry[] = [
  GRAMPS_ID,
  { name: "desc", description: N_("The description -- the Description column") },
  { name: "path", description: N_("The file's path or name") },
  { name: "mime", description: N_("The MIME type, e.g. 'image/jpeg' or 'application/pdf'") },
  { name: "checksum", description: N_("The file's checksum") },
  { name: "date.sortval", description: N_("The date recorded on the media, as a comparable number") },
  PRIVATE,
  CHANGE,
];

// Likewise for Note, shared by the Notes, Topics, and Stories views.
const NOTE_FIELDS: HelpEntry[] = [
  GRAMPS_ID,
  { name: "text.string", description: N_("The note's text -- the Text column") },
  { name: "type", description: N_("The kind of note: 'General', 'Research', 'To Do', 'Transcript', ...") },
  { name: "format", description: N_("Note.FLOWED or Note.FORMATTED") },
  PRIVATE,
  CHANGE,
];

const PERSON_HELP: SearchHelp = {
  typeName: "Person",
  examples: [
    { expr: "surname == 'Smith'", description: N_("Everyone whose last name is exactly Smith") },
    { expr: "like(given_name, 'J%')", description: N_("First name starting with J -- % stands for anything") },
    { expr: "'an' in given_name", description: N_("First name containing 'an' anywhere (Jane, Susan, Alexander)") },
    { expr: "gender == Person.MALE and surname == 'Smith'", description: N_("Both conditions at once") },
    { expr: "birth.date.sortval >= Date('Jan 1, 1968')", description: N_("Born on or after a date") },
    { expr: "birth.place.title == death.place.title", description: N_("Born and died in the same place") },
    { expr: "death.date.sortval is None", description: N_("No death date recorded") },
    { expr: "not any(n for n in notes)", description: N_("Nobody has written a note about them") },
    { expr: "any(c.confidence >= Citation.CONF_HIGH for c in citations)", description: N_("Has at least one well-sourced citation") },
  ],
  fields: [
    GRAMPS_ID,
    { name: "surname", description: N_("Last name from the primary name -- the Surname column") },
    { name: "given_name", description: N_("First name from the primary name -- the Given name column") },
    { name: "gender", description: N_("Person.MALE, Person.FEMALE, Person.UNKNOWN or Person.OTHER") },
    { name: "primary_name.nick", description: N_("Nickname; .suffix, .title and .call work the same way") },
    { name: "primary_name.surname_list[1].surname", description: N_("A second recorded surname, when there is one ([0] is the first)") },
    { name: "primary_name.type", description: N_("The name's type: 'Birth Name', 'Married Name', 'Also Known As', ...") },
    PRIVATE,
    CHANGE,
  ],
  relationships: [
    { name: "birth", description: N_("The person's birth event, e.g. birth.date.sortval, birth.place.title") },
    { name: "death", description: N_("The person's death event, e.g. death.description") },
  ],
  collections: [
    { name: "events", description: N_("Every recorded event, not just birth and death") },
    { name: "families", description: N_("Families they are a parent or spouse in") },
    { name: "parent_families", description: N_("Families they are a child in") },
    { name: "associations", description: N_("Other people linked to them by an association") },
    NOTES, CITATIONS, MEDIA, TAGS,
  ],
};

const FAMILY_HELP: SearchHelp = {
  typeName: "Family",
  examples: [
    { expr: "father.surname == 'Smith'", description: N_("Families whose father is a Smith") },
    { expr: "mother.given_name == 'Mary'", description: N_("Families whose mother is named Mary") },
    { expr: "father.surname == mother.surname", description: N_("Both parents share a last name") },
    { expr: "father.birth.date.sortval < Date('Jan 1, 1850')", description: N_("The father was born before 1850") },
    { expr: "any(c.given_name == 'Steve' for c in children)", description: N_("At least one child named Steve") },
    { expr: "len([c for c in children]) > 2", description: N_("More than two children recorded") },
    { expr: "not any(c for c in children)", description: N_("No children recorded at all") },
    { expr: "type == 'Married'", description: N_("Married couples only") },
  ],
  fields: [
    GRAMPS_ID,
    { name: "type", description: N_("'Married', 'Unmarried', 'Civil Union', 'Unknown', or a name of your own") },
    { name: "father_handle", description: N_("The father's internal id -- father below is usually what you want") },
    { name: "mother_handle", description: N_("The mother's internal id") },
    PRIVATE,
    CHANGE,
  ],
  relationships: [
    { name: "father", description: N_("The father's own record, e.g. father.surname, father.death.date.sortval") },
    { name: "mother", description: N_("The mother's own record, e.g. mother.given_name") },
  ],
  collections: [
    { name: "children", description: N_("The family's children, e.g. len([c for c in children if c.gender == Person.MALE]) > 1") },
    { name: "events", description: N_("Family events: marriage, divorce, ...") },
    NOTES, CITATIONS, MEDIA, TAGS,
  ],
};

const EVENT_HELP: SearchHelp = {
  typeName: "Event",
  examples: [
    { expr: "type == 'Birth'", description: N_("Births only") },
    { expr: "place.title == 'Chicago, Cook, Illinois, USA'", description: N_("Everything that happened at one place") },
    { expr: "like(place.title, '%Illinois%')", description: N_("Anywhere whose name mentions Illinois") },
    { expr: "'accident' in description", description: N_("The description mentions an accident") },
    { expr: "date.sortval >= Date('Jan 1, 1900')", description: N_("Happened in 1900 or later") },
    { expr: "date.modifier == Date.MOD_ABOUT", description: N_("The date is only approximate") },
  ],
  fields: [
    GRAMPS_ID,
    { name: "type", description: N_("'Birth', 'Death', 'Marriage', 'Burial', 'Census', ... -- the Type column") },
    { name: "description", description: N_("The event's description") },
    { name: "date.sortval", description: N_("The date as one comparable number; compare it against Date('...')") },
    { name: "date.modifier", description: N_("Date.MOD_ABOUT, .MOD_BEFORE, .MOD_AFTER, .MOD_RANGE, .MOD_SPAN") },
    { name: "date.quality", description: N_("Date.QUAL_ESTIMATED, .QUAL_CALCULATED or .QUAL_NONE") },
    PRIVATE,
    CHANGE,
  ],
  relationships: [
    { name: "place", description: N_("The place it happened, e.g. place.title, place.enclosed_by.title") },
  ],
  collections: [NOTES, CITATIONS, MEDIA, TAGS],
};

const PLACE_HELP: SearchHelp = {
  typeName: "Place",
  examples: [
    { expr: "like(title, '%, TX')", description: N_("Every place ending in Texas") },
    { expr: "place_type == 'City'", description: N_("Cities only") },
    { expr: "enclosed_by.title == 'Cook County'", description: N_("Places directly inside one county") },
    { expr: "enclosed_by.enclosed_by.title == 'Illinois'", description: N_("Two levels up -- skipping the county to reach the state") },
    { expr: "lat == ''", description: N_("No coordinates recorded yet") },
  ],
  fields: [
    GRAMPS_ID,
    { name: "title", description: N_("The full name, enclosing places included -- the Title column") },
    { name: "name.value", description: N_("The place's own name, without the places around it") },
    { name: "place_type", description: N_("'City', 'Town', 'County', 'State', 'Country', 'Farm', ...") },
    { name: "lat", description: N_("Latitude, stored as text ('' when not recorded)") },
    { name: "long", description: N_("Longitude, stored as text") },
    { name: "code", description: N_("Postal code") },
    PRIVATE,
    CHANGE,
  ],
  relationships: [
    { name: "enclosed_by", description: N_("The place this one sits inside; chains with itself as far up as you like") },
  ],
  collections: [
    { name: "enclosing_places", description: N_("The place(s) this one is inside of, when there is more than one") },
    NOTES, CITATIONS, MEDIA, TAGS,
  ],
};

const REPOSITORY_HELP: SearchHelp = {
  typeName: "Repository",
  examples: [
    { expr: "like(name, '%Library%')", description: N_("Anything with Library in its name") },
    { expr: "type == 'Cemetery'", description: N_("Cemeteries only") },
    { expr: "not any(n for n in notes)", description: N_("No notes written about it") },
  ],
  fields: [
    GRAMPS_ID,
    { name: "name", description: N_("The repository's name -- the Name column") },
    { name: "type", description: N_("'Library', 'Archive', 'Church', 'Cemetery', 'Web site', ...") },
    PRIVATE,
    CHANGE,
  ],
  collections: [NOTES, TAGS],
};

// Reused verbatim by BLOG_HELP below -- a blog post is an ordinary Source,
// same fields, same reasoning GENERATED_HELP already reuses MEDIA_FIELDS.
const SOURCE_FIELDS: HelpEntry[] = [
  GRAMPS_ID,
  { name: "title", description: N_("The source's title -- the Title column") },
  { name: "author", description: N_("The author -- the Author column") },
  { name: "abbrev", description: N_("The short form of the title") },
  { name: "pubinfo", description: N_("Publication information") },
  PRIVATE,
  CHANGE,
];

const SOURCE_HELP: SearchHelp = {
  typeName: "Source",
  examples: [
    { expr: "like(author, '%Smith%')", description: N_("Sources by an author named Smith") },
    { expr: "'census' in title", description: N_("The title mentions a census") },
    { expr: "author == ''", description: N_("No author recorded") },
    { expr: "any(r for r in repositories)", description: N_("Held by at least one repository") },
  ],
  fields: SOURCE_FIELDS,
  collections: [
    { name: "repositories", description: N_("Repositories holding this source") },
    NOTES, MEDIA, TAGS,
  ],
};

const CITATION_HELP: SearchHelp = {
  typeName: "Citation",
  examples: [
    { expr: "confidence >= Citation.CONF_HIGH", description: N_("The ones you consider reliable") },
    { expr: "source.title == 'Census Records'", description: N_("Citations of one particular source") },
    { expr: "like(page, '%p. 12%')", description: N_("A particular page reference") },
    { expr: "date.sortval < Date('Jan 1, 1900')", description: N_("Citing a record from before 1900") },
  ],
  fields: [
    GRAMPS_ID,
    { name: "confidence", description: N_("Citation.CONF_VERY_LOW, .CONF_LOW, .CONF_NORMAL, .CONF_HIGH, .CONF_VERY_HIGH") },
    { name: "page", description: N_("The volume/page reference -- the Page column") },
    { name: "date.sortval", description: N_("The date of the cited record, as a comparable number") },
    { name: "source_handle", description: N_("The source's internal id -- source below is usually what you want") },
    PRIVATE,
    CHANGE,
  ],
  relationships: [
    { name: "source", description: N_("The source being cited, e.g. source.title, source.author") },
  ],
  collections: [NOTES, MEDIA, TAGS],
};

const MEDIA_HELP: SearchHelp = {
  typeName: "Media",
  examples: [
    { expr: "like(mime, 'image/%')", description: N_("Pictures only") },
    { expr: "'wedding' in desc", description: N_("The description mentions a wedding") },
    { expr: "like(path, '%.pdf')", description: N_("PDF files") },
    { expr: "not any(c for c in citations)", description: N_("Nothing citing it") },
  ],
  fields: MEDIA_FIELDS,
  collections: [NOTES, CITATIONS, TAGS],
};

const NOTE_HELP: SearchHelp = {
  typeName: "Note",
  scopeNote:
    N_("This list already leaves out the discussions people have started and the stories " +
    "generated for people on this tree -- both are stored as notes too, but have their own " +
    "views (and their own search) rather than showing up a second time here."),
  examples: [
    { expr: "'TODO' in text.string", description: N_("Notes mentioning TODO anywhere") },
    { expr: "like(text.string, 'Check %')", description: N_("Notes starting with 'Check '") },
    { expr: "type == 'Research'", description: N_("Research notes only") },
    { expr: "any(t.name == 'todo' for t in tags)", description: N_("Notes carrying a particular tag") },
  ],
  fields: NOTE_FIELDS,
  collections: [TAGS],
};

const TAG_HELP: SearchHelp = {
  typeName: "Tag",
  examples: [
    { expr: "like(name, '%todo%')", description: N_("Tags with todo in the name") },
    { expr: "priority == 0", description: N_("Tags at the top of the list") },
    { expr: "color == '#FF0000'", description: N_("Tags of one colour") },
  ],
  fields: [
    { name: "name", description: N_("The tag's name -- the Name column") },
    { name: "color", description: N_("The colour, as '#RRGGBB'") },
    { name: "priority", description: N_("Sort order, a number (0 first)") },
    CHANGE,
  ],
};

// Media and Note under a fixed filter (see GENERATED_VIEW's baseFilter,
// still a tag; TOPICS_VIEW/STORY_VIEW's, now Note.type -- see
// topicsApi.ts's TOPIC_TYPE doc comment for why) -- same fields as the
// tables they come from, so those lists are reused verbatim; only the
// scope note and the examples are their own.
const GENERATED_HELP: SearchHelp = {
  typeName: "Media",
  scopeNote:
    N_("This list already shows only the reports and exports that have been generated -- " +
    "they are stored as media, so a search here searches those media records, and is " +
    "narrowed down further within the list rather than reaching the rest of your media."),
  examples: [
    { expr: "any(t.name == 'report' for t in tags)", description: N_("Reports only, leaving out exports") },
    { expr: "any(t.name == 'export' for t in tags)", description: N_("Exports only") },
    { expr: "'Descendant' in desc", description: N_("Whatever was produced by a Descendant report") },
    { expr: "mime == 'application/pdf'", description: N_("PDFs only") },
  ],
  fields: MEDIA_FIELDS,
  collections: [NOTES, CITATIONS, TAGS],
};

const TOPICS_HELP: SearchHelp = {
  typeName: "Note",
  scopeNote:
    N_("This list already shows only the discussions people have started on this tree -- they " +
    "are stored as notes (the text a JSON blob carrying the discussion's title and " +
    "description, not free text), so a search here searches those notes, and is narrowed " +
    "down further within the list rather than reaching the rest of your notes. A " +
    "discussion's own chat messages are a separate kind of note, not searchable from this " +
    "list."),
  examples: [
    { expr: "'Smith' in text.string", description: N_("Discussions whose title or description mentions Smith") },
    { expr: "like(text.string, '%\"title\":\"About:%')", description: N_("Discussions still using the auto-generated \"About: ...\" title") },
    { expr: "any(t for t in tags)", description: N_("Discussions you've tagged yourself") },
  ],
  fields: NOTE_FIELDS,
  collections: [TAGS],
};

const STORY_HELP: SearchHelp = {
  typeName: "Note",
  scopeNote:
    N_("This list already shows only the stories generated for people on this tree -- they are " +
    "stored as notes (the text a JSON blob describing the story, not free text), so a search " +
    "here searches those notes, and is narrowed down further within the list rather than " +
    "reaching the rest of your notes."),
  examples: [
    { expr: "'wedding' in text.string", description: N_("Stories whose generated text mentions a wedding") },
    { expr: "like(text.string, '%\"title\":\"The Story of%')", description: N_("Stories still using the generated default title") },
    { expr: "any(t for t in tags)", description: N_("Stories you've tagged yourself") },
  ],
  fields: NOTE_FIELDS,
  collections: [TAGS],
};

// Note under a fixed type filter (see CASE_FILE_VIEW's baseFilter), like
// STORY_HELP: same fields, its own scope note and examples.
const CASE_FILE_HELP: SearchHelp = {
  typeName: "Note",
  scopeNote:
    N_("This list already shows only the Evidence Board's case files -- each is stored as a note " +
    "(the text describes the board: its name, question and pinned records), so a search here " +
    "searches those notes, and is narrowed down further within the list rather than reaching " +
    "the rest of your notes."),
  examples: [
    { expr: "'Carter' in text.string", description: N_("Cases whose name, question or cards mention Carter") },
    { expr: "like(text.string, '%\"question\":\"\"%')", description: N_("Cases with no question written yet") },
    { expr: "private == True", description: N_("Cases marked private") },
  ],
  fields: NOTE_FIELDS,
  collections: [TAGS],
};

// Source under a fixed tag filter (see BLOG_VIEW's baseFilter) -- same
// fields as SOURCE_HELP above (reused verbatim, same reasoning
// GENERATED_HELP already gives for reusing MEDIA_FIELDS); only the scope
// note and examples are its own.
const BLOG_HELP: SearchHelp = {
  typeName: "Source",
  scopeNote:
    "This list already shows only the sources tagged \"Article\" or \"Blog\" -- they are stored as ordinary " +
    "sources (title/author and all), so a search here searches those same fields, and is " +
    "narrowed down further within the list rather than reaching the rest of your sources.",
  examples: [
    { expr: "like(author, '%Smith%')", description: N_("Posts by an author named Smith") },
    { expr: "'wedding' in title", description: N_("The title mentions a wedding") },
    { expr: "author == ''", description: N_("No author recorded") },
  ],
  fields: SOURCE_FIELDS,
  collections: [NOTES, MEDIA, TAGS],
};

/** Keyed by ViewConfig.key -- by view rather than by object type, since two
 * views over the same table (Media/Output, Notes/Topics) hold different
 * rows and want different examples. A view with no entry simply gets no
 * help button, so adding a view isn't blocked on writing its help first. */
const SEARCH_HELP: Record<string, SearchHelp> = {
  person: PERSON_HELP,
  family: FAMILY_HELP,
  event: EVENT_HELP,
  place: PLACE_HELP,
  repository: REPOSITORY_HELP,
  source: SOURCE_HELP,
  citation: CITATION_HELP,
  media: MEDIA_HELP,
  note: NOTE_HELP,
  tag: TAG_HELP,
  generated: GENERATED_HELP,
  topics: TOPICS_HELP,
  story: STORY_HELP,
  blog: BLOG_HELP,
  casefile: CASE_FILE_HELP,
};

export function getSearchHelp(view: ViewConfig): SearchHelp | undefined {
  return SEARCH_HELP[view.key];
}
