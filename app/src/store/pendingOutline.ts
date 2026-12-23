// The outline a Wikidata lookup chose for a place that is still being
// edited. The place's draft only says which one, under a key of its own;
// it is uploaded when the place is saved (objectsApi.ts does this for every
// save), so canceling the edit leaves nothing behind.
import { notifications } from "@mantine/notifications";
import { deleteMedia } from "./jobsApi";
import { fetchWikidataOutline, wikidataOutlineFeatures, type WikidataOutline } from "./findOutline";
import { boundsOfOverlay, createOverlay, spotInOverlay } from "./mapOverlays";
import { getViewStore } from "./registry";
import { wikidataItemUrl } from "./wikidataApi";

import { t } from "../i18n/i18n";
import { PENDING_OUTLINE_KEY } from "./pendingOutlineKey";

export type PendingOutline = Pick<WikidataOutline, "qid" | "label" | "shape" | "placeType">;

/** Runs `save` with each object's chosen outline uploaded and attached. An
 * outline that can't be had doesn't stop the save, but is told about; if
 * the save itself fails, what was uploaded is deleted again. */
export async function saveWithOutlines<T>(
  token: string, objects: Record<string, unknown>[], save: (objects: Record<string, unknown>[]) => Promise<T>,
): Promise<T> {
  const uploaded: string[] = [];
  const failed: { label: string; why: string }[] = [];
  const ready: Record<string, unknown>[] = [];
  for (const { [PENDING_OUTLINE_KEY]: pending, ...object } of objects) {
    ready.push(object);
    if (!pending) continue;
    const outline = pending as PendingOutline;
    try {
      const features = wikidataOutlineFeatures(outline, await fetchWikidataOutline(outline));
      const ref = await createOverlay(token, features, [], outline.label, wikidataItemUrl(outline.qid));
      uploaded.push(ref);
      object.media_list = [...((object.media_list as unknown[] | undefined) ?? []), { _class: "MediaRef", ref }];
      const bounds = boundsOfOverlay(features, []);
      if (!object.lat && !object.long && bounds) Object.assign(object, spotInOverlay(bounds, 0, 1));
    } catch (err) {
      failed.push({ label: outline.label, why: err instanceof Error ? err.message : String(err) });
    }
  }
  let result: T;
  try {
    result = await save(ready);
  } catch (err) {
    for (const handle of uploaded) await deleteMedia(token, handle).catch(() => {});
    throw err;
  }
  if (uploaded.length > 0) getViewStore("media").requeryDebounced();
  for (const { label, why } of failed) {
    notifications.show({
      color: "yellow",
      title: t("Saved, but the outline of {name} couldn't be added. You can try again with Find an outline, under the place's Map overlays.").replace("{name}", label),
      message: why,
    });
  }
  return result;
}
