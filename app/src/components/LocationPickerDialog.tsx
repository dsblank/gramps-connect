import { Suspense, lazy, useEffect, useState } from "react";
import { Box, Button, Center, Group, Loader, Modal, Stack, Text } from "@mantine/core";
import { loadViewport } from "../store/mapViewport";
import { pickedLocation, viewAt, viewWithoutCoords, type PickedLocation, type PickerView } from "../store/pickLocation";
import { parseCoords } from "../store/visualData";
import { t } from "../i18n/i18n";

const LocationPickerMap = lazy(() => import("./LocationPickerMap"));

export interface LocationPickerProps {
  stackId: string;
  /** The place's coordinates as typed, any format Gramps reads. */
  lat: string;
  long: string;
  placeType?: unknown;
  /** Its enclosing places: where the map opens when it has no coordinates. */
  parentHandles?: string[];
}

/** A map to click for a place's latitude and longitude. Nothing changes
 * until "Use this location", which only fills in the editor's two boxes. */
export function LocationPickerDialog({ opened, onClose, onPick, stackId, ...place }: LocationPickerProps & {
  opened: boolean;
  onClose: () => void;
  onPick: (location: PickedLocation) => void;
}) {
  // Always rendered, open or not: Modal.Stack only forgets a dialog that
  // closes while still mounted. Its contents mount afresh on each opening.
  return (
    <Modal opened={opened} onClose={onClose} title={t("Pick on map")} stackId={stackId} size="xl">
      <PickerBody {...place} onClose={onClose} onPick={onPick} />
    </Modal>
  );
}

function PickerBody({ lat, long, placeType, parentHandles = [], onClose, onPick }: Omit<LocationPickerProps, "stackId"> & {
  onClose: () => void;
  onPick: (location: PickedLocation) => void;
}) {
  const [start] = useState(() => parseCoords(lat, long));
  const [view, setView] = useState<PickerView | null>(() => (start ? viewAt(start, placeType, loadViewport()) : null));
  const [picked, setPicked] = useState<PickedLocation | null>(null);

  useEffect(() => {
    if (view) return;
    let cancelled = false;
    viewWithoutCoords(parentHandles, loadViewport())
      .catch(() => viewWithoutCoords([], loadViewport()))
      .then((found) => {
        if (!cancelled) setView(found);
      });
    return () => {
      cancelled = true;
    };
    // Where the map opens is settled once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pin: [number, number] | null = picked ? [Number(picked.lat), Number(picked.long)] : start;
  const loading = <Center h="100%"><Loader size="sm" /></Center>;
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">{t("Click the map to place the pin. Drag the pin to adjust it.")}</Text>
      <Box h="min(60vh, 520px)">
        {view ? (
          <Suspense fallback={loading}>
            <LocationPickerMap view={view} pin={pin} onPick={(pinLat, pinLng) => setPicked(pickedLocation(pinLat, pinLng))} />
          </Suspense>
        ) : loading}
      </Box>
      <Group justify="space-between">
        <Text size="sm">{pin ? `${pin[0].toFixed(6)}, ${pin[1].toFixed(6)}` : ""}</Text>
        <Group gap="xs">
          <Button variant="default" onClick={onClose}>{t("Cancel")}</Button>
          <Button
            disabled={!picked}
            onClick={() => {
              if (picked) onPick(picked);
              onClose();
            }}
          >
            {t("Use this location")}
          </Button>
        </Group>
      </Group>
    </Stack>
  );
}
