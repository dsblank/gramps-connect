// "Paste a citation" (CITATION_PASTE_PLAN.md): the pasted text is marked
// up into its parts (step 1), then the parts open the New Citation editor
// filled in (step 2), where they are reviewed and saved as one change.
// How the saved citation is shown is the format choice, separate from this.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Alert, Anchor, Button, Group, Modal, Select, SimpleGrid, Stack, Text } from "@mantine/core";
import {
  addMark,
  coverageLabel,
  groupGuesses,
  guessAll,
  partSide,
  partsOfMarks,
  relabelMark,
  shiftMarks,
  type Guess,
  type Mark,
} from "../../store/citationMarks";
import { type NamedTemplate, type PartKey } from "../../store/citationPaste";
import { findEarlierLayout, type Learned } from "../../store/citationLayout";
import {
  findRepositoryByName, findSourcesByTitle, pasteDrafts, type ExistingRepository, type ExistingSource, type PasteDrafts,
} from "../../store/citationPasteSave";
import { citationElementName, readingTemplates, treeFormatName, useDisplaySettings } from "../../store/displaySettings";
import type { AfterSave } from "../../store/draftStack";
import { useDraftStackContext } from "../../store/draftStackContext";
import { confirmDialog, confirmShowing } from "../../store/confirmDialog";
import { t, N_ } from "../../i18n/i18n";
import classes from "./CitationPasteDialog.module.css";

/** Plain names for the parts, for people who don't know Gramps' fields. */
/** Names parts by key: the tree's part names (Preferences > Citations). */
type PartNamer = (part: PartKey) => string;

/** `text` with `marks` drawn in: each part tinted blue (source) or orange
 * (citation), its name above it. */
function markedPieces(text: string, marks: Mark[], name: PartNamer, selected: number | null = null): ReactNode[] {
  const pieces: ReactNode[] = [];
  let pos = 0;
  marks.forEach((m, i) => {
    if (m.start > pos) pieces.push(text.slice(pos, m.start));
    pieces.push(
      <mark
        key={`m${m.start}`}
        data-tag={name(m.part)}
        className={`${classes.mark} ${partSide(m.part) === "source" ? classes.source : classes.citation} ${selected === i ? classes.selected : ""}`}
      >
        {text.slice(m.start, m.end)}
      </mark>,
    );
    pos = m.end;
  });
  pieces.push(text.slice(pos));
  return pieces;
}

/** Each mark's name sits above where the mark starts, so a mark starting
 * near the end of a line would push its name past the box's right edge.
 * This shifts such a name left (`--tag-shift`, used by .mark::before) to
 * end at the edge. Names are drawn by CSS, so their width is measured
 * with a canvas in the same font. Again on every change and resize. */
function useTagsInside(box: RefObject<HTMLElement | null>, deps: unknown[]) {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const canvas = document.createElement("canvas").getContext("2d");
    function place() {
      if (!el || !canvas) return;
      const style = getComputedStyle(el);
      const right = el.getBoundingClientRect().right - parseFloat(style.borderRightWidth) - 2;
      canvas.font = `10px ${style.fontFamily}`;
      for (const mark of el.querySelectorAll<HTMLElement>("mark[data-tag]")) {
        const first = mark.getClientRects()[0];
        if (!first) continue;
        // 8px: the name's left and right padding.
        const width = canvas.measureText(mark.dataset.tag ?? "").width + 8;
        const over = first.left + width - right;
        mark.style.setProperty("--tag-shift", over > 0 ? `${-Math.ceil(over)}px` : "0px");
      }
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** Marked text to look at, not edit (e.g. how a template splits a sample). */
export function MarkedTextView({ text, marks, name }: { text: string; marks: Mark[]; name: PartNamer }) {
  const box = useRef<HTMLDivElement>(null);
  useTagsInside(box, [text, marks]);
  return (
    <div ref={box} className={`${classes.root} ${classes.text} ${classes.view}`} aria-label={t("The text split into elements")}>
      {markedPieces(text, marks, name)}
    </div>
  );
}

/** The pasted text, editable, with its marks drawn behind it: a
 * transparent textarea laid exactly over a copy of the text in which the
 * marks are coloured. Selecting text (to mark it) and putting the cursor
 * in a mark (to change it) are the textarea's own selection. */
function MarkupEditor({
  text, marks, name, selected, placeholder, onEdit, onSelectRange, onSelectMark,
}: {
  text: string;
  marks: Mark[];
  name: PartNamer;
  selected: number | null;
  placeholder: string;
  /** The text as edited, and where the cursor is after the edit. */
  onEdit: (text: string, caret: number) => void;
  onSelectRange: (range: [number, number] | null) => void;
  onSelectMark: (index: number | null) => void;
}) {
  const pieces = markedPieces(text, marks, name, selected);
  const behind = useRef<HTMLDivElement>(null);
  useTagsInside(behind, [text, marks]);

  function readSelection(area: HTMLTextAreaElement) {
    const { selectionStart: a, selectionEnd: b } = area;
    if (a !== b) {
      onSelectRange([a, b]);
      return;
    }
    // The cursor inside a mark picks that mark, to change or remove it.
    const at = marks.findIndex((m) => m.start < a && a < m.end);
    onSelectRange(null);
    onSelectMark(at < 0 ? null : at);
  }

  return (
    <div className={classes.editor}>
      {/* What the textarea shows, with the marks: sizes the box too. The
          trailing space keeps a final empty line as tall as the textarea's. */}
      <div ref={behind} className={`${classes.text} ${classes.behind}`} aria-hidden>
        {pieces}
        {" "}
      </div>
      <textarea
        className={`${classes.text} ${classes.input}`}
        value={text}
        placeholder={placeholder}
        aria-label={t("Pasted citation")}
        spellCheck={false}
        data-autofocus
        onChange={(e) => onEdit(e.currentTarget.value, e.currentTarget.selectionEnd)}
        onSelect={(e) => readSelection(e.currentTarget)}
      />
    </div>
  );
}

/** The dropdown's last choice: no format, the text as it is. */
const PLAIN = "\u0000plain";
/** "Looks like"'s choice for marking it like an earlier citation. */
const LEARNED = "\u0000learned";

export interface CitationPasteDialogProps {
  opened: boolean;
  onClose: () => void;
  /** Links the saved citation to the record it was added from, if any. */
  afterSave?: AfterSave;
  /** Fills in a New Citation editor that is already open, instead of
   * opening one (the editor's own "Paste a citation…"). */
  onFill?: (drafts: PasteDrafts) => void;
  /** When opened from a dialog in a Modal.Stack (an editor): its id in
   * that stack, so it opens in front. */
  stackId?: string;
  /** A saved citation opened again: its text and marks to start from, and
   * its source, preferred when matching the marked title. */
  initial?: { text: string; marks: Mark[]; sourceHandle: string | null };
  /** Saves instead of continuing to an editor (a saved citation opened
   * again). With no title marked, `existing` is null: the source stays.
   * `repository`: the marked repository, when the tree already has it. */
  onSave?: (
    text: string,
    parts: Map<PartKey, string>,
    existing: ExistingSource | null,
    repository: ExistingRepository | null,
  ) => Promise<void>;
  /** The dialog's title; "Paste a citation" by default. */
  title?: string;
}

/** Paste a citation copied from a website, mark its parts, and continue to
 * the New Citation editor with them filled in -- or, for a saved citation
 * opened again, save them. */
export function CitationPasteDialog({
  opened, onClose, afterSave, onFill, stackId, initial, onSave, title: dialogTitle,
}: CitationPasteDialogProps) {
  const draftStack = useDraftStackContext();
  const settings = useDisplaySettings();
  const [text, setText] = useState("");
  const [marks, setMarks] = useState<Mark[]>([]);
  // What the text may be, worked out as it's typed or pasted (for `readFor`),
  // and which of them "Split into elements" uses: the best, unless another is picked.
  const [readings, setReadings] = useState<Guess[]>([]);
  const [readFor, setReadFor] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  // How an earlier citation that starts the same way was marked, when it
  // fits this text too (for `learnedFor`): chosen before any reading.
  const [learned, setLearned] = useState<Learned | null>(null);
  const [learnedFor, setLearnedFor] = useState("");
  // The marked repository, when the tree has it already (undefined: looking).
  const [repository, setRepository] = useState<ExistingRepository | null | undefined>(null);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [matches, setMatches] = useState<ExistingSource[] | null>(null);
  const [useExisting, setUseExisting] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** ×, Cancel and Escape: pasted or marked work asks before it's thrown
   * away; an untouched dialog just closes. */
  async function dismiss() {
    if (confirmShowing()) return;
    const changed = text !== (initial?.text ?? "") || JSON.stringify(marks) !== JSON.stringify(initial?.marks ?? []);
    if (changed && text.trim()) {
      const ok = await confirmDialog(t("Discard this pasted citation? Its text and marks will be lost."), "Discard", { cancelLabel: N_("Keep editing") });
      if (!ok) return;
    }
    onClose();
  }

  // The tree's part names, and the toolbar's parts in their order.
  const partName: PartNamer = (part) => citationElementName(settings.citation.elements, part);
  const toolbar = settings.citation.elements.map((p) => p.key as PartKey);
  // Every format: the tree's own first, then the built-in ones, then Legacy and Enhanced.
  const templates = useMemo<NamedTemplate[]>(() => readingTemplates(settings), [settings]);

  useEffect(() => {
    if (!opened) return;
    setText(initial?.text ?? "");
    setMarks(initial?.marks ?? []);
    setError(null);
    setReadings([]);
    setReadFor("");
    setPicked(null);
    setLearned(null);
    setLearnedFor("");
    setRange(null);
    setSelected(null);
    // `initial` is read once, as the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const parts = useMemo(() => partsOfMarks(text, marks), [text, marks]);
  const title = parts.get("source:title") ?? "";

  // Is the source already in the tree?
  useEffect(() => {
    setMatches(null);
    if (!title) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      findSourcesByTitle(title, controller.signal)
        .then((found) => {
          if (controller.signal.aborted) return;
          setMatches(found);
          const own = found.find((m) => m.handle === initial?.sourceHandle);
          setUseExisting((own ?? found[0])?.handle ?? null);
        })
        .catch(() => !controller.signal.aborted && setMatches([]));
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [title]);

  // Is the repository already in the tree?
  const repoName = parts.get("repo:name") ?? "";
  useEffect(() => {
    setRepository(repoName ? undefined : null);
    if (!repoName) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      findRepositoryByName(repoName, controller.signal)
        .then((found) => !controller.signal.aborted && setRepository(found))
        .catch(() => !controller.signal.aborted && setRepository(null));
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [repoName]);

  // Was an earlier citation that starts the same way marked already? Then
  // this one is marked the same way, when it splits into as many pieces.
  useEffect(() => {
    if (!text.trim()) {
      setLearned(null);
      setLearnedFor(text);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      findEarlierLayout(text, controller.signal)
        .catch(() => null)
        .then((found) => {
          if (controller.signal.aborted) return;
          setLearned(found);
          setLearnedFor(text);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text]);

  // Read the text a moment after it stops changing: reading takes a
  // little while, and only marks anything on "Split into elements".
  useEffect(() => {
    if (!text.trim()) {
      setReadings([]);
      setReadFor(text);
      return;
    }
    const timer = setTimeout(() => {
      // Every format that fits at all, to choose from; only one whose own
      // words cover enough of the text is chosen without asking.
      setReadings(guessAll(text, templates, 0));
      setReadFor(text);
    }, 300);
    return () => clearTimeout(timer);
  }, [text, templates]);

  // Until the latest text is read, the line keeps showing the last reading
  // (so it doesn't flicker while typing) but "Split into elements" waits for it.
  const ready = readFor === text && learnedFor === text;
  const groups = groupGuesses(readings, settings.citation.minCoverage / 100, settings.citation.minLead, treeFormatName(settings));
  // What was picked, while it still fits; else an earlier citation's
  // marks, else the reading that's sure, else none.
  const stillFits = picked === PLAIN || (picked === LEARNED ? !!learned : readings.some((g) => g.name === picked));
  const chosen = picked && stillFits ? picked : learned ? LEARNED : groups.recognised[0]?.name ?? PLAIN;
  // Each with its share, so the order and the cutoff can be seen.
  const option = (g: Guess) => ({ value: g.name, label: `${g.name} ${coverageLabel(g)}` });
  const empty = !text.trim();
  const fromEarlier = !empty && chosen === LEARNED && !!learned;
  const plain = empty || (!fromEarlier && (chosen === PLAIN || readings.length === 0));
  const reading = plain || fromEarlier ? null : readings.find((g) => g.name === chosen) ?? null;

  /** Marks the text the way the chosen reading splits it; "Plain text"
   * leaves it unmarked, to mark by hand. */
  function format() {
    if (!ready || empty) return;
    setMarks(fromEarlier ? learned!.marks : reading?.marks ?? []);
    setRange(null);
    setSelected(null);
  }

  /** The text was edited: the marks move with it. */
  function edit(next: string, caret: number) {
    setMarks((m) => shiftMarks(text, next, m, caret));
    setText(next);
    setSelected(null);
  }

  function choosePart(part: PartKey) {
    if (selected !== null) {
      setMarks(relabelMark(marks, selected, part));
      setSelected(null);
    } else if (range) {
      setMarks(addMark(text, marks, range[0], range[1], part));
      setRange(null);
    }
  }

  const existing = matches?.find((m) => m.handle === useExisting) ?? null;

  function continueToEditor() {
    const drafts = pasteDrafts(text, parts, existing, repository ?? null);
    if (onFill) {
      onFill(drafts);
      onClose();
      return;
    }
    if (!draftStack) return;
    const citationHandle = draftStack.openDraft("citation", undefined, { data: drafts.citation, afterSave });
    if (drafts.source) {
      const sourceHandle = draftStack.openDraft("source", { handle: citationHandle, field: "source_handle" }, { data: drafts.source });
      if (drafts.repository) draftStack.setExtraObjects(sourceHandle, { create: [drafts.repository], update: [] });
      // The citation editor is the review; its Source field shows the new
      // source, which opens from there.
      draftStack.hideDraft(sourceHandle);
    }
    onClose();
  }

  const current = selected !== null ? marks[selected]?.part : null;
  const canMark = !!range || selected !== null;

  const partButtons = (list: PartKey[], side: "source" | "citation") => (
    <Group gap={6}>
      <Text size="xs" fw={600} c="dimmed" w={60}>{side === "source" ? t("Source") : t("Citation")}</Text>
      {list.map((part) => (
        <Button
          key={part}
          size="compact-xs"
          variant="default"
          disabled={!canMark}
          className={`${classes.partButton} ${side === "source" ? classes.partSource : classes.partCitation} ${current === part ? classes.current : ""}`}
          onClick={() => choosePart(part)}
        >
          {partName(part)}
        </Button>
      ))}
    </Group>
  );

  const partList = (side: "source" | "citation") => {
    const rows = [...parts].filter(([k]) => partSide(k) === side);
    if (rows.length === 0) return <Text size="sm" c="dimmed">{t("Nothing marked")}</Text>;
    return (
      <Stack gap={2}>
        {rows.map(([k, v]) => (
          <Text key={k} size="sm">
            <Text span c="dimmed">{partName(k)}:</Text> {v}
            {k === "repo:name" && repository && (
              <Text span size="xs" c="dimmed">
                {" "}{t("(already in your tree, {id})").replace("{id}", repository.grampsId)}
              </Text>
            )}
          </Text>
        ))}
      </Stack>
    );
  };

  return (
    <Modal opened={opened} onClose={dismiss} title={dialogTitle ?? t("Paste a citation")} size="xl" stackId={stackId}>
      <Stack gap="sm" className={classes.root}>
        <MarkupEditor
          text={text}
          marks={marks}
          name={partName}
          selected={selected}
          placeholder={t("Paste a citation copied from a website")}
          onEdit={edit}
          onSelectRange={setRange}
          onSelectMark={setSelected}
        />
        {/* Always shown: what the text looks like, and "Split into elements". Low confidence
            or several possible splits aren't spelled out: the marks show it. */}
        <Group gap={6} wrap="wrap">
          <Text size="sm">{t("Looks like")}</Text>
          <Select
            size="xs"
            w={190}
            aria-label={t("Citation template it looks like")}
            data={[
              ...(fromEarlier || (!empty && learned)
                ? [{ group: t("From your earlier citations"), items: [{ value: LEARNED, label: t("Like {name}").replace("{name}", learned!.name) }] }]
                : []),
              {
                group: t("Recognised"),
                items: [...(empty ? [] : groups.recognised).map(option), { value: PLAIN, label: t("Plain text") }],
              },
              ...(empty ? [] : [{ group: t("Also fits"), items: groups.alsoFits.map(option) }]),
            ].filter((g) => g.items.length)}
            value={plain ? PLAIN : chosen}
            onChange={(v) => v && setPicked(v)}
            allowDeselect={false}
            comboboxProps={{ withinPortal: true, zIndex: 1000 }}
          />
          <Button size="compact-sm" onClick={format} disabled={empty || !ready}>
            {t("Split into elements")}
          </Button>
        </Group>
        <Stack gap={6} role="toolbar" aria-label={t("Mark the selected text as")}>
          {partButtons(toolbar.filter((k) => partSide(k) === "source"), "source")}
          {partButtons(toolbar.filter((k) => partSide(k) === "citation"), "citation")}
          <Group justify="space-between" gap="xs">
            <Text size="xs" c="dimmed">
              {selected !== null
                ? t("Choose a new element for this mark, or remove it.")
                : range
                  ? t("Choose what the selected text is.")
                  : t("Select some text, then choose what it is. Click in a mark to change it. The text can be edited too.")}
            </Text>
            <Group gap={6}>
              <Button size="compact-xs" variant="default" disabled={selected === null}
                onClick={() => { setMarks(relabelMark(marks, selected!, null)); setSelected(null); }}>
                {t("Remove mark")}
              </Button>
              <Button size="compact-xs" variant="default" onClick={() => { setMarks([]); setSelected(null); }}>{t("Clear marks")}</Button>
            </Group>
          </Group>
        </Stack>

        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <div className={`${classes.box} ${classes.boxSource}`}>
            <Text size="sm" fw={600} mb={4}>{t("Source")}</Text>
            {!title ? (
              <Text size="sm" c="dimmed">
                {onSave ? t("Mark the source's title to change its source; otherwise it keeps its source.") : t("Mark the source's title to continue.")}
              </Text>
            ) : matches === null ? (
              <Text size="sm" c="dimmed">{t("Looking for it in your tree…")}</Text>
            ) : matches.length > 0 ? (
              <Stack gap={4}>
                {matches.map((m) => (
                  <Text key={m.handle} size="sm">
                    {useExisting === m.handle ? (
                      m.handle === initial?.sourceHandle ? (
                        <>
                          {t("Its source:")} <b>{m.title}</b> ({m.grampsId}).{" "}
                          <Text span c="dimmed">{t("Nothing on it changes.")}</Text>
                        </>
                      ) : (
                        <>
                          {t("Already in your tree:")} <b>{m.title}</b> ({m.grampsId}).{" "}
                          <Text span c="dimmed">
                            {onSave ? t("The citation moves to it; nothing on it changes.") : t("The new citation is added to it; nothing on it changes.")}
                          </Text>
                        </>
                      )
                    ) : (
                      <Anchor component="button" type="button" size="sm" onClick={() => setUseExisting(m.handle)}>
                        {t("Use {title} ({id})").replace("{title}", m.title).replace("{id}", m.grampsId)}
                      </Anchor>
                    )}
                  </Text>
                ))}
                {useExisting ? (
                  <Anchor component="button" type="button" size="sm" onClick={() => setUseExisting(null)}>
                    {t("Make a new source instead")}
                  </Anchor>
                ) : (
                  <>
                    <Text size="sm">{t("A new source:")}</Text>
                    {partList("source")}
                  </>
                )}
              </Stack>
            ) : (
              <Stack gap={4}>
                <Text size="sm">{t("A new source:")}</Text>
                {partList("source")}
              </Stack>
            )}
          </div>
          <div className={`${classes.box} ${classes.boxCitation}`}>
            <Text size="sm" fw={600} mb={4}>{t("Citation")}</Text>
            <Stack gap={4}>
              <Text size="sm">{onSave ? t("This citation:") : t("A new citation:")}</Text>
              {partList("citation")}
              <Text size="xs" c="dimmed">{t("The pasted text is kept on the citation.")}</Text>
            </Stack>
          </div>
        </SimpleGrid>

        {error && <Alert color="red">{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" onClick={dismiss}>{t("Cancel")}</Button>
          {onSave ? (
            <Button
              loading={saving}
              disabled={(!!title && matches === null) || repository === undefined}
              onClick={async () => {
                setSaving(true);
                setError(null);
                try {
                  await onSave(text, parts, title ? existing : null, repository ?? null);
                  onClose();
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                } finally {
                  setSaving(false);
                }
              }}
            >
              {t("Save")}
            </Button>
          ) : (
            <Button onClick={continueToEditor} disabled={!title || matches === null || repository === undefined || (!draftStack && !onFill)}>
              {t("Continue")}
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}

