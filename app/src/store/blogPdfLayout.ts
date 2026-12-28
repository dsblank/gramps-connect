// Line breaking for a blog post's PDF (blogPdf.ts): styled runs of text
// in, lines of positioned pieces out. Knows nothing about jsPDF or canvas:
// widths come from a `measure` callback, so the same breaking serves the
// PDF's own text and the picture of a paragraph whose script the embedded
// fonts can't draw, and can be tested with a made-up measure.

/** Millimeters per typographic point. */
export const MM_PER_PT = 25.4 / 72;

export interface RunStyle {
  /** Font size in points, before superscript/subscript shrinking. */
  size: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  superscript?: boolean;
  subscript?: boolean;
  /** Fixed-width: code. */
  mono?: boolean;
  /** "#rrggbb" */
  color?: string;
  highlight?: string;
  /** An external URL the piece links to. */
  link?: string;
}

export interface Run {
  text: string;
  style: RunStyle;
}

/** Width of `text` in `style`, in mm. */
export type Measure = (text: string, style: RunStyle) => number;

export interface Piece {
  text: string;
  style: RunStyle;
  /** From the line's left edge, mm. */
  x: number;
  width: number;
}

export interface Line {
  pieces: Piece[];
  width: number;
  /** Line box height, mm. */
  height: number;
  /** Line top to baseline, mm. */
  ascent: number;
}

/** The size a piece is drawn at: raised and lowered text is smaller. */
export function drawnSize(style: RunStyle): number {
  return style.superscript || style.subscript ? style.size * 0.65 : style.size;
}

/** How far the baseline moves for raised/lowered text, mm (up is negative). */
export function baselineShift(style: RunStyle): number {
  if (style.superscript) return -style.size * 0.38 * MM_PER_PT;
  if (style.subscript) return style.size * 0.15 * MM_PER_PT;
  return 0;
}

export const LINE_SPACING = 1.45;

function lineMetrics(pieces: Piece[], baseSize: number): { height: number; ascent: number } {
  // Raised and lowered text doesn't open the line up; a bigger font does.
  let size = baseSize;
  for (const p of pieces) {
    if (!p.style.superscript && !p.style.subscript && p.text.trim()) size = Math.max(size, p.style.size);
  }
  const height = size * MM_PER_PT * LINE_SPACING;
  // Noto's ascent is about 1.07 em; center the glyphs in the extra leading.
  const ascent = (height - size * MM_PER_PT) / 2 + size * MM_PER_PT * 0.82;
  return { height, ascent };
}

interface Token {
  text: string;
  style: RunStyle;
  space: boolean;
}

function tokenize(runs: Run[]): Token[] {
  const tokens: Token[] = [];
  for (const run of runs) {
    for (const part of run.text.replace(/\t/g, " ").split(/(\s+)/)) {
      if (part) tokens.push({ text: part, style: run.style, space: /^\s+$/.test(part) });
    }
  }
  return tokens;
}

/** Breaks `runs` (one paragraph, no newlines) into lines at most
 * `maxWidth` mm wide. Words break at spaces; a word wider than the whole
 * line (a long URL, or text in a script written without spaces) breaks
 * between characters. Pieces of one word in different styles -- a word
 * and the superscript mark after it -- stay on one line. An empty
 * paragraph is one empty line, so blank lines keep their space. */
export function breakLines(runs: Run[], maxWidth: number, measure: Measure, baseSize: number): Line[] {
  const tokens = tokenize(runs);
  // Words: the non-space tokens between spaces, each with the space before it.
  const words: { space: Token[]; pieces: Token[] }[] = [];
  let pendingSpace: Token[] = [];
  let current: Token[] | null = null;
  for (const tok of tokens) {
    if (tok.space) {
      if (current) {
        current = null;
        pendingSpace = [];
      }
      pendingSpace.push(tok);
      continue;
    }
    if (!current) {
      current = [];
      words.push({ space: pendingSpace, pieces: current });
      pendingSpace = [];
    }
    current.push(tok);
  }

  const lines: Line[] = [];
  let pieces: Piece[] = [];
  let x = 0;
  const finish = () => {
    const width = pieces.length ? pieces[pieces.length - 1].x + pieces[pieces.length - 1].width : 0;
    lines.push({ pieces, width, ...lineMetrics(pieces, baseSize) });
    pieces = [];
    x = 0;
  };
  const place = (tok: { text: string; style: RunStyle }) => {
    const width = measure(tok.text, tok.style);
    pieces.push({ text: tok.text, style: tok.style, x, width });
    x += width;
  };

  for (const word of words) {
    const spaceWidth = word.space.reduce((w, s) => w + measure(s.text, s.style), 0);
    const wordWidth = word.pieces.reduce((w, p) => w + measure(p.text, p.style), 0);
    if (pieces.length && x + spaceWidth + wordWidth > maxWidth) finish();
    if (pieces.length) word.space.forEach(place);
    if (wordWidth <= maxWidth - x) {
      word.pieces.forEach(place);
      continue;
    }
    // Too wide for any line: character by character.
    for (const p of word.pieces) {
      let chunk = "";
      for (const ch of Array.from(p.text)) {
        if (measure(chunk + ch, p.style) > maxWidth - x && (chunk || pieces.length)) {
          if (chunk) place({ text: chunk, style: p.style });
          finish();
          chunk = "";
        }
        chunk += ch;
      }
      if (chunk) place({ text: chunk, style: p.style });
    }
  }
  finish();
  return lines;
}

/** Whether `text` is mostly written right to left (Hebrew, Arabic, ...). */
export function isRightToLeft(text: string): boolean {
  let rtl = 0;
  let ltr = 0;
  for (const ch of text) {
    if (/[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(ch)) rtl++;
    else if (/\p{L}/u.test(ch)) ltr++;
  }
  return rtl > ltr;
}
