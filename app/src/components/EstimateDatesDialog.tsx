// Tools > Estimate Birth and Death Dates...: works out when everyone was
// probably born and died, shows what storing that would change, and saves
// it (store/lifeEstimate/tree.ts). Undo is offered here until it's closed;
// after that each batch is in History.
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Group, Loader, Modal, Progress, Stack, Text } from "@mantine/core";
import { ESTIMATE_MESSAGE, REMOVE_ESTIMATES_MESSAGE } from "../store/lifeEstimate/messages";
import { estimatesStored, MAX_PEOPLE_ON_SAVE } from "../store/lifeEstimate/onSave";
import { fetchLivingSettings } from "../store/displaySettings";
import { BATCH, loadFacts, planEstimates, storeEstimates, type EstimatePlan, type Targets, type TreeFacts } from "../store/lifeEstimate/tree";
import { t } from "../i18n/i18n";

type Stage =
  | { at: "reading" }
  | { at: "ready"; plan: EstimatePlan }
  | { at: "saving"; done: number; total: number; undoing?: boolean }
  | { at: "saved"; saved: number; total: number; undone?: boolean }
  | { at: "error"; message: string };

const count = (text: string, n: number) => text.replace("{count}", n.toLocaleString());

export function EstimateDatesDialog({ onClose }: { onClose: () => void }) {
  const [stage, setStage] = useState<Stage>({ at: "reading" });
  /** What the people changed so far had before: Undo. */
  const [before, setBefore] = useState<Targets>(new Map());
  const [error, setError] = useState("");
  const facts = useRef<TreeFacts | null>(null);
  const stop = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([loadFacts({ signal: controller.signal }), fetchLivingSettings()]).then(
      ([read, limits]) => {
        if (controller.signal.aborted) return;
        facts.current = read;
        setStage({ at: "ready", plan: planEstimates(read, limits) });
      },
      (err) => !controller.signal.aborted && setStage({ at: "error", message: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      controller.abort();
      stop.current?.abort();
    };
  }, []);

  const save = async (targets: Targets, had: Targets, message: string, undoing = false) => {
    const controller = new AbortController();
    stop.current = controller;
    setError("");
    setStage({ at: "saving", done: 0, total: targets.size, undoing });
    const left: Targets = new Map(undoing ? had : []);
    let saved = 0;
    let failed = false;
    try {
      await storeEstimates(targets, message, {
        signal: controller.signal,
        onBatch: (handles, done) => {
          saved += handles.length;
          // Undone people need no more undoing; saved ones now do.
          for (const h of handles) if (undoing) left.delete(h); else left.set(h, had.get(h) ?? []);
          setStage({ at: "saving", done, total: targets.size, undoing });
        },
      });
    } catch (err) {
      failed = true;
      setError(err instanceof Error ? err.message : String(err));
    }
    if (saved && facts.current) estimatesStored(facts.current);
    // Anyone skipped (deleted since) can't be undone either.
    setBefore(undoing && !failed && !controller.signal.aborted ? new Map() : left);
    setStage({ at: "saved", saved, total: targets.size, undone: undoing });
  };

  const busy = stage.at === "saving";
  return (
    <Modal opened onClose={onClose} title={t("Estimate birth and death dates")} size="lg" closeOnClickOutside={!busy} closeOnEscape={!busy} withCloseButton={!busy}>
      <Stack gap="md">
        <Text size="sm">
          {t("Works out when each person was probably born and died, from their own dates and their family's. Where a date is recorded, that's used as it is. The results are stored with each person, so they can be searched, and nobody's recorded dates change.")}
        </Text>
        {stage.at === "reading" && (
          <Group gap="xs"><Loader size="sm" /><Text size="sm">{t("Reading the tree…")}</Text></Group>
        )}
        {stage.at === "error" && <Alert color="red">{stage.message}</Alert>}
        {stage.at === "ready" && <Ready plan={stage.plan} onClose={onClose} onSave={save} />}
        {stage.at === "saving" && (
          <>
            <Progress value={(100 * stage.done) / Math.max(1, stage.total)} aria-label={t("Saving")} />
            <Group justify="space-between">
              <Text size="sm">
                {(stage.undoing ? t("Undoing: {done} of {total} people") : t("Saving: {done} of {total} people"))
                  .replace("{done}", stage.done.toLocaleString())
                  .replace("{total}", stage.total.toLocaleString())}
              </Text>
              <Button size="xs" variant="default" onClick={() => stop.current?.abort()}>{t("Stop")}</Button>
            </Group>
            {stage.total > BATCH && (
              <Text size="sm" c="dimmed">{count(t("This is done {count} people at a time. Each group can take half a minute or more."), BATCH)}</Text>
            )}
          </>
        )}
        {stage.at === "saved" && (
          <>
            {error && <Alert color="red" title={t("Not everything was saved")}>{error}</Alert>}
            <Text size="sm">{stage.undone ? count(t("Undone for {count} people."), stage.saved) : count(t("Saved for {count} people."), stage.saved)}</Text>
            {stage.saved < stage.total && !stage.undone && <Text size="sm">{t("It's safe to stop here. Run this again to do the rest.")}</Text>}
            <Group justify="flex-end">
              {before.size > 0 && (
                <Button variant="default" onClick={() => void save(before, before, `Undo: ${ESTIMATE_MESSAGE}`, true)}>{t("Undo")}</Button>
              )}
              <Button onClick={onClose}>{t("Close")}</Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}

function Ready({ plan, onClose, onSave }: {
  plan: EstimatePlan;
  onClose: () => void;
  onSave: (targets: Targets, before: Targets, message: string) => Promise<void>;
}) {
  const lines = [
    plan.added && count(t("{count} people get an estimate"), plan.added),
    plan.updated && count(t("{count} people's estimates change"), plan.updated),
    plan.removed && count(t("{count} people's estimates are removed"), plan.removed),
  ].filter(Boolean);
  const removeAll = () => void onSave(new Map([...plan.stored.keys()].map((h) => [h, []])), plan.stored, REMOVE_ESTIMATES_MESSAGE);
  return (
    <>
      {lines.length ? (
        <Stack gap={2}>{lines.map((l) => <Text key={String(l)} size="sm" fw={600}>{l}</Text>)}</Stack>
      ) : (
        <Text size="sm" fw={600}>{t("Everyone's estimates are up to date.")}</Text>
      )}
      <Text size="sm" c="dimmed">
        {t("An estimate that relies on something private is private too.")}{" "}
        {plan.people > MAX_PEOPLE_ON_SAVE
          ? t("In a tree this large, estimates aren't updated as people make changes. Run this again now and then.")
          : t("After this, saving a person, family or event updates the estimates of the people around them.")}
      </Text>
      <Group justify="space-between">
        <div>
          {plan.stored.size > 0 && <Button variant="subtle" color="red" onClick={removeAll}>{t("Remove all estimates")}</Button>}
        </div>
        <Group>
          <Button variant="default" onClick={onClose}>{t("Cancel")}</Button>
          <Button disabled={!plan.changes.size} onClick={() => void onSave(plan.changes, plan.before, ESTIMATE_MESSAGE)}>{t("Save")}</Button>
        </Group>
      </Group>
    </>
  );
}
