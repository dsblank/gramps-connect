import { useEffect, useState } from "react";
import { Button, Group, Text } from "@mantine/core";
import { t } from "../../../i18n/i18n";
import { canChangeData } from "../../../pyodidePoc/grampletCommit";
import { citingOf, livingOn, peopleById, type LivingState } from "../../../store/livingPeople";
import { zipRefs } from "../../../store/objectDetail";
import classes from "../LifeInBrief.module.css";
import { lightboxHandles } from "../mediaPreviewKind";
import type { SectionProps } from "../types";
import { useSection } from "../useSection";
import { WhoWasLivingDialog } from "../WhoWasLivingDialog";
import { SectionShell } from "./shared";

/** On a citation: who it shows was living and who had died, and a way to
 * say so for everyone tied to it at once. Only where there's someone. */
export function LivingSection({ view, detail, onNavigate, onRefetch }: SectionProps) {
  const section = useSection(view.key, "living");
  const [open, setOpen] = useState(false);
  const [names, setNames] = useState<Map<string, { handle: string; name: string }>>(new Map());
  const said = livingOn(detail.attribute_list);
  const ids = [...said.keys()].join(",");
  useEffect(() => {
    let gone = false;
    // Without it they're shown by ID.
    peopleById(ids ? ids.split(",") : []).then((found) => !gone && setNames(found), () => {});
    return () => { gone = true; };
  }, [ids]);
  const citing = citingOf(detail);
  const images = lightboxHandles(zipRefs<{ mime?: string }>(detail.media_list, detail.extended?.media).map(({ ref, target }) => ({ handle: ref.ref, mime: target?.mime })));
  const canEdit = canChangeData();
  if (!said.size && !(canEdit && citing.person.length + citing.family.length + citing.event.length)) return null;

  const line = (state: LivingState, label: string) => {
    const people = [...said].filter(([, s]) => s.state === state);
    if (!people.length) return null;
    return (
      <Text size="md" component="div">
        <Text span fw={500}>{label}: </Text>
        {people.map(([id, { doubtful }], i) => {
          const person = names.get(id);
          return (
            <span key={id}>
              {i > 0 && "; "}
              {person ? <button type="button" className={classes.link} onClick={() => onNavigate("person", person.handle)}>{person.name}</button> : id}
              {doubtful && <Text span size="sm" c="dimmed"> ({t("low confidence")})</Text>}
            </span>
          );
        })}
      </Text>
    );
  };
  return (
    <SectionShell
      {...section.shell(said.size)}
      label={t("Who was living")}
      action={canEdit && <Group gap="xs"><Button size="compact-xs" variant="default" onClick={() => setOpen(true)}>{said.size ? t("Change…") : t("Fill in…")}</Button></Group>}
      dialogs={open && <WhoWasLivingDialog handle={detail.handle} citing={citing} images={images} onClose={() => setOpen(false)} onSaved={() => { section.show(); onRefetch?.(); }} />}
    >
      {said.size > 0 && <>{line("living", t("Living"))}{line("deceased", t("Deceased"))}</>}
    </SectionShell>
  );
}
