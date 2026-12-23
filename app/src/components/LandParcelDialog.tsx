// "US land survey parcel" on a place: turns "the NW¼ of the SW¼ of Section
// 14, Township 5 North, Range 5 East" into its outline (store/landSurvey.ts)
// and adds it, with any others of the same farm, as one map overlay, with an
// Undo.
import { useEffect, useMemo, useState } from "react";
import {
  Alert, Anchor, Badge, Button, Checkbox, Group, Loader, Modal, Paper, SimpleGrid, Stack, Text, Textarea, TextInput, NativeSelect,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import type { MultiPolygon, Polygon, Position } from "geojson";
import { treeAncestors } from "../store/govImport";
import {
  divideSection, isInside, meridianKey, polygonsOf, readDescription, readPart, SURVEY_STATES,
} from "../store/landDescription";
import {
  addParcels, findParcel, findTownships, parcelColor, parcelsIn, readNumber, SURVEY_URL, townshipLabel,
  type ChosenParcel, type Parcel, type Township,
} from "../store/landSurvey";
import { removeAddedOverlay } from "../store/mapOverlays";
import { overlaySources, placeClues, stateCodeOf, type PlaceClues } from "../store/usOutlines";
import { showUndoAction } from "./undoNotice";
import { t, tx } from "../i18n/i18n";

const LOOKUP_DELAY_MS = 350;

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface Form {
  words: string;
  state: string;
  township: string;
  townshipDir: "N" | "S";
  range: string;
  rangeDir: "E" | "W";
  section: string;
  part: string;
  /** The meridian the description names. */
  meridian: string;
  /** The township picked from several with these numbers. */
  picked: string;
}

const EMPTY: Form = {
  words: "", state: "", township: "", townshipDir: "N", range: "", rangeDir: "E", section: "", part: "", meridian: "", picked: "",
};

/** What the form finds. */
interface Lookup {
  /** What's wrong or missing. */
  problem?: string;
  failed?: boolean;
  busy?: boolean;
  /** Every township with these numbers, to pick a meridian from. */
  townships?: Township[];
  chosen?: Township;
  parcel?: Parcel;
  noLot?: number;
  /** The description's meridian isn't among them. */
  otherMeridian?: boolean;
}

/** What to fill in or correct before there's anything to look up. */
function problemWith(form: Form): string | null {
  const section = form.section.trim();
  if (!form.state) return t("Which state?");
  if (!form.township.trim()) return t("Which township?");
  if (!readNumber(form.township)) return t("The township should be a number.");
  if (!form.range.trim()) return t("Which range?");
  if (!readNumber(form.range)) return t("The range should be a number.");
  if (section && !(/^\d{1,2}$/.test(section) && Number(section) >= 1 && Number(section) <= 36)) return t("Sections are numbered 1 to 36.");
  if (!readPart(form.part)) return t("That part wasn't understood. Try something like NW¼ SW¼, N½ SE¼ or Lot 3.");
  if (!section && form.part.trim()) return t("Which section?");
  return null;
}

async function lookUp(form: Form, coords: [number, number] | null): Promise<Lookup> {
  const township = readNumber(form.township)!;
  const range = readNumber(form.range)!;
  const wanted = {
    state: form.state, township: township.n, townshipHalf: township.half, townshipDir: form.townshipDir,
    range: range.n, rangeHalf: range.half, rangeDir: form.rangeDir,
  };
  const name = townshipLabel(wanted);
  const state = SURVEY_STATES[form.state];
  const townships = await findTownships(wanted, coords);
  if (townships.length === 0) {
    return { problem: t("{township} wasn't found in {state}. Check the numbers and directions.").replace("{township}", name).replace("{state}", state) };
  }
  const named = form.meridian ? townships.filter((tw) => meridianKey(tw.meridian) === meridianKey(form.meridian)) : [];
  const otherMeridian = !!form.meridian && named.length === 0;
  const chosen = townships.find((tw) => tw.id === form.picked)
    ?? (named.length > 0 ? named[0] : townships.length === 1 || (coords && !otherMeridian) ? townships[0] : undefined);
  const result: Lookup = { townships, chosen, otherMeridian: otherMeridian && !form.picked };
  if (!chosen) {
    return { ...result, problem: t("Which meridian? {township} is in {count} different parts of {state}.")
      .replace("{township}", name).replace("{count}", String(townships.length)).replace("{state}", state) };
  }
  const section = form.section.trim() ? Number(form.section) : null;
  const answer = await findParcel(chosen, name, section, readPart(form.part)!);
  if (!answer.found) {
    return { ...result, problem: t("The survey service has no section {section} in this township. Leave the section empty to use the whole township.")
      .replace("{section}", String(section)) };
  }
  return { ...result, parcel: answer.found, noLot: answer.noLot };
}

interface Props {
  /** The place's record. */
  place: Record<string, unknown> & { handle: string };
  /** Its map overlays' handles. */
  overlays: string[];
  onClose: () => void;
  /** After adding, and again after an Undo. */
  onChanged: () => void;
}

export function LandParcelDialog({ place, overlays, onClose, onChanged }: Props) {
  const [clues, setClues] = useState<PlaceClues>(() => placeClues(place, []));
  const [here, setHere] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<Form>(EMPTY);
  // Nothing typed since the dialog opened, or since the last parcel was
  // set aside: nothing to look up or complain about yet.
  const [untouched, setUntouched] = useState(true);
  const [more, setMore] = useState(false);
  const [added, setAdded] = useState<ChosenParcel[]>([]);
  const [lookup, setLookup] = useState<Lookup>({});
  const [attempt, setAttempt] = useState(0);
  const [setCoords, setSetCoords] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const noCoords = !String(place.lat ?? "").trim() && !String(place.long ?? "").trim();

  // Read once, for the place the dialog was opened on.
  useEffect(() => {
    let cancelled = false;
    const refs = ((place.placeref_list as { ref?: string }[] | undefined) ?? []).flatMap((r) => (r.ref ? [r.ref] : []));
    // Only for filling in the state: without them, it's picked by hand.
    treeAncestors(refs).catch(() => []).then((above) => {
      if (cancelled) return;
      const all = placeClues(place, above);
      setClues(all);
      const state = stateCodeOf(all);
      if (state && SURVEY_STATES[state]) setForm((f) => (f.state ? f : { ...f, state }));
    });
    void overlaySources(overlays).then((sources) => { if (!cancelled) setHere(parcelsIn(sources)); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { words: _words, ...asked } = form;
  const question = untouched ? "" : JSON.stringify(asked);
  useEffect(() => {
    if (!question) {
      setLookup({});
      return;
    }
    const problem = problemWith(form);
    if (problem) {
      setLookup({ problem });
      return;
    }
    let cancelled = false;
    // The meridians stay while another is looked up.
    setLookup((l) => ({ busy: true, townships: l.townships, chosen: l.townships?.find((tw) => tw.id === form.picked) ?? l.chosen }));
    const timer = setTimeout(() => {
      lookUp(form, clues.coords).then(
        (l) => { if (!cancelled) setLookup(l); },
        (err) => { if (!cancelled) setLookup({ problem: message(err), failed: true }); },
      );
    }, LOOKUP_DELAY_MS);
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question, clues, attempt]);

  function change(fields: Partial<Form>) {
    setUntouched(false);
    // Another township has its own meridians to pick from.
    const moved = ["state", "township", "townshipDir", "range", "rangeDir"].some((k) => k in fields);
    setForm((f) => ({ ...f, ...(moved ? { picked: "" } : {}), ...fields }));
  }

  function readWords(words: string) {
    if (!words.trim()) {
      setMore(false);
      setForm((f) => ({ ...f, words, meridian: "" }));
      return;
    }
    const { more: several, meridian = "", ...found } = readDescription(words);
    setMore(several);
    const any = Object.keys(found).length > 0;
    // Words that say nothing yet (still being typed) leave the rest alone.
    if (!any) setForm((f) => ({ ...f, words, meridian }));
    else change({ section: "", part: "", ...found, words, meridian });
  }

  const parcel = lookup.busy ? undefined : lookup.parcel;
  const isHere = (p: Parcel) => here.has(p.id) || added.some((a) => a.id === p.id);
  const current: ChosenParcel | null = parcel && !isHere(parcel) ? { ...parcel, words: form.words.trim() } : null;
  const all = current ? [...added, current] : added;
  const ready = all.length > 0 && (!!current || untouched);

  function setAside() {
    if (!current) return;
    setAdded(all);
    setForm((f) => ({ ...f, words: "", section: "", part: "", picked: lookup.chosen?.id ?? "" }));
    setMore(false);
    setUntouched(true);
  }

  async function add() {
    setSaving(true);
    setError(null);
    const name = all.length > 1
      ? t("{place}: {count} parcels").replace("{place}", clues.names[0] ?? all[0].label).replace("{count}", String(all.length))
      : all[0].label;
    try {
      const done = await addParcels(place.handle, name, all, noCoords && setCoords);
      onChanged();
      onClose();
      showUndoAction({
        message: (done.coords ? t("Added {parcel} and set the place's coordinates.") : t("Added {parcel}.")).replace("{parcel}", name),
        onUndo: async () => {
          try {
            await removeAddedOverlay(place.handle, done);
            notifications.show({ color: "blue", message: t("Undone. The outline is gone from this place.") });
          } catch (err) {
            notifications.show({ color: "red", message: message(err) });
          }
          onChanged();
        },
      });
    } catch (err) {
      setError(message(err));
      setSaving(false);
    }
  }

  const drawn = parcel && !added.some((a) => a.id === parcel.id) ? [...added, parcel] : added;
  const addLabel = all.length > 1 ? t("Add {count} parcels").replace("{count}", String(all.length))
    : current && lookup.noLot ? t("Add whole section")
      : current?.kind === "township" ? t("Add whole township") : t("Add outline");

  return (
    <Modal opened onClose={saving ? () => {} : onClose} title={t("US land survey parcel")} size="lg">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t("Adds the outline of land described by township, range and section, as in a US land patent or deed.")}{" "}
          {t("From the {survey}.").split("{survey}").flatMap((text, i) => (i === 0 ? [text] : [
            <Anchor key="survey" href={SURVEY_URL} target="_blank" rel="noopener noreferrer" size="sm">Bureau of Land Management</Anchor>, text,
          ]))}
        </Text>
        {added.map((p) => (
          <Paper key={p.id} withBorder px="sm" py={6}>
            <Group justify="space-between" wrap="nowrap">
              <Text size="sm">{p.label}{p.approximate && <Text span size="sm" c="dimmed"> · {t("Approximate")}</Text>}</Text>
              <Anchor
                component="button" size="sm" disabled={saving}
                aria-label={t("Remove {item}").replace("{item}", p.label)}
                onClick={() => setAdded(added.filter((a) => a !== p))}
              >
                {t("Remove")}
              </Anchor>
            </Group>
          </Paper>
        ))}
        <Textarea
          label={t("Land description")}
          placeholder={t("Paste the wording from the patent or deed, or fill in the parts below")}
          value={form.words}
          onChange={(e) => readWords(e.currentTarget.value)}
          minRows={2} maxRows={6} autosize disabled={saving} data-autofocus
        />
        {more && (
          <Text size="xs" c="orange">{t("This describes more than one parcel. Only the first was read; add the others one at a time.")}</Text>
        )}
        <SimpleGrid cols={{ base: 2, xs: 5 }} spacing="xs">
          <NativeSelect
            label={tx("land survey", "State")} value={form.state} disabled={saving}
            onChange={(e) => change({ state: e.currentTarget.value })}
            data={[{ value: "", label: "" }, ...Object.entries(SURVEY_STATES).map(([value, label]) => ({ value, label }))]}
          />
          <NumberAndDirection
            label={tx("land survey", "Township")} directionLabel={t("Township direction")} directions={["N", "S"]} disabled={saving}
            value={form.township} direction={form.townshipDir}
            onValue={(township) => change({ township })} onDirection={(d) => change({ townshipDir: d as "N" | "S" })}
          />
          <NumberAndDirection
            label={tx("land survey", "Range")} directionLabel={t("Range direction")} directions={["E", "W"]} disabled={saving}
            value={form.range} direction={form.rangeDir}
            onValue={(range) => change({ range })} onDirection={(d) => change({ rangeDir: d as "E" | "W" })}
          />
          <TextInput
            label={tx("land survey", "Section")} placeholder="1–36" value={form.section} disabled={saving}
            onChange={(e) => change({ section: e.currentTarget.value })}
          />
          <TextInput
            label={tx("land survey", "Part")} placeholder="NW¼ SW¼" value={form.part} disabled={saving}
            onChange={(e) => change({ part: e.currentTarget.value })}
          />
        </SimpleGrid>
        {!untouched && lookup.townships && lookup.townships.length > 1 && (
          <NativeSelect
            label={tx("land survey", "Meridian")} value={lookup.chosen?.id ?? ""} disabled={saving}
            onChange={(e) => change({ picked: e.currentTarget.value })}
            data={[
              ...(lookup.chosen ? [] : [{ value: "", label: "" }]),
              ...lookup.townships.map((tw) => ({ value: tw.id, label: meridianLabel(tw) })),
            ]}
          />
        )}
        <Group align="flex-start" wrap="wrap" gap="md" mih={PREVIEW}>
          <Preview parcels={drawn} coords={clues.coords} />
          <Stack gap={6} style={{ flex: "1 1 220px" }} aria-live="polite">
            {untouched && (
              <Text size="sm" c="dimmed">
                {added.length > 0 ? t("Describe the next parcel, or add what's here.") : t("The parcel is drawn here once the township and range are filled in.")}
              </Text>
            )}
            {lookup.busy && <Loader size="sm" />}
            {lookup.problem && <Text size="sm" c={lookup.failed ? "red" : "orange"}>{lookup.problem}</Text>}
            {lookup.failed && (
              <Anchor component="button" size="sm" ta="left" onClick={() => setAttempt((n) => n + 1)}>{t("Try again")}</Anchor>
            )}
            {!lookup.busy && lookup.otherMeridian && (
              <Text size="xs" c="orange">{t("The meridian in the description has no such township. Check the state and the numbers.")}</Text>
            )}
            {parcel && <ParcelFacts parcel={parcel} noLot={lookup.noLot} here={isHere(parcel)} coords={clues.coords} />}
          </Stack>
        </Group>
        <Anchor component="button" size="sm" ta="left" disabled={!current || saving} c={current ? undefined : "dimmed"} onClick={setAside}>
          + {t("Add another parcel")}
        </Anchor>
        {noCoords && all.length > 0 && (
          <Checkbox
            checked={setCoords} disabled={saving} onChange={(e) => setSetCoords(e.currentTarget.checked)}
            label={all.length > 1 ? t("Also set this place's coordinates to the middle of the first parcel") : t("Also set this place's coordinates to the middle of the parcel")}
          />
        )}
        {error && <Alert color="red">{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={saving}>{t("Cancel")}</Button>
          <Button onClick={() => void add()} loading={saving} disabled={!ready}>{addLabel}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function meridianLabel({ meridian, miles }: Township): string {
  const name = meridian || t("Meridian not named");
  if (miles === null) return name;
  return `${name} (${miles === 0 ? t("this place is in it") : t("about {miles} miles from this place").replace("{miles}", String(Math.max(1, Math.round(miles))))})`;
}

function NumberAndDirection({ label, directionLabel, directions, value, direction, disabled, onValue, onDirection }: {
  label: string; directionLabel: string; directions: string[]; value: string; direction: string; disabled: boolean;
  onValue: (value: string) => void; onDirection: (direction: string) => void;
}) {
  return (
    <Group gap={4} wrap="nowrap" align="flex-end">
      <TextInput label={label} value={value} disabled={disabled} onChange={(e) => onValue(e.currentTarget.value)} style={{ flex: 1, minWidth: 0 }} />
      <NativeSelect
        aria-label={directionLabel} value={direction} disabled={disabled} data={directions}
        onChange={(e) => onDirection(e.currentTarget.value)} w={56} styles={{ input: { paddingInlineStart: 8, paddingInlineEnd: 20 } }}
      />
    </Group>
  );
}

function ParcelFacts({ parcel, noLot, here, coords }: { parcel: Parcel; noLot?: number; here: boolean; coords: PlaceClues["coords"] }) {
  const acres = parcel.acres < 100 ? Math.round(parcel.acres * 10) / 10 : Math.round(parcel.acres);
  return (
    <>
      {noLot !== undefined && (
        <Text size="sm" c="orange">{t("Lot {lot} wasn't found. You can add the whole section instead.").replace("{lot}", String(noLot))}</Text>
      )}
      <Text size="sm" fw={600}>{parcel.label}</Text>
      {here && <Badge size="xs" color="teal" variant="light">{t("Already added")}</Badge>}
      <Text size="sm">{t("About {count} acres").replace("{count}", acres.toLocaleString())}</Text>
      {parcel.approximate && (
        <Text size="xs" c="dimmed">{t("Approximate: worked out by dividing the section, because the survey service has no outline for this part.")}</Text>
      )}
      {parcel.irregular && (
        <Text size="xs" c="orange">{t("This section has an unusual shape or size, so the real parcel may be noticeably different.")}</Text>
      )}
      {parcel.kind === "township" && (
        <Text size="xs" c="orange">{t("Which section? Leave it empty to use the whole township.")}</Text>
      )}
      {coords && !isInside(parcel.shape, [coords[1], coords[0]]) && (
        <Text size="xs" c="orange">{t("This place's coordinates aren't inside this outline. Check that it's the right one.")}</Text>
      )}
    </>
  );
}

const PREVIEW = 220;

/** The parcels, each in its section with the section's quarters dashed.
 * North is up; no map behind it. */
function Preview({ parcels, coords }: { parcels: Parcel[]; coords: PlaceClues["coords"] }) {
  const drawing = useMemo(() => {
    if (parcels.length === 0) return null;
    const points = parcels.flatMap((p) => polygonsOf(p.within).flat(2));
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const [west, east, south, north] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const squash = Math.cos((((south + north) / 2) * Math.PI) / 180);
    const scale = (PREVIEW - 20) / Math.max((east - west) * squash, north - south);
    const project = ([lon, lat]: Position): [number, number] => [
      PREVIEW / 2 + (lon - (west + east) / 2) * squash * scale, PREVIEW / 2 - (lat - (south + north) / 2) * scale,
    ];
    const line = (ring: Position[]) => `M${ring.map((p) => project(p).map((v) => v.toFixed(1)).join(",")).join("L")}`;
    const path = (shape: Polygon | MultiPolygon) => polygonsOf(shape).flat().map((ring) => `${line(ring)}Z`).join("");
    const middle = (a: Position, b: Position) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return {
      project,
      items: parcels.map((p) => {
        const [sw, se, ne, nw] = divideSection(p.within, []).coordinates[0];
        return {
          id: p.id, within: path(p.within), shape: path(p.shape), color: parcelColor(p), approximate: p.approximate,
          quarters: p.kind === "township" ? "" : line([middle(sw, se), middle(nw, ne)]) + line([middle(sw, nw), middle(se, ne)]),
        };
      }),
    };
  }, [parcels]);
  const pin = drawing && coords ? drawing.project([coords[1], coords[0]]) : null;
  const pinShown = pin?.every((v) => v >= 0 && v <= PREVIEW);
  const grey = "var(--mantine-color-dimmed)";
  return (
    <svg
      viewBox={`0 0 ${PREVIEW} ${PREVIEW}`} width={PREVIEW} height={PREVIEW}
      {...(drawing
        ? { role: "img", "aria-label": t("Outline of {county}").replace("{county}", parcels.map((p) => p.label).join("; ")) }
        : { "aria-hidden": true })}
      style={{ border: "1px solid var(--mantine-color-default-border)", borderRadius: 4, flex: "none" }}
    >
      {drawing?.items.map((p) => (
        <g key={p.id} fill="none" stroke={grey}>
          <path d={p.within} strokeWidth={1} />
          <path d={p.quarters} strokeWidth={0.7} strokeDasharray="4 4" />
        </g>
      ))}
      {drawing?.items.map((p) => (
        <path
          key={p.id} d={p.shape} fill={p.color} fillOpacity={0.25} fillRule="evenodd" stroke={p.color} strokeWidth={2}
          strokeDasharray={p.approximate ? "6 3" : undefined}
        />
      ))}
      {pin && pinShown && <circle cx={pin[0]} cy={pin[1]} r={4} fill="var(--mantine-color-red-6)" stroke="#fff" />}
    </svg>
  );
}
