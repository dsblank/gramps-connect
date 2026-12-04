// "Paste a citation" (CITATION_PASTE_PLAN.md): the pasted text is marked
// up into its parts (step 1), then the parts open the New Citation editor
// filled in (step 2), where they are reviewed and saved as one change.
// How the saved citation is shown is the format choice, separate from this.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Anchor, Button, Group, Modal, SimpleGrid, Stack, Text, Textarea } from "@mantine/core";
import {
  addMark,
  CITATION_PARTS,
  guessMarks,
  partSide,
  partsOfMarks,
  relabelMark,
  SOURCE_PARTS,
  type Guess,
  type Mark,
} from "../../store/citationMarks";
import { SITE_TEMPLATES, type NamedTemplate, type PartKey } from "../../store/citationPaste";
import { findSourcesByTitle, pasteDrafts, type ExistingSource, type PasteDrafts } from "../../store/citationPasteSave";
import { STARTER_TEMPLATES } from "../../store/citationTemplateSyntax";
import { useDisplaySettings } from "../../store/displaySettings";
import type { AfterSave } from "../../store/draftStack";
import { useDraftStackContext } from "../../store/draftStackContext";
import { t } from "../../i18n/i18n";
import classes from "./CitationPasteDialog.module.css";

/** Plain names for the parts, for people who don't know Gramps' fields. */
const PART_NAMES: Record<string, string> = {
  "source:title": "Title",
  "source:author": "Author",
  "source:pubinfo": "Publisher, year",
  "source:abbrev": "Short title",
  "source:attr:Medium": "Kind of record",
  "source:attr:Original": "Where the original is",
  "repo:name": "Website or archive",
  "repo:call": "Call number",
  "citation:attr:Item": "What the record is",
  "citation:page": "Page or number",
  "citation:attr:URL": "Web address",
  "citation:attr:Accessed": "Date looked at",
  "citation:date": "Date of the record",
  "citation:attr:Original": "Where the original is",
  "citation:attr:Contributor": "Contributor",
};
export const partName = (part: PartKey): string => t(PART_NAMES[part] ?? part.split(":").pop() ?? part);

/** Where a point in the marked text is, as an offset into the text: every
 * piece of it is an element carrying its own start offset. */
function textOffset(container: HTMLElement, node: Node, offset: number): number | null {
  if (!container.contains(node)) return null;
  const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  const piece = element?.closest<HTMLElement>("[data-start]");
  if (!piece || !container.contains(piece)) return null;
  const start = Number(piece.dataset.start);
  return node.nodeType === Node.TEXT_NODE ? start + offset : start + (offset > 0 ? (piece.textContent ?? "").length : 0);
}

function MarkedText({
  text, marks, selected, onSelectRange, onSelectMark,
}: {
  text: string;
  marks: Mark[];
  selected: number | null;
  onSelectRange: (range: [number, number] | null) => void;
  onSelectMark: (index: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pieces: ReactNode[] = [];
  let pos = 0;
  marks.forEach((m, i) => {
    if (m.start > pos) pieces.push(<span key={`t${pos}`} data-start={pos}>{text.slice(pos, m.start)}</span>);
    const side = partSide(m.part);
    pieces.push(
      <mark
        key={`m${m.start}`}
        data-start={m.start}
        data-tag={partName(m.part)}
        className={`${classes.mark} ${side === "source" ? classes.source : classes.citation} ${selected === i ? classes.selected : ""}`}
        onClick={(e) => {
          if (window.getSelection()?.isCollapsed) {
            e.stopPropagation();
            onSelectMark(i);
          }
        }}
      >
        {text.slice(m.start, m.end)}
      </mark>,
    );
    pos = m.end;
  });
  if (pos < text.length) pieces.push(<span key={`t${pos}`} data-start={pos}>{text.slice(pos)}</span>);

  function readSelection() {
    const container = ref.current;
    const sel = window.getSelection();
    if (!container || !sel || sel.rangeCount === 0 || sel.isCollapsed) return onSelectRange(null);
    const range = sel.getRangeAt(0);
    const a = textOffset(container, range.startContainer, range.startOffset);
    const b = textOffset(container, range.endContainer, range.endOffset);
    onSelectRange(a === null || b === null || a === b ? null : [Math.min(a, b), Math.max(a, b)]);
  }

  return (
    <div
      ref={ref}
      className={classes.text}
      onMouseUp={readSelection}
      onKeyUp={readSelection}
      aria-label={t("Pasted citation, marked up")}
    >
      {pieces}
    </div>
  );
}

function guessLine(guess: Guess | null, reopened: boolean): { text: ReactNode; warn: boolean } {
  if (reopened) return { text: t("Each saved part was found in the original text and marked again."), warn: false };
  if (!guess) {
    return {
      text: t("Not recognised, so nothing was marked automatically. Select pieces of the text and choose what they are."),
      warn: true,
    };
  }
  const how =
    guess.confidence === "high"
      ? t("high confidence")
      : guess.confidence === "low"
        ? t("low confidence, so check the marks")
        : t("unsure: it can be split several ways, so check the marks");
  const [before, after] = t("Marked automatically: it looks like a {name} citation ({how}).").split("{name}");
  return {
    text: (
      <>
        {before}
        <b>{guess.name}</b>
        {after.replace("{how}", how)}
      </>
    ),
    warn: guess.confidence !== "high",
  };
}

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
}

/** Paste a citation copied from a website, mark its parts, and continue to
 * the New Citation editor with them filled in. */
export function CitationPasteDialog({ opened, onClose, afterSave, onFill, stackId }: CitationPasteDialogProps) {
  const draftStack = useDraftStackContext();
  const settings = useDisplaySettings();
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(true);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [guess, setGuess] = useState<Guess | null>(null);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [matches, setMatches] = useState<ExistingSource[] | null>(null);
  const [useExisting, setUseExisting] = useState<string | null>(null);

  // The tree's own templates first, then the built-in ones not shadowed by name.
  const templates = useMemo<NamedTemplate[]>(() => {
    const all: NamedTemplate[] = [...settings.citation.templates, ...SITE_TEMPLATES, ...STARTER_TEMPLATES];
    return all.filter((tpl, i) => all.findIndex((o) => o.name === tpl.name) === i);
  }, [settings.citation.templates]);

  useEffect(() => {
    if (!opened) return;
    setText("");
    setEditing(true);
    setMarks([]);
    setGuess(null);
    setRange(null);
    setSelected(null);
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
          setUseExisting(found[0]?.handle ?? null);
        })
        .catch(() => !controller.signal.aborted && setMatches([]));
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [title]);

  function markAutomatically(value: string) {
    const g = guessMarks(value, templates);
    setGuess(g);
    setMarks(g?.marks ?? []);
    setRange(null);
    setSelected(null);
  }

  function finishEditing() {
    if (!text.trim()) return;
    setEditing(false);
    markAutomatically(text);
  }

  function choosePart(part: PartKey) {
    if (selected !== null) {
      setMarks(relabelMark(marks, selected, part));
      setSelected(null);
    } else if (range) {
      setMarks(addMark(text, marks, range[0], range[1], part));
      window.getSelection()?.removeAllRanges();
      setRange(null);
    }
  }

  const existing = matches?.find((m) => m.handle === useExisting) ?? null;

  function continueToEditor() {
    const drafts = pasteDrafts(text, parts, existing);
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
  const line = guessLine(guess, false);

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
          </Text>
        ))}
      </Stack>
    );
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t("Paste a citation")} size="xl" stackId={stackId}>
      <Stack gap="sm" className={classes.root}>
        {editing ? (
          <>
            <Textarea
              autosize
              minRows={4}
              autoFocus
              value={text}
              onChange={(e) => setText(e.currentTarget.value)}
              placeholder={t("Paste a citation copied from a website")}
              aria-label={t("Pasted citation")}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData("text/plain");
                if (pasted && !text.trim()) {
                  e.preventDefault();
                  setText(pasted);
                  setEditing(false);
                  markAutomatically(pasted);
                }
              }}
            />
            <Group justify="flex-end">
              <Button onClick={finishEditing} disabled={!text.trim()}>{t("Mark up")}</Button>
            </Group>
          </>
        ) : (
          <>
            <Text size="sm" c={line.warn ? "orange.8" : undefined}>{line.text}</Text>
            <MarkedText
              text={text}
              marks={marks}
              selected={selected}
              onSelectRange={(r) => {
                setRange(r);
                if (r) setSelected(null);
              }}
              onSelectMark={(i) => {
                setSelected(i === selected ? null : i);
                setRange(null);
              }}
            />
            <Stack gap={6} role="toolbar" aria-label={t("Mark the selected text as")}>
              {partButtons(SOURCE_PARTS, "source")}
              {partButtons(CITATION_PARTS, "citation")}
              <Group justify="space-between" gap="xs">
                <Text size="xs" c="dimmed">
                  {selected !== null
                    ? t("Choose a new part for this mark, or remove it.")
                    : range
                      ? t("Choose what the selected text is.")
                      : t("Select some text, then choose what it is. Click a mark to change it.")}
                </Text>
                <Group gap={6}>
                  <Button size="compact-xs" variant="default" disabled={selected === null}
                    onClick={() => { setMarks(relabelMark(marks, selected!, null)); setSelected(null); }}>
                    {t("Remove mark")}
                  </Button>
                  <Button size="compact-xs" variant="default" onClick={() => markAutomatically(text)}>{t("Mark automatically")}</Button>
                  <Button size="compact-xs" variant="default" onClick={() => { setMarks([]); setSelected(null); }}>{t("Clear marks")}</Button>
                  <Button size="compact-xs" variant="subtle" onClick={() => setEditing(true)}>{t("Edit text")}</Button>
                </Group>
              </Group>
            </Stack>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <div className={`${classes.box} ${classes.boxSource}`}>
                <Text size="sm" fw={600} mb={4}>{t("Source")}</Text>
                {!title ? (
                  <Text size="sm" c="dimmed">{t("Mark the source's title to continue.")}</Text>
                ) : matches === null ? (
                  <Text size="sm" c="dimmed">{t("Looking for it in your tree…")}</Text>
                ) : matches.length > 0 ? (
                  <Stack gap={4}>
                    {matches.map((m) => (
                      <Text key={m.handle} size="sm">
                        {useExisting === m.handle ? (
                          <>
                            {t("Already in your tree:")} <b>{m.title}</b> ({m.grampsId}).{" "}
                            <Text span c="dimmed">{t("The new citation is added to it; nothing on it changes.")}</Text>
                          </>
                        ) : (
                          <Anchor component="button" type="button" size="sm" onClick={() => setUseExisting(m.handle)}>
                            {t("Use")} {m.title} ({m.grampsId})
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
                  <Text size="sm">{t("A new citation:")}</Text>
                  {partList("citation")}
                  <Text size="xs" c="dimmed">{t("The pasted text is kept on the citation.")}</Text>
                </Stack>
              </div>
            </SimpleGrid>

            <Group justify="flex-end">
              <Button variant="default" onClick={onClose}>{t("Cancel")}</Button>
              <Button onClick={continueToEditor} disabled={!title || matches === null || (!draftStack && !onFill)}>
                {t("Continue")}
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}

