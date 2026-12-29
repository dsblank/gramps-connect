// Ancestor fan chart (View > Tree's "Fan" chart style) -- a radial sibling to
// treeChart.ts's box tree, sharing its overall shape (imperative d3, one SVG
// built and returned per render, d3-zoom for pan/zoom, `var(--mantine-...)`
// tokens for most chrome) but a completely different layout: a full 360°
// circle split by the father/mother binary already baked into
// TreeNode.children ([father, mother], see treeData.ts's ancestorNode)
// rather than d3-hierarchy's tree() layout -- root sits at the panel's own
// visual center, a full disc at its own radius, with each generation
// beyond it splitting the remaining circle in half again (so a parent
// fills an entire half-circle, a grandparent a quarter, and so on), not
// the half-dome (-90°..+90°) shape an ahnentafel fan chart more typically
// uses -- doubling the angular room every generation gets reads better at
// depth than the extra "which way is up" orientation cost, for this app's
// own tree sizes. Two color schemes (Generation, Age at death), ported
// from harrywind.nl's own reference implementation -- see GEN_COLORS/
// DEATH_COLORS -- plus an optional "size by lifespan" radial mode ported
// instead from a fanchart.py a Gramps discourse contributor shared
// (nodeRadii/computeYearScale below): every wedge's own inner/outer radius
// is that person's own death/birth year on a shared today-anchored scale,
// independent of its parent's position, so overlapping generations (a
// child is almost always born while their parent is still alive) draw as
// genuinely overlapping wedges rather than a nested ring per generation --
// legible because paint order is ascending by depth (root under, oldest
// ancestors on top) combined with each generation's angular span always
// being a proper subset of its own child's, not any special-cased shape.
import { arc as d3arc } from "d3-shape";
import { create, pointer, select } from "d3-selection";
import "d3-transition";
import { zoom, zoomIdentity, zoomTransform, type ZoomTransform } from "d3-zoom";
import type { TreeNode, TreePersonRaw } from "../store/treeData";
import { lifeEventDate } from "../store/lifeEventDates";
import { DEFAULT_MAX_AGE, layoutDescendants, lifeSpans, personSpan, yearOf, yearScaleFor } from "./fanDescendants";
import { setExportCloneHook } from "../store/chartExport/prepareSvg";
import { gradientColor, NO_DATA_COLOR, textColorOn, type PersonColoring } from "./personColors";
import { generationColor, type FanPalette } from "./fanPalettes";

export const RING = 70;
/** The parent-inherited edge's own inset, per generation -- edgeInset's own
 * doc comment on why a flat amount here is enough to guarantee nesting
 * without needing to track/grow anything across levels, and why it doesn't
 * bias a wedge's own center angle despite only ever touching one edge.
 * Deliberately *not* used for the edge a wedge shares with its own sibling
 * -- see collectWedges' own insetSide split, which leaves that edge exactly
 * at the raw midpoint instead: the two siblings share that boundary line
 * outright, separated only by their own strokes, per feedback that they
 * should be "almost touching" and could just "share that inside line
 * between them". */
export const PER_GEN_INSET_RAD = (1 * Math.PI) / 180;
/** Floor under a wedge's own *rendered* angular width -- edgeInset's own
 * ceiling keeps the parent-inherited edge's inset from eating past this, so
 * a wedge can shrink toward a sliver at extreme depth but never invert to a
 * negative span. */
export const MIN_RENDERED_WIDTH_RAD = (0.5 * Math.PI) / 180;

const CORNER_RADIUS = 2;

/** Both palettes below are ported verbatim from harrywind.nl's own compiled
 * JS (its `GEN_COLORS`/`DEATH_COLORS` constants), not this app's usual
 * dataviz-skill-validated palette -- this feature's whole point is to steal
 * the reference site's own look, so these are a deliberate exception to
 * that validator the same way genderColors.ts's GENDER_FILL already is
 * (a hand-picked domain pair, not a generated categorical slot). Each
 * GEN_COLORS entry is [fill, stroke] -- generation 1 is root/self, 1-indexed
 * to match the source; depths past 12 wrap rather than resetting to slot 1
 * outright, so a deeply "Increase depth"-ed branch still reads as
 * progressing. Same hex used for both light and dark mode: harrywind has no
 * dark mode of its own to steal a variant from, so there's nothing to
 * diverge -- revisit if these read poorly against the dark chart surface. */
const GEN_COLORS: readonly (readonly [string, string])[] = [
  ["#e2a545", "#b9822f"],
  ["#e0c24a", "#b89b32"],
  ["#a7c67e", "#7d9c56"],
  ["#78c2ad", "#4f9686"],
  ["#7ba3c9", "#5279a0"],
  ["#9a8dc9", "#6f639f"],
  ["#c187ac", "#985e83"],
  ["#c97e7e", "#a05252"],
  ["#cf9a5c", "#a8763a"],
  ["#b06b4a", "#8a4a30"],
  ["#8f9c6a", "#6f7a4e"],
  ["#6a9c8f", "#4e7a6f"],
];

/** A 3-stop (pale/mid/dark) gradient for the "Age at death" scheme, walked
 * the same two-segment way harrywind's own
 * `d3.scaleLinear().domain([lo,mid,hi]).range(DEATH_COLORS)` does -- see
 * personColors.ts's gradientColor. The "Original" Age at death palette;
 * charts/fanPalettes.ts has the others. */
export const DEATH_COLORS: readonly [string, string, string] = ["#eaf1ec", "#5f97c9", "#232449"];

/** GEN_COLORS' fills alone, for the Palette list's "Original" sample. */
export const GEN_FILLS: readonly string[] = GEN_COLORS.map(([fill]) => fill);

/** "tag"/"attribute"/"filter" color each person from FanChartOptions.personColoring
 * (charts/personColors.ts), built by the caller from the people drawn. */
export type FanColorScheme = "gen" | "death" | "tag" | "attribute" | "filter";

function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: readonly [number, number, number]): string {
  const c = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** d3's own `color(hex).darker(0.9)` (each channel scaled by 0.7^0.9) --
 * harrywind's own strokeFor falls back to exactly this for any scheme
 * without its own hand-picked stroke pair (GEN_COLORS' own [1] slot is only
 * used for the 'gen' scheme itself); used here the same way, for 'death'. */
function darken(hex: string): string {
  const factor = Math.pow(0.7, 0.9);
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex([r * factor, g * factor, b * factor]);
}

function genFill(depth: number): string {
  return GEN_COLORS[depth % GEN_COLORS.length][0];
}

function genStroke(depth: number): string {
  return GEN_COLORS[depth % GEN_COLORS.length][1];
}

function clipString(s: string, widthPx: number, fontSize = 12): string {
  if (!s) return "";
  const nChar = Math.floor(widthPx / (fontSize * 0.6));
  if (s.length <= nChar) return s;
  if (nChar < 2) return "";
  return `${s.slice(0, nChar - 2)}…`;
}

function fitsWidth(s: string, widthPx: number, fontSize: number): boolean {
  return s.length * fontSize * 0.6 <= widthPx;
}

/** One on-wedge text line -- wedgeLabelLines' own output, stacked by
 * renderFanChart in order (first line nearest the wedge's outer edge when
 * unflipped). */
export interface WedgeLabelLine {
  text: string;
  size: number;
  kind: "name" | "date";
}

/** Line height as a multiple of font size. */
const LINE_HEIGHT = 1.2;

/** The given-name text that fits `widthPx`: all given names, else just the
 * first, else that first one truncated. */
function givenLabel(given: string, widthPx: number, fontSize: number): string {
  if (fitsWidth(given, widthPx, fontSize)) return given;
  const first = given.split(/\s+/)[0];
  return fitsWidth(first, widthPx, fontSize) ? first : clipString(first, widthPx, fontSize);
}

/** What text a person's wedge shows, given its usable text box -- `widthPx`
 * along each line, `heightPx` across the stacked lines (fanChart's own
 * orientation choice decides which wedge dimension is which). Names come
 * first, then the birth and death dates while there's room:
 *  - the whole name on one line when it fits (all given names, else the
 *    first one plus the surname);
 *  - otherwise given name(s) and surname on two separate lines, as Gramps'
 *    own fan chart does, rather than dropping either;
 *  - with room for only one name line, the given name -- it's what tells
 *    generations apart, where the surname usually repeats down a line.
 * Returns no lines at all when not even one name line fits, so the wedge
 * carries no text and its tooltip alone identifies it. */
export function wedgeLabelLines(
  person: TreePersonRaw,
  widthPx: number,
  heightPx: number,
  nameSize: number,
  dateSize: number,
): WedgeLabelLine[] {
  const given = person.profile?.name_given?.trim() || "";
  const surname = person.profile?.name_surname?.trim() || "";
  const nameH = nameSize * LINE_HEIGHT;
  const dateH = dateSize * LINE_HEIGHT;
  if (heightPx < nameSize || widthPx < nameSize) return [];

  let names: string[];
  const full = [given, surname].filter(Boolean).join(" ");
  const firstFull = [given.split(/\s+/)[0], surname].filter(Boolean).join(" ");
  if (full && fitsWidth(full, widthPx, nameSize)) names = [full];
  else if (firstFull && fitsWidth(firstFull, widthPx, nameSize)) names = [firstFull];
  else if (given && surname && heightPx >= 2 * nameH) {
    names = [givenLabel(given, widthPx, nameSize), clipString(surname, widthPx, nameSize)];
  } else if (given) names = [givenLabel(given, widthPx, nameSize)];
  else names = [clipString(surname, widthPx, nameSize)];
  // Just "…" says nothing.
  names = names.filter((name) => name && name !== "…");
  if (names.length === 0) return [];

  const lines: WedgeLabelLine[] = names.map((text) => ({ text, size: nameSize, kind: "name" }));
  let budget = heightPx - names.length * nameH;
  for (const [event, mark] of [["birth", "*"], ["death", "†"]] as const) {
    const date = lifeEventDate(person, event);
    if (!date || budget < dateH) continue;
    const text = clipString(`${mark}${date}`, widthPx, dateSize);
    if (!text) continue;
    lines.push({ text, size: dateSize, kind: "date" });
    budget -= dateH;
  }
  return lines;
}

/** The native-tooltip text for one wedge's own `<title>` -- name plus
 * birth/death dates when known, so hovering a wedge too small to carry its
 * own on-wedge text (hasRoomForLabel's own doc comment) still surfaces who
 * it is and when they lived. `\n` renders as a real line break in every
 * major browser's own title tooltip. */
function personTooltip(p: TreePersonRaw): string {
  const name = [p.profile?.name_given, p.profile?.name_surname].filter(Boolean).join(" ") || "(unnamed person)";
  const birth = lifeEventDate(p, "birth");
  const death = lifeEventDate(p, "death");
  const dates = [birth ? `b. ${birth}` : null, death ? `d. ${death}` : null].filter(Boolean).join(", ");
  return dates ? `${name}\n${dates}` : name;
}

/** Shrinks with depth, floor NAME_FONT_MIN -- harrywind's own labels do the
 * same (its own `fits()`/shrink loop uses live DOM text measurement to hit
 * an exact per-wedge fit; this is the same idea, a fixed depth-based curve
 * instead, since this chart already truncates by an estimated character
 * width (clipString) rather than measuring rendered text). The date line
 * runs 1px smaller than the name, floor DATE_FONT_MIN. harrywind's own
 * labels use 2px and a 5px floor, which made the years too small to read
 * (issue #63); wedgeLabelLines still drops or shortens a date that doesn't
 * fit. */
const NAME_FONT_MAX = 11;
const NAME_FONT_MIN = 6;
const NAME_FONT_STEP = 0.7;
const DATE_FONT_MIN = 6;

function nameFontSize(depth: number): number {
  return Math.max(NAME_FONT_MIN, NAME_FONT_MAX - depth * NAME_FONT_STEP);
}

/** The narrowest a wedge in generation `depth` can be and still carry one
 * line of text (labelBox's radial height, in fixed-width rings). */
export function minLabelSpan(depth: number): number {
  return (nameFontSize(depth) + 3) / (RING * (depth + 0.25));
}

function dateFontSize(depth: number): number {
  return Math.max(DATE_FONT_MIN, nameFontSize(depth) - 1);
}

/** Depth of the deepest branch currently loaded (0 = root only) -- used by
 * components/visuals/FanChart.tsx to detect "the tree just grew" (a fresh
 * "Increase depth" batch resolved) so it knows to re-fit the view instead
 * of preserving whatever pan/zoom was already showing. */
export function treeMaxDepth(node: TreeNode | null | undefined): number {
  if (!node?.children) return 0;
  return 1 + Math.max(0, ...node.children.map(treeMaxDepth));
}

/** Clips a fetched ancestor tree down to at most `maxDepth` generations
 * below the root (0 = root only), dropping deeper `children` without
 * touching anything else -- TreeView.tsx's own "Decrease depth" button
 * hides already-fetched generations this way rather than discarding them:
 * a later "Increase depth" click just re-reveals the same nodes from
 * `data`, no re-fetch. Doesn't (and shouldn't) touch `hasMore` on a
 * clipped-away node -- collectBoundaryNodes (TreeView.tsx) always walks the
 * *full*, un-clipped tree to decide what's really left to fetch, regardless
 * of what's currently displayed. */
export function trimTreeToDepth(node: TreeNode, maxDepth: number): TreeNode {
  if (!node.children || maxDepth <= 0) {
    if (!node.children) return node;
    const { children: _children, ...rest } = node;
    return rest;
  }
  return { ...node, children: node.children.map((child) => trimTreeToDepth(child, maxDepth - 1)) };
}

/** MIN_THICKNESS keeps a short life (or an infant death) visibly clickable
 * rather than collapsing to a sliver -- not part of the reference port
 * below, just a defensive floor on top of it. */
const MIN_THICKNESS = 20;
/** The fixed logical radius the *oldest currently-loaded* ancestor's own
 * birth year is scaled to land on -- see computeYearScale's own doc
 * comment. Arbitrary in absolute terms (computeFitTransform's own
 * zoom-to-fit rescales the whole circle to the panel regardless), chosen
 * just to be comfortably larger than RING * a typical loaded depth so
 * fixed and lifespan modes feel similarly sized at a glance. */
const CHART_MAX_RADIUS = 640;
/** Floor under how far back computeYearScale's own min-birth-year scan
 * will look -- not in the reference port (its CSV input is presumably
 * already reasonable), added here since extractYear can occasionally grab
 * the wrong 4 digits out of a garbled date string, and a single such
 * outlier would otherwise compress the *entire* chart's scale to fit it. */
const MAX_YEARS_BACK = 400;

/** Pulls the first 4-digit year out of a profile date string -- these
 * arrive already display-formatted ("12 Jan 1982", "about 1900", "bef
 * 1875"; see treeData.ts's own TreePersonRaw doc comment), not a raw
 * GrampsDate struct with a numeric year field, so a regex is the only way
 * to get a year back out of one without a second API round-trip. Good
 * enough for a chart dimension, not meant to be exact. */
function extractYear(dateStr: string | undefined): number | null {
  const m = dateStr?.match(/\d{4}/);
  return m ? Number(m[0]) : null;
}

/** The calendar axis's own scale: r=0 is *today*, not the root's own birth
 * year -- the only anchor that lets a still-living root (or ancestor)
 * reach the center rather than needing negative radius for "now". */
function currentYear(): number {
  return new Date().getFullYear();
}

/** Ported from a Gramps-discourse-contributed fanchart.py's own
 * `outer_radius`/`inner_radius` normalization: rather than a fixed
 * px-per-year constant, the scale is *derived* each render from the
 * currently-loaded tree itself, so that the oldest currently-loaded
 * ancestor's own birth year lands exactly on CHART_MAX_RADIUS -- a 3-
 * generation tree and a 10-generation tree both fill the same logical
 * radius; "Increase depth" loading more/older ancestors just makes every
 * wedge's own scale finer, not the circle bigger. Goes by everyone with a
 * birth year (whom nodeRadii places by it), floors the oldest of their birth years to the nearest decade
 * (the reference's own `min_ref_year`) the same way the year-axis ticks
 * below land on round numbers, and never looks back further than
 * MAX_YEARS_BACK regardless of what the data says. Null when nobody
 * loaded yet has one. */
function computeYearScale(tree: TreeNode | null): { minRefYear: number; pxPerYear: number } | null {
  const years: number[] = [];
  const walk = (node: TreeNode | null | undefined): void => {
    if (!node) return;
    const birth = yearOf(node.person, "birth");
    if (birth !== null) years.push(birth);
    node.children?.forEach(walk);
  };
  walk(tree);
  if (years.length === 0) return null;
  const now = currentYear();
  const oldest = Math.max(now - MAX_YEARS_BACK, Math.min(...years));
  const minRefYear = Math.floor(oldest / 10) * 10;
  const totalYears = Math.max(1, now - minRefYear);
  return { minRefYear, pxPerYear: (CHART_MAX_RADIUS - RING) / totalYears };
}

/** Today is RING from the center: the middle is the root's alone, or
 * living parents, who also reach today, would cover it and its name. */
function yearToRadius(year: number, pxPerYear: number): number {
  return RING + Math.max(0, currentYear() - year) * pxPerYear;
}

/** "Size by lifespan" mode's radius for one wedge -- computed straight from
 * that person's *own* birth/death years against the shared today-anchored
 * scale (computeYearScale's own `pxPerYear`, threaded down from
 * renderFanChart), independent of its parent wedge's own position: outerR
 * (farther from center = further back in time) is the birth year's own
 * radius, innerR (closer to center = more recent) is the death year's own
 * radius. Because an ancestor is essentially always still alive when their
 * own child is born, a parent's innerR routinely lands at a *smaller*
 * radius than their child's own outerR -- the two wedges genuinely overlap
 * on the calendar axis, same as their real lives did. The reference's own
 * fix for that isn't a taper -- it's paint order: renderFanChart draws
 * ascending by depth (root first/bottom, oldest ancestors last/top), and
 * since every ancestor's own angular slice is a proper *subset* of their
 * descendant's (the same recursive halving collectWedges always did), an
 * ancestor drawn on top only ever covers its own narrower slice of its
 * descendant -- the descendant stays visible everywhere outside that
 * slice, no artificial narrowing required. `fallbackInnerR` -- the calling
 * child's own outerR, the same "stack from where the descendant left off"
 * fallback fixed mode always uses -- kicks in when there's no birth year:
 * an empty {} placeholder, or a known person without one. `undated` marks
 * those, and anyone whose death isn't known (personSpan). */
function nodeRadii(
  node: TreeNode | null,
  fallbackInnerR: number,
  pxPerYear: number,
  maxAge: number,
): { innerR: number; outerR: number; undated: boolean } {
  const span = personSpan(node?.person, maxAge, currentYear());
  if (!span) return { innerR: fallbackInnerR, outerR: fallbackInnerR + RING, undated: true };
  const outerR = yearToRadius(span.start, pxPerYear);
  const innerR = Math.max(0, Math.min(yearToRadius(span.end, pxPerYear), outerR - MIN_THICKNESS));
  return { innerR, outerR: Math.max(outerR, innerR + MIN_THICKNESS), undated: span.undated };
}

/** Same birth/death parsing as nodeRadii, for the "Age at death" color
 * scheme -- kept separate since it has no MIN_THICKNESS clamp (that exists
 * for *layout*, a color scale wants the real extremes) and applies
 * regardless of whether "size by lifespan" is also on. */
function ageAtDeath(node: TreeNode | null): number | null {
  const birthYear = extractYear(lifeEventDate(node?.person, "birth"));
  const deathYear = extractYear(lifeEventDate(node?.person, "death"));
  return birthYear != null && deathYear != null && deathYear > birthYear ? deathYear - birthYear : null;
}

/** Smallest px gap between two adjacent tick labels the year axis will
 * allow -- drives niceYearStep below. A fixed *target tick count* (this
 * function's original approach) breaks down on a shallow tree: a small
 * totalYears still divided into ~6 ticks packs them at whatever spacing
 * falls out, with no floor -- exactly the overlapping-numerals mess a
 * short circle produced. Driving off a pixel floor instead means every
 * tree depth gets legible ticks, just fewer of them when the circle is
 * small. */
const MIN_TICK_SPACING_PX = 92;

/** The smallest "nice" round year step (1/2/5 x a power of ten) whose own
 * px spacing (step * pxPerYear) clears MIN_TICK_SPACING_PX -- rounds
 * `minStepYears` (already converted from that px floor by the caller) UP
 * to the next nice number, the standard d3-axis "nice ticks" heuristic,
 * hand-rolled since this chart doesn't otherwise depend on d3-scale/
 * d3-axis. */
function niceYearStep(minStepYears: number): number {
  const clamped = Math.max(1, minStepYears);
  const mag = Math.pow(10, Math.floor(Math.log10(clamped)));
  const norm = clamped / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return step * mag;
}

// Exported for __tests__/fanChart.test.ts, which checks the angular
// geometry directly (siblings meet exactly at their parent's own rendered
// center, every wedge nests strictly inside its parent, no inversion at
// depth) rather than by eyeballing screenshots -- see that file's own doc
// comment for why.
export interface Wedge {
  node: TreeNode | null;
  depth: number;
  /** This wedge's own raw angular allotment, inherited unchanged from
   * whichever side of its *parent's rendered* [drawA0,drawA1] split it
   * came from (collectWedges' own doc comment) -- i.e. already reflects
   * every ancestor's own inset, just not this node's. */
  a0: number;
  a1: number;
  /** The *rendered* angular bounds actually passed to arcGen -- a subset of
   * [a0,a1], insetting only the edge this wedge inherits from its own
   * parent (edgeInset's own doc comment); the edge it shares with its
   * sibling is left exactly at the raw midpoint (a "father" keeps its own
   * a1 unchanged as drawA1, a "mother" keeps a0 unchanged as drawA0), so
   * two siblings meet exactly, separated only by their own strokes. Equal
   * to a0/a1 outright for the root, which has no parent edge to inset
   * from. */
  drawA0: number;
  drawA1: number;
  innerR: number;
  outerR: number;
  /** With "Show lifespan": where the next generation's wedges start to cover
   * this one, which its text stays inside. */
  labelOuterR?: number;
  /** With "Show lifespan": drawn hatched, since the radii aren't both real
   * years. */
  undated?: boolean;
}

/** The parent-inherited edge's own inset for one wedge, given its raw
 * angular width -- a flat amount (PER_GEN_INSET_RAD), clamped so it can't
 * eat past MIN_RENDERED_WIDTH_RAD of the wedge's own rendered span. Looks
 * like it should need to *grow* with depth to keep a child from rendering
 * outside its own parent -- an earlier version threaded exactly that kind
 * of cumulative value through the recursion -- but it doesn't: each child's
 * raw [a0,a1] (the input to this function) is already a sub-range of its
 * parent's own *rendered* bounds (collectWedges splits children at the
 * parent's rendered center, not its raw one), so inserting any positive
 * amount off an already-contained sub-range keeps it contained, with no
 * cross-generation bookkeeping required. That parent/rendered-center split
 * is also what keeps a wedge's own center angle from drifting even though
 * only one of its two edges ever gets inset: a child's own two edges start
 * from its parent's *actual drawn* midpoint, not the parent's differently-
 * placed raw one, so nothing to correct for downstream. */
export function edgeInset(rawWidth: number): number {
  return Math.min(PER_GEN_INSET_RAD, Math.max(0, rawWidth - MIN_RENDERED_WIDTH_RAD));
}

/** Walks the ahnentafel binary tree (TreeNode.children is always exactly
 * [father, mother] once a node has any -- see treeData.ts's ancestorNode)
 * as deep as the currently-loaded data goes, splitting the angular range in
 * half at each step (father keeps the first/left half, mother the second/
 * right half -- the same convention harrywind.nl's own tRange uses). Depth
 * is unbounded here -- it stops wherever `node.children` is unset, which is
 * exactly TreeNode's own two boundary shapes: a `{}` placeholder (no known
 * person at all, `includeEmpty`'s doc comment in treeData.ts) draws as the
 * hatched "no record" wedge; a known person with `hasMore` (real further
 * ancestors just not fetched past this depth yet) draws normally with a
 * bare outer edge -- TreeView.tsx's own "Increase depth" button (not
 * anything drawn here) is what fetches those and grows this tree. Different
 * branches routinely end up different depths once a few rounds of that have
 * happened -- expected, not a bug, the same way a box tree's boundary can
 * sit at different depths per branch.
 *
 * `radiiFor` decouples radial layout from depth entirely: fixed mode just
 * stacks a constant RING width off the running radius, "size by lifespan"
 * mode (nodeRadii) computes each wedge's own radii from its own dates
 * instead, only falling back to the running radius when a date's missing
 * -- either way the same recursion produces both layouts with no other
 * change, and each node's own outerR is still what its own two children
 * get passed down as *their* fallback radius.
 *
 * `insetSide` says which of *this* node's two edges it inherited from its
 * own parent -- "a0" for a father, "a1" for a mother, "none" for the root
 * (which has no parent edge at all, so neither side insets). Children are
 * split at `(drawA0+drawA1)/2` -- this node's own *rendered* center, not
 * `(a0+a1)/2` -- which is what makes edgeInset's "just don't invert your
 * own wedge" guarantee sufficient for containment on its own.
 *
 * `applyInset` is fixed mode's own escape hatch: false forces every inset
 * to 0 (drawA0/drawA1 always equal a0/a1), so fixed mode's rings stay the
 * classic edge-to-edge annular sectors they always were -- the nesting
 * problem edgeInset solves is specific to calendar-anchored mode's
 * genuinely-overlapping radii (nodeRadii's own doc comment); fixed mode's
 * generations never overlap in the first place, so there's nothing for an
 * inset to fix and no reason to give up the flush look for it. */
export function collectWedges(
  node: TreeNode | undefined,
  depth: number,
  a0: number,
  a1: number,
  insetSide: "a0" | "a1" | "none",
  fallbackInnerR: number,
  radiiFor: (node: TreeNode | null, fallbackInnerR: number) => { innerR: number; outerR: number; undated?: boolean },
  applyInset: boolean,
  out: Wedge[],
): void {
  const n = node ?? null;
  const { innerR, outerR, undated } = radiiFor(n, fallbackInnerR);
  const inset = insetSide === "none" || !applyInset ? 0 : edgeInset(a1 - a0);
  const drawA0 = insetSide === "a0" ? a0 + inset : a0;
  const drawA1 = insetSide === "a1" ? a1 - inset : a1;
  const wedge: Wedge = { node: n, depth, a0, a1, drawA0, drawA1, innerR, outerR, undated };
  out.push(wedge);
  const kids = node?.children;
  if (!kids) return;
  if (applyInset) {
    const covered = Math.min(...kids.slice(0, 2).map((kid) => radiiFor(kid, outerR).innerR));
    wedge.labelOuterR = Math.max(innerR, Math.min(outerR, covered));
  }
  const mid = (drawA0 + drawA1) / 2;
  collectWedges(kids[0], depth + 1, drawA0, mid, "a0", outerR, radiiFor, applyInset, out);
  collectWedges(kids[1], depth + 1, mid, drawA1, "a1", outerR, radiiFor, applyInset, out);
}

/** Caps how far "fit to window" will zoom IN for a very shallow tree (e.g.
 * just root + one generation) -- fitting a tiny circle to a large panel
 * would otherwise blow it up to an ungainly size. Already includes
 * FIT_ZOOM_BOOST (both this and computeFitTransform's own padding-limited
 * case are boosted by the same factor, so a shallow tree capped here and a
 * deep one capped by panel size end up feeling equally "zoomed in"). */
const MAX_FIT_SCALE = 2.5 * 1.25;
const FIT_PAD = 24;
/** The initial "fit whole circle to window" scale, on top of whatever the
 * padded-panel math alone would give -- per feedback that the tight fit
 * read as sitting too far back, about 25%. Applied uniformly to both the
 * panel-size-limited case and MAX_FIT_SCALE's own shallow-tree cap (rolled
 * into that constant directly) rather than only one of the two, so a
 * shallow and a deep tree still feel consistently zoomed relative to each
 * other. */
const FIT_ZOOM_BOOST = 1.25;

/** The zoom transform that frames the *whole* currently-drawn circle within
 * bboxWidth x bboxHeight, root re-centered in the panel -- a computed scale
 * instead of a fixed 1:1 one (renderTreeChart's own doc comment makes the
 * same call, for the same reason). The bounding box is a full disc of
 * radius maxR (x and y both in [-maxR,maxR]), so both dimensions divide by
 * `2*maxR`. Root (content (0,0)) already renders at its default screen
 * position from the svg's own viewBox alone (xOffset/yOffset below), with
 * the zoom transform at identity -- so `k=scale` with tx=ty=0
 * (zoomIdentity's own defaults, untouched here) keeps it exactly there
 * while changing only the scale, since scaling never moves the origin. */
function computeFitTransform(wedges: Wedge[], bboxWidth: number, bboxHeight: number): ZoomTransform {
  const maxR = Math.max(RING, ...wedges.map((w) => w.outerR));
  const availWidth = Math.max(40, bboxWidth - 2 * FIT_PAD);
  const availHeight = Math.max(40, bboxHeight - 2 * FIT_PAD);
  const scale = Math.min((availWidth / (2 * maxR)) * FIT_ZOOM_BOOST, (availHeight / (2 * maxR)) * FIT_ZOOM_BOOST, MAX_FIT_SCALE);
  return zoomIdentity.scale(scale);
}

/** Click-to-center's own zoom cap/floor -- much more permissive than
 * MAX_FIT_SCALE (which bounds fitting the *whole circle*): a single clicked
 * wedge, especially several generations out, is routinely a small sliver of
 * the full chart, and the whole point of centering on it is to zoom in on
 * that detail. MIN_SLICE_ZOOM is mostly defensive (root's own wedge is the
 * one realistic case that zooms *out*, since it spans the full circle at
 * radius 0..RING). */
const MAX_SLICE_ZOOM = 8;
const MIN_SLICE_ZOOM = 0.4;
/** A tight fit (scale = exactly "wedge fills the padded panel") reads as
 * uncomfortably close -- there's no surrounding context left to see which
 * branch this even is. Applied to the raw fit scale before the MAX/MIN
 * clamp above, so those two stay true ceiling/floor values regardless of
 * this factor. */
const SLICE_ZOOM_HEADROOM = 0.55;

/** The content-space bounding box of one wedge, then the scale that fits it
 * (with FIT_PAD's own padding, backed off by SLICE_ZOOM_HEADROOM) within
 * bboxWidth x bboxHeight, and the box's own center to frame on. Checked
 * against all 4 corners (innerR/outerR x a0/a1, each mapped through the
 * same (r sinθ, -r cosθ) point formula collectWedges' own callers use) plus,
 * for each of the 4 cardinal directions (top/right/bottom/left) the wedge's
 * own angular span crosses, that direction's own true extremum at outerR --
 * not captured by any corner. A wide top-level wedge (root's own two
 * children each span a full 180°) routinely crosses 2-3 of the 4 cardinal
 * directions, unlike a half-dome layout's own top-only case. */
function wedgeFrame(w: Wedge, bboxWidth: number, bboxHeight: number): { cx: number; cy: number; scale: number } {
  const point = (r: number, theta: number): [number, number] => [r * Math.sin(theta), -r * Math.cos(theta)];
  const pts: [number, number][] = [
    point(w.innerR, w.a0),
    point(w.outerR, w.a0),
    point(w.innerR, w.a1),
    point(w.outerR, w.a1),
  ];
  for (const cardinal of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    if (w.a0 <= cardinal && w.a1 >= cardinal) pts.push(point(w.outerR, cardinal));
  }
  const xMin = Math.min(...pts.map((p) => p[0]));
  const xMax = Math.max(...pts.map((p) => p[0]));
  const yMin = Math.min(...pts.map((p) => p[1]));
  const yMax = Math.max(...pts.map((p) => p[1]));
  const availWidth = Math.max(40, bboxWidth - 2 * FIT_PAD);
  const availHeight = Math.max(40, bboxHeight - 2 * FIT_PAD);
  const rawScale = Math.min(availWidth / Math.max(1, xMax - xMin), availHeight / Math.max(1, yMax - yMin));
  return {
    cx: (xMin + xMax) / 2,
    cy: (yMin + yMax) / 2,
    scale: Math.min(MAX_SLICE_ZOOM, Math.max(MIN_SLICE_ZOOM, rawScale * SLICE_ZOOM_HEADROOM)),
  };
}

interface AxisData {
  maxR: number;
  ticks: { x: number; year: number }[];
  tickRadii: number[];
  /** Where the axis line starts either side of the center. */
  innerR: number;
}

/** "Show lifespan" mode's year-axis geometry -- computed once and used
 * twice (renderFanChart draws the reference arcs from it *before* the
 * wedges, so they sit behind them, then the axis line/ticks/labels after,
 * so those stay readable on top). `yearAtCenter` is today for ancestors
 * and the root's birth for descendants, which falls `startR` from the
 * center (yearToRadius), and `yearAtRim` the other end; a
 * wedge's edges read off it as that person's real birth and death years.
 * Marks round years, outside the root's own name (`innerR`). */
function computeAxisData(yearAtCenter: number, yearAtRim: number, startR: number, innerR: number): AxisData {
  const [first, last] = [Math.min(yearAtCenter, yearAtRim), Math.max(yearAtCenter, yearAtRim)];
  const pxPerYear = (CHART_MAX_RADIUS - startR) / Math.max(1, last - first);
  const step = niceYearStep(MIN_TICK_SPACING_PX / pxPerYear);
  const ticks: { x: number; year: number }[] = [];
  const tickRadii: number[] = [];
  for (let year = Math.ceil(first / step) * step; year <= last; year += step) {
    const r = startR + Math.abs(year - yearAtCenter) * pxPerYear;
    if (r <= innerR) continue;
    tickRadii.push(r);
    ticks.push({ x: -r, year }, { x: r, year });
  }
  return { maxR: CHART_MAX_RADIUS, ticks, tickRadii, innerR };
}

/** Ctrl+Shift+drag rotates in steps of this many degrees. */
const SHIFT_SNAP_STEP = 15;
/** A rotation drag released within this many degrees of upright snaps to
 * exactly 0°. */
const UPRIGHT_SNAP = 3;
const ROTATE_TRANSITION = "fan-rotate";

/** Makes every arc path id unique across renders -- an old and a new chart
 * can briefly share the document, and `href="#id"` resolves document-wide. */
let fanRenderSeq = 0;

/** Whether text centered at `thetaDeg` (0 = north, clockwise), with the fan
 * turned `rotation` degrees, would read upside down on screen: in the lower
 * half for text following the ring, the left half for radial text. */
function readsUpsideDown(thetaDeg: number, rotation: number, radial: boolean): boolean {
  const onScreen = (((thetaDeg + rotation) % 360) + 360) % 360;
  return radial ? onScreen > 180 : onScreen > 90 && onScreen < 270;
}

/** The arc path one curved label line sits on: the wedge's full angular
 * span [a0,a1] (radians), at the radius that puts the line's center
 * `offset` px from the wedge's middle radius `midR` -- outward for a
 * negative offset, or inward once flipped, so the stack's first line
 * always ends up on top as read. Drawn clockwise normally; flipped, it
 * runs counter-clockwise, which turns the glyphs to face the center. The
 * radius is the text *baseline*, so it sits a bit inside (or, flipped,
 * outside) the line's center -- `textPath` text can't use
 * dominant-baseline reliably, and svg2pdf's flattening (exportChart.ts)
 * reads glyph positions straight off the baseline. */
export function fanArcPath(a0: number, a1: number, midR: number, offset: number, size: number, flip: boolean): string {
  const center = flip ? midR + offset : midR - offset;
  const r = Math.max(0.1, flip ? center + size * 0.35 : center - size * 0.35);
  const [from, to] = flip ? [a1, a0] : [a0, a1];
  const round = (v: number) => Math.round(v * 100) / 100 + 0;
  const pt = (a: number) => `${round(r * Math.sin(a))} ${round(-r * Math.cos(a))}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${pt(from)}A${round(r)} ${round(r)} 0 ${large} ${flip ? 0 : 1} ${pt(to)}`;
}

/** Points every wedge label the right way for the fan's current
 * `rotation`, purely from the data-* attributes renderFanChart wrote --
 * so it works the same on the live chart (every rotation change) and on
 * an export's detached copy (registered via setExportCloneHook, for an
 * export drawn upright). Straight labels get a transform: root
 * counter-rotates to stay level; radial ones run outward (`rotate(θ-90)
 * translate(midR,0)` puts local +x along the radius at the wedge's
 * midpoint). Curved lines get their arc path (fanArcPath). With flipping
 * off (`data-fan-flip="0"`), nothing is ever turned to read upright. */
export function orientFanLabels(svg: SVGSVGElement, rotation: number): void {
  const flipOn = svg.getAttribute("data-fan-flip") !== "0";
  for (const g of svg.querySelectorAll<SVGGElement>("g.fan-label")) {
    const mode = g.getAttribute("data-mode");
    if (mode === "root") {
      g.setAttribute("transform", flipOn ? `rotate(${-rotation})` : "");
    } else if (mode === "radial") {
      const theta = Number(g.getAttribute("data-theta"));
      const flip = flipOn && readsUpsideDown(theta, rotation, true);
      g.setAttribute("transform", `rotate(${theta - 90}) translate(${g.getAttribute("data-midr")},0)${flip ? " rotate(180)" : ""}`);
    }
  }
  for (const path of svg.querySelectorAll<SVGPathElement>("path.fan-arc")) {
    const num = (name: string) => Number(path.getAttribute(name));
    const a0 = num("data-a0");
    const a1 = num("data-a1");
    const flip = flipOn && readsUpsideDown((((a0 + a1) / 2) * 180) / Math.PI, rotation, false);
    path.setAttribute("d", fanArcPath(a0, a1, num("data-midr"), num("data-offset"), num("data-size"), flip));
  }
}

/** Per-SVG "animate back to upright" hook, registered by renderFanChart --
 * a side table rather than a return-value change so renderFanChart keeps
 * renderTreeChart's own plain "returns the SVG" contract. A WeakMap so a
 * replaced SVG's entry goes away with it. */
const fanRotationResetters = new WeakMap<SVGSVGElement, () => void>();

/** Animates a fan chart SVG rendered by renderFanChart back to 0° rotation
 * (FanChart.tsx's own compass button). A no-op if it's already upright or
 * isn't a fan chart SVG. */
export function resetFanRotation(svg: SVGSVGElement): void {
  fanRotationResetters.get(svg)?.();
}

export type FanDirection = "ancestors" | "descendants";

export interface FanChartOptions {
  /** Which way the tree runs out from the root. Defaults to ancestors. */
  direction?: FanDirection;
  bboxWidth: number;
  bboxHeight: number;
  /** Read off the previous render's SVG (d3-zoom's `zoomTransform`) and
   * handed back in, so panning/zooming survives a resize, selection change,
   * or expand -- same convention as renderTreeChart's own `initialZoom`. */
  initialZoom?: ZoomTransform | null;
  /** Read off the previous render's SVG (its own `data-fan-rotation`
   * attribute -- d3-zoom's `zoomTransform` has nothing for this, unlike
   * pan/zoom) and handed back in, same "survive a rebuild" convention as
   * `initialZoom` -- but never gated behind `shouldFit`
   * (components/visuals/FanChart.tsx): a fresh root or a lifespan-mode flip
   * changes the *geometry* enough to need a fresh fit, but rotation is a
   * pure viewing preference orthogonal to that, so it carries over
   * regardless. */
  initialRotation?: number;
  /** Called with the current rotation (degrees, unnormalized mid-drag,
   * wrapped into [0,360) once a gesture or reset settles) whenever it
   * changes -- what FanChart.tsx's own compass button reads to decide
   * whether to show itself and which way to tilt its needle. */
  onRotationChange?: (degrees: number) => void;
  /** A click *selects* a person, same "click selects, doesn't navigate" rule
   * as renderTreeChart's own onSelectPerson -- TreeView.tsx owns what
   * "selected" means (its shared PersonCard). */
  onSelectPerson?: (handle: string) => void;
  selectedHandle?: string | null;
  /** "Size wedges by lifespan" toggle (TreeView.tsx's own Checkbox) -- see
   * collectWedges' own doc comment on how this reaches the layout. */
  sizeByLifespan: boolean;
  /** With sizeByLifespan: someone with no death recorded counts
   * as living until this age (Preferences > Living People). */
  maxAge?: number;
  /** "Generation"/"Age at death" (TreeView.tsx's own SegmentedControl) --
   * see fillFor/strokeFor below. */
  colorScheme: FanColorScheme;
  /** Required for the "tag"/"attribute"/"filter" schemes; ignored otherwise. */
  personColoring?: PersonColoring | null;
  /** The "gen"/"death" schemes' palette (charts/fanPalettes.ts); null or
   * omitted keeps their Original colors. Ignored for the other schemes. */
  palette?: FanPalette | null;
  /** The handle to animate the view onto -- components/visuals/FanChart.tsx
   * sets this to whichever wedge was just clicked, the same "target,
   * independent of whether this render actually animates to it" split
   * renderTreeChart's own centerHandle/centerOnSelect makes. */
  centerHandle?: string | null;
  /** When true and `centerHandle` matches a currently-drawn wedge, the view
   * animates to frame that whole wedge -- centered, and zoomed to whatever
   * scale fits its own bounding box (wedgeFrame below), unlike
   * renderTreeChart's own centerOnSelect (a box tree's boxes are all the
   * same size, so there's nothing to zoom to fit). components/visuals/
   * FanChart.tsx sets this only on the render where the selection just
   * changed (a fresh click), not on every rebuild while it stays the
   * same. */
  centerOnSelect?: boolean;
  /** Keep wedge text readable: turn labels that would otherwise read upside
   * down (lower half, or left half for radial text) a half-turn, like
   * Gramps' own fan chart "flip" option. Defaults to true. */
  flipLabels?: boolean;
}

/** Draws the fan of ancestors (or, per `direction`, descendants) into a fresh SVG sized to bboxWidth/bboxHeight and
 * returns it -- the caller (components/visuals/FanChart.tsx) owns inserting
 * and removing it from the DOM, same contract as renderTreeChart. Root sits
 * at the panel's own center as a full disc, with each generation beyond it
 * splitting the remaining full circle in half again (angle -180°..+180° in
 * d3-arc's own 0=north/clockwise convention) -- see this file's own header
 * comment on why a full circle rather than the more typical half-dome
 * ahnentafel layout. */
export function renderFanChart(
  tree: TreeNode | null,
  {
    bboxWidth, bboxHeight, initialZoom, initialRotation, onRotationChange, onSelectPerson, selectedHandle, direction = "ancestors", maxAge = DEFAULT_MAX_AGE, sizeByLifespan, colorScheme,
    personColoring, palette = null, centerHandle, centerOnSelect, flipLabels = true,
  }: FanChartOptions,
): SVGSVGElement {
  const svg = create("svg").attr("font-family", "var(--mantine-font-family)").attr("font-size", 12);
  // Hover brightness, ported from harrywind's own `.wedge:hover path` rule
  // -- cheap enough to inline as a real `<style>` element (this SVG has no
  // other stylesheet) rather than reproduce in JS.
  svg.append("style").text(".wedge:hover path{filter:brightness(1.08)}");
  const defs = svg.append("defs");

  // Unknown-ancestor placeholder fill: a faint diagonal hatch (same idea as
  // harrywind's own `#hatch` pattern) rather than leaving the slot blank, so
  // the chart still shows the *shape* of an unresearched branch.
  defs
    .append("pattern")
    .attr("id", "fan-hatch")
    .attr("width", 6)
    .attr("height", 6)
    .attr("patternTransform", "rotate(45)")
    .attr("patternUnits", "userSpaceOnUse")
    .call((g) => {
      g.append("rect").attr("width", 6).attr("height", 6).attr("fill", "var(--mantine-color-body)");
      g.append("line")
        .attr("x1", 0).attr("y1", 0).attr("x2", 0).attr("y2", 6)
        .attr("stroke", "var(--mantine-color-default-border)")
        .attr("stroke-width", 2);
    });

  // data-export-content/-transform: store/chartExport/prepareSvg.ts's own
  // opt-in convention -- a whole-chart export drops pan/zoom but keeps the
  // rotation (kept current by setRotation below).
  const chartContent = svg.append("g").attr("id", "fan-chart-content").attr("data-export-content", "");

  // Root (content (0,0)) sits at the panel's own visual center (xOffset/
  // yOffset below), with the chart free to pan in every direction -- no
  // resting-line floor to clamp against, unlike a half-dome layout's own
  // root-anchored-at-the-bottom convention.
  //
  // Rotation is a second, independent transform component layered on top of
  // pan/zoom -- `rotate(deg)` as the innermost step (composeTransform's own
  // ordering) turns the wedges around content-space (0,0), which is root's
  // own center, before zoom's translate/scale ever apply, so root stays put
  // under the pointer regardless of rotation. Plain `let`s (not React
  // state): d3 already owns this render's whole imperative DOM, and every
  // consumer of `rotation` below (composeTransform's default, the drag
  // gesture's own onMove/onUp) is a closure over this same function scope,
  // so no prop threading is needed the way FanChart.tsx's own
  // zoomRef/rotationRef needs a ref *across* renders instead.
  let rotation = initialRotation ?? 0;
  svg.attr("data-fan-rotation", String(rotation));
  chartContent.attr("data-export-transform", `rotate(${rotation})`);
  const composeTransform = (t: ZoomTransform, rot: number = rotation): string => `${t.toString()} rotate(${rot})`;
  // The one place `rotation` changes after setup -- keeps the drawn
  // transform, the `data-fan-rotation` attribute FanChart.tsx reads back
  // on rebuild, and onRotationChange all in step.
  const setRotation = (degrees: number): void => {
    rotation = degrees;
    chartContent.attr("transform", composeTransform(zoomTransform(svg.node()!)));
    svg.attr("data-fan-rotation", String(rotation));
    chartContent.attr("data-export-transform", `rotate(${rotation})`);
    orientFanLabels(svg.node()!, rotation);
    onRotationChange?.(rotation);
  };
  // A named transition so it never cancels (or is cancelled by) d3-zoom's
  // own unnamed click-to-center transition on this same svg. Animates the
  // short way round: 350° goes forward 10°, not back 350°.
  fanRotationResetters.set(svg.node()!, () => {
    const wrapped = ((rotation % 360) + 360) % 360;
    const from = wrapped > 180 ? wrapped - 360 : wrapped;
    if (from === 0) return;
    svg
      .transition(ROTATE_TRANSITION)
      .duration(400)
      .tween("rotate", () => (eased: number) => setRotation(from * (1 - eased)))
      .on("end", () => setRotation(0));
  });

  const zoomBehavior = zoom<SVGSVGElement, undefined>().on("zoom", (e) => {
    chartContent.attr("transform", composeTransform(e.transform));
  });
  svg.call(zoomBehavior);

  // Ctrl/Cmd+Click-and-drag rotates -- same modifier convention as
  // DataTable.tsx's own range-select (e.ctrlKey || e.metaKey). Plain d3-
  // selection mousedown/mousemove/mouseup rather than d3-drag (not already
  // a dependency here): d3-zoom's own default `filter` already ignores any
  // non-wheel event with `ctrlKey` set
  // (https://d3js.org/d3-zoom#zoom_filter's own documented default), so a
  // Ctrl-held mousedown never starts *its* pan gesture in the first place --
  // this only has to layer a second, independent gesture on top, not
  // negotiate with zoom's over the same one.
  //
  // The drag itself tracks the *angle* from root's own screen position
  // (zoomTransform's translate -- content-space (0,0), same as
  // composeTransform's own rotation center) to the pointer, in the svg's own
  // coordinate system (d3.pointer already resolves screen coordinates
  // through the element's CTM, so this holds regardless of the panel's own
  // size/viewBox or the page's scroll position) -- so the wedge under the
  // cursor keeps tracking it directly, like turning a physical dial, rather
  // than a fixed px-of-drag-equals-degrees mapping that would feel
  // disconnected from the pointer near the rim vs. near the center. Screen
  // space (not content space) on purpose: it's what the pointer's own
  // movement is actually measured in, and staying in it sidesteps having to
  // account for the in-progress rotation while computing the *next* step of
  // that same rotation.
  //
  // Degrees, not radians, throughout to match `rotation`/composeTransform's
  // own unit. `rotation` itself is left unnormalized while dragging (only
  // wrapped into [0,360) once the gesture ends) so crossing the 0°/360°
  // seam mid-drag never has to special-cased -- atan2's own wraparound would
  // otherwise show up as a sudden ±360° jump in the running total.
  svg.on("mousedown", (startEvent: MouseEvent) => {
    if (!(startEvent.ctrlKey || startEvent.metaKey) || startEvent.button !== 0) return;
    startEvent.preventDefault();
    const svgNode = svg.node()!;
    const center = zoomTransform(svgNode);
    const angleAt = (event: MouseEvent): number => {
      const [px, py] = pointer(event, svgNode);
      return (Math.atan2(py - center.y, px - center.x) * 180) / Math.PI;
    };
    const startAngle = angleAt(startEvent);
    const startRotation = rotation;
    // Any in-flight reset animation would otherwise keep overwriting
    // `rotation` underneath the drag.
    svg.interrupt(ROTATE_TRANSITION);
    const onMove = (moveEvent: MouseEvent): void => {
      const raw = startRotation + (angleAt(moveEvent) - startAngle);
      // Shift is read per move (not just at mousedown) so it can be pressed
      // or released mid-drag, same as most drawing apps' own angle snap.
      setRotation(moveEvent.shiftKey ? Math.round(raw / SHIFT_SNAP_STEP) * SHIFT_SNAP_STEP : raw);
    };
    const onUp = (): void => {
      const wrapped = ((rotation % 360) + 360) % 360;
      // Landing a free-hand drag *exactly* back on 0° is near impossible
      // (the original "is it actually upright?" complaint), so a release
      // close enough to upright counts as upright.
      setRotation(wrapped < UPRIGHT_SNAP || wrapped > 360 - UPRIGHT_SNAP ? 0 : wrapped);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });

  const yearScale = sizeByLifespan && direction === "ancestors" ? computeYearScale(tree) : null;
  const radiiFor: Parameters<typeof collectWedges>[6] = yearScale
    ? (n, fallbackInnerR) => {
        const radii = nodeRadii(n, fallbackInnerR, yearScale.pxPerYear, maxAge);
        // A living root fills the middle too.
        return n === tree && radii.innerR <= RING ? { ...radii, innerR: 0 } : radii;
      }
    : (n, fallbackInnerR) => ({ innerR: fallbackInnerR, outerR: fallbackInnerR + RING });
  const spans = sizeByLifespan && direction === "descendants" && tree
    ? lifeSpans(tree, maxAge, currentYear())
    : null;
  const lifeScale = spans && yearScaleFor(spans, tree!, CHART_MAX_RADIUS);
  const wedges: Wedge[] = [];
  if (tree && direction === "descendants") {
    wedges.push(...layoutDescendants(tree, spans && lifeScale && { spans, scale: lifeScale, minThickness: MIN_THICKNESS }));
  } else if (tree) {
    collectWedges(tree, 0, -Math.PI, Math.PI, "none", 0, radiiFor, sizeByLifespan, wedges);
  }

  const axisData = yearScale ? computeAxisData(currentYear(), yearScale.minRefYear, RING, RING)
    : lifeScale ? computeAxisData(lifeScale.first, lifeScale.last, 0, wedges[0].labelOuterR ?? wedges[0].outerR)
    : null;

  // The reference arcs draw *before* the wedge group below, so they sit
  // behind the wedges (a `<circle>`/`<path>` painted later covers one
  // painted earlier in SVG's own painter's-algorithm order) rather than
  // dashing across their fill -- the axis line/ticks/labels themselves stay
  // on top, drawn later, since those need to stay readable as an overlay.
  // A faint dashed reference arc at each tick's own radius, spanning the
  // whole circle -- so a wedge far from the x-axis can still be read against
  // the year scale, not just the two wedges the tick label itself sits
  // under. Same idea (and stroke-dasharray) as harrywind's own
  // `.refCircle`. Degenerate innerRadius=outerRadius arc -- a d3-shape
  // idiom for "just the curve", since arc() otherwise draws a filled
  // annular sector.
  if (axisData) {
    const refArc = d3arc<number>()
      .innerRadius((r) => r)
      .outerRadius((r) => r)
      .startAngle(-Math.PI)
      .endAngle(Math.PI);
    chartContent
      .append("g")
      .attr("class", "ref-circles")
      .selectAll("path.ref-circle")
      .data(axisData.tickRadii)
      .join("path")
      .attr("class", "ref-circle")
      .attr("d", (r) => refArc(r))
      .attr("fill", "none")
      .attr("stroke", "var(--mantine-color-dimmed)")
      .attr("stroke-width", 1.2)
      .attr("stroke-dasharray", "1.5,3.5")
      .style("pointer-events", "none");
  }

  // "Age at death" scheme's own scale -- built from the currently-loaded
  // wedges' own extent, same as harrywind's own rebuildModel does each time
  // its data changes (a deeper "Increase depth" click widens the extent, so
  // this is recomputed on every render rather than once).
  const deathAges = wedges.map((w) => ageAtDeath(w.node)).filter((a): a is number => a != null);
  const deathLo = deathAges.length > 0 ? Math.min(...deathAges) : 0;
  const deathHi = deathAges.length > 0 ? Math.max(...deathAges) : 0;
  const deathStops: readonly string[] = palette ? palette.colors : DEATH_COLORS;
  const deathColorFor = (age: number): string =>
    gradientColor(deathStops, deathHi > deathLo ? (age - deathLo) / (deathHi - deathLo) : 0.5);
  // A picked palette for "Generation": gradients run out to the outermost
  // ring drawn, so they're rebuilt with each "Increase depth" too.
  const maxDepth = wedges.reduce((m, w) => Math.max(m, w.depth), 0);
  const genPalette = colorScheme === "gen" ? palette : null;

  // No Mantine-token fallback for "no data for this scheme" (a known person
  // missing a birth or death date) -- unlike the hatch pattern, which means
  // "no person at all" -- so it reads as a distinct, deliberately neutral
  // grey rather than either an accent color or the hatch's "unresearched"
  // texture. Moot in calendar-anchored mode below, where that same "missing
  // a date" person already gets the hatch treatment instead (nodeRadii has
  // nothing real to place them by either) -- still used in fixed mode, and
  // in calendar mode for the "Age at death" scheme's own reachable case
  // (both dates present, but birth >= death -- ageAtDeath's own guard).
  const NO_SCHEME_DATA = NO_DATA_COLOR;
  const byPerson = colorScheme !== "gen" && colorScheme !== "death" && personColoring ? personColoring : null;

  // In calendar-anchored mode, a known person missing either date has no
  // real geometry to show either -- nodeRadii already fell back to the
  // same fixed placeholder radius an empty {} slot gets, so the fill
  // matches that same "unresearched" hatch rather than implying their
  // wedge boundary means something it doesn't. Fixed mode is unaffected:
  // its wedges never depend on dates in the first place.
  const noScale = !yearScale && !lifeScale;
  const notPlaced = (d: Wedge): boolean => sizeByLifespan && (noScale || !!d.undated);
  const fillFor = (d: Wedge): string => {
    if (!d.node?.person) return "url(#fan-hatch)";
    if (d.node.listedElsewhere) return NO_SCHEME_DATA;
    if (notPlaced(d)) return "url(#fan-hatch)";
    if (byPerson) return byPerson.colorFor(d.node.person) ?? NO_SCHEME_DATA;
    if (colorScheme === "death") {
      const age = ageAtDeath(d.node);
      return age != null ? deathColorFor(age) : NO_SCHEME_DATA;
    }
    return genPalette ? generationColor(genPalette, d.depth, maxDepth) : genFill(d.depth);
  };
  const strokeBaseFor = (d: Wedge): string => {
    if (!d.node?.person) return "var(--mantine-color-default-border)";
    if (d.node.listedElsewhere) return darken(NO_SCHEME_DATA);
    if (notPlaced(d)) return "var(--mantine-color-default-border)";
    if (byPerson) return darken(byPerson.colorFor(d.node.person) ?? NO_SCHEME_DATA);
    if (colorScheme === "death") {
      const age = ageAtDeath(d.node);
      return age != null ? darken(deathColorFor(age)) : darken(NO_SCHEME_DATA);
    }
    return genPalette ? darken(generationColor(genPalette, d.depth, maxDepth)) : genStroke(d.depth);
  };

  // A true annular sector (d3-arc) for every wedge in both modes -- the
  // reference port needs no taper: since every ancestor's own angular span
  // is a proper subset of its descendant's (collectWedges' own recursive
  // halving), painting ascending by depth below already keeps a descendant
  // visible everywhere its own ancestor's narrower slice doesn't cover it.
  // drawA0/drawA1 (collectWedges' own doc comment) are already the final
  // rendered bounds -- a growing inset on the parent-inherited edge only,
  // nothing on the sibling-shared edge -- so arcGen just draws them as-is.
  const arcGen = d3arc<Wedge>()
    .innerRadius((d) => d.innerR)
    .outerRadius((d) => Math.max(d.innerR + 1, d.outerR - 1))
    .startAngle((d) => d.drawA0)
    .endAngle((d) => d.drawA1)
    .cornerRadius(CORNER_RADIUS);

  // Root painted first/bottom, oldest ancestors last/top -- the reference's
  // own paint order (ascending ahnentafel number) for calendar-anchored
  // mode. SVG's own painter's-algorithm order is all "z-order" means here.
  // Only matters in calendar-anchored mode (fixed mode's rings never
  // overlap in the first place), but sorting unconditionally is harmless:
  // draw order doesn't affect anything else keyed off `wedges` itself
  // (axisData, deathAges, centerTarget lookups below all use the unsorted
  // array).
  const renderOrder = sizeByLifespan ? [...wedges].sort((a, b) => a.depth - b.depth) : wedges;

  const group = chartContent
    .append("g")
    .selectAll("g.wedge")
    .data(renderOrder)
    .join("g")
    .attr("class", "wedge")
    .style("cursor", (d) => (d.node?.person ? "pointer" : "default"))
    .on("click", (event, d) => {
      // A Ctrl/Cmd-held click is either the tail end of a rotate drag, or a
      // no-op click with the same modifier held for no reason -- either
      // way, not a select.
      if (event.ctrlKey || event.metaKey) return;
      if (d.node?.person) {
        event.stopPropagation();
        onSelectPerson?.(d.node.person.handle);
      }
    })
    // Hover raises the wedge under the pointer to the very top of the
    // paint order (d3 selection.raise(), a same-parent "move to last
    // child" reorder -- cheap, no re-render) so a wedge buried under later-
    // painted ancestors is still fully visible on mouseover. group.order()
    // on mouseleave puts every wedge straight back into `renderOrder`'s own
    // sequence, undoing the raise() -- otherwise the ascending-by-depth
    // paint order this chart relies on for legible overlaps (nodeRadii's
    // own doc comment) would stay permanently scrambled by whichever wedge
    // was hovered last.
    .on("mouseenter", (event) => {
      select(event.currentTarget as Element).raise();
    })
    .on("mouseleave", () => {
      group.order();
    });

  group
    .append("path")
    .attr("d", (d) => arcGen(d))
    .attr("fill", (d) => fillFor(d))
    .attr("stroke", (d) => (d.node?.person?.handle === selectedHandle ? "var(--mantine-color-text)" : strokeBaseFor(d)))
    .attr("stroke-width", (d) => (d.node?.person?.handle === selectedHandle ? 2.5 : 1.5));

  const withPerson = group.filter((d) => !!d.node?.person);

  withPerson.append("title").text((d) => {
    const base = personTooltip(d.node!.person!);
    const detail = byPerson?.detailFor(d.node!.person!);
    return detail ? `${base}\n${detail}` : base;
  });

  // Each wedge's text box, in one of two orientations, whichever gives the
  // longer line: *tangential* (each line its own arc, following the ring's
  // curve, stacked across its depth -- a wide inner-generation wedge) or
  // *radial* (straight lines running center-outward, stacked across the
  // wedge's width -- the narrow, deep wedges of distant generations, where
  // turning the text 90° fits far more of a name, as Gramps' own fan chart
  // does). Root is always a straight, level box inside its own disc.
  // Widths/heights carry a few px of padding off the wedge's own edges. A
  // tangential line's width is its arc's length, measured a little inside
  // the ring's middle since the stack's innermost line has the shortest
  // arc; a radial stack's height likewise uses the arc a quarter of the
  // way out, since its outer lines narrow toward the center.
  const labelBox = (d: Wedge): { radial: boolean; width: number; height: number } => {
    const thickness = (d.labelOuterR ?? d.outerR) - d.innerR;
    if (d.depth === 0) return { radial: false, width: thickness * 1.6, height: thickness * 1.2 };
    const span = Math.min(d.drawA1 - d.drawA0, Math.PI);
    const tangential = { radial: false, width: span * (d.innerR + thickness * 0.3) - 6, height: thickness - 6 };
    const radial = { radial: true, width: thickness - 8, height: span * (d.innerR + thickness / 4) - 2 };
    return radial.width > tangential.width ? radial : tangential;
  };

  // Each labeled wedge's lines, stacked centered on the wedge's midpoint:
  // `offset` is a line's center relative to that midpoint, negative =
  // nearer the outer edge (before any flip). Names and dates are black or
  // white by the wedge's own fill (textColorOn, below), since the fills are
  // the same hex in both themes; only a hatched wedge, which has no single
  // fill, uses the theme's text color. Never a see-through or "dimmed"
  // gray: on these mid-toned fills that made the dates hard to read.
  // Orientation (and flip) isn't set here: orientFanLabels does that from
  // the data-* attributes, now and on every rotation change.
  const arcIdPrefix = `fan-arc-${++fanRenderSeq}`;
  let arcCount = 0;
  const arcDefs = defs.append("g");
  svg.attr("data-fan-flip", flipLabels ? "1" : "0");
  withPerson.each(function (d) {
    const box = labelBox(d);
    const lines = wedgeLabelLines(d.node!.person!, box.width, box.height, nameFontSize(d.depth), dateFontSize(d.depth));
    if (lines.length === 0) return;
    const total = lines.reduce((sum, l) => sum + l.size * LINE_HEIGHT, 0);
    let y = -total / 2;
    const midR = (d.innerR + (d.labelOuterR ?? d.outerR)) / 2;
    const thetaDeg = (((d.drawA0 + d.drawA1) / 2) * 180) / Math.PI;
    const curved = d.depth > 0 && !box.radial;
    // An only child's ring goes all the way round; its text keeps to half.
    const labelMid = (d.drawA0 + d.drawA1) / 2;
    const labelHalf = Math.min((d.drawA1 - d.drawA0) / 2, Math.PI / 2);
    // Text follows the fill: black or white, whichever reads better on it.
    // A tag can be any color an editor picked, a palette runs from near
    // white to near black, and even the Original colors include dark rings
    // (and the theme's own text color is light in dark mode).
    const fill = fillFor(d);
    const ink = fill.startsWith("#") ? textColorOn(fill) : null;
    const g = select(this)
      .append("g")
      .attr("class", "fan-label")
      .attr("data-mode", d.depth === 0 ? "root" : curved ? "arc" : "radial")
      .attr("data-theta", thetaDeg)
      .attr("data-midr", midR);
    for (const line of lines) {
      const h = line.size * LINE_HEIGHT;
      const offset = y + h / 2;
      y += h;
      const text = g
        .append("text")
        .attr("text-anchor", "middle")
        .attr("fill", line.kind === "name" ? (ink?.name ?? "var(--mantine-color-text)") : (ink?.date ?? "var(--mantine-color-text)"))
        .attr("font-size", line.size)
        .attr("font-weight", line.kind === "name" ? 600 : null);
      if (!curved) {
        text.attr("dominant-baseline", "middle").attr("y", offset).text(line.text);
        continue;
      }
      const id = `${arcIdPrefix}-${arcCount++}`;
      arcDefs
        .append("path")
        .attr("id", id)
        .attr("class", "fan-arc")
        .attr("data-a0", labelMid - labelHalf)
        .attr("data-a1", labelMid + labelHalf)
        .attr("data-midr", midR)
        .attr("data-offset", offset)
        .attr("data-size", line.size);
      text
        .append("textPath")
        .attr("href", `#${id}`)
        .attr("startOffset", "50%")
        .attr("text-anchor", "middle")
        .text(line.text);
    }
  });
  // The veil that fades someone (aliveYears.ts), over their name too.
  withPerson
    .append("path")
    .attr("data-alive-veil", (d) => d.node!.person!.handle)
    .attr("display", "none")
    .attr("d", (d) => arcGen(d))
    .attr("fill", "var(--mantine-color-body)")
    .attr("pointer-events", "none");
  orientFanLabels(svg.node()!, rotation);
  // An export drawn upright (or otherwise turned) re-points its copy's
  // labels for that rotation, not the one on screen.
  setExportCloneHook(svg.node()!, (clone, { keptTransform }) => {
    orientFanLabels(clone, Number(/rotate\(\s*(-?[\d.]+)/.exec(keptTransform)?.[1] ?? 0));
  });

  // Lifespan mode's own year axis: a horizontal rule at y=0 (root's own
  // line -- the same line the pan clamp above keeps anchored near the
  // bottom of the panel), centered on *today* (currentYear), using the
  // exact same derived pxPerYear scale (computeYearScale) nodeRadii already
  // draws wedges with. This is a precise calendar axis, not a rough
  // approximation: every wedge's
  // own inner/outer edge is that specific person's own death/birth year
  // radius, so reading a wedge's boundary against this axis gives back
  // their real dates. The reference arcs at these same tick radii were
  // already drawn *before* the wedges, above (axisData's own doc comment).
  // Lives in `chartContent` like everything else here, so it pans and
  // scales with the wedges rather than staying pinned to the viewport.
  if (axisData) {
    const axisG = chartContent.append("g").attr("class", "year-axis");

    axisG
      .selectAll("line.axis")
      .data([-1, 1])
      .join("line")
      .attr("class", "axis")
      .attr("x1", (side) => side * axisData.innerR)
      .attr("x2", (side) => side * axisData.maxR)
      .attr("y1", 0)
      .attr("y2", 0)
      .attr("stroke", "var(--mantine-color-dimmed)")
      .attr("stroke-width", 1.5);

    const tickG = axisG
      .selectAll("g.tick")
      .data(axisData.ticks)
      .join("g")
      .attr("class", "tick")
      .attr("transform", (d) => `translate(${d.x},0)`);

    tickG.append("line").attr("y1", -4).attr("y2", 4).attr("stroke", "var(--mantine-color-dimmed)");

    tickG
      .append("text")
      .attr("y", 19)
      .attr("text-anchor", "middle")
      .attr("font-size", 13)
      .attr("fill", "var(--mantine-color-text)")
      .text((d) => String(d.year));
  }

  // Root sits at the panel's own visual center -- both offsets are a plain
  // half-dimension, unlike a half-dome layout's own above-the-bottom-edge
  // anchor, since the circle grows in every direction rather than only
  // upward.
  const xOffset = -bboxWidth / 2;
  const yOffset = -bboxHeight / 2;
  svg.attr("viewBox", `${xOffset} ${yOffset} ${bboxWidth} ${bboxHeight}`);
  svg.attr("width", bboxWidth).attr("height", bboxHeight);

  // Three cases, in priority order -- mirrors renderTreeChart's own
  // initialZoom/centerOnSelect split:
  //  1. A fresh click just selected a wedge (FanChart.tsx's own
  //     "justSelected") -- animate from wherever the view already was to
  //     frame that whole wedge: centered, and zoomed to whatever scale fits
  //     its own bounding box (wedgeFrame). Root is the one exception: its
  //     own wedge is a thin center sliver, and "focus on root" reads as
  //     "back out to the overview" rather than "zoom into this" -- so a
  //     root click animates to the same whole-circle fit computeFitTransform
  //     gives the initial-draw case, the fan chart's equivalent of a
  //     "reset view" / breadcrumb-home click.
  //  2. No `initialZoom` at all -- FanChart.tsx only omits it on a fresh
  //     root, once the tree's just grown deeper (treeMaxDepth), or a "Size
  //     by lifespan" flip, so this is "fit the whole circle to the window."
  //  3. Otherwise, just restore whatever pan/zoom was already showing.
  const centerTarget = centerHandle ? wedges.find((w) => w.node?.person?.handle === centerHandle) : undefined;
  if (centerOnSelect && centerTarget) {
    if (initialZoom) {
      (svg.node() as unknown as { __zoom: ZoomTransform }).__zoom = initialZoom;
      chartContent.attr("transform", composeTransform(initialZoom));
    }
    let centered: ZoomTransform;
    if (centerTarget.depth === 0) {
      centered = computeFitTransform(wedges, bboxWidth, bboxHeight);
    } else {
      const { cx, cy, scale } = wedgeFrame(centerTarget, bboxWidth, bboxHeight);
      // content-space (0,0) *is* the panel's own visual center (xOffset/
      // yOffset above are a plain half-dimension each), so there's no extra
      // offset to translate by before centering on (cx,cy).
      centered = zoomIdentity.scale(scale).translate(-cx, -cy);
    }
    // Start from wherever the view already was and animate *from* there --
    // without the initialZoom restore just above, this would interpolate
    // from identity instead, a visible snap-then-slide on the very first
    // select (same pitfall renderTreeChart's own doc comment flags).
    svg.transition().duration(300).call(zoomBehavior.transform, centered);
  } else if (initialZoom) {
    (svg.node() as unknown as { __zoom: ZoomTransform }).__zoom = initialZoom;
    chartContent.attr("transform", composeTransform(initialZoom));
  } else {
    const fit = computeFitTransform(wedges, bboxWidth, bboxHeight);
    (svg.node() as unknown as { __zoom: ZoomTransform }).__zoom = fit;
    chartContent.attr("transform", composeTransform(fit));
  }

  return svg.node()!;
}
