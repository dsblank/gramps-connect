// How well Gramps Connect reads pasted citations and writes them out, as
// numbers to watch over time (not a pass/fail test: 100% on the samples
// would mean the formats were fitted to them, not to the sites).
//
//   npm run measure:citations            # summary, one line per sample
//   npm run measure:citations -- -v      # and every element, every flagged line
//   npm run measure:citations -- --record   # also append the summary to history.tsv
//
// Reading: each sample in corpus.json is read the way "Paste a citation"
// does (the built-in formats, the default elements and recognition share)
// and compared with what a person would mark. Writing: every built-in
// format is written out for records with all, some, or few fields filled
// in, and each line is checked for what's left over when a value is
// missing (a leading comma, "()", "for ,", doubled separators, ...).
import { readFileSync, appendFileSync, existsSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { blank, type GrampsRecord } from "../../src/store/board/records";
import { groupGuesses, guessAll, partsOfMarks } from "../../src/store/citationMarks";
import { linesToText, LEGACY_TEMPLATE, ENHANCED_TEMPLATE } from "../../src/store/citationTemplateSyntax";
import { allCitationTemplates, readingTemplates, DEFAULT_CITATION_ELEMENTS, DEFAULT_DISPLAY_SETTINGS, citationElementName, treeFormatName } from "../../src/store/displaySettings";
import { templateLines } from "../../src/store/templateLocal";
import { parseDisplayDate } from "../../src/store/placeIndex";
import { leftoversIn } from "../../src/store/citationLeftovers";

const here = dirname(fileURLToPath(import.meta.url));
const verbose = process.argv.includes("-v");
const record = process.argv.includes("--record");

interface Sample {
  id: string;
  origin: "copied" | "written" | "constructed";
  excerpt?: boolean;
  kind: string;
  text: string;
  expect: { format: string | null; elements: Record<string, string> };
}
const corpus: Sample[] = JSON.parse(readFileSync(join(here, "corpus.json"), "utf8")).citations;

const settings = DEFAULT_DISPLAY_SETTINGS;
const elements = DEFAULT_CITATION_ELEMENTS;
const keyOf = (name: string) => elements.find((e) => e.name === name)?.key ?? null;
const clean = (s: string) => s.replace(/\s+/g, " ").trim().replace(/[.,;:]+$/, "").trim();
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "—");

// -- Reading --

const templates = readingTemplates(settings);
let recognised = 0;
let formatRight = 0;
let offered = 0; // the expected format among those offered to choose from
let chosenExpected = 0; // elements expected where a format is expected
let chosenFound = 0; // ... found right once that format is chosen (by hand, if need be)
let expectedTotal = 0;
let found = 0; // expected elements found with the right text
let foundWrong = 0; // marked, but with other text
let marksTotal = 0; // every element marked
const rows: string[] = [];
const problems: string[] = [];

for (const s of corpus) {
  for (const [name, value] of Object.entries(s.expect.elements)) {
    if (!keyOf(name)) problems.push(`${s.id}: no element named "${name}"`);
    if (!s.text.includes(value)) problems.push(`${s.id}: "${value}" isn't in the text`);
  }
  // As the paste dialog: every format that fits is offered; one whose own
  // words cover enough of the text is chosen without asking.
  const all = guessAll(s.text, templates, 0);
  const groups = groupGuesses(all, settings.citation.minCoverage / 100, settings.citation.minLead, treeFormatName(settings));
  const fits = [...groups.recognised, ...groups.alsoFits];
  const guess = groups.recognised[0] ?? null;
  if (s.expect.format === null || fits.some((g) => g.name === s.expect.format)) offered++;
  let chosenNote = "";
  if (s.expect.format !== null) {
    const right = fits.find((g) => g.name === s.expect.format);
    const mine = right ? partsOfMarks(s.text, right.marks) : new Map<string, string>();
    let hitsIfChosen = 0;
    for (const [name, value] of Object.entries(s.expect.elements)) {
      const key = keyOf(name);
      const v = key ? mine.get(key) : undefined;
      if (v !== undefined && clean(v) === clean(value)) hitsIfChosen++;
    }
    chosenExpected += Object.keys(s.expect.elements).length;
    chosenFound += hitsIfChosen;
    const place = groups.alsoFits.indexOf(right!) + 1;
    if (right && right !== guess) chosenNote = `  — ${place ? `Also fits #${place}; ` : ""}${hitsIfChosen}/${Object.keys(s.expect.elements).length} once ${right.name} is chosen${right.reading.ties > 1 ? ` (${right.reading.ties} ways)` : ""}`;
  }
  const got = guess ? partsOfMarks(s.text, guess.marks) : new Map<string, string>();
  if (guess) recognised++;
  const formatOk = (guess?.name ?? null) === s.expect.format;
  if (formatOk) formatRight++;
  let hits = 0;
  const detail: string[] = [];
  for (const [name, value] of Object.entries(s.expect.elements)) {
    const key = keyOf(name);
    const mine = key ? got.get(key) : undefined;
    expectedTotal++;
    if (mine !== undefined && clean(mine) === clean(value)) {
      hits++;
      found++;
    } else if (mine !== undefined) {
      foundWrong++;
      detail.push(`    ✗ ${name}: "${mine}" (expected "${value}")`);
    } else detail.push(`    · ${name}: not found (expected "${value}")`);
  }
  for (const [key, value] of got) {
    marksTotal++;
    const name = citationElementName(elements, key);
    if (!(name in s.expect.elements)) detail.push(`    + ${name}: "${value}" (not expected)`);
  }
  const looks = guess ? `${guess.name} ${Math.round(guess.reading.coverage * 100)}%${guess.reading.ties > 1 ? ` (${guess.reading.ties} ways)` : ""}` : "Plain text";
  rows.push(
    `${formatOk ? "✓" : "✗"} ${s.id.padEnd(28)} ${looks.padEnd(26)} elements ${hits}/${Object.keys(s.expect.elements).length}  [${s.origin}] ${s.kind}` +
      (formatOk ? "" : `  — expected ${s.expect.format ?? "Plain text"}`) + chosenNote,
  );
  if (verbose) rows.push(...detail);
}

// -- Writing --

const date = parseDisplayDate("3 Apr 1881");
const attr = (name: string, value: string) => blank("SrcAttribute", { type: { _class: "SrcAttributeType", value: 0, string: name }, value });
const repo = blank<GrampsRecord>("Repository", { handle: "R", name: "County Archive" });
type Shape = { name: string; source: GrampsRecord | null; citation: GrampsRecord };
const fullSource = blank<GrampsRecord>("Source", {
  handle: "S", title: "Parish register of St Mary", author: "Church of England", pubinfo: "London, 1890", abbrev: "St Mary PR",
  attribute_list: [attr("Medium", "database with images"), attr("Place", "Whitechapel, London"), attr("Original", "London Metropolitan Archives")],
  reporef_list: [blank("RepoRef", { ref: "R", call_number: "P93/MRY1" })],
});
const fullCitation = blank<GrampsRecord>("Citation", {
  handle: "C", source_handle: "S", page: "folio 12", date, confidence: 3,
  attribute_list: [attr("Item", "baptism of William Barnes"), attr("URL", "https://example.org/record/12"), attr("Accessed", "4 May 2024"),
    attr("Original", "register entry 345"), attr("Contributor", "J. Smith"), attr("Film", "845,231")],
});
const shapes: Shape[] = [
  { name: "every field", source: fullSource, citation: fullCitation },
  { name: "title and page", source: blank<GrampsRecord>("Source", { handle: "S", title: "Parish register of St Mary" }), citation: blank<GrampsRecord>("Citation", { handle: "C", source_handle: "S", page: "folio 12" }) },
  { name: "title only", source: blank<GrampsRecord>("Source", { handle: "S", title: "Parish register of St Mary" }), citation: blank<GrampsRecord>("Citation", { handle: "C", source_handle: "S" }) },
  { name: "page and web address", source: blank<GrampsRecord>("Source", { handle: "S", title: "Parish register of St Mary" }), citation: blank<GrampsRecord>("Citation", { handle: "C", source_handle: "S", page: "folio 12", attribute_list: [attr("URL", "https://example.org/record/12")] }) },
  { name: "no source", source: null, citation: blank<GrampsRecord>("Citation", { handle: "C", page: "folio 12" }) },
];
const formats = [{ name: "Legacy", ...LEGACY_TEMPLATE }, { name: "Enhanced", ...ENHANCED_TEMPLATE }, ...allCitationTemplates(settings)];
let renders = 0;
let flagged = 0;
const writingRows: string[] = [];
for (const fmt of formats) {
  let bad = 0;
  for (const shape of shapes) {
    const recs: Record<string, GrampsRecord> = { R: repo, C: shape.citation, ...(shape.source ? { S: shape.source } : {}) };
    const lines = templateLines(fmt, { source: shape.source ? "S" : null, citation: "C" }, (h) => recs[h]) ?? [];
    for (const line of lines.map((l) => linesToText([l]))) {
      renders++;
      const why = leftoversIn(line);
      if (why.length) {
        flagged++;
        bad++;
        if (verbose) writingRows.push(`    ${shape.name}: ${JSON.stringify(line)} — ${why.join("; ")}`);
      }
    }
  }
  writingRows.splice(writingRows.length - (verbose ? bad : 0), 0, `${bad ? "✗" : "✓"} ${fmt.name.padEnd(16)} ${bad} flagged line(s)`);
}

// -- Report --

const n = corpus.length;
const summary = {
  samples: n,
  copied: corpus.filter((s) => s.origin === "copied").length,
  written: corpus.filter((s) => s.origin === "written").length,
  recognised: pct(recognised, n),
  rightFormat: pct(formatRight, n),
  offered: pct(offered, n),
  elementsIfChosen: pct(chosenFound, chosenExpected),
  elementsFound: pct(found, expectedTotal),
  elementsWrong: pct(foundWrong, expectedTotal),
  marksRight: pct(found, marksTotal),
  writingFlagged: `${flagged}/${renders}`,
};
console.log("Reading pasted citations (built-in formats, default elements):\n");
console.log(rows.join("\n"));
console.log("\nWriting citations (every built-in format, records with all / some / few fields):\n");
console.log(writingRows.join("\n"));
if (problems.length) console.log(`\nProblems in corpus.json:\n  ${problems.join("\n  ")}`);
console.log(`
Samples:            ${summary.samples} (${summary.copied} copied from websites, ${summary.written} written by people, the rest constructed)
Recognised:         ${summary.recognised}  (some format fits; the rest are Plain text)
Right format:       ${summary.rightFormat}  (chosen without asking; incl. Plain text where no format is expected)
Offered:            ${summary.offered}  (the right format is in Looks like's list to choose)
If chosen:          ${summary.elementsIfChosen}  of the elements of samples with a format, once it's chosen
Elements found:     ${summary.elementsFound}  of those a person would mark, with the right text
Elements wrong:     ${summary.elementsWrong}  marked, but with other text
Marks right:        ${summary.marksRight}  of all marks made
Writing, flagged:   ${summary.writingFlagged} lines with leftovers`);

if (record) {
  const file = join(here, "history.tsv");
  if (!existsSync(file)) writeFileSync(file, "date\tcommit\tsamples\tcopied\twritten\trecognised\tright_format\toffered\tif_chosen\telements_found\telements_wrong\tmarks_right\twriting_flagged\n");
  let commit = "?";
  try {
    commit = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim() + (execSync("git status --porcelain -- src", { encoding: "utf8" }).trim() ? "+" : "");
  } catch {
    /* not a checkout */
  }
  appendFileSync(file, [new Date().toISOString().slice(0, 10), commit, ...Object.values(summary)].join("\t") + "\n");
  console.log(`\nRecorded in ${file}`);
}
