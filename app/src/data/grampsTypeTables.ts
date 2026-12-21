/** Gramps' own standard type names -> stored `value`, copied from each
 * gen/lib/<type>.py's _DATAMAP (English names; their display and XML names
 * are identical). A custom type is stored as the "Custom" value -- 0,
 * except in FamilyRelType -- plus its own `string`. No imports, so export-gql-presets.mjs can load
 * gqlFilterPresets.ts (which imports this) with a plain esbuild bundle. */

export const EVENT_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Unknown": -1,
  "Custom": 0,
  "Marriage": 1,
  "Marriage Settlement": 2,
  "Marriage License": 3,
  "Marriage Contract": 4,
  "Marriage Banns": 5,
  "Engagement": 6,
  "Divorce": 7,
  "Divorce Filing": 8,
  "Annulment": 9,
  "Alternate Marriage": 10,
  "Adopted": 11,
  "Birth": 12,
  "Death": 13,
  "Adult Christening": 14,
  "Baptism": 15,
  "Bar Mitzvah": 16,
  "Bas Mitzvah": 17,
  "Blessing": 18,
  "Burial": 19,
  "Cause Of Death": 20,
  "Census": 21,
  "Christening": 22,
  "Confirmation": 23,
  "Cremation": 24,
  "Degree": 25,
  "Education": 26,
  "Elected": 27,
  "Emigration": 28,
  "First Communion": 29,
  "Immigration": 30,
  "Graduation": 31,
  "Medical Information": 32,
  "Military Service": 33,
  "Naturalization": 34,
  "Nobility Title": 35,
  "Number of Marriages": 36,
  "Occupation": 37,
  "Ordination": 38,
  "Probate": 39,
  "Property": 40,
  "Religion": 41,
  "Residence": 42,
  "Retirement": 43,
  "Will": 44,
  "Stillbirth": 45,
};

export const PLACE_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Unknown": -1,
  "Custom": 0,
  "Country": 1,
  "State": 2,
  "County": 3,
  "City": 4,
  "Parish": 5,
  "Locality": 6,
  "Street": 7,
  "Province": 8,
  "Region": 9,
  "Department": 10,
  "Neighborhood": 11,
  "District": 12,
  "Borough": 13,
  "Municipality": 14,
  "Town": 15,
  "Village": 16,
  "Hamlet": 17,
  "Farm": 18,
  "Building": 19,
  "Number": 20,
};

export const NOTE_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Unknown": -1,
  "Custom": 0,
  "General": 1,
  "Research": 2,
  "Transcript": 3,
  "Person Note": 4,
  "Attribute Note": 5,
  "Address Note": 6,
  "Association Note": 7,
  "LDS Note": 8,
  "Family Note": 9,
  "Event Note": 10,
  "Event Reference Note": 11,
  "Source Note": 12,
  "Source Reference Note": 13,
  "Place Note": 14,
  "Repository Note": 15,
  "Repository Reference Note": 16,
  "Media Note": 17,
  "Media Reference Note": 18,
  "Child Reference Note": 19,
  "Name Note": 20,
  "Source text": 21,
  "Citation": 22,
  "Report": 23,
  "Html code": 24,
  "To Do": 25,
  "Link": 26,
  "Analysis": 27,
};

export const ATTRIBUTE_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Unknown": -1,
  "Custom": 0,
  "Caste": 1,
  "Description": 2,
  "Identification Number": 3,
  "National Origin": 4,
  "Number of Children": 5,
  "Social Security Number": 6,
  "Nickname": 7,
  "Cause": 8,
  "Agency": 9,
  "Age": 10,
  "Father Age": 11,
  "Mother Age": 12,
  "Witness": 13,
  "Time": 14,
  "Occupation": 15,
};

/** Source/Citation attributes (SrcAttribute) -- Gramps defines no standard
 * names here beyond Unknown/Custom, so every real one is custom. */
export const SRC_ATTRIBUTE_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Unknown": -1,
  "Custom": 0,
};

export const REPOSITORY_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Unknown": -1,
  "Custom": 0,
  "Library": 1,
  "Cemetery": 2,
  "Church": 3,
  "Archive": 4,
  "Album": 5,
  "Web site": 6,
  "Bookstore": 7,
  "Collection": 8,
  "Safe": 9,
};

export const FAMILY_REL_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Married": 0,
  "Unmarried": 1,
  "Civil Union": 2,
  "Unknown": 3,
  "Custom": 4,
};

export const SOURCE_MEDIA_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Unknown": -1,
  "Custom": 0,
  "Audio": 1,
  "Book": 2,
  "Card": 3,
  "Electronic": 4,
  "Fiche": 5,
  "Film": 6,
  "Magazine": 7,
  "Manuscript": 8,
  "Map": 9,
  "Newspaper": 10,
  "Photo": 11,
  "Tombstone": 12,
  "Video": 13,
};

/** The kinds of source Gramps offers as a repository reference's Media
 * type, in its own order (srcmediatype.py), Unknown and Custom left out. */
export const SOURCE_MEDIA_TYPES: readonly string[] = Object.entries(SOURCE_MEDIA_TYPE_VALUES)
  .filter(([, v]) => v > 0)
  .map(([name]) => name);

export const NAME_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Unknown": -1,
  "Custom": 0,
  "Also Known As": 1,
  "Birth Name": 2,
  "Married Name": 3,
};

/** Value 1 is Gramps' blank origin ("" in its own list). */
export const NAME_ORIGIN_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Unknown": -1,
  "Custom": 0,
  "": 1,
  "Inherited": 2,
  "Given": 3,
  "Taken": 4,
  "Patronymic": 5,
  "Matronymic": 6,
  "Feudal": 7,
  "Pseudonym": 8,
  "Patrilineal": 9,
  "Matrilineal": 10,
  "Occupation": 11,
  "Location": 12,
};

export const EVENT_ROLE_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Unknown": -1,
  "Custom": 0,
  "Primary": 1,
  "Clergy": 2,
  "Celebrant": 3,
  "Aide": 4,
  "Bride": 5,
  "Groom": 6,
  "Witness": 7,
  "Family": 8,
  "Informant": 9,
  "Godparent": 10,
  "Father": 11,
  "Mother": 12,
  "Parent": 13,
  "Child": 14,
  "Multiple birth": 15,
  "Friend": 16,
  "Neighbor": 17,
  "Officiator": 18,
};

export const CHILD_REF_TYPE_VALUES: Readonly<Record<string, number>> = {
  "None": 0,
  "Birth": 1,
  "Adopted": 2,
  "Stepchild": 3,
  "Sponsored": 4,
  "Foster": 5,
  "Unknown": 6,
  "Custom": 7,
};

export const URL_TYPE_VALUES: Readonly<Record<string, number>> = {
  "Unknown": -1,
  "Custom": 0,
  "E-mail": 1,
  "Web Home": 2,
  "Web Search": 3,
  "FTP": 4,
};

export type GrampsTypeTable =
  | "EventType" | "PlaceType" | "NoteType" | "AttributeType" | "SrcAttributeType" | "RepositoryType" | "FamilyRelType"
  | "SourceMediaType" | "NameType" | "NameOriginType" | "EventRoleType" | "ChildRefType" | "UrlType";

export const GRAMPS_TYPE_TABLES: Readonly<Record<GrampsTypeTable, Readonly<Record<string, number>>>> = {
  EventType: EVENT_TYPE_VALUES,
  PlaceType: PLACE_TYPE_VALUES,
  NoteType: NOTE_TYPE_VALUES,
  AttributeType: ATTRIBUTE_TYPE_VALUES,
  SrcAttributeType: SRC_ATTRIBUTE_TYPE_VALUES,
  RepositoryType: REPOSITORY_TYPE_VALUES,
  FamilyRelType: FAMILY_REL_TYPE_VALUES,
  SourceMediaType: SOURCE_MEDIA_TYPE_VALUES,
  NameType: NAME_TYPE_VALUES,
  NameOriginType: NAME_ORIGIN_TYPE_VALUES,
  EventRoleType: EVENT_ROLE_TYPE_VALUES,
  ChildRefType: CHILD_REF_TYPE_VALUES,
  UrlType: URL_TYPE_VALUES,
};

/** The built-in (English) name of a stored Gramps type value, e.g.
 * ("UrlType", 2) -> "Web Home"; undefined for a class or value with no
 * table entry. */
export function grampsTypeName(cls: string, value: number): string | undefined {
  const table = GRAMPS_TYPE_TABLES[cls as GrampsTypeTable];
  if (!table) return undefined;
  return Object.entries(table).find(([, v]) => v === value)?.[0];
}
