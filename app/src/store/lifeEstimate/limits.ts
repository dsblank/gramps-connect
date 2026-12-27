// The ages that estimates of when people lived go by, set for each tree in
// Preferences > Living People. The same settings as Gramps' own (its
// Preferences' "Maximum age probably alive" and the ones after it), which
// can be imported from there.

export interface LivingSettings {
  /** behavior.max-age-prob-alive: nobody is taken to live longer. Someone
   * with no death recorded but born longer ago than this counts as dead
   * (e.g. Home's Anniversaries card's Only living). gramps-web-api applies
   * its own gramps.ini's values server-side with no endpoint to read them,
   * hence a copy here. */
  maxAge: number;
  /** behavior.max-sib-age-diff: between any two full brothers or sisters. */
  maxSiblingGap: number;
  /** behavior.min-generation-years: the youngest a parent can be. */
  minGeneration: number;
  /** behavior.avg-generation-gap: only passed on to Gramplets. Estimates
   * go by the earliest and latest possible, not the average. */
  avgGeneration: number;
}

/** Lowest and highest value allowed. */
export const LIVING_RANGES: Record<keyof LivingSettings, readonly [number, number]> = {
  maxAge: [1, 200],
  maxSiblingGap: [1, 60],
  minGeneration: [1, 40],
  avgGeneration: [1, 100],
};

/** Gramps' own for maxAge and avgGeneration. Its 20 years between siblings
 * is too few for large families, and was wrong more often when tried on
 * two trees with known dates, so the other two are ours. */
export const DEFAULT_LIVING: LivingSettings = { maxAge: 110, maxSiblingGap: 34, minGeneration: 14, avgGeneration: 20 };

export const LIVING_KEYS = Object.keys(DEFAULT_LIVING) as (keyof LivingSettings)[];

export function isValidLiving(key: keyof LivingSettings, value: unknown): value is number {
  const [min, max] = LIVING_RANGES[key];
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}

/** Whatever's missing or out of range gets its default. */
export function normalizeLiving(stored: unknown): LivingSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  return Object.fromEntries(LIVING_KEYS.map((key) => [key, isValidLiving(key, s[key]) ? s[key] : DEFAULT_LIVING[key]])) as unknown as LivingSettings;
}
