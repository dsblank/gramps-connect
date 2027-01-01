// What an estimated birth or death rests on: one line for its first year and
// one for its last, each naming the record it came from. A
// relative's own date may be an estimate too, with reasons on their page.
import { useEffect, useState, type ReactNode } from "react";
import { List } from "@mantine/core";
import { t } from "../../../i18n/i18n";
import { tNodes } from "../../../i18n/tNodes";
import type { EstimateYears, Reason } from "../../../store/lifeEstimate/attributes";
import classes from "../LifeInBrief.module.css";
import type { OnNavigate } from "../types";
import { diedRule, keyOf, loadReasonSources, type ReasonSource } from "./reasonSources";

/** The reason in words, `link` being the record it names. */
function inWords(reason: Reason, what: "birth" | "death", end: "from" | "to", link: ReactNode): ReactNode {
  switch (reason.rule) {
    case "mother's age": return tNodes("their mother's age ({person})", { person: link });
    case "father's age": return tNodes("their father's age ({person})", { person: link });
    case "mother's death": return tNodes("when their mother died ({person})", { person: link });
    case "father's death": return tNodes("when their father died ({person})", { person: link });
    case "child's birth": return tNodes("when their child was born ({person})", { person: link });
    case "sibling": return tNodes("the age of a brother or sister ({person})", { person: link });
    case "partner": return tNodes("their partner's age ({person})", { person: link });
    case "known dead": return t("their death is recorded, without a date");
    case "lifespan":
      if (what === "birth") return end === "from" ? t("how long people live, and when they died") : t("when they died");
      return end === "from" ? t("when they were born") : t("how long people live, and when they were born");
    case "alive": return tNodes("named as living ({citation})", { citation: link });
    case "deceased": return tNodes("named as deceased ({citation})", { citation: link });
    default: return tNodes("their own events ({event})", { event: link });
  }
}

export function EstimateReasons({ what, years, onNavigate }: { what: "birth" | "death"; years: EstimateYears; onNavigate: OnNavigate }) {
  /** Null while loading; empty if that failed, or for records this person
   * can't see: the reason is then given without a name. */
  const [names, setNames] = useState<Map<string, ReasonSource> | null>(null);
  const wanted = [years.from?.why, years.to?.why].filter((r): r is Reason => !!r);
  const key = JSON.stringify(wanted);
  useEffect(() => {
    const stop = new AbortController();
    loadReasonSources(JSON.parse(key) as Reason[], stop.signal).then(setNames, () => !stop.signal.aborted && setNames(new Map()));
    return () => stop.abort();
  }, [key]);

  const line = (end: "from" | "to") => {
    const { year, why } = years[end] ?? {};
    if (!year || !why) return null;
    const named = names?.get(keyOf(why));
    const when = why.type === "person" && named?.date?.dateval?.[2];
    const born = when && (diedRule(why) ? t("died {year}") : t("born {year}")).replace("{year}", String(when));
    const link = named ? (
      <>
        <button type="button" className={classes.link} onClick={() => onNavigate(why.type!, why.handle!)}>{named.name}</button>
        {born && `, ${born}`}
      </>
    ) : names ? t("not available") : "…";
    const reason = inWords(why, what, end, link);
    return (
      <List.Item>
        {end === "from" ? tNodes("Not before {year}: {reason}", { year, reason }) : tNodes("Not after {year}: {reason}", { year, reason })}
      </List.Item>
    );
  };
  return <List size="sm" spacing={2}>{line("from")}{line("to")}</List>;
}
