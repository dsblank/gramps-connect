// The boxes (a MediaRef's `rect`) that already mark a part of a photo on the
// records that use it -- a citation's box around the census line it cites, a
// person's around their face. A picture placed in a note names one of these
// (a second link on the picture, `gramps://Citation/handle/<handle>`,
// beside the photo's own; styledText.ts) instead of holding a crop of its own, so changing the box on
// the record changes it everywhere the note shows it.
//
// A MediaRef is not a record with a handle: it is embedded in its owner's
// `media_list`, and found through that owner, the way RefOwner
// (components/related/types.ts) names one. If the same owner holds the photo
// more than once, the first entry that has a box is the one used.
import { useEffect, useState } from "react";
import { getToken } from "../auth/auth";
import { fetchObjectExtended } from "./objectDetail";
import { fetchPlainObject } from "./objectsApi";
import { getBacklinks } from "./objectDetail";
import { MEDIA_VIEW, VIEWS, type ViewConfig } from "./views";
import { summaryLine } from "../components/related/summary";

export interface BoxOwner {
  /** The Gramps class, as a media link writes it: "Person", "Citation". */
  objectClass: string;
  handle: string;
}

/** Same photo and owner, same key: what the PDF and the viewer share. */
export const boxKey = (photo: string, owner: BoxOwner) => `${photo}|${owner.objectClass}/${owner.handle}`;

interface RawMediaRef {
  ref?: string;
  rect?: unknown;
}

/** The first valid box on `mediaList` for `photo`, or null. */
export function boxIn(mediaList: unknown, photo: string): number[] | null {
  if (!Array.isArray(mediaList)) return null;
  for (const entry of mediaList as RawMediaRef[]) {
    if (entry?.ref !== photo || !Array.isArray(entry.rect) || entry.rect.length !== 4) continue;
    const rect = entry.rect.map(Number);
    if (rect.every((n) => Number.isFinite(n) && n >= 0 && n <= 100) && rect[2] > rect[0] && rect[3] > rect[1]) return rect;
  }
  return null;
}

/** The list view for a Gramps class ("Place" -> PLACE_VIEW). By key: `table`
 * is only set on the views that share one with another (Media, Notes), so
 * matching on it found no view at all for a person, place or citation. */
export const viewFor = (objectClass: string): ViewConfig | undefined =>
  VIEWS.find((v) => v.key === objectClass.toLowerCase());

// One fetch per owner for a short while: a note with several pictures from
// one citation, or a list of posts, asks for the same record again and again.
const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; value: Promise<Record<string, unknown> | null> }>();

function ownerRecord(token: string, owner: BoxOwner): Promise<Record<string, unknown> | null> {
  const key = `${owner.objectClass}/${owner.handle}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const view = viewFor(owner.objectClass);
  const value = view ? fetchPlainObject(token, view, owner.handle).catch(() => null) : Promise.resolve(null);
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** The box `owner` currently has on `photo`; null (show the whole picture)
 * when the owner, the entry or its box is gone. */
export async function resolveBox(token: string, photo: string, owner: BoxOwner): Promise<number[] | null> {
  const record = await ownerRecord(token, owner);
  return record ? boxIn(record.media_list, photo) : null;
}

/** For a picture in a note: its box now, and null until known. */
export function useMediaBox(photo: string, owner: BoxOwner | null | undefined): number[] | null {
  const [box, setBox] = useState<number[] | null>(null);
  const cls = owner?.objectClass;
  const handle = owner?.handle;
  useEffect(() => {
    setBox(null);
    if (!cls || !handle) return;
    let cancelled = false;
    getToken()
      .then((token) => resolveBox(token, photo, { objectClass: cls, handle }))
      .then((rect) => {
        if (!cancelled) setBox(rect);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [photo, cls, handle]);
  return box;
}

export interface BoxChoice {
  owner: BoxOwner;
  /** What the owner is, for the list ("Citation: 1850 census, p. 4"). */
  label: string;
  rect: number[];
}

/** Every box on the records that use this photo. */
export async function findBoxes(photo: string): Promise<BoxChoice[]> {
  const token = await getToken();
  const detail = await fetchObjectExtended(token, MEDIA_VIEW, photo);
  const out: BoxChoice[] = [];
  for (const [type, items] of Object.entries(getBacklinks(detail))) {
    const objectClass = type.charAt(0).toUpperCase() + type.slice(1);
    for (const item of items as Record<string, unknown>[]) {
      const handle = typeof item.handle === "string" ? item.handle : "";
      // Backlinks come back resolved one level, so the owner's own
      // media_list is here already; only a thin one needs fetching.
      let rect = boxIn(item.media_list, photo);
      if (!rect && handle && !Array.isArray(item.media_list)) rect = await resolveBox(token, photo, { objectClass, handle });
      if (handle && rect) out.push({ owner: { objectClass, handle }, label: `${type}: ${summaryLine(type, item)}`, rect });
    }
  }
  return out;
}
