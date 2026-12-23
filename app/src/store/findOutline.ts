// Finding a place's outline on Wikidata, and telling whether an outline
// found there or in the Atlas (usOutlines.ts) looks like another place's.
import type { Feature } from "geojson";
import { addOverlayToPlace } from "./addOverlay";
import type { AddedOverlay } from "./mapOverlays";
import { countyKey, nearArea, statesNamed, type Area, type PlaceClues } from "./usOutlines";
import {
  fetchOutlineClaims, fetchWikidataGeoshape, geoshapeColorFor, normalizePlaceName, rankWikidataResults, searchWikidata,
  searchWikidataPlaces, wikidataItemUrl,
} from "./wikidataApi";

import { t } from "../i18n/i18n";

/** A place on Wikidata that has an outline. */
export interface WikidataOutline {
  qid: string;
  label: string;
  /** "county in Indiana, United States". */
  description: string | null;
  /** Its outline's page on Wikimedia Commons ("Data:Bayern.map"). */
  shape: string;
  placeType: string | null;
  /** [latitude, longitude]. */
  coords: [number, number] | null;
  /** Its description in English, which where it is can be read from. */
  english: string | null;
  /** It no longer exists. */
  ended: boolean;
}

export interface WikidataOutlines {
  found: WikidataOutline[];
  /** How many more places it has by just this name, without an outline. */
  without: number;
}

/** Places on Wikidata called `term` that have an outline, most relevant
 * first. Two requests: the search, then which of its hits have one. */
export async function searchWikidataOutlines(term: string, language: string, signal?: AbortSignal): Promise<WikidataOutlines> {
  let hits = (await searchWikidata(term, signal, language)).results;
  // "Hamilton Indiana": words from the description, not just the name.
  if (hits.length === 0) hits = (await searchWikidataPlaces(term, signal, language)).results;
  if (hits.length === 0) return { found: [], without: 0 };
  const claims = await fetchOutlineClaims(hits.map((h) => h.qid), signal);
  const found = rankWikidataResults(hits, term).flatMap(({ qid, label, description }): WikidataOutline[] => {
    const c = claims.get(qid);
    return c?.shape ? [{ qid, label, description, shape: c.shape, placeType: c.placeType, coords: c.coords, english: c.english, ended: c.ended }] : [];
  });
  // Only places (they're somewhere) called just that.
  const wanted = normalizePlaceName(term);
  const without = hits.filter((h) => {
    const c = claims.get(h.qid);
    return c && c.coords && !c.shape && [h.label, h.matchedAlias ?? ""].some((n) => normalizePlaceName(n) === wanted);
  }).length;
  return { found, without };
}

const shapes = new Map<string, Promise<Feature[]>>();

export function wikidataOutlineColor(item: Pick<WikidataOutline, "placeType" | "qid">): string {
  return geoshapeColorFor(item.placeType, item.qid);
}

/** Its outline, fetched once a session; a failure can be tried again. */
export function fetchWikidataOutline(item: Pick<WikidataOutline, "shape">): Promise<Feature[]> {
  let promise = shapes.get(item.shape);
  if (!promise) {
    promise = fetchWikidataGeoshape(item.shape).then((features) => {
      if (features.length === 0) throw new Error(t("This outline can't be reached right now."));
      return features;
    });
    promise.catch(() => shapes.delete(item.shape));
    shapes.set(item.shape, promise);
  }
  return promise;
}

/** Its outline as the map shows it: named after it (Wikidata's own shapes
 * have no name), in its color. */
export function wikidataOutlineFeatures(item: Pick<WikidataOutline, "label" | "placeType" | "qid">, outline: Feature[]): Feature[] {
  const color = wikidataOutlineColor(item);
  return outline.map((f) => ({ ...f, properties: { ...f.properties, name: item.label, color } }));
}

export async function addWikidataOutline(placeHandle: string, item: WikidataOutline): Promise<AddedOverlay> {
  const features = wikidataOutlineFeatures(item, await fetchWikidataOutline(item));
  return addOverlayToPlace(placeHandle, features, item.label, wikidataItemUrl(item.qid));
}

// ---- is it the right place?

/** An outline that was found, from either source. */
export type FoundOutline = { area: Area } | { item: WikidataOutline };

/** "township in Marion County, Indiana" -> "Marion County". */
const COUNTY_IN_TEXT = /\bin (?:the )?([\p{L}.'’ -]+? (?:County|Parish))\b/u;

/** The US counties and states an outline is, or is in; empty when that
 * can't be told. Wikidata's are read from its English description. */
function whereIs(found: FoundOutline): { counties: string[]; states: string[] } {
  if ("area" in found) {
    const { area } = found;
    return area.state
      ? { counties: [area.name, ...(area.otherNames ?? [])], states: [area.state, ...(area.otherStates ?? [])] }
      : { counties: [], states: statesNamed(area.name, true) };
  }
  const { label, english } = found.item;
  const states = statesNamed(english ?? "");
  // Other countries have counties too, but under names in two languages.
  if (states.length === 0) return { counties: [], states };
  const county = /\b(county|parish)$/i.test(label) ? label : COUNTY_IN_TEXT.exec(english ?? "")?.[1];
  return { counties: county ? [county] : [], states };
}

const statesOf = (clues: PlaceClues) => clues.within.flatMap((name) => statesNamed(name, true));

/** The county or state the place is in, when the outline is for somewhere
 * in a different one; null when they agree or it can't be told. A township
 * is easily given the outline of a county with the same name, in another
 * part of the state. */
export function outlineConflict(found: FoundOutline, clues: PlaceClues): string | null {
  const where = whereIs(found);
  const states = statesOf(clues);
  if (states.length && where.states.length && !where.states.some((s) => states.includes(s))) return states[0];
  const keys = clues.counties.map(countyKey);
  if (keys.length && where.counties.length && !where.counties.some((c) => keys.includes(countyKey(c)))) return clues.counties[0];
  return null;
}

/** Whether where it is agrees too, not just its name. */
export function outlineFits(found: FoundOutline, clues: PlaceClues): boolean {
  if (outlineConflict(found, clues)) return false;
  if (whereIs(found).states.some((s) => statesOf(clues).includes(s))) return true;
  if ("area" in found) return !!clues.coords && nearArea(found.area, clues.coords);
  const { coords, description, english } = found.item;
  if (clues.coords && coords) return Math.abs(clues.coords[0] - coords[0]) < 1 && Math.abs(clues.coords[1] - coords[1]) < 1;
  const text = ` ${normalizePlaceName(`${description ?? ""} ${english ?? ""}`)} `;
  return clues.within.some((name) => text.includes(` ${normalizePlaceName(name)} `));
}

/** Those that fit the place first and those from elsewhere last, otherwise
 * in the order given. */
export function sortByFit<T extends FoundOutline>(found: T[], clues: PlaceClues): T[] {
  const order = (f: T) => (outlineFits(f, clues) ? 0 : outlineConflict(f, clues) ? 2 : 1);
  return found.map((f) => ({ f, at: order(f) })).sort((a, b) => a.at - b.at).map(({ f }) => f);
}
