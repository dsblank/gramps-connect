// Regenerates app/src/data/govPlaceTypes.json: GOV's place types (the
// Geschichtliches Orts-Verzeichnis, gov.genealogy.net), each with its type
// group and the Gramps place type a GOV lookup gives it (see
// GOV_LOOKUP_PLAN.md and store/govApi.ts).
//
// GOV gives a place's type only as a number ("51"). Its list of types,
// https://gov.genealogy.net/type/list, is an HTML table (id, group, German
// name, ...) and has no JSON form, so this script reads the table and
// writes what the app needs. The group says what kind of place it is:
// civil government, settlement, church, court, civil registration, ... A
// lookup brings in civil places by default and the others on request.
//
// Which Gramps type each GOV type becomes is the GRAMPS table below, by
// hand. A GOV type that isn't in it becomes a custom type with GOV's German
// name (as the Wikidata lookup does with a label it can't place).
//
// Re-run by hand when GOV adds types:
//
//   node app/scripts/update-gov-place-types.mjs [saved-type-list.html]
//
// With a file argument it reads that instead of fetching.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const outPath = path.join(path.dirname(scriptDir), "src", "data", "govPlaceTypes.json");
const TYPE_LIST = "https://gov.genealogy.net/type/list";

/** GOV's type groups (as the list names them) -> our keys. */
const GROUPS = {
  "(politische) Verwaltung": "civil",
  Wohnplatz: "settlement",
  Kirche: "church",
  Gericht: "court",
  Zivilverwaltung: "registration",
  "geographische Typen": "geographic",
  Platz: "site",
  Verkehrswesen: "transport",
  Sonstige: "other",
};

/** Gramps place type -> GOV type ids. A judgment call per type; the review
 * screen lets people change it before anything is saved. */
const GRAMPS = {
  // 130 Bundesstaat is a federation as a whole in GOV (Deutsches Reich,
  // Norddeutscher Bund); its members are Bundesland, Königreich, etc.
  Country: [50, 31, 214, 56, 72, 71, 130, 265, 176, 167, 277],
  State: [7, 16, 34, 58, 160, 23, 61, 60, 33, 128, 62],
  Province: [45, 86, 168, 59, 38, 157],
  Region: [46, 137, 133, 142, 77, 73, 47, 216, 251, 192, 173, 174, 256],
  Department: [10],
  County: [32, 36, 53, 95, 88, 112, 113, 20, 99, 100, 146, 270, 37, 110, 221, 222, 240, 175, 57, 78, 266, 149],
  District: [5, 170, 161, 63, 134, 25, 135, 2, 1, 79, 156, 241, 254, 207, 239],
  Borough: [52, 234],
  Municipality: [
    18, 85, 150, 218, 140, 48, 94, 122, 127, 136, 143, 169, 163, 180, 257, 258, 162, 275, 97, 152, 108, 109, 14, 246, 267,
    268, 269, 271, 272, 273, 278, 264, 252, 235, 227, 148, 144,
  ],
  City: [51, 93],
  Town: [233, 238, 145],
  Village: [55, 65, 66, 121],
  Hamlet: [69, 181, 229, 230, 231, 236, 261, 159],
  Farm: [24, 64, 21, 193, 67, 139],
  Neighborhood: [54, 280, 262, 164],
  Locality: [39, 129, 120, 15, 90, 68, 232, 40, 158, 247],
  Building: [17, 8, 111, 87, 102, 118, 26, 30, 245, 244],
  Parish: [29, 42, 12, 41, 43, 92, 13, 219],
};

const decode = (s) =>
  s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ")
    .trim();

const file = process.argv[2];
const html = file
  ? await readFile(file, "utf8")
  : await (async () => {
      const res = await fetch(TYPE_LIST, { headers: { "User-Agent": "gramps-connect-gov-place-types/1.0 (https://github.com/dsblank/gramps-connect)" } });
      if (!res.ok) throw new Error(`${TYPE_LIST}: ${res.status}`);
      return res.text();
    })();

const gramps = new Map();
for (const [type, ids] of Object.entries(GRAMPS)) {
  for (const id of ids) {
    if (gramps.has(id)) throw new Error(`GOV type ${id} is under both ${gramps.get(id)} and ${type}`);
    gramps.set(id, type);
  }
}

const types = {};
for (const [, row] of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
  const cells = [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => decode(m[1]));
  const id = Number(cells[0]);
  if (!Number.isInteger(id) || id <= 0 || cells.length < 3) continue;
  const group = GROUPS[cells[1]];
  if (!group) throw new Error(`GOV type ${id}: unknown group "${cells[1]}"`);
  types[id] = { group, name: cells[2], gramps: gramps.get(id) ?? null };
}
const count = Object.keys(types).length;
if (count < 200) throw new Error(`Only ${count} types found: has the page changed?`);
for (const id of gramps.keys()) if (!types[id]) console.warn(`GRAMPS lists GOV type ${id}, which the list doesn't have`);

await writeFile(
  outPath,
  JSON.stringify(
    { generatedAt: new Date().toISOString(), source: `${TYPE_LIST} (see scripts/update-gov-place-types.mjs)`, licence: "CC BY-SA 4.0", types },
    null,
    1,
  ) + "\n",
);
console.log(`${count} GOV types, ${[...gramps.keys()].filter((id) => types[id]).length} with a Gramps type -> ${path.relative(process.cwd(), outPath)}`);
