import { useEffect, useState } from "react";
import { Button, Group, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { t } from "../../../i18n/i18n";
import { canChangeData } from "../../../pyodidePoc/grampletCommit";
import { saveImageDate, undoImageDate } from "../../../store/imageDate";
import { useDisplaySettings } from "../../../store/displaySettings";
import { isFirm, type Limit } from "../../../store/photoMatch/imageFacts";
import { loadImageFacts, markedPeople, type LoadedFacts } from "../../../store/photoMatch/loadImageFacts";
import { displayPlaceTitle, formatDisplayDate, useDisplayFormatVersion } from "../../../store/placeIndex";
import { showUndo } from "../undoNotice";
import { summaryText } from "../summary";
import type { SectionProps } from "../types";
import { RefRow, SectionShell } from "./shared";

/** Past this many years a likely date says why it's so wide. */
const WIDE = 20;

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((s, [key, value]) => s.replace(`{${key}}`, String(value)), text);

/** "Not before 1890: Anna Smith, born 12 Mar 1890" */
function limitText({ year, person: { name }, because, date }: Limit, side: "before" | "after", age: number): string {
  const values = { year, name, date: formatDisplayDate(date), age };
  if (side === "before") {
    if (because === "born") return fill(t("Not before {year}: {name}, born {date}"), values);
    if (because === "estimated") return fill(t("Probably not before {year}: {name}, estimated birth {date}"), values);
    return fill(t("Probably not before {year}: {name}, died {date}, at most {age} years old"), values);
  }
  if (because === "died") return fill(t("Not after {year}: {name}, died {date}"), values);
  if (because === "buried") return fill(t("Not after {year}: {name}, buried {date}"), values);
  if (because === "estimated") return fill(t("Probably not after {year}: {name}, estimated death {date}"), values);
  return fill(t("Probably not after {year}: {name} would have been {age}"), values);
}

/** What the people marked in an image say about it: when it was probably
 * made, where, and what it might show, each with why
 * (store/photoMatch/imageFacts.ts). Nothing until someone is marked, or
 * when their records have nothing to say. */
export function ImageFactsSection({ detail, onNavigate, onRefetch }: SectionProps) {
  useDisplayFormatVersion();
  const { maxAge } = useDisplaySettings().living;
  const [facts, setFacts] = useState<LoadedFacts | null>(null);
  const [saving, setSaving] = useState(false);
  // `detail` is a new object after each refetch, which is when to look again.
  useEffect(() => {
    setFacts(null);
    if (!markedPeople(detail).length) return;
    const controller = new AbortController();
    loadImageFacts(detail, controller.signal, maxAge).then(
      (found) => !controller.signal.aborted && setFacts(found),
      // Only a help: the rest of the page doesn't need it.
      (err) => !controller.signal.aborted && console.error("[image] couldn't work out its date", err),
    );
    return () => controller.abort();
  }, [detail, maxAge]);

  if (!facts) return null;
  const { notBefore, notAfter, impossible, dateContradicts, likely, place, events, from, own, names, titles } = facts;
  const limits = [notBefore && limitText(notBefore, "before", maxAge), notAfter && limitText(notAfter, "after", maxAge)].filter(Boolean) as string[];
  if (!likely && !limits.length && !place && !events.length) return null;
  const byEvent = !!likely && likely === from?.date;
  const wide = !byEvent && !!likely && (!notBefore || !notAfter || notAfter.year - notBefore.year > WIDE);
  const placeTitle = (handle: string) => displayPlaceTitle(handle) ?? titles.get(handle) ?? "";
  // "Smith, Anna; Smith, Karl": names have commas of their own.
  const who = (handles: string[]) => handles.map((h) => names.get(h)).filter(Boolean).join("; ");

  async function useDate(date: GrampsDate) {
    setSaving(true);
    try {
      const { saved } = await saveImageDate(detail.handle, date);
      onRefetch?.();
      if (saved) {
        showUndo(`${t("Image dated")}: ${formatDisplayDate(date)}`, async () => {
          await undoImageDate(saved);
          onRefetch?.();
        });
      }
    } catch (err) {
      notifications.show({ color: "red", title: t("Not saved"), message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionShell label={t("What the image tells us")}>
      {(likely || limits.length > 0) && (
        <Stack gap={2}>
          {likely && (
            <Group gap="sm">
              <Text size="md"><Text span fw={500}>{t("Likely date")}:</Text> {formatDisplayDate(likely)}</Text>
              {canChangeData() && (
                <Button size="compact-xs" variant="default" loading={saving} onClick={() => void useDate(likely)}>{t("Use this date")}</Button>
              )}
            </Group>
          )}
          {dateContradicts && <Text size="md" c="orange">{fill(t("The image's date, {date}, doesn't fit:"), { date: formatDisplayDate(own) })}</Text>}
          {impossible && <Text size="md" c="orange">{t("Not everyone marked in it was alive at the same time:")}</Text>}
          {byEvent && from && <Text size="sm" c="dimmed">{fill(t("From its event, {event}"), { event: summaryText("event", from) })}</Text>}
          {!byEvent && limits.map((text) => <Text key={text} size="sm" c="dimmed">{text}</Text>)}
          {wide && <Text size="sm" c="dimmed">{t("This is only when everyone marked in it was alive.")}</Text>}
          {(impossible || dateContradicts) && (
            <Text size="sm" c="dimmed">
              {[notBefore, notAfter].every((l) => !l || isFirm(l)) ? t("A date may be wrong, or the wrong person marked.") : t("An estimate may be off, a date wrong, or the wrong person marked.")}
            </Text>
          )}
        </Stack>
      )}
      {place && placeTitle(place.handle) && (
        <div>
          <Text size="md" fw={500}>{t("Likely place")}</Text>
          <RefRow type="place" handle={place.handle} obj={{ handle: place.handle, title: placeTitle(place.handle) }} label={placeTitle(place.handle)} details={fill(t("Events there: {names}"), { names: who(place.people) })} onNavigate={onNavigate} />
        </div>
      )}
      {events.length > 0 && (
        <div>
          <Text size="md" fw={500}>{t("Events it might show")}</Text>
          <Stack gap="xs">
            {events.map((e) => (
              <RefRow key={e.handle} type="event" handle={e.handle} obj={e} details={[who(e.people), e.place && placeTitle(e.place)].filter(Boolean).join(" · ")} onNavigate={onNavigate} />
            ))}
          </Stack>
        </div>
      )}
    </SectionShell>
  );
}
