// "Show who was alive" (issue #146): who in a chart lived during some part
// of a range of years, and the fading that shows it. Goes by the dates
// recorded for someone, then by their stored estimates (store/lifeEstimate/),
// then by the oldest anyone gets (Preferences > Living People).
//
// People are faded by a "veil": a shape in the page's own color over their
// box or wedge. Changing how strong it is never redraws the chart, and
// nothing behind shows through, as it would if the box itself were see-through.
import { gregorianYmd } from "@gramps-connect/gramps-date";
import { notFuture, storedOn } from "../store/lifeEstimate/attributes";
import { dateDays, type Days } from "../store/lifeEstimate/estimate";
import { lifeEvent } from "../store/lifeEventDates";
import { yearsSpan } from "../store/placeAsOf";
import type { TreePersonRaw } from "../store/treeData";
import { t } from "../i18n/i18n";
import type { LegendEntry } from "./personColors";

export type AliveLook = "alive" | "maybe" | "not";

/** Between which days someone was born, and died; infinite where nothing
 * says. */
export interface LifeBounds {
  birth: Days;
  death: Days;
}

const DAYS_PER_YEAR = 365.2425;

export function lifeBounds(person: TreePersonRaw, maxAge: number, today: number): LifeBounds {
  const estimates = notFuture(storedOn(person.attribute_list), today);
  const estimate = (name: string, open: number) => {
    const value = Number(estimates.find((e) => e.name === name)?.value);
    return value || open;
  };
  const bounds = (which: "birth" | "death", date: Days | null): Days => ({
    min: date && Number.isFinite(date.min) ? date.min : estimate(`${which}_est_min`, -Infinity),
    max: date && Number.isFinite(date.max) ? date.max : estimate(`${which}_est_max`, Infinity),
  });
  const recordedDeath = lifeEvent(person, "death");
  const birth = bounds("birth", dateDays(lifeEvent(person, "birth")?.date));
  const death = bounds("death", dateDays(recordedDeath?.date));

  const longest = maxAge * DAYS_PER_YEAR;
  // Nothing says they died, and they needn't have: living, as in the fan's
  // "Show lifespan".
  if (!recordedDeath && death.max === Infinity && today - birth.min <= longest) return { birth, death: { min: Infinity, max: Infinity } };
  // Died after they were born, and no older than anyone gets.
  death.min = Math.max(death.min, birth.min);
  death.max = Math.min(death.max, birth.max + longest);
  birth.max = Math.min(birth.max, death.max);
  birth.min = Math.max(birth.min, death.min === -Infinity ? -Infinity : death.min - longest);
  return { birth, death };
}

/** Whether someone lived during any part of the years `from` to `to`. */
export function aliveDuring({ birth, death }: LifeBounds, from: number, to: number): AliveLook {
  const [first, last] = yearsSpan(from, to);
  if (birth.min > last || death.max < first) return "not";
  return birth.max <= last && death.min >= first ? "alive" : "maybe";
}

const yearOf = (day: number) => gregorianYmd(Math.round(day))[0];

/** The first and last year `bounds` reaches; null when nothing says. */
export function yearsLived({ birth, death }: LifeBounds, thisYear: number): [number, number] | null {
  const first = [birth.min, birth.max, death.min, death.max].find(Number.isFinite);
  if (first === undefined) return null;
  const from = Math.min(yearOf(first), thisYear);
  return [from, Number.isFinite(death.max) ? Math.max(from, Math.min(yearOf(death.max), thisYear)) : thisYear];
}

/** The years someone is known to have been born or died, in order. */
export function lifeYears(all: Iterable<LifeBounds>): number[] {
  const years = new Set<number>();
  for (const { birth, death } of all) {
    for (const { min, max } of [birth, death]) {
      if (Number.isFinite(min) && max - min <= 366 && yearOf(min) === yearOf(max)) years.add(yearOf(min));
    }
  }
  return [...years].sort((a, b) => a - b);
}

/** How strong the veil over someone is. */
export const VEIL: Record<AliveLook, number> = { alive: 0, maybe: 0.5, not: 0.82 };

/** Fades everyone in an SVG chart whose veils carry their handle in
 * `data-alive-veil`; null clears it. */
export function applyAliveLooks(svg: Element, looks: ReadonlyMap<string, AliveLook> | null | undefined): void {
  for (const veil of svg.querySelectorAll("[data-alive-veil]")) {
    const strength = VEIL[looks?.get(veil.getAttribute("data-alive-veil")!) ?? "alive"];
    if (strength) {
      veil.setAttribute("opacity", String(strength));
      veil.removeAttribute("display");
    } else veil.setAttribute("display", "none");
  }
}

/** What the fading means, and how many people have each look. */
export function aliveLegend(looks: ReadonlyMap<string, AliveLook>, years: string): LegendEntry[] {
  const count = (look: AliveLook) => [...looks.values()].filter((l) => l === look).length;
  const entry = (look: AliveLook, label: string): LegendEntry => ({ color: "var(--mantine-color-text)", opacity: 1 - VEIL[look], label, count: count(look) });
  return [
    entry("alive", t("Alive in {years}").replace("{years}", years)),
    entry("maybe", t("Possibly alive")),
    entry("not", t("Not alive then")),
  ].filter((e, i) => i === 0 || e.count);
}
