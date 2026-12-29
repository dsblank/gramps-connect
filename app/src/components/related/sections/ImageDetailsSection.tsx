import { Fragment, useEffect, useState } from "react";
import { Anchor, Button, Group, Loader, Stack, Text } from "@mantine/core";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { t } from "../../../i18n/i18n";
import { canChangeData } from "../../../pyodidePoc/grampletCommit";
import { fetchImageDetails, type ImageDetails } from "../../../store/imageDetails";
import { formatFileSize } from "../../../store/imageResize";
import { formatDisplayDate, useDisplayFormatVersion } from "../../../store/placeIndex";
import { STORAGE_KEYS } from "../../../store/storageKeys";
import type { SectionProps } from "../types";
import { useSaveImageDate } from "../useSaveImageDate";
import { useSectionOpen } from "../useSectionOpen";
import { SectionShell } from "./shared";

function Row({ label, value }: { label: string; value: string }) {
  return (
    <Group gap={6} wrap="nowrap" align="flex-start">
      <Text size="sm" c="dimmed" style={{ flexShrink: 0 }}>{label}:</Text>
      <Text size="sm" style={{ overflowWrap: "anywhere", whiteSpace: "pre-line" }}>{value}</Text>
    </Group>
  );
}

/** What the file says about how it was made, then what it is. */
function rowsFor(d: ImageDetails): { made: [string, string][]; file: [string, string][] } {
  const pixels = d.width && d.height ? t("{width} × {height} pixels").replace("{width}", String(d.width)).replace("{height}", String(d.height)) : "";
  const made: [string, string][] = [
    [t("Date taken"), d.taken ? [formatDisplayDate(d.taken.date), d.taken.time].filter(Boolean).join(" ") : ""],
    [t("Title"), d.title ?? ""],
    [t("Description"), d.descriptions.join("\n")],
    [t("People"), d.people.join("; ")],
    [t("Keywords"), d.keywords.join("; ")],
    [t("Place"), d.place ?? ""],
    [t("Coordinates"), d.position ? `${d.position.lat.toFixed(5)}, ${d.position.long.toFixed(5)}` : ""],
    [t("Camera or scanner"), d.camera ?? ""],
    [t("Exposure"), d.exposure.join(", ")],
    [t("Software"), d.software ?? ""],
    [t("Photographer"), d.creator ?? ""],
    [t("Copyright"), d.copyright ?? ""],
  ];
  const file: [string, string][] = [
    [t("Image size"), [pixels, d.fileSize ? formatFileSize(d.fileSize) : ""].filter(Boolean).join(", ")],
    [t("Format"), d.format ?? ""],
  ];
  const known = (rows: [string, string][]) => rows.filter(([, value]) => value);
  return { made: known(made), file: known(file) };
}

/** Offers the file's date to an image that has none. The day only: the
 * record has no place for a time. */
function UseDate({ date, detail, onRefetch }: { date: GrampsDate } & Pick<SectionProps, "detail" | "onRefetch">) {
  const { saving, save } = useSaveImageDate(detail.handle, onRefetch);
  return (
    <Group gap="sm" mb={4}>
      <Button size="compact-xs" variant="default" loading={saving} onClick={() => void save(date)}>{t("Use this date")}</Button>
      <Text size="sm" c="dimmed">{t("For a scan, this is usually the day it was scanned.")}</Text>
    </Group>
  );
}

function Details({ details, detail, onRefetch }: { details: ImageDetails } & Pick<SectionProps, "detail" | "onRefetch">) {
  useDisplayFormatVersion();
  const [everything, setEverything] = useState(false);
  const { made, file } = rowsFor(details);
  const own = detail.date as GrampsDate | undefined;
  const undated = !own || !formatDisplayDate(own);
  return (
    <Stack gap={4}>
      {made.map(([label, value]) => (
        <Fragment key={label}>
          <Row label={label} value={value} />
          {label === t("Date taken") && details.taken && undated && canChangeData() && (
            <UseDate date={details.taken.date} detail={detail} onRefetch={onRefetch} />
          )}
        </Fragment>
      ))}
      {file.map(([label, value]) => <Row key={label} label={label} value={value} />)}
      {made.length === 0 && <Text size="sm" c="dimmed">{t("The file doesn't say when, where or how it was made.")}</Text>}
      {details.all.length > 0 && (
        <Anchor component="button" type="button" size="sm" ta="left" onClick={() => setEverything(!everything)}>
          {everything ? t("Show less") : t("Show everything in the file")}
        </Anchor>
      )}
      {everything && details.all.map(({ name, value }) => <Row key={name} label={name} value={value} />)}
    </Stack>
  );
}

/** What the camera, scanner or photo program saved inside the image file
 * (store/imageDetails.ts). Closed until asked for: it's read from the
 * original file, which has to be downloaded. */
export function ImageDetailsSection({ detail, onRefetch }: SectionProps) {
  const [open, setOpen] = useSectionOpen(STORAGE_KEYS.imageDetailsSectionOpen, false);
  const [details, setDetails] = useState<ImageDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mime = String(detail.mime ?? "");
  const readable = mime.startsWith("image/") && mime !== "image/svg+xml";
  const wanted = open && readable;

  // The checksum, not `detail`: tagging the record doesn't change its file.
  useEffect(() => {
    setDetails(null);
    setError(null);
    if (!wanted) return;
    const controller = new AbortController();
    fetchImageDetails(detail.handle, mime, controller.signal).then(
      (found) => !controller.signal.aborted && setDetails(found),
      (err) => !controller.signal.aborted && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => controller.abort();
  }, [wanted, detail.handle, detail.path, detail.checksum, mime]);

  if (!readable) return null;
  return (
    <SectionShell label={t("Image details")} open={open} onToggle={() => setOpen(!open)}>
      {error ? <Text size="sm" c="red">{error}</Text> : details ? <Details key={detail.handle} details={details} detail={detail} onRefetch={onRefetch} /> : <Loader size="sm" />}
    </SectionShell>
  );
}
