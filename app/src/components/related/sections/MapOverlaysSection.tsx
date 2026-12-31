import { lazy, Suspense, useState } from "react";
import { Box, Loader } from "@mantine/core";
import { getToken, hasPermissions } from "../../../auth/auth";
import { confirmDialog } from "../../../store/confirmDialog";
import { zipRefs } from "../../../store/objectDetail";
import { detachRefListEntry } from "../../../store/refListApi";
import { buildSimpleSearchExpr } from "../../../store/simpleSearch";
import { notifications } from "@mantine/notifications";
import { MAP_FILE_ACCEPT } from "../../../store/mapFileMime";
import { openFilePicker } from "../../../store/addMedia";
import { addMapFilesToPlace, attachExistingOverlay, isOverlay, overlayWhereExpr } from "../../../store/mapOverlays";
import { useOverlayTagHandle } from "../../../hooks/useOverlayTagHandle";
import { MEDIA_VIEW, PLACE_VIEW } from "../../../store/views";
import { summaryLine } from "../summary";
import { AttachControl } from "../AttachControl";
import { useSection } from "../useSection";
import { SectionShell, RefRow } from "./shared";
import type { SectionProps } from "../types";
import type { QueryItem } from "../../../store/api";
import { t } from "../../../i18n/i18n";

// maplibre-gl and terra-draw are the heaviest thing this app can pull in
// (see MapItemEditorDialog.tsx's own doc comment) -- lazy so a session that
// never edits or draws a new overlay from here never fetches either, same
// reasoning as MediaKmlEditButton.tsx's identical lazy import.
const MapItemEditorDialog = lazy(() =>
  import("../../MapItemEditorDialog").then((m) => ({ default: m.MapItemEditorDialog })));

const FindOutlineDialog = lazy(() =>
  import("../../FindOutlineDialog").then((m) => ({ default: m.FindOutlineDialog })));

const LandParcelDialog = lazy(() =>
  import("../../LandParcelDialog").then((m) => ({ default: m.LandParcelDialog })));

// Same convention as MapItemEditorDialog.tsx's own imageOnlyExpr -- an
// always-on mime filter ANDed into whatever the user types, so the "Add map
// overlay" picker's default browse-all list is already narrowed to
// overlays (mapOverlays.ts), not just once something's searched for.
function overlayOnlyExpr(term: string): string | null {
  const termExpr = buildSimpleSearchExpr(["gramps_id", "desc", "path"])(term);
  const fixed = overlayWhereExpr();
  return termExpr ? `(${termExpr}) and ${fixed}` : fixed;
}

/** A place's own map overlays -- its `media_list` filtered down to
 * overlays (mapOverlays.ts; MapItemEditorDialog.tsx draws and edits them).
 * The map files they were made from stay in the place's Media section. A map overlay can be attached to more
 * than one place (e.g. a boundary that covers several nearby settlements),
 * but not to the *same* place twice -- picking an "existing" one already on
 * this place in the "+ Add map overlay" picker (AttachControl.tsx's `onPick`
 * override) is a no-op rather than a duplicate ref. Editing an overlay's own
 * shapes is left to the Details Pane (RefRow's own click-through to the
 * Media object's detail, where MediaKmlEditButton.tsx already lives) rather
 * than a second "Edit" trigger duplicated here. */
export function MapOverlaysSection({ view, detail, onNavigate, onRefetch }: SectionProps) {
  const section = useSection(view.key, "mapOverlays");
  const overlayTag = useOverlayTagHandle() ?? null;
  const rows = zipRefs<{ mime?: string; desc?: string; path?: string; tag_list?: string[] }>(detail.media_list, detail.extended?.media)
    .filter(({ target }) => isOverlay(target, overlayTag));
  const canAttach = hasPermissions("EditObject");
  const canCreate = hasPermissions("AddObject");
  const [adding, setAdding] = useState(false);
  const [addingOutline, setAddingOutline] = useState(false);
  const [addingParcel, setAddingParcel] = useState(false);
  if (rows.length === 0 && !canAttach) return null;

  // lat/long ride along so a brand-new overlay's editor opens centered on
  // this place instead of its own hardcoded world-view default (see
  // MapItemEditorDialog.tsx's own centering effect) -- undefined, not "",
  // for a place with no coordinates yet, since parseCoords there treats an
  // empty string and "unset" the same way anyway.
  const place = {
    handle: detail.handle, title: (detail.title as string | undefined) ?? "",
    lat: detail.lat as string | undefined, long: detail.long as string | undefined,
  };

  async function handleRemove(handle: string, target: { desc?: string; path?: string } | undefined) {
    const summary = summaryLine("media", target) || t("this map overlay");
    if (!(await confirmDialog(t("Remove {item} from this place? This does not delete the overlay file itself.").replace("{item}", summary)))) return;
    const token = await getToken();
    await detachRefListEntry(token, PLACE_VIEW, detail.handle, "media_list", handle);
    onRefetch?.();
  }

  /** "Upload map file": each file is kept as uploaded, in this place's
   * Media section, with an overlay made from it here. */
  async function uploadMapFiles(files: File[]) {
    const result = await addMapFilesToPlace(detail.handle, files);
    for (const { name, message } of result.failed) {
      notifications.show({ color: "red", title: t("Map file upload failed"), message: `${name}: ${message}` });
    }
    if (result.empty.length > 0) {
      notifications.show({
        color: "yellow",
        title: t("Nothing to draw"),
        message: `${result.empty.join(", ")}: ${t("no shapes found, so no overlay was made. The file is attached to this place as ordinary media.")}`,
      });
    }
    if (result.overlays > 0) {
      notifications.show({
        color: "green",
        title: result.overlays === 1 ? t("Map overlay added") : t("{count} map overlays added").replace("{count}", String(result.overlays)),
        message: [
          t("The original file is kept in this place's Media."),
          result.located && t("Coordinates were filled in from the overlay."),
        ].filter(Boolean).join(" "),
      });
    }
    if (result.picturesLeftOut.length > 0) {
      notifications.show({
        color: "yellow",
        title: t("Pictures left out"),
        message: `${result.picturesLeftOut.join(", ")}: ${t("The new overlay has only the file's shapes. To show a picture on the map, add it to your media and place it in the map overlay editor.")}`,
      });
    }
    if (result.overlays > 0 || result.empty.length > 0) added();
  }

  /** AttachControl's own `onPick` override -- a map overlay can be attached
   * to several places at once, so picking one that's already attached
   * *elsewhere* is fine and just adds this place as another owner. Picking
   * one already attached to *this* place is a no-op rather than a duplicate
   * `media_list` ref. */
  async function handlePickExisting(item: QueryItem) {
    const attached = await attachExistingOverlay(detail.handle, item.handle);
    if (!attached) return; // already here
    if (attached.located) notifications.show({ color: "green", title: t("Map overlay added"), message: t("Coordinates were filled in from the overlay.") });
    added();
  }

  function added() {
    section.show();
    onRefetch?.();
  }

  return (
    <SectionShell
      {...section.shell(rows.length)}
      label={t("Map overlays")}
      action={canAttach && (
        <AttachControl
          targetView={PLACE_VIEW}
          targetHandle={detail.handle}
          pickerView={MEDIA_VIEW}
          listField="media_list"
          buildExpr={overlayOnlyExpr}
          itemLabel="map overlay"
          onPick={handlePickExisting}
          onCreateNew={canCreate ? () => setAdding(true) : undefined}
          createLabel="map overlay"
          extraCreateActions={canCreate ? [{
            label: t("Upload map file"),
            glyph: "↑",
            onClick: () => openFilePicker((files) => void uploadMapFiles(files), MAP_FILE_ACCEPT),
          }, {
            label: t("Find an outline"),
            glyph: "◔",
            onClick: () => setAddingOutline(true),
          }, {
            label: t("US land survey parcel"),
            glyph: "▦",
            onClick: () => setAddingParcel(true),
          }] : undefined}
        />
      )}
      dialogs={<>
        {adding && (
          <Suspense
            fallback={
              <Box style={{ position: "fixed", inset: 0, zIndex: 300 }}>
                <Loader size="sm" style={{ position: "absolute", top: "50%", left: "50%" }} />
              </Box>
            }
          >
            <MapItemEditorDialog
              target={{ kind: "new", place }}
              onClose={() => { setAdding(false); added(); }}
            />
          </Suspense>
        )}
        {addingOutline && (
          <Suspense fallback={null}>
            <FindOutlineDialog
              place={detail}
              overlays={rows.map(({ ref, target }) => ({ handle: ref.ref, desc: target?.desc ?? "" }))}
              onClose={() => setAddingOutline(false)}
              onChanged={added}
            />
          </Suspense>
        )}
        {addingParcel && (
          <Suspense fallback={null}>
            <LandParcelDialog
              place={detail}
              overlays={rows.map(({ ref }) => ref.ref)}
              onClose={() => setAddingParcel(false)}
              onChanged={added}
            />
          </Suspense>
        )}
      </>}
    >
      {rows.map(({ ref, target }) => (
        <RefRow
          key={ref.ref}
          type="media"
          handle={ref.ref}
          obj={target}
          refMeta={ref}
          onNavigate={onNavigate}
          onRemove={canAttach ? () => handleRemove(ref.ref, target) : undefined}
        />
      ))}
    </SectionShell>
  );
}
