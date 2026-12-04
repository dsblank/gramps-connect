// In the citation template editor: "Try it on a pasted citation". A
// template both writes citations and reads pasted ones (citationPaste.ts
// runs it backwards), so whoever writes one can see the reading side
// too: how it splits a website's citation, and whether it writes it back
// exactly.
import { useEffect, useState } from "react";
import { Stack, Text, Textarea } from "@mantine/core";
import { MIN_COVERAGE, guessAll, type Guess } from "../store/citationMarks";
import { unreadableSlot } from "../store/citationPaste";
import type { CitationTemplate } from "../store/citationTemplateSyntax";
import { MarkedTextView, partName } from "./related/CitationPasteDialog";
import { t } from "../i18n/i18n";

type Result =
  | { kind: "unreadable"; expr: string }
  | { kind: "no-fit" }
  | { kind: "too-little"; percent: number }
  | { kind: "read"; guess: Guess };

/** How `template` reads `sample`. */
export function trySample(template: CitationTemplate, sample: string): Result {
  const slot = unreadableSlot(template);
  if (slot) return { kind: "unreadable", expr: slot.expr };
  // guessAll leaves out readings below MIN_COVERAGE; ask for every one.
  const named = { ...template, name: "" };
  const all = guessAll(sample, [named], 0);
  if (!all.length) return { kind: "no-fit" };
  const best = all[0];
  if (best.reading.coverage < MIN_COVERAGE) return { kind: "too-little", percent: Math.round(best.reading.coverage * 100) };
  return { kind: "read", guess: best };
}

export function TemplateSampleTest({ template }: { template: CitationTemplate }) {
  const [sample, setSample] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  // Reading takes a moment: a little after typing stops.
  useEffect(() => {
    if (!sample.trim()) {
      setResult(null);
      return;
    }
    const timer = setTimeout(() => setResult(trySample(template, sample)), 300);
    return () => clearTimeout(timer);
  }, [sample, template.source, template.citation]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Stack gap={6}>
      <Textarea
        label={t("Try it on a pasted citation")}
        description={t("A template also reads citations pasted from a website. Paste one here to see how this one splits it.")}
        autosize
        minRows={2}
        maxRows={6}
        value={sample}
        onChange={(e) => setSample(e.currentTarget.value)}
      />
      {result?.kind === "unreadable" && (
        <Text size="sm" c="orange.8">
          {t("It can't read pasted citations: `{expr}` isn't a plain field, so it can only be written, not read back. It still formats citations.").replace("{expr}", result.expr)}
        </Text>
      )}
      {result?.kind === "no-fit" && (
        <Text size="sm" c="orange.8">
          {t("It doesn't match this text: its own words (outside the backticks) must appear in the text, in order.")}
        </Text>
      )}
      {result?.kind === "too-little" && (
        <Text size="sm" c="orange.8">
          {t("It matches only by putting nearly all of the text in one part: its own words cover {percent}% of it. Pasted citations need more of its words to be recognised.").replace("{percent}", String(result.percent))}
        </Text>
      )}
      {result?.kind === "read" && (
        <>
          <MarkedTextView text={sample} marks={result.guess.marks} />
          <Stack gap={0}>
            {result.guess.marks.map((m) => (
              <Text key={m.part} size="xs">
                <Text span c="dimmed">{partName(m.part)}:</Text> {sample.slice(m.start, m.end)}
              </Text>
            ))}
          </Stack>
          <Text size="sm" c={result.guess.reading.ties > 1 ? "orange.8" : "dimmed"}>
            {result.guess.reading.ties > 1
              ? t("It writes this text back exactly, but it can be split {n} ways; the first is shown.").replace("{n}", String(result.guess.reading.ties))
              : t("It writes this text back exactly.")}
          </Text>
        </>
      )}
    </Stack>
  );
}
