// Value suggestions for an attribute (AttributeInputs.tsx): the values this
// tree already uses for that attribute type on the same kind of record.
//
// The server has no list of these, so this reads them off the most recently
// changed records that have the attribute: one request, one page, however
// large the tree. Finding them means reading every record of that kind
// (a few seconds for 100k people), so it's only asked for once someone goes
// to the Value field, and kept for a while.
import { useEffect, useState } from "react";
import { getToken } from "../auth/auth";
import { fetchPage } from "./api";
import { CITATION_VIEW, EVENT_VIEW, FAMILY_VIEW, MEDIA_VIEW, PERSON_VIEW, SOURCE_VIEW, type ViewConfig } from "./views";

export type AttributeOwner = "person" | "family" | "event" | "media" | "source" | "citation";

const VIEWS: Record<AttributeOwner, ViewConfig> = {
  person: PERSON_VIEW,
  family: FAMILY_VIEW,
  event: EVENT_VIEW,
  media: MEDIA_VIEW,
  source: SOURCE_VIEW,
  citation: CITATION_VIEW,
};

const MAX_AGE_MS = 60_000;
const MAX_RECORDS = 500;
/** Longer text (a whole pasted citation, say) isn't something to pick again. */
const MAX_LENGTH = 200;

const cache = new Map<string, { at: number; values: Promise<string[]> }>();

/** Asks again next time, after an attribute has been saved. */
export function forgetAttributeValues(): void {
  cache.clear();
}

/** The different values among `raw`, in alphabetical order. */
export function distinctValues(raw: readonly unknown[]): string[] {
  const values = raw.filter((v): v is string => typeof v === "string" && v.trim() !== "" && v.length <= MAX_LENGTH);
  return [...new Set(values)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

async function fetchValues(owner: AttributeOwner, type: string): Promise<string[]> {
  // GOQL strings are Python's, which reads JSON's escapes the same way.
  const goql = `attribute_list[${JSON.stringify(type)}].value`;
  const { page } = await fetchPage(
    VIEWS[owner], await getToken(), null, false,
    `${goql} != None and ${goql} != ""`,
    [{ column: "change", direction: "desc" }],
    MAX_RECORDS,
    [{ key: "value", label: "", select: { goql }, sqlType: "TEXT" }],
  );
  return distinctValues(page.items.map((item) => item.value));
}

function load(owner: AttributeOwner, type: string): Promise<string[]> {
  const key = `${owner}\n${type}`;
  const known = cache.get(key);
  if (known && Date.now() - known.at <= MAX_AGE_MS) return known.values;
  const entry = {
    at: Date.now(),
    values: fetchValues(owner, type).catch(() => {
      // Only suggestions: the field still takes any text. Try again next time.
      if (cache.get(key) === entry) cache.delete(key);
      return [];
    }),
  };
  cache.set(key, entry);
  return entry.values;
}

/** The values in use for `type`; empty until they've loaded, and while
 * `wanted` is false, when nothing is asked for. */
export function useAttributeValues(owner: AttributeOwner, type: string, wanted: boolean): string[] {
  const [loaded, setLoaded] = useState<{ type: string; values: string[] }>({ type: "", values: [] });
  const name = type.trim();
  useEffect(() => {
    if (!wanted || !name) return;
    let cancelled = false;
    void load(owner, name).then((values) => {
      if (!cancelled) setLoaded({ type: name, values });
    });
    return () => {
      cancelled = true;
    };
  }, [owner, name, wanted]);
  return loaded.type === name ? loaded.values : [];
}
