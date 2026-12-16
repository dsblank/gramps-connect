/**
 * gramps-web-api's family and place functions (ancestors(), descendants(),
 * spouses_of(), siblings_of(), enclosed_by(), encloses()) stop a query that
 * reaches more than 10,000 records with an error written for GOQL writers:
 * "descendants() reached more than 10,000 people; give fewer generations,
 * e.g. generations=5". This says the same in plain words, for everyone who
 * meets it through the Filters dialog or a list, and still makes sense to
 * someone who wrote the GOQL. Any other message is returned unchanged.
 */

import { t } from "../i18n/i18n";

const ONE_CALL = /^(\w+)\(\) reached more than ([\d,.\s]+) (people|places);/;
const SEVERAL_CALLS = /^\w+\(\) and this query's other calls reached more than ([\d,.\s]+) records together;/;
/** The functions that have no generations to cut down. */
const ONE_STEP = new Set(["spouses_of", "siblings_of"]);

export function plainQueryLimitMessage(message: string): string {
  const one = ONE_CALL.exec(message);
  if (one) {
    const [, name, limit, kind] = one;
    if (kind === "places") {
      return t("More than {n} places were found, more than one filter can use. Start from a smaller place.").replace("{n}", limit.trim());
    }
    const fix = ONE_STEP.has(name) ? t("Try fewer people.") : t("Try fewer generations or fewer people.");
    return `${t("More than {n} people were found, more than one filter can use.").replace("{n}", limit.trim())} ${fix}`;
  }
  const several = SEVERAL_CALLS.exec(message);
  if (several) {
    const text = t("Together, this filter's rules found more than {n} people or places, more than one filter can use.");
    return `${text.replace("{n}", several[1].trim())} ${t("Try fewer generations, fewer people or fewer rules.")}`;
  }
  return message;
}
