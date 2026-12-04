// What a citation format leaves behind when a value is missing: a line
// starting with a comma, "()", "memorial page for , ...". A format avoids
// them by putting each optional piece in [ ] (citationTemplateSyntax.ts).
// Used by scripts/citation-quality/measure.ts and the built-in formats' test.

export const LEFTOVERS: { re: RegExp; why: string }[] = [
  { re: /^\s*[,;:.)\]]/, why: "starts with a separator" },
  { re: /[,;:(\[]\s*$/, why: "ends with a separator" },
  { re: /\(\s*\)|\[\s*\]|""|“”/, why: "empty brackets or quotes" },
  // Not ":" -- Evidence Explained writes "(URL : accessed date)".
  { re: /\s[,;]/, why: "a space before a separator (a value missing before it)" },
  { re: /[,;:]\s*[,;:]/, why: "doubled separators" },
  { re: / {2}/, why: "double space" },
];

/** Why `line` looks like something was left out of it; empty when it doesn't. */
export function leftoversIn(line: string): string[] {
  return LEFTOVERS.filter(({ re }) => re.test(line)).map(({ why }) => why);
}
