// A person's journey on the map: their dated events in order, joined place
// to place. Worked out from the cached events each time, never stored -- so
// it follows an edited date or a new event without anyone redrawing it.
import type { Feature, FeatureCollection } from "geojson";
import type { MapPlace, VisualData } from "../../store/visualData";

/** Whether an event's (fractional) year falls in a range of whole years,
 * both ends included: June 1945 is in 1939-1945. */
export function inYears(year: number, [first, last]: [number, number]): boolean {
  const whole = Math.floor(year);
  return whole >= first && whole <= last;
}

export interface JourneyLeg {
  from: MapPlace;
  to: MapPlace;
}

export interface Journey {
  legs: JourneyLeg[];
  /** Events that couldn't be put in the journey: no date to order them by,
   * or no place on the map. Said on screen, since a missing stop makes two
   * others look directly connected. */
  leftOut: number;
}

/** The moves between consecutive events at different places. `eventHandles`
 * comes in the person's own order, which settles events with equal dates
 * (the sort is stable). `years` limits it to events in those years. */
export function buildJourney(
  eventHandles: Iterable<string>,
  data: Pick<VisualData, "places" | "placeOfEvent" | "eventsByHandle">,
  years: [number, number] | null,
): Journey {
  const placeByHandle = new Map(data.places.map((place) => [place.handle, place]));
  const stops: { year: number; place: MapPlace }[] = [];
  let leftOut = 0;
  for (const handle of eventHandles) {
    const event = data.eventsByHandle.get(handle);
    if (!event) continue;
    if (event.year !== null && years && !inYears(event.year, years)) continue;
    const place = placeByHandle.get(data.placeOfEvent.get(handle) ?? "");
    if (event.year === null || !place) leftOut += 1;
    else stops.push({ year: event.year, place });
  }
  stops.sort((a, b) => a.year - b.year);
  const legs: JourneyLeg[] = [];
  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1].place;
    const to = stops[i].place;
    // Two records can share one spot, which leaves no line to draw.
    if (from.lat === to.lat && from.long === to.long) continue;
    legs.push({ from, to });
  }
  return { legs, leftOut };
}

/** [west, south, east, north] of every stop. */
export function journeyBounds(legs: JourneyLeg[]): [number, number, number, number] {
  const places = legs.flatMap((leg) => [leg.from, leg.to]);
  const longs = places.map((p) => p.long);
  const lats = places.map((p) => p.lat);
  return [Math.min(...longs), Math.min(...lats), Math.max(...longs), Math.max(...lats)];
}

// Web Mercator, in degrees of longitude, so a curve worked out here has the
// same shape on screen at any latitude.
const RAD = Math.PI / 180;
const toMercatorY = (lat: number) =>
  Math.log(Math.tan(Math.PI / 4 + (Math.max(-85, Math.min(85, lat)) * RAD) / 2)) / RAD;
const toLat = (y: number) => (2 * Math.atan(Math.exp(y * RAD)) - Math.PI / 2) / RAD;

const CURVE_STEPS = 32;
/** How far a leg bows out, as a share of its length. */
const BOW = 0.12;

/** Each leg as a curved line, plus a point at its middle for the arrow with
 * `bearing`, degrees clockwise from north. Legs bow to the left of the way
 * they go, so a trip out and the trip back don't lie on top of each other. */
export function journeyFeatures(legs: JourneyLeg[]): FeatureCollection {
  const features: Feature[] = [];
  const drawn = new Set<string>();
  for (const { from, to } of legs) {
    // The same trip made twice would be the same line.
    const key = `${from.long},${from.lat}>${to.long},${to.lat}`;
    if (drawn.has(key)) continue;
    drawn.add(key);
    const x0 = from.long;
    const y0 = toMercatorY(from.lat);
    let dx = to.long - from.long;
    // The short way round, across the date line if need be; the map draws
    // longitudes past 180 where they belong.
    if (dx > 180) dx -= 360;
    if (dx < -180) dx += 360;
    const dy = toMercatorY(to.lat) - y0;
    const at = (s: number): [number, number] => {
      const bow = 4 * BOW * s * (1 - s);
      return [x0 + dx * s - dy * bow, toLat(y0 + dy * s + dx * bow)];
    };
    const coordinates = Array.from({ length: CURVE_STEPS + 1 }, (_, i) => at(i / CURVE_STEPS));
    features.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } });
    features.push({
      type: "Feature",
      // A curve this shape runs parallel to the straight line at its middle.
      properties: { bearing: Math.atan2(dx, dy) / RAD },
      geometry: { type: "Point", coordinates: at(0.5) },
    });
  }
  return { type: "FeatureCollection", features };
}
