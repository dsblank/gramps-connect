import { useState } from "react";
import { Alert, Button, Group, Loader, Modal, Stack, Text } from "@mantine/core";
import { getToken } from "../auth/auth";
import type { QueryItem } from "../store/api";
import { fetchPlainObject, updateObject } from "../store/objectsApi";
import type { PickedLocation } from "../store/pickLocation";
import { getViewStore } from "../store/registry";
import { PLACE_VIEW } from "../store/views";
import { RecordPicker } from "./RecordPicker";
import { pickerResultLabel } from "./RefPickerField";
import { showUndoNotice } from "./undoNotice";
import { t } from "../i18n/i18n";

interface Chosen {
  handle: string;
  label: string;
  /** Its coordinates now, as stored; null while they're being fetched. */
  now: PickedLocation | null;
}

/** Gives a place already in the tree the spot picked on the map: choose
 * the place, see its old and new coordinates, confirm. */
export function SetPlaceLocationDialog({ location, onClose, onSaved }: {
  location: PickedLocation;
  onClose: () => void;
  onSaved: (handle: string) => void;
}) {
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(item: QueryItem) {
    const label = pickerResultLabel("place", item);
    setError(null);
    setChosen({ handle: item.handle, label, now: null });
    try {
      const place = await fetchPlainObject(await getToken(), PLACE_VIEW, item.handle);
      setChosen({ handle: item.handle, label, now: { lat: String(place.lat ?? ""), long: String(place.long ?? "") } });
    } catch (err) {
      setChosen(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function save() {
    if (!chosen) return;
    setSaving(true);
    setError(null);
    try {
      const token = await getToken();
      // Fetched again: a PUT replaces the whole place, so it starts from
      // what the place is now, not when it was chosen.
      const place = await fetchPlainObject(token, PLACE_VIEW, chosen.handle);
      const transaction = await updateObject(token, PLACE_VIEW, chosen.handle, { ...place, ...location });
      const refresh = () => getViewStore("place").requeryDebounced();
      refresh();
      showUndoNotice({
        message: t("Set the location of {name}.").replace("{name}", () => chosen.label),
        transaction,
        undoMessage: `Undo: set the location of ${chosen.label}`,
        undoneMessage: t("The location of {name} is back to how it was.").replace("{name}", () => chosen.label),
        conflictMessage: t("This place was changed since, so its location wasn't put back."),
        onUndone: refresh,
      });
      onSaved(chosen.handle);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  const coords = ({ lat, long }: PickedLocation) => `${lat || "–"}, ${long || "–"}`;
  return (
    <Modal opened onClose={saving ? () => {} : onClose} title={t("Set a place's location")}>
      <Stack gap="sm">
        {!chosen ? (
          <RecordPicker
            view={PLACE_VIEW}
            searchField="gramps_id"
            placeholder={PLACE_VIEW.simpleSearch?.placeholder ?? t("Search…")}
            renderLabel={(item) => pickerResultLabel("place", item)}
            onPick={(item) => void choose(item)}
          />
        ) : (
          <>
            <Text size="sm" fw={600}>{chosen.label}</Text>
            {!chosen.now ? <Loader size="xs" /> : (
              <Text size="sm">
                {chosen.now.lat || chosen.now.long
                  ? t("Location now: {location}").replace("{location}", coords(chosen.now))
                  : t("No coordinates recorded yet")}
              </Text>
            )}
            <Text size="sm">{t("New location: {location}").replace("{location}", coords(location))}</Text>
          </>
        )}
        {error && <Alert color="red">{error}</Alert>}
        <Group justify="flex-end" gap="xs">
          {chosen && <Button variant="subtle" disabled={saving} onClick={() => setChosen(null)}>{t("Choose another place")}</Button>}
          <Button variant="default" disabled={saving} onClick={onClose}>{t("Cancel")}</Button>
          {chosen && <Button loading={saving} disabled={!chosen.now} onClick={() => void save()}>{t("Set location")}</Button>}
        </Group>
      </Stack>
    </Modal>
  );
}
