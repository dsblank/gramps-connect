// What an estimated birth or death rests on: one line for its first year and
// one for its last, each naming the relative or event it came from. A
// relative's own date may be an estimate too, with reasons on their page.
import { useEffect, useState, type ReactNode } from "react";
import { List } from "@mantine/core";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { getToken } from "../../../auth/auth";
import { t } from "../../../i18n/i18n";
import { tNodes } from "../../../i18n/tNodes";
import type { EstimateYears, Reason } from "../../../store/lifeEstimate/attributes";
import { fetchObjectsByHandle } from "../../../store/objectsByHandle";
import classes from "../LifeInBrief.module.css";
import { summaryText } from "../summary";
import type { OnNavigate } from "../types";

interface Named {
  /** The relative's name, or the event and its date. */
  name: string;
  /** The year the reason goes by, for a relative with it recorded. */
  year?: number;
}

/** One relative can be both reasons: a mother's age and her death. */
const keyOf = (reason: Reason) => `${reason.rule} ${reason.handle ?? ""}`;
const diedRule = (reason: Reason) => reason.rule === "mother's death" || reason.rule === "father's death";

async function loadNames(reasons: Reason[], signal: AbortSignal): Promise<Map<string, Named>> {
  const token = await getToken();
  const handles = (type: Reason["type"]) => [...new Set(reasons.flatMap((r) => (r.type === type && r.handle ? [r.handle] : [])))];
  const people = await fetchObjectsByHandle(token, "person", handles("person"), { keys: ["handle", "primary_name", "event_ref_list", "birth_ref_index", "death_ref_index"], signal });
  const dated = new Map<string, string>();
  for (const r of reasons) {
    const p = people.get(r.handle ?? "") as { event_ref_list?: { ref: string }[]; birth_ref_index?: number; death_ref_index?: number } | undefined;
    const event = p?.event_ref_list?.[(diedRule(r) ? p.death_ref_index : p.birth_ref_index) ?? -1]?.ref;
    if (event) dated.set(keyOf(r), event);
  }
  const events = await fetchObjectsByHandle(token, "event", [...new Set([...handles("event"), ...dated.values()])], { keys: ["handle", "type", "date"], signal });
  const out = new Map<string, Named>();
  for (const r of reasons) {
    const record = (r.type === "person" ? people : events).get(r.handle ?? "");
    if (!record || !r.type) continue;
    const date = (events.get(dated.get(keyOf(r)) ?? "") as { date?: GrampsDate | null } | undefined)?.date;
    out.set(keyOf(r), { name: summaryText(r.type, record), year: date?.dateval?.[2] || undefined });
  }
  return out;
}

/** The reason in words, `link` being the relative or event. */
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
    default: return tNodes("their own events ({event})", { event: link });
  }
}

export function EstimateReasons({ what, years, onNavigate }: { what: "birth" | "death"; years: EstimateYears; onNavigate: OnNavigate }) {
  /** Null while loading; empty if that failed, or for records this person
   * can't see: the reason is then given without a name. */
  const [names, setNames] = useState<Map<string, Named> | null>(null);
  const wanted = [years.from?.why, years.to?.why].filter((r): r is Reason => !!r);
  const key = JSON.stringify(wanted);
  useEffect(() => {
    const stop = new AbortController();
    loadNames(JSON.parse(key) as Reason[], stop.signal).then(setNames, () => !stop.signal.aborted && setNames(new Map()));
    return () => stop.abort();
  }, [key]);

  const line = (end: "from" | "to") => {
    const { year, why } = years[end] ?? {};
    if (!year || !why) return null;
    const named = names?.get(keyOf(why));
    const born = named?.year && (diedRule(why) ? t("died {year}") : t("born {year}")).replace("{year}", String(named.year));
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
