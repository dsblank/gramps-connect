// Guessing a new person's gender from their given name, as Gramps does
// (gen/lib/genderstats.py): by the people already in the tree whose given
// name starts with the same word. Gramps keeps a table of those counts;
// here they're counted when asked, on the indexed given_name column.
import { useEffect, useRef, useState } from "react";
import { getToken } from "../auth/auth";
import { fetchPage } from "./api";
import { FEMALE, MALE } from "./familyLinks";
import { PERSON_VIEW } from "./views";

/** Person.UNKNOWN. */
export const UNKNOWN = 2;
const TYPING_PAUSE_MS = 400;

/** The word of a given name that's counted: its first. "" for none, or for
 * one with a character that stands for others in a search. */
export function countedName(given: string): string {
  const word = given.trim().split(/\s+/)[0].replace(/\?/g, "");
  return /[%_\\]/.test(word) ? "" : word;
}

/** More than twice as many of one as of the other. */
export function genderByCounts(male: number, female: number): number {
  return male > 2 * female ? MALE : female > 2 * male ? FEMALE : UNKNOWN;
}

async function guessGender(name: string): Promise<number> {
  const token = await getToken();
  const named = `(like(given_name, ${JSON.stringify(name)}) or like(given_name, ${JSON.stringify(`${name} %`)}))`;
  const count = async (gender: number) => (await fetchPage(PERSON_VIEW, token, null, true, `${named} and gender == ${gender}`, undefined, 1, [])).totalCount ?? 0;
  const [male, female] = await Promise.all([count(MALE), count(FEMALE)]);
  return genderByCounts(male, female);
}

/** Guesses the gender of the new person being named, while it's still
 * Unknown and nobody has chosen it: once chosen, Unknown included, it stays.
 * A guess changes with the name. Gender is Gramps' number.
 *
 * `guessedFrom` is the name the gender shown was guessed from, or null;
 * call `chosen` when someone chooses it, and `restart` when the form is
 * used for the next person. */
export function useGenderGuess({ given, gender, enabled, onGuess }: {
  given: string;
  gender: number;
  enabled: boolean;
  onGuess: (gender: number) => void;
}): { guessedFrom: string | null; chosen: () => void; restart: () => void } {
  const [guessedFrom, setGuessedFrom] = useState<string | null>(null);
  const picked = useRef(false);
  // As of the last render, for an answer that arrives later.
  const now = useRef({ gender, guessedFrom, onGuess });
  now.current = { gender, guessedFrom, onGuess };
  const name = enabled ? countedName(given) : "";

  useEffect(() => {
    let stale = false;
    const mayGuess = () => !stale && !picked.current && (now.current.gender === UNKNOWN || now.current.guessedFrom !== null);
    const put = (guess: number) => {
      if (!mayGuess() || (guess === UNKNOWN && now.current.guessedFrom === null)) return;
      now.current.onGuess(guess);
      setGuessedFrom(guess === UNKNOWN ? null : name);
    };
    if (!enabled || !mayGuess()) return;
    if (!name) {
      put(UNKNOWN);
      return;
    }
    const timer = setTimeout(() => {
      // No guess is no harm: the gender can still be chosen.
      guessGender(name).then(put, () => {});
    }, TYPING_PAUSE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [name, enabled]);

  return {
    guessedFrom,
    chosen: () => { picked.current = true; setGuessedFrom(null); },
    restart: () => { picked.current = false; setGuessedFrom(null); },
  };
}
