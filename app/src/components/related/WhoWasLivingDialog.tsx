// On a citation: everyone tied to it, each living, deceased or not said by
// its date, saved together as one change (#432). What's stored, and who is
// listed: store/livingPeople.ts.
import { useEffect, useState } from "react";
import { Alert, Button, Group, Loader, Modal, SegmentedControl, Stack, Text } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { t } from "../../i18n/i18n";
import { loadRecords, type GrampsRecord } from "../../store/board/records";
import { dateDays } from "../../store/lifeEstimate/estimate";
import { contradicts, livingOn, loadPeople, peopleTiedTo, withLiving, type Citing, type LivingState, type TiedPerson } from "../../store/livingPeople";
import { formatDisplayDate } from "../../store/placeIndex";
import { postTransaction, TransactionConflictError } from "../../store/transactionsApi";
import { showUndoNotice } from "../undoNotice";
import { ImagePane } from "./ImagePane";
import { PersonPickDialog } from "./PersonPickDialog";

type Choice = LivingState | "";
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
const yearOf = (date: GrampsDate | null) => date?.dateval?.[2];

/** Narrower than this, the image goes above the people, not beside them. */
const NARROW = "(max-width: 760px)";

/** Mounted each time it's opened, so it always starts from what's stored. */
export function WhoWasLivingDialog({ handle, citing, images = [], onClose, onSaved }: {
  handle: string;
  citing: Citing;
  /** The citation's images, to read while filling this in. */
  images?: string[];
  onClose: () => void;
  onSaved?: () => void;
}) {
  const narrow = useMediaQuery(NARROW) ?? false;
  const [citation, setCitation] = useState<GrampsRecord | null>(null);
  const [people, setPeople] = useState<TiedPerson[] | null>(null);
  const [error, setError] = useState("");
  /** Only what's been changed here, by Gramps ID. */
  const [picked, setPicked] = useState<ReadonlyMap<string, Choice>>(new Map());
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let gone = false;
    (async () => {
      const record = (await loadRecords("Citation", [handle]))[handle];
      if (!record) throw new Error(t("This item has been deleted."));
      const found = await peopleTiedTo(citing, [...livingOn(record.attribute_list).keys()]);
      if (gone) return;
      setCitation(record);
      setPeople(found);
    })().catch((err) => !gone && setError(messageOf(err)));
    return () => { gone = true; };
    // `citing` is what it was when opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle]);

  const stored = livingOn(citation?.attribute_list);
  const choiceOf = (id: string): Choice => picked.get(id) ?? stored.get(id)?.state ?? "";
  const pick = (id: string, to: Choice) => setPicked((now) => new Map(now).set(id, to));
  const changes = new Map([...picked].filter(([id, to]) => to !== (stored.get(id)?.state ?? "")).map(([id, to]) => [id, to || null]));
  const date = (citation?.date as GrampsDate | null | undefined) ?? null;
  const on = dateDays(date);
  // Not those the tree already has dead by then.
  const rest = (people ?? []).filter((p) => !choiceOf(p.id) && !contradicts("living", p.death, on));

  async function save() {
    if (!citation || !changes.size) return;
    setSaving(true);
    const message = `Who was living: citation ${String(citation.gramps_id ?? "")}`;
    try {
      const transaction = await postTransaction(
        [{ type: "update", _class: "Citation", handle, old: citation, new: { ...citation, attribute_list: withLiving(citation.attribute_list, changes) } }],
        { message },
      );
      showUndoNotice({
        message: t("Saved who was living."),
        transaction,
        undoMessage: `Undo: ${message}`,
        undoneMessage: t("The citation is as it was."),
        conflictMessage: t("Someone has changed this citation since, so it wasn't undone."),
        onUndone: onSaved,
      });
      onSaved?.();
      onClose();
    } catch (err) {
      setSaving(false);
      notifications.show({
        color: "red",
        title: t("Could not save"),
        message: err instanceof TransactionConflictError ? t("Someone changed this citation while you had it open. Close this and open it again.") : messageOf(err),
      });
    }
  }

  const form = (
    <>
      {error ? <Alert color="red" title={t("Could not load")}>{error}</Alert> : !people ? <Loader size="sm" /> : (
        <Stack gap="sm">
          {on
            ? <Text size="sm">{t("Going by this citation, who was living on its date, {date}, and who had already died?").replace("{date}", formatDisplayDate(date))}</Text>
            : <Alert color="orange">{t("This citation has no date, so this can't say when they were living. You can add the date later.")}</Alert>}
          <Text size="xs" c="dimmed">{t("Being named in it doesn't show someone was living, so nobody is filled in for you.")}</Text>
          {people.map((p) => {
            const choice = choiceOf(p.id);
            const years = [yearOf(p.birth) && t("born {year}").replace("{year}", String(yearOf(p.birth))), yearOf(p.death) && t("died {year}").replace("{year}", String(yearOf(p.death)))].filter(Boolean);
            const doubtful = !changes.has(p.id) && stored.get(p.id)?.doubtful;
            return (
              <Group key={p.id} justify="space-between" gap="xs">
                <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                  <Text size="sm" style={{ overflowWrap: "anywhere" }}>{p.name}</Text>
                  <Text size="xs" c="dimmed">{[p.id, ...years, doubtful && t("low confidence")].filter(Boolean).join(" · ")}</Text>
                  {contradicts(choice || null, p.death, on) && <Text size="xs" c="orange">{t("The tree has a different date for their death.")}</Text>}
                </div>
                <SegmentedControl
                  size="xs"
                  aria-label={p.name}
                  value={choice}
                  onChange={(v) => pick(p.id, v as Choice)}
                  data={[{ value: "living", label: t("Living") }, { value: "deceased", label: t("Deceased") }, { value: "", label: t("Not said") }]}
                />
              </Group>
            );
          })}
          <Group gap="xs">
            <Button size="xs" variant="default" onClick={() => setAdding(true)}>{t("Add someone…")}</Button>
            {rest.length > 1 && (
              <Button size="xs" variant="default" onClick={() => setPicked((now) => new Map([...now, ...rest.map((p) => [p.id, "living"] as const)]))}>
                {t("Mark the other {n} as living").replace("{n}", String(rest.length))}
              </Button>
            )}
          </Group>
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>{t("Cancel")}</Button>
            <Button onClick={save} loading={saving} disabled={!changes.size}>{t("Save")}</Button>
          </Group>
          <PersonPickDialog
            opened={adding}
            onClose={() => setAdding(false)}
            title={t("Who else does it name?")}
            exclude={people.map((p) => p.handle)}
            onChosen={async (h) => {
              const found = await loadPeople([h]);
              setPeople((now) => [...(now ?? []), ...found.filter((p) => !now?.some((q) => q.id === p.id))]);
            }}
          />
        </Stack>
      )}
    </>
  );
  return (
    <Modal opened onClose={onClose} title={t("Who was living?")} size={images.length ? "min(1300px, 95vw)" : "lg"}>
      {!images.length ? form : (
        // The image stays put while the people scroll.
        <div style={{ display: "flex", flexDirection: narrow ? "column" : "row", gap: 16, height: "calc(90dvh - 90px)" }}>
          <div style={{ flex: narrow ? "0 0 42%" : "1 1 0", minWidth: 0, minHeight: 0 }}><ImagePane handles={images} /></div>
          <div style={{ flex: narrow ? "1 1 0" : "0 0 min(480px, 50%)", minWidth: 0, minHeight: 0, overflowY: "auto" }}>{form}</div>
        </div>
      )}
    </Modal>
  );
}
