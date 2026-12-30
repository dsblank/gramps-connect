import { useEffect, useRef, useState } from "react";
import { Anchor, Button, Group, Stack, Text } from "@mantine/core";
import { getToken } from "../auth/auth";
import { createHandle, fetchPlainObject, updateObject } from "../store/objectsApi";
import { placeDataTitle, useDisplayFormatVersion } from "../store/placeIndex";
import { prepareTitlesBelow } from "../store/placeTitlesBelow";
import { PLACE_VIEW } from "../store/views";
import { RecordPicker } from "./RecordPicker";
import { useInlineSearch } from "./useInlineSearch";
import { PlaceEditDialog } from "./PlaceEditDialog";
import { pickerResultLabel } from "./RefPickerField";
import { CircleGlyphButton } from "./CircleGlyphButton";
import { t } from "../i18n/i18n";

export interface EventPlaceValue {
  handle: string;
  /** Set only while this points at a not-yet-saved "+ New Place" -- the
   * caller is expected to fold it into whatever create batch also creates
   * the Event this place belongs to (see PersonEditDialog.tsx's birth/death
   * extraCreate effect). Absent once it names an existing, already-saved
   * Place (picked via "Select existing…", or once "✎ Edit"'s own immediate
   * PUT below has landed). */
  pendingData?: Record<string, unknown>;
}

interface EventPlaceFieldProps {
  label: string;
  /** Unique per mounted instance -- becomes the nested PlaceEditDialog's
   * stackId. `label` alone ("Birth place") isn't enough: two Person drafts
   * can be open at once (draftStack.ts), each with its own "Birth place"
   * field, and Mantine's ModalStack needs distinct stackIds across all of
   * them, not just within one dialog. */
  id: string;
  value: EventPlaceValue | null;
  onChange: (value: EventPlaceValue | null) => void;
}

/** An Event's own Place picker, for the one corner that needs one without
 * going through ObjectEditDialog.tsx's draftStack-mediated ReferenceField
 * (see PlaceEditDialog.tsx's own doc comment on why that's the third
 * reusable shape): PersonEditDialog.tsx's bespoke birth/death Event fields
 * (predates draftStack's nested-draft support, and still doesn't route
 * through it -- birth/death stay their own small two-phase extraCreate/
 * extraUpdate flow, distinct from the generic Events field a Person's
 * *other* events use).
 *
 * "+ New Place" holds its data locally (`value.pendingData`) until the
 * caller's own save/submit actually creates it; "✎ Edit" on an
 * already-saved place instead saves immediately when its dialog closes,
 * matching RefEditDialog.tsx/AttachControl.tsx's self-contained-immediate
 * convention rather than deferring to whatever else the caller is doing --
 * deliberate asymmetry, since only the not-yet-saved case has nothing to
 * PUT against yet (see the plan). One PlaceEditDialog Modal, only ever
 * toggled via `opened` rather than conditionally rendered, branching
 * internally on whether `value.pendingData` is set -- same never-unmount-a-
 * registered-Modal rule as everywhere else (draftStack.ts's
 * DraftEntry.active doc comment has the fuller story). Unlike
 * ObjectEditDialog.tsx's nested Place drafts (rendered at EditDialogs.tsx's
 * own flat top level, immune to this by construction), this component is
 * itself nested inside PersonEditDialog's own conditional loading/error/
 * ready `modalBody` -- so it's still unmounted, same as everything else
 * there, across the one narrow path PersonEditDialog's own "Computed rather
 * than three separate early returns" comment describes (Cancel, then
 * re-Edit the same Person, while this field's dialog had been opened at
 * least once). Accepted as a rare, cosmetic (ModalStack z-index bookkeeping
 * only, no data loss) gap rather than lifting this component's state up to
 * avoid it. */
export function EventPlaceField({ label, id, value, onChange }: EventPlaceFieldProps) {
  const search = useInlineSearch();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [existingData, setExistingData] = useState<Record<string, unknown> | null>(null);
  // existingData as loaded, for the titles of the places inside it.
  const loadedData = useRef<Record<string, unknown> | null>(null);
  // The label is the automatic title when those are on.
  useDisplayFormatVersion();

  // Fetches the full dict (to seed "✎ Edit" and the label from) for an
  // already-saved place, once per handle -- not needed for a "+ New
  // Place" still in progress (pendingData already has everything locally).
  useEffect(() => {
    if (!value || value.pendingData) {
      setExistingData(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const token = await getToken();
      const data = await fetchPlainObject(token, PLACE_VIEW, value.handle);
      if (cancelled) return;
      loadedData.current = data;
      setExistingData(data);
    })();
    return () => {
      cancelled = true;
    };
  }, [value?.handle, value?.pendingData]);

  async function saveExistingEdit() {
    if (!existingData) return;
    const token = await getToken();
    const handle = existingData.handle as string;
    const afterSave = await prepareTitlesBelow([{ handle, before: loadedData.current ?? existingData, after: existingData }]);
    await updateObject(token, PLACE_VIEW, handle, existingData);
    await afterSave();
    // Saving can add to it (an outline, pendingOutline.ts), which editing it
    // again must keep.
    loadedData.current = await fetchPlainObject(token, PLACE_VIEW, handle);
    setExistingData(loadedData.current);
    setDialogOpen(false);
  }

  const placeData = value?.pendingData ?? existingData;
  const placeLabel = placeData ? placeDataTitle(placeData) || t("(unnamed)") : "…";

  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>{label}</Text>
      {value ? (
        <Group gap="xs">
          <Anchor component="button" type="button" size="sm" onClick={() => setDialogOpen(true)}>
            {placeLabel}
          </Anchor>
          <CircleGlyphButton glyph="−" label={t("Remove")} onClick={() => onChange(null)} size={16} />
        </Group>
      ) : search.searching ? (
        <RecordPicker
          view={PLACE_VIEW}
          searchField="title"
          placeholder={t("Search by title…")}
          renderLabel={(item) => pickerResultLabel("place", item)}
          onPick={(item) => {
            search.close();
            onChange({ handle: item.handle });
          }}
          onEscape={search.cancel}
        />
      ) : (
        <Group gap="xs">
          <Button ref={search.buttonRef} variant="default" size="xs" onClick={search.open}>
            {t("Select existing…")}
          </Button>
          <Button
            variant="default"
            size="xs"
            onClick={() => {
              const handle = createHandle();
              onChange({
                handle,
                pendingData: { _class: "Place", handle, name: { _class: "PlaceName", value: "" }, title: "" },
              });
              setDialogOpen(true);
            }}
          >
            {t("+ New Place")}
          </Button>
        </Group>
      )}
      <PlaceEditDialog
        stackId={id}
        opened={dialogOpen && Boolean(value)}
        title={value?.pendingData ? t("New Place") : t("Edit Place")}
        isNew={Boolean(value?.pendingData)}
        data={value?.pendingData ?? existingData ?? {}}
        onChange={(patch) => {
          if (value?.pendingData) {
            onChange({ handle: value.handle, pendingData: { ...value.pendingData, ...patch } });
          } else {
            setExistingData((prev) => (prev ? { ...prev, ...patch } : prev));
          }
        }}
        onDone={() => (value?.pendingData ? setDialogOpen(false) : saveExistingEdit())}
      />
    </Stack>
  );
}
