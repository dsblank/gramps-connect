import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActionIcon, Box, Button, Code, Group, List, Modal, NumberInput, Popover, Select, Stack, Switch, Text, TextInput, Tooltip } from "@mantine/core";
import { CircleGlyphButton } from "./CircleGlyphButton";
import { InfoButton } from "./InfoButton";
import {
  Calendar,
  EMPTY_DATE_PART,
  Modifier,
  NewYear,
  Quality,
  getStartDate,
  getStopDate,
  isCompound,
  isLunarCalendar,
  makeDate,
  newyearFromInputStr,
  newyearToInputStr,
  validateDate,
  type DatePart,
  type GrampsDate,
  type NewYearValue,
} from "@gramps-connect/gramps-date";
import { t, N_ } from "../i18n/i18n";
import { formatDisplayDate, parseDisplayDate, useDisplayFormatVersion } from "../store/placeIndex";
import { fetchServerState } from "../store/cacheMeta";
import { supportsLunarCalendars } from "../store/serverCapabilities";

interface DateInputProps {
  label: string;
  /** Optional hint under the label, like a Mantine input's `description`. */
  description?: string;
  /** Unique per mounted instance -- becomes the nested "More…" dialog's
   * stackId, same convention as EventPlaceField's own `id` prop (its
   * PlaceEditDialog is the other nested-Modal precedent). `label` alone
   * isn't enough: multiple drafts/rows can each have their own "Date"
   * field open at once, and Mantine's ModalStack needs distinct stackIds
   * across all of them, not just within one dialog. */
  id: string;
  value: GrampsDate | null;
  onChange: (date: GrampsDate | null) => void;
}

const MODIFIER_OPTIONS = [
  { value: String(Modifier.NONE), label: N_("Regular") },
  { value: String(Modifier.BEFORE), label: N_("Before") },
  { value: String(Modifier.AFTER), label: N_("After") },
  { value: String(Modifier.ABOUT), label: N_("About") },
  { value: String(Modifier.RANGE), label: N_("Range") },
  { value: String(Modifier.SPAN), label: N_("Span") },
  { value: String(Modifier.FROM), label: N_("From") },
  { value: String(Modifier.TO), label: N_("To") },
  { value: String(Modifier.TEXTONLY), label: N_("Text only") },
];

const QUALITY_OPTIONS = [
  { value: String(Quality.NONE), label: N_("Regular") },
  { value: String(Quality.ESTIMATED), label: N_("Estimated") },
  { value: String(Quality.CALCULATED), label: N_("Calculated") },
];

// Gramps' seven classic calendars, always selectable. (gramps-web-api
// recomputes the authoritative sortval server-side on every write.)
const CALENDAR_OPTIONS = [
  { value: String(Calendar.GREGORIAN), label: N_("Gregorian") },
  { value: String(Calendar.JULIAN), label: N_("Julian") },
  { value: String(Calendar.HEBREW), label: N_("Hebrew") },
  { value: String(Calendar.FRENCH), label: N_("French Republican") },
  { value: String(Calendar.PERSIAN), label: N_("Persian") },
  { value: String(Calendar.ISLAMIC), label: N_("Islamic") },
  { value: String(Calendar.SWEDISH), label: N_("Swedish") },
];

// The lunisolar calendars (Gramps 6.2+): offered only when the server's
// Gramps has them (serverCapabilities.ts), or when the date already uses one.
const LUNAR_CALENDAR_OPTIONS = [
  { value: String(Calendar.CHINESE_LUNAR), label: N_("Chinese Lunar") },
  { value: String(Calendar.KOREAN_LUNAR), label: N_("Korean Lunar") },
  { value: String(Calendar.VIETNAMESE_LUNAR), label: N_("Vietnamese Lunar") },
];

/** The calendar choices: the lunar ones when the server supports them;
 * otherwise only the date's own lunar calendar, if it has one, so editing
 * it never silently switches calendars. */
export function calendarOptions(serverHasLunar: boolean, current: Calendar): { value: string; label: string }[] {
  if (serverHasLunar) return [...CALENDAR_OPTIONS, ...LUNAR_CALENDAR_OPTIONS];
  return [...CALENDAR_OPTIONS, ...LUNAR_CALENDAR_OPTIONS.filter((o) => o.value === String(current))];
}

/** Whether the server's Gramps has the lunar calendars (false until known). */
function useServerHasLunarCalendars(): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    let live = true;
    fetchServerState()
      .then((state) => { if (live) setHas(supportsLunarCalendars(state.grampsVersion)); })
      .catch(() => { /* can't tell: keep them hidden */ });
    return () => { live = false; };
  }, []);
  return has;
}

// New Year is only user-editable for the three calendars whose new year
// isn't culturally fixed -- port of Gramps desktop's own
// calendar_has_fixed_newyear (editdate.py), inverted: Hebrew/French
// Republican/Persian/Islamic all have their own inherent new year and
// disable the field entirely there.
function newyearEditable(calendar: Calendar): boolean {
  return calendar === Calendar.GREGORIAN || calendar === Calendar.JULIAN || calendar === Calendar.SWEDISH;
}

// Material Design Icons' "calendar" glyph (Apache-2.0) -- the same icon
// gramps-web's own date-picker button uses (mdiCalendar in @mdi/js).
// Inlined as a path string rather than pulling in @mdi/js for one icon.
const CALENDAR_ICON_PATH =
  "M19,19H5V8H19M16,1V3H8V1H6V3H5C3.89,3 3,3.89 3,5V19A2,2 0 0,0 5,21H19A2,2 0 0,0 21,19V5C21,3.89 20.1,3 19,3H18V1M17,12H12V17H17V12Z";

function CalendarIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={CALENDAR_ICON_PATH} />
    </svg>
  );
}

function isPartEmpty(part: DatePart): boolean {
  return part[0] === 0 && part[1] === 0 && part[2] === 0;
}

/** `<input type="date">` only understands non-negative, fully-specified
 * (year/month/day) Gregorian dates -- anything else just leaves it blank,
 * which is fine: the numeric fields stay the entry path for partial/BCE/
 * non-Gregorian dates, the native picker is a shortcut for the common case. */
function toNativeValue(part: DatePart): string {
  const [day, month, year] = part;
  if (!day || !month || year <= 0) return "";
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function fromNativeValue(v: string, slash: boolean): DatePart {
  const [y, m, d] = v.split("-").map(Number);
  return [d || 0, m || 0, y || 0, slash];
}

/** A single hidden `<input type="date">` plus the calendar-icon button
 * that opens it -- shared by the compact quick-entry row (feeding the
 * start date) and each structured DatePartRow. */
function NativeDatePickerButton({
  part,
  onChange,
  enabled,
}: {
  part: DatePart;
  onChange: (part: DatePart) => void;
  enabled: boolean;
}) {
  const pickerRef = useRef<HTMLInputElement>(null);
  return (
    <span style={{ position: "relative", display: "inline-block" }}>
      <Tooltip label={enabled ? t("Pick a date") : t("Only available for the Gregorian calendar")}>
        <ActionIcon
          variant="default"
          size="lg"
          disabled={!enabled}
          onClick={() => pickerRef.current?.showPicker()}
          aria-label={t("Pick a date")}
        >
          <CalendarIcon />
        </ActionIcon>
      </Tooltip>
      {/* Visually hidden, not display:none -- Chrome/Firefox refuse
       * .showPicker() on a display:none input. Sized to exactly cover
       * the button (rather than width/height 0) so the browser anchors
       * the native picker popup to the button instead of the viewport
       * corner. */}
      <input
        ref={pickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden
        value={toNativeValue(part)}
        onChange={(e) => onChange(fromNativeValue(e.target.value, part[3]))}
        style={{ position: "absolute", inset: 0, opacity: 0, pointerEvents: "none", border: 0 }}
      />
    </span>
  );
}

interface DatePartRowProps {
  part: DatePart;
  onChange: (part: DatePart) => void;
  nativePickerEnabled: boolean;
  invalid?: boolean;
  /** A lunisolar calendar: months 101-112 are leap months, entered as the
   * month number plus a "Leap month" switch. */
  lunar?: boolean;
}

function DatePartRow({ part, onChange, nativePickerEnabled, invalid, lunar }: DatePartRowProps) {
  const [day, month, year, slash] = part;
  const leap = !!lunar && month > 100;
  const shownMonth = leap ? month - 100 : month;

  function setField(next: { day?: number; month?: number; year?: number }) {
    onChange([next.day ?? day, next.month ?? month, next.year ?? year, slash]);
  }

  return (
    <Group gap="xs" wrap="nowrap" align="flex-end" style={{ flex: 1 }}>
      <Group grow gap="xs" style={{ flex: 1 }}>
        <NumberInput
          label={t("Year")}
          placeholder={t("Year")}
          value={year || ""}
          onChange={(v) => setField({ year: Number(v) || 0 })}
          hideControls
          allowDecimal={false}
          error={invalid}
        />
        <NumberInput
          label={t("Month")}
          placeholder={t("Month")}
          value={shownMonth || ""}
          onChange={(v) => {
            const m = Number(v) || 0;
            setField({ month: leap && m ? m + 100 : m });
          }}
          hideControls
          allowDecimal={false}
          allowNegative={false}
          error={invalid}
          min={1}
          max={12}
        />
        <NumberInput
          label={t("Day")}
          placeholder={t("Day")}
          value={day || ""}
          onChange={(v) => setField({ day: Number(v) || 0 })}
          hideControls
          allowDecimal={false}
          allowNegative={false}
          error={invalid}
          min={1}
          max={31}
        />
      </Group>
      {lunar && (
        <Switch
          label={t("Leap month")}
          checked={leap}
          disabled={!shownMonth}
          onChange={(e) => setField({ month: e.currentTarget.checked ? shownMonth + 100 : shownMonth })}
          mb={8}
        />
      )}
      <NativeDatePickerButton part={part} onChange={onChange} enabled={nativePickerEnabled} />
    </Group>
  );
}

/** Full Gramps date entry, matching Gramps desktop's own two-tier UX
 * (gui/widgets/monitoredwidgets.py's MonitoredDate + gui/editors/editdate.py):
 *
 * - A compact quick-entry text field, always visible, showing the
 *   formatted date and re-parsed via `@gramps-connect/gramps-date`'s
 *   parseDisplayDate() on blur/Enter -- the *primary* way to enter a date here,
 *   same as Gramps desktop's own default. Unparseable text becomes a
 *   Text-only date carrying the raw string, exactly like Gramps desktop's
 *   own quick-entry field never rejects input.
 * - A "»" CircleGlyphButton on that same row, opening a stacked dialog
 *   (same Modal.Stack mechanism as NameEditDialog/PlaceEditDialog) with the
 *   expanded structured editor:
 *   modifier/quality/calendar/dual-dated/new-year and explicit year/month/
 *   day fields (a second row for range/span), plus the always-available
 *   "Text comment" annotation field -- for anything the quick parser can't
 *   express or the user prefers not to type. */
export function DateInput({ label, description, id, value, onChange }: DateInputProps) {
  const serverHasLunar = useServerHasLunarCalendars();
  const modifier = value?.modifier ?? Modifier.NONE;
  const quality = value?.quality ?? Quality.NONE;
  const calendar = value?.calendar ?? Calendar.GREGORIAN;
  const newyear = value?.newyear ?? NewYear.JAN1;
  const text = value?.text ?? "";
  const start = value ? getStartDate(value) : EMPTY_DATE_PART;
  const stop = value && isCompound(value) ? getStopDate(value) : EMPTY_DATE_PART;
  const compound = modifier === Modifier.RANGE || modifier === Modifier.SPAN;
  const textOnly = modifier === Modifier.TEXTONLY;
  const dualDated = start[3];
  const validation = value && !textOnly ? validateDate(value) : null;

  const [detailsOpen, setDetailsOpen] = useState(false);

  function commit(next: {
    modifier?: Modifier;
    quality?: Quality;
    calendar?: Calendar;
    newyear?: NewYearValue;
    text?: string;
    start?: DatePart;
    stop?: DatePart;
  }) {
    const nextModifier = next.modifier ?? modifier;
    const nextQuality = next.quality ?? quality;

    if (nextModifier === Modifier.TEXTONLY) {
      // A text-only date is never "empty" (matching gramps-web's own
      // dateIsEmpty: modifier 6 always returns false) -- switching into
      // this mode must stick even before the user has typed anything,
      // otherwise there's nothing left to type into.
      const nextText = next.text ?? text;
      onChange(makeDate({ modifier: nextModifier, quality: nextQuality, text: nextText }));
      return;
    }

    const nextCompound = nextModifier === Modifier.RANGE || nextModifier === Modifier.SPAN;
    const nextStart = next.start ?? start;
    const nextStop = next.stop ?? stop;
    const nextText = next.text ?? text;
    // A blank date is only truly empty once its text comment is blank too
    // -- otherwise typing into the comment field with no date entered yet
    // would collapse straight back to null on every keystroke.
    if (!nextText && isPartEmpty(nextStart) && (!nextCompound || isPartEmpty(nextStop))) {
      onChange(null);
      return;
    }
    onChange(
      makeDate({
        modifier: nextModifier,
        quality: nextQuality,
        calendar: next.calendar ?? calendar,
        newyear: next.newyear ?? newyear,
        text: nextText,
        start: nextStart,
        stop: nextCompound ? nextStop : undefined,
      })
    );
  }

  function setDualDated(next: boolean) {
    // Port of editdate.py's switch_dual_dated: turning it on represents
    // the date in the Julian calendar (so the day/month don't shift) and
    // locks the calendar selector; turning it off just unlocks it again
    // without resetting the calendar away from Julian.
    commit({
      start: [start[0], start[1], start[2], next],
      stop: [stop[0], stop[1], stop[2], next],
      calendar: next ? Calendar.JULIAN : calendar,
    });
  }

  function setCalendar(nextCalendar: Calendar) {
    // Port of editdate.py's align_newyear_ui_with_calendar: switching to
    // a calendar with its own fixed new year clears whatever custom new
    // year was set, since the field becomes non-editable for it.
    commit({ calendar: nextCalendar, newyear: newyearEditable(nextCalendar) ? newyear : NewYear.JAN1 });
  }

  const errorMessage = !validation || validation.valid
    ? null
    : validation.date1Invalid
      ? t("Invalid date")
      : validation.date2Empty
        ? t("End date is required")
        : validation.date2Invalid
          ? "Invalid end date"
          : validation.date2OrderInvalid
            ? "End date must be after start date"
            : null;

  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>{label}</Text>
      {description && <Text size="xs" c="dimmed">{description}</Text>}

      <QuickEntryField
        label={label}
        value={value}
        onChange={onChange}
        onCommitStart={(p) => commit({ start: p })}
        start={start}
        calendar={calendar}
        trailing={
          <>
            <DateTypingHelp />
            <CircleGlyphButton
              glyph="»"
              label={t("Edit all details of {field}").replace("{field}", label)}
              onClick={() => setDetailsOpen(true)}
              size={34}
            />
          </>
        }
      />

      {errorMessage && (
        <Text size="xs" c="red">{errorMessage}</Text>
      )}

      <Modal opened={detailsOpen} onClose={() => setDetailsOpen(false)} title={label} size="lg" stackId={id}>
        <Stack gap={4}>
          <Group grow gap="xs" wrap="nowrap">
            <Select
              label={t("Type")}
              data={MODIFIER_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))}
              value={String(modifier)}
              onChange={(v) => commit({ modifier: (Number(v) as Modifier) ?? Modifier.NONE })}
              allowDeselect={false}
              comboboxProps={{ withinPortal: true }}
            />
            <Select
              label={t("Quality")}
              data={QUALITY_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))}
              value={String(quality)}
              onChange={(v) => commit({ quality: (Number(v) as Quality) ?? Quality.NONE })}
              allowDeselect={false}
              comboboxProps={{ withinPortal: true }}
            />
            {!textOnly && (
              <Select
                label={t("Calendar")}
                data={calendarOptions(serverHasLunar, calendar).map((o) => ({ ...o, label: t(o.label) }))}
                value={String(calendar)}
                onChange={(v) => setCalendar((Number(v) as Calendar) ?? Calendar.GREGORIAN)}
                allowDeselect={false}
                disabled={dualDated}
                comboboxProps={{ withinPortal: true }}
              />
            )}
          </Group>

          {!textOnly && (
            <Stack gap={4}>
              <DatePartRow
                part={start}
                onChange={(p) => commit({ start: p })}
                nativePickerEnabled={calendar === Calendar.GREGORIAN}
                lunar={isLunarCalendar(calendar)}
                invalid={validation?.date1Invalid}
              />
              {compound && (
                <Group gap="xs" wrap="nowrap" align="flex-end">
                  <Text size="sm" c="dimmed" pb={8}>{t("to")}</Text>
                  <DatePartRow
                    part={stop}
                    onChange={(p) => commit({ stop: p })}
                    nativePickerEnabled={calendar === Calendar.GREGORIAN}
                    lunar={isLunarCalendar(calendar)}
                    invalid={validation ? validation.date2Empty || validation.date2Invalid || validation.date2OrderInvalid : false}
                  />
                </Group>
              )}
              <Group gap="md" wrap="nowrap" align="flex-end" justify="space-between">
                <Switch
                  label={t("Dual dated (e.g. 1745/6)")}
                  checked={dualDated}
                  onChange={(e) => setDualDated(e.currentTarget.checked)}
                />
                <NewYearField
                  label={label}
                  value={newyear}
                  onChange={(next) => commit({ newyear: next })}
                  disabled={!newyearEditable(calendar)}
                />
              </Group>
            </Stack>
          )}

          {/* Always available, not just for Text only -- matches Gramps'
           * own date editor (editdate.glade's "Text comment:" entry,
           * always visible): doubles as the free-text value when the
           * type is Text only, and as an optional annotation alongside a
           * structured date otherwise (GrampsDate's `text` field is
           * never restricted to MOD_TEXTONLY on the wire -- see types.ts). */}
          <TextInput
            aria-label={textOnly ? label : `${label} text comment`}
            label={textOnly ? undefined : t("Text comment")}
            placeholder={textOnly ? t('Free-text date, e.g. "circa the 1920s"') : t("Optional comment alongside the date above")}
            value={text}
            onChange={(e) => commit({ text: e.currentTarget.value })}
          />

          <Group justify="flex-end">
            <Button onClick={() => setDetailsOpen(false)}>{t("Done")}</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

/** The compact quick-entry row: a text buffer initialized from
 * `formatDisplayDate(value)` and re-synced whenever `value` changes externally
 * (e.g. an edit made via "More…", or a Live Sync push from another
 * client) -- but only while the field isn't focused, so an in-progress
 * edit here is never clobbered out from under the user. Parses via
 * parseDisplayDate() on blur/Enter, matching Gramps desktop's own MonitoredDate
 * ("content-changed", not per-keystroke). */
/** The (i) beside the quick-entry box: what can be typed in it. A Popover,
 * not a Modal, so it needs no stackId and works inside any editor. The
 * forms listed are the ones parseDate() reads (checked against it); the
 * words themselves are in the interface language, so only English examples
 * are shown here and the text says so. */
/** Help text with its `backticked` date forms shown as blue code, so a
 * form such as `12 Jan 1850 (Julian)` reads as one thing to type and not
 * as words with a remark in brackets. Same split as SystemInfoDialog's
 * InlineCode; the backticks stay in the translatable string. */
function DateForms({ text }: { text: string }) {
  return <>{text.split("`").map((part, i) => (i % 2 ? <Code key={i} c="blue" style={{ whiteSpace: "nowrap" }}>{part}</Code> : part))}</>;
}

/** An (i) that opens `children` in a Popover: what can be typed beside it. */
function TypingHelp({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // Escape closes just this help. Focus stays on the button, outside the
  // dropdown where the Popover looks for Escape itself, so this listens
  // on the window. The button's data-mantine-stop-propagation (InfoButton's
  // `open`) keeps the editor's Modal from closing too; closing a moment
  // later leaves it in place until every listener has seen the key.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTimeout(() => setOpen(false), 0);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);
  return (
    <Popover opened={open} onChange={setOpen} width={340} position="bottom-end" withArrow shadow="md" withinPortal>
      <Popover.Target>
        <Box component="span" style={{ display: "inline-flex" }}>
          <InfoButton label={label} onClick={() => setOpen((o) => !o)} open={open} />
        </Box>
      </Popover.Target>
      <Popover.Dropdown>
        <Text size="sm" fw={600} mb={4}>{title}</Text>
        {children}
      </Popover.Dropdown>
    </Popover>
  );
}

/** `plain`: beside a box that only reads a date, with no "»" and nothing
 * kept as text. */
export function DateTypingHelp({ plain }: { plain?: boolean }) {
  return (
    <TypingHelp label={t("What can I type in a date?")} title={t("Typing a date")}>
      <List size="xs" spacing={2}>
        <List.Item><DateForms text={t("A day, month or year alone: `1850`, `Jan 1850`, `12 Jan 1850`, `January 12, 1850`. `1850-01-12` always works.")} /></List.Item>
        <List.Item><DateForms text={t("Numbers like `12/1/1850` are read in your tree's date format (Preferences).")} /></List.Item>
        <List.Item><DateForms text={t("Unsure: `about 1850`, `estimated 1850`, `calculated 1850`.")} /></List.Item>
        <List.Item><DateForms text={t("One side only: `before 1850`, `after 1850`.")} /></List.Item>
        <List.Item><DateForms text={t("A range: `between 1840 and 1850` (somewhere in it), or `from 1840 to 1850` (the whole time).")} /></List.Item>
        <List.Item><DateForms text={t("Double dates: `1745/6` (the year then counted as 1745, now 1746).")} /></List.Item>
        <List.Item><DateForms text={t("Another calendar, in brackets after the date: `12 Jan 1850 (Julian)`. Also `(Hebrew)`, `(French Republican)`, `(Islamic)`, `(Persian)`.")} /></List.Item>
        <List.Item><DateForms text={t("Years before year 1: `44 BC`.")} /></List.Item>
      </List>
      <Text size="xs" c="dimmed" mt={6}>
        <DateForms text={plain ? t("Use the words of your language.") : t("Use the words of your language. Anything that can't be read as a date is kept just as you typed it, as text only. `»` opens every detail.")} />
      </Text>
    </TypingHelp>
  );
}

/** The same for an age, which is typed in the same forms (photoMatch/
 * ageText.ts). A test reads every example here in every language. */
export function AgeTypingHelp() {
  return (
    <TypingHelp label={t("What can I type in an age?")} title={t("Typing an age")}>
      <List size="xs" spacing={2}>
        <List.Item><DateForms text={t("An age in years: `35`. Unsure: `about 35`, `estimated 35`.")} /></List.Item>
        <List.Item><DateForms text={t("One side only: `before 40`, `after 60`. A baby: `before 2`.")} /></List.Item>
        <List.Item><DateForms text={t("A range: `between 30 and 45`.")} /></List.Item>
      </List>
      <Text size="xs" c="dimmed" mt={6}>{t("Use the words of your language.")}</Text>
    </TypingHelp>
  );
}

function QuickEntryField({
  label,
  value,
  onChange,
  onCommitStart,
  start,
  calendar,
  trailing,
}: {
  label: string;
  value: GrampsDate | null;
  onChange: (date: GrampsDate | null) => void;
  onCommitStart: (part: DatePart) => void;
  start: DatePart;
  calendar: Calendar;
  /** Rendered after the native-picker button, on the same line -- the
   * "expand to full edit" trigger (a CircleGlyphButton in DateInput's own
   * return) lives here rather than on its own row below. */
  trailing?: ReactNode;
}) {
  // Shown in the tree's date format (Preferences) -- every one of the six
  // reads back through parseDisplayDate() to the same date, so editing in it is
  // lossless. Re-synced when the setting changes, same focus guard.
  const displayVersion = useDisplayFormatVersion();
  const [buffer, setBuffer] = useState(() => formatDisplayDate(value));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) setBuffer(formatDisplayDate(value));
  }, [value, displayVersion]);

  // In the interface language and format the buffer is shown in.
  function commitText(text: string) {
    const trimmed = text.trim();
    onChange(trimmed ? parseDisplayDate(trimmed) : null);
  }

  return (
    <Group gap="xs" wrap="nowrap">
      <TextInput
        style={{ flex: 1 }}
        aria-label={label}
        placeholder={t("about Jan 1983, before 1960, 1745/6…")}
        value={buffer}
        // Passed on as it's typed, not only on blur: clicking Save straight
        // from this field blurs it a few milliseconds before the click, too
        // late for an editor that turns the date into an event (a Person's
        // birth) to have caught up. Blur re-reads it and shows it formatted.
        onChange={(e) => { setBuffer(e.currentTarget.value); commitText(e.currentTarget.value); }}
        onFocus={() => { focusedRef.current = true; }}
        onBlur={() => { focusedRef.current = false; commitText(buffer); }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      />
      <NativeDatePickerButton part={start} onChange={onCommitStart} enabled={calendar === Calendar.GREGORIAN} />
      {trailing}
    </Group>
  );
}

/** The New Year field's own local text buffer, same rationale as
 * QuickEntryField above: newyearFromInputStr() falls back to "Jan 1" for
 * anything it can't parse (including a string still mid-typed, like
 * "Mar" before the "25"), so committing on every keystroke would erase
 * whatever the user's typing until they finish a recognized word. */
function NewYearField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: NewYearValue;
  onChange: (next: NewYearValue) => void;
  disabled: boolean;
}) {
  const [buffer, setBuffer] = useState(() => newyearToInputStr(value));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) setBuffer(newyearToInputStr(value));
  }, [value]);

  return (
    <TextInput
      label={t("New year begins")}
      aria-label={t("{field}: new year begins").replace("{field}", label)}
      placeholder={t("Jan1")}
      disabled={disabled}
      value={disabled ? "" : buffer}
      onChange={(e) => setBuffer(e.currentTarget.value)}
      onFocus={() => { focusedRef.current = true; }}
      onBlur={() => { focusedRef.current = false; onChange(newyearFromInputStr(buffer)); }}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      w={140}
    />
  );
}
