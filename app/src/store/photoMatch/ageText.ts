// Reads an age as someone would describe a face: "35", "30-45", "40s",
// "60+", "child".
import { N_, t } from "../../i18n/i18n";
import type { AgeRange } from "./match";

const WORDS: [string, AgeRange][] = [
  [N_("baby"), { min: 0, max: 2 }],
  [N_("child"), { min: 2, max: 12 }],
  [N_("teenager"), { min: 12, max: 19 }],
  [N_("young adult"), { min: 18, max: 32 }],
  [N_("middle-aged"), { min: 40, max: 62 }],
  [N_("elderly"), { min: 65, max: 110 }],
];

/** The ages `text` means, or null when it isn't one. Words work in English
 * and in the language the app is shown in. */
export function parseAge(text: string): AgeRange | null {
  const s = text.trim().toLowerCase();
  if (!s) return null;
  for (const [word, range] of WORDS) if (s === word || s === t(word).toLowerCase()) return range;
  let m = /^(\d{1,3})\s*[-–—]\s*(\d{1,3})$/.exec(s);
  if (m) return { min: Math.min(+m[1], +m[2]), max: Math.max(+m[1], +m[2]) };
  m = /^(\d{1,2}0)\s*['’]?s$/.exec(s);
  if (m) return { min: +m[1], max: +m[1] + 9 };
  m = /^(\d{1,3})\s*\+$/.exec(s);
  if (m) return { min: +m[1], max: Math.max(110, +m[1]) };
  m = /^(\d{1,3})$/.exec(s);
  return m ? { min: +m[1], max: +m[1] } : null;
}
