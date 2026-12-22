// A map shape's own dates (the story package's shapeDates.ts) as text, in
// the display settings' date format, and read back from what's typed.
import { toEdtf } from "@gramps-connect/gramps-date";
import type { ShapeDateText } from "@gramps-connect/story/editor";
import { timespanToDate, type Timespan } from "@gramps-connect/story/map-edit";
import { formatDisplayDate, parseDisplayDate } from "../../store/placeIndex";

export function displayTimespan(span: Timespan): string {
  return formatDisplayDate(timespanToDate(span));
}

/** For the map editor's dates field. */
export const SHAPE_DATE_TEXT: ShapeDateText = {
  format: displayTimespan,
  parse: (text) => toEdtf(parseDisplayDate(text)),
};
