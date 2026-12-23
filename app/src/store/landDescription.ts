// Reading a US land description, the way patents and deeds of the Public
// Land Survey System write it: "the NW¼ of the SW¼ of Section 14, Township 5
// North, Range 5 East of the 3rd Principal Meridian", or "NWSW 14-T5N-R5E"
// in full or short. Also working out which part of a section "NW¼ SW¼" is,
// for sections the survey service (landSurvey.ts) has no finer shapes for.
import type { MultiPolygon, Polygon, Position } from "geojson";

/** The 30 states surveyed this way. */
export const SURVEY_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", FL: "Florida", ID: "Idaho",
  IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", LA: "Louisiana", MI: "Michigan", MN: "Minnesota", MS: "Mississippi",
  MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NM: "New Mexico", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", SD: "South Dakota", UT: "Utah", WA: "Washington", WI: "Wisconsin", WY: "Wyoming",
};

const UNITS = ("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen "
  + "eighteen nineteen twenty").split(" ");
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth"];

/** "Section numbered Twenty-three" -> "Section 23". */
function wordsToDigits(text: string): string {
  const units = UNITS.join("|");
  const re = new RegExp(
    `\\b(section|township|range|lot)(s?)\\s+(?:numbered\\s+|number\\s+|no\\.?\\s*)?(?:(twenty|thirty)[\\s-]+)?(${units}|thirty)\\b`, "gi");
  return text.replace(re, (_m, kind: string, plural: string, tens: string | undefined, unit: string) => {
    const n = unit.toLowerCase() === "thirty" ? 30 : UNITS.indexOf(unit.toLowerCase()) + 1;
    return `${kind}${plural} ${(tens ? (tens.toLowerCase() === "twenty" ? 20 : 30) : 0) + n}`;
  });
}

/** One spelling for fractions and compass points: "North-West quarter",
 * "N.W. 1/4" and "NW¼" all start "NW". */
function tidy(text: string): string {
  return wordsToDigits(text)
    .replace(/¼/g, " 1/4").replace(/½/g, " 1/2").replace(/⁄/g, "/")
    .replace(/\bone[\s-]+(quarter|half)\b/gi, "$1")
    .replace(/\bnorth[\s-]*east(ern)?\b/gi, "NE").replace(/\bnorth[\s-]*west(ern)?\b/gi, "NW")
    .replace(/\bsouth[\s-]*east(ern)?\b/gi, "SE").replace(/\bsouth[\s-]*west(ern)?\b/gi, "SW")
    .replace(/\bnorth\b/gi, "N").replace(/\bsouth\b/gi, "S").replace(/\beast\b/gi, "E").replace(/\bwest\b/gi, "W")
    .replace(/\b([NS])\.\s*([EW])\.(?=\W|$)/gi, "$1$2").replace(/\b([NSEW]{1,2})\.(?=\s|\d)/gi, "$1")
    // "T5NR5E"
    .replace(/(\d\s*[NS])(R\s*\d)/gi, "$1 $2")
    .replace(/\s+/g, " ").trim();
}

/** Which part of a section: a numbered lot, or quarters and halves as they
 * are written, smallest first (none: the whole section). */
export type SectionPart = { lot: number } | { steps: string[] };

/** The part "NW¼ SW¼", "N2 of the SE4", "NWSW" or "Lot 3" names, or null
 * when it isn't one. */
export function readPart(text: string): SectionPart | null {
  let rest = tidy(text).toUpperCase()
    .replace(/\bQUARTER\b/g, "1/4").replace(/\bHALF\b/g, "1/2")
    .replace(/\b(OF|THE|IN|FRACTIONAL|FRL?)\b/g, " ").replace(/[,.;]/g, " ").replace(/\s+/g, " ").trim();
  const lot = /^(?:GOV(?:ERNMEN)?T? )?LOT (?:NO )?(\d+)$/.exec(rest);
  if (lot) return { lot: Number(lot[1]) };
  const steps: string[] = [];
  while (rest) {
    const m = /^(NE|NW|SE|SW) ?(?:1\/4|4(?!\d)|(?=$|[ NSEW])) */.exec(rest) ?? /^([NSEW]) ?(?:1\/2|2(?!\d)) */.exec(rest);
    if (!m) return null;
    steps.push(m[1]);
    rest = rest.slice(m[0].length);
  }
  return { steps };
}

export function partLabel(part: SectionPart): string {
  return "lot" in part ? `Lot ${part.lot}` : part.steps.map((s) => s + (s.length === 2 ? "¼" : "½")).join(" ");
}

/** What a description says; anything it doesn't say is absent. */
export interface LandDescription {
  /** A key of SURVEY_STATES. */
  state?: string;
  /** "5", or "12½" for a half township. */
  township?: string;
  townshipDir?: "N" | "S";
  range?: string;
  rangeDir?: "E" | "W";
  section?: string;
  /** partLabel() of the part. */
  part?: string;
  /** The meridian's number ("3") or name ("Willamette"). */
  meridian?: string;
  /** It names more than one parcel; the above is the first. */
  more: boolean;
}

const QUARTER = "(?:NE|NW|SE|SW)";
// A quarter or half, or a bare "NW" with another quarter beside it or the
// section after it.
const PIECE = `(?:${QUARTER}\\s*(?:1\\/4|quarter|4(?!\\d))|[NSEW]\\s*(?:1\\/2|half|2(?!\\d))`
  + `|${QUARTER}(?=${QUARTER}|\\s*(?:,|\\||of\\b|in\\b|$|${QUARTER}\\b)))`;
const PIECES = new RegExp(`\\b${PIECE}(?:[\\s,]*(?:of\\s+(?:the\\s+)?)?${PIECE})*`, "gi");
const LOTS = /\blots?\s*(?:no\.?\s*)?(\d+)(\s*(?:,|and|&)\s*(?:lot\s*)?\d+\b(?!\s*\/))?/i;

export function readDescription(text: string): LandDescription {
  let rest = tidy(text);
  const out: LandDescription = { more: false };
  // Taken out once read, so "5 North" isn't also read as part of a section.
  const take = (re: RegExp) => {
    const m = re.exec(rest);
    if (m) rest = `${rest.slice(0, m.index)} | ${rest.slice(m.index + m[0].length)}`;
    return m;
  };
  const twp = take(/\b(?:townships?|twp|tp|t)\.?\s*(?:no\.?\s*)?(\d{1,3})( 1\/2)?\s*,?\s*([NS])\b\.?/i);
  if (twp) {
    out.township = String(Number(twp[1])) + (twp[2] ? "½" : "");
    out.townshipDir = twp[3].toUpperCase() as "N" | "S";
  }
  const rng = take(/\b(?:ranges?|rng|rge?|r)\.?\s*(?:no\.?\s*)?(\d{1,3})( 1\/2)?\s*,?\s*([EW])\b\.?/i);
  if (rng) {
    out.range = String(Number(rng[1])) + (rng[2] ? "½" : "");
    out.rangeDir = rng[3].toUpperCase() as "E" | "W";
  }
  const number = /\b(\d|first|second|third|fourth|fifth|sixth)(?:st|nd|rd|th|d)?\s+(?:principal\s+|prime\s+)?(?:p\.?\s*m\b|mer)/i.exec(rest);
  if (number) {
    const word = ORDINALS.indexOf(number[1].toLowerCase());
    out.meridian = word >= 0 ? String(word + 1) : number[1];
  } else {
    const name = /\b([A-Z][\w.\s]{2,24}?)\s+(?:principal\s+|base\s+and\s+)?meridian/i.exec(rest);
    if (name) out.meridian = name[1].replace(/^.*\b(?:the|of)\s+/i, "").trim();
  }
  for (const [code, name] of Object.entries(SURVEY_STATES)) {
    if (new RegExp(`\\b${name}\\b`, "i").test(text)) out.state = code;
  }

  // A bare "S" is only a section when nothing else is: "S2 NW4" is a half.
  const sectionsBy = (word: string) => [...rest.matchAll(
    new RegExp(`\\b${word}\\.?\\s*(?:no\\.?\\s*|numbered\\s*)?(\\d{1,2})(\\s*(?:,|and|&)\\s*\\d{1,2}\\b(?!\\s*\\/))?(?!\\s*\\/|\\d)`, "gi"))];
  const named = sectionsBy("(?:sections?|secs?)");
  const sections = named.length > 0 ? named : sectionsBy("s");
  const first = sections[0];
  if (first) out.section = String(Number(first[1]));
  // The part is written before the section, or in lists after it.
  const find = (where: string) => ({ lot: LOTS.exec(where), pieces: [...where.matchAll(PIECES)].map((m) => m[0]) });
  let found = find(first ? rest.slice(0, first.index) : rest);
  if (!found.lot && found.pieces.length === 0 && first) found = find(rest.slice(first.index + first[0].length).split("|")[0]);
  const part = found.pieces.length > 0 ? readPart(found.pieces[0]) : found.lot ? { lot: Number(found.lot[1]) } : null;
  if (part) out.part = partLabel(part);
  out.more = sections.length > 1 || !!first?.[2] || found.pieces.length + (found.lot ? 1 : 0) > 1 || !!found.lot?.[2];
  return out;
}

/** A meridian's name for comparing: "3rd Meridian", "Third Principal
 * Meridian" and "3" are the same, and so are "Extended Fourth Meridian" and
 * "4". */
export function meridianKey(name: string): string {
  const text = name.toLowerCase();
  const word = ORDINALS.findIndex((o) => text.includes(o));
  if (word >= 0) return String(word + 1);
  const digits = /\d+/.exec(text);
  return digits ? String(Number(digits[0])) : text.replace(/\b(principal|meridian|base|and)\b|[^a-z]/g, "").replace(/^mt(?=diablo)/, "mount");
}

// ---- dividing a section

/** A part as [west, south, east, north] in a section 1 wide and 1 high.
 * "NW¼ SW¼" is the northwest quarter *of* the southwest one, so it's worked
 * out from the last. */
export function partBox(steps: string[]): [number, number, number, number] {
  let [w, s, e, n] = [0, 0, 1, 1];
  for (const step of [...steps].reverse()) {
    const midX = (w + e) / 2;
    const midY = (s + n) / 2;
    [w, s, e, n] = [
      step.includes("E") ? midX : w, step.includes("N") ? midY : s, step.includes("W") ? midX : e, step.includes("S") ? midY : n,
    ];
  }
  return [w, s, e, n];
}

/** The quarter-quarters ("NWSW") a part is made of, or null for one that's
 * smaller than those. */
export function quarterQuarters(steps: string[]): string[] | null {
  const [w, s, e, n] = partBox(steps).map((v) => v * 4);
  if ([w, s, e, n].some((v) => !Number.isInteger(v))) return null;
  const out: string[] = [];
  for (let x = w; x < e; x++) {
    for (let y = s; y < n; y++) {
      out.push(`${y % 2 ? "N" : "S"}${x % 2 ? "E" : "W"}${y >= 2 ? "N" : "S"}${x >= 2 ? "E" : "W"}`);
    }
  }
  return out;
}

type Area = Polygon | MultiPolygon;

export function polygonsOf(shape: Area): Position[][][] {
  return shape.type === "Polygon" ? [shape.coordinates] : shape.coordinates;
}

/** `steps` of a section, dividing its sides evenly between its corners. */
export function divideSection(section: Area, steps: string[]): Polygon {
  const points = polygonsOf(section).map((rings) => rings[0]).reduce((a, b) => (b.length > a.length ? b : a));
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [left, right, bottom, top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const corner = (dx: number, dy: number) => {
    const reach = (p: Position) => (dx * (p[0] - left)) / (right - left) + (dy * (p[1] - bottom)) / (top - bottom);
    return points.reduce((a, b) => (reach(b) > reach(a) ? b : a));
  };
  const [sw, se, ne, nw] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
  const at = (u: number, v: number): Position => [0, 1].map((i) =>
    (1 - u) * (1 - v) * sw[i] + u * (1 - v) * se[i] + u * v * ne[i] + (1 - u) * v * nw[i]);
  const [w, s, e, n] = partBox(steps);
  return { type: "Polygon", coordinates: [[at(w, s), at(e, s), at(e, n), at(w, n), at(w, s)]] };
}

/** Shapes side by side as one, without the lines between them: an edge two
 * of them share is dropped and the rest joined up again. Shapes whose
 * corners don't meet exactly keep their edges, and pieces apart stay apart. */
export function joinShapes(shapes: Area[]): Area {
  const polygons = shapes.flatMap(polygonsOf);
  const asTheyAre: Area = polygons.length === 1 ? { type: "Polygon", coordinates: polygons[0] } : { type: "MultiPolygon", coordinates: polygons };
  if (polygons.length === 1 || polygons.some((rings) => rings.length > 1)) return asTheyAre;
  const id = (p: Position) => `${p[0]},${p[1]}`;
  const edges = new Map<string, [Position, Position]>();
  for (const [ring] of polygons) {
    // All the same way round, so a shared edge runs opposite ways.
    const turned = ringArea(ring) < 0 ? [...ring].reverse() : ring;
    for (let i = 0; i < turned.length - 1; i++) {
      const [a, b] = [turned[i], turned[i + 1]];
      if (id(a) === id(b)) continue;
      if (!edges.delete(`${id(b)}>${id(a)}`)) edges.set(`${id(a)}>${id(b)}`, [a, b]);
    }
  }
  const next = new Map<string, [Position, Position]>();
  for (const edge of edges.values()) {
    if (next.has(id(edge[0]))) return asTheyAre; // pieces touching at a corner
    next.set(id(edge[0]), edge);
  }
  const rings: Position[][] = [];
  while (next.size > 0) {
    const [start] = next.values().next().value!;
    const ring = [start];
    for (let at = start; ;) {
      const edge = next.get(id(at));
      if (!edge) return asTheyAre;
      next.delete(id(at));
      at = edge[1];
      ring.push(at);
      if (id(at) === id(start)) break;
    }
    if (ringArea(ring) <= 0) return asTheyAre; // a hole
    rings.push(ring);
  }
  return rings.length === 1 ? { type: "Polygon", coordinates: [rings[0]] } : { type: "MultiPolygon", coordinates: rings.map((r) => [r]) };
}

// ---- measuring

/** In square degrees; more than 0 when it runs counterclockwise. */
function ringArea(ring: Position[]): number {
  const [x0, y0] = ring[0];
  let twice = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    twice += (ring[i][0] - x0) * (ring[i + 1][1] - y0) - (ring[i + 1][0] - x0) * (ring[i][1] - y0);
  }
  return twice / 2;
}

const METERS_PER_DEGREE = 111_195;
const SQUARE_METERS_PER_ACRE = 4046.856;

export function acresOf(shape: Area): number {
  let total = 0;
  for (const rings of polygonsOf(shape)) {
    rings.forEach((ring, i) => {
      const acres = (Math.abs(ringArea(ring)) * Math.cos((ring[0][1] * Math.PI) / 180) * METERS_PER_DEGREE ** 2) / SQUARE_METERS_PER_ACRE;
      total += i === 0 ? acres : -acres;
    });
  }
  return total;
}

/** [longitude, latitude] of the middle of its largest piece. */
export function middleOf(shape: Area): [number, number] {
  const ring = polygonsOf(shape).map((rings) => rings[0]).reduce((a, b) => (Math.abs(ringArea(b)) > Math.abs(ringArea(a)) ? b : a));
  const [x0, y0] = ring[0];
  let [x, y] = [0, 0];
  for (let i = 0; i < ring.length - 1; i++) {
    const [ax, ay, bx, by] = [ring[i][0] - x0, ring[i][1] - y0, ring[i + 1][0] - x0, ring[i + 1][1] - y0];
    const cross = ax * by - bx * ay;
    x += (ax + bx) * cross;
    y += (ay + by) * cross;
  }
  const area = ringArea(ring);
  return [x0 + x / (6 * area), y0 + y / (6 * area)];
}

export function isInside(shape: Area, [x, y]: [number, number]): boolean {
  let inside = false;
  for (const ring of polygonsOf(shape).flat()) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[j];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
  }
  return inside;
}
