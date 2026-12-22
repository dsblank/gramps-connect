// The years at which the overlays of some places change, so the Map's own
// year slider can reach them: the tree's events may not go back as far as
// the first version of a county's boundary.
import { getStartDate, getStopDate, isCompound } from "@gramps-connect/gramps-date";
import { shapeTimespan } from "@gramps-connect/story/map-edit";
import { fetchAllKmlFeatures, fetchAllKmlImageOverlays } from "../../store/kmlMedia";
import type { MapPlace } from "../../store/visualData";

export type YearBounds = [number, number];

/** The smallest range holding both. */
export function widenYears(a: YearBounds | null, b: YearBounds | null): YearBounds | null {
  if (!a || !b) return a ?? b;
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
}

/** The first and last year given by the overlays of `places`: a shape's
 * own dates, and for an image the date of its place's name (the same dates
 * that decide whether each one shows). Null when none has a date. */
export async function overlayYearBounds(places: MapPlace[]): Promise<YearBounds | null> {
  const perPlace = await Promise.all(places.filter((place) => place.kmlMedia.length > 0).map(async (place) => {
    const [features, images] = await Promise.all([
      fetchAllKmlFeatures(place.kmlMedia), fetchAllKmlImageOverlays(place.kmlMedia),
    ]);
    const years = features.flatMap((feature) => {
      const span = shapeTimespan(feature);
      return [span?.begin, span?.end].filter((date) => date !== undefined).map((date) => parseInt(date, 10));
    });
    const date = images.length > 0 ? place.nameDate : undefined;
    if (date) {
      // 0 is a Gramps date's "no year".
      years.push(...[getStartDate(date)[2], isCompound(date) ? getStopDate(date)[2] : 0].filter((year) => year));
    }
    return years;
  }));
  return perPlace.flat().reduce<YearBounds | null>((bounds, year) => widenYears(bounds, [year, year]), null);
}
