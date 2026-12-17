import { useState } from "react";
import { Button } from "@mantine/core";
import { getToken, hasPermissions } from "../../auth/auth";
import { fetchPlainObject } from "../../store/objectsApi";
import type { DraftType, UseDraftStack } from "../../store/draftStack";
import type { ObjectDetail } from "../../store/objectDetail";
import type { ViewConfig } from "../../store/views";
import { formatHash } from "../../hash";
import { notifications } from "@mantine/notifications";
import { t } from "../../i18n/i18n";
import { thisOne } from "../../i18n/typePhrases";

/** Types "Duplicate" is offered for. Records that are mostly their own
 * fields plus links *out* to shared records copy cleanly; Person/Family
 * aren't here because their links are two-sided (a copied family_list or
 * child_ref_list would claim membership the other record doesn't share). */
const DUPLICABLE: DraftType[] = ["source", "citation"];

/** What makes a record *this* record rather than its content: a copy gets
 * a fresh handle and Gramps ID (assigned on save) and no change time. */
const IDENTITY_FIELDS = ["handle", "gramps_id", "change"];

/** Links that belong to the one record rather than to what it shares with
 * its copy, so the copy starts with them empty. A citation's notes and
 * media are typically the transcription and image of *that* page; carried
 * over, they'd quietly attach the wrong page's evidence to the new
 * citation (issue #195). A source's notes and media describe the whole
 * source, so they're kept. */
const RECORD_SPECIFIC_LINKS: Partial<Record<DraftType, string[]>> = {
  citation: ["note_list", "media_list"],
};

/** The record's plain dict minus its identity, ready to be the starting
 * data of a new draft. Other links to records (repository references with
 * their call numbers, tags, a citation's source, a source's notes and
 * media) are kept as links: the copy points at the same note rather than
 * a copy of it. */
export function duplicateData(type: DraftType, plain: Record<string, unknown>): Record<string, unknown> {
  const data = structuredClone(plain);
  for (const field of IDENTITY_FIELDS) delete data[field];
  for (const field of RECORD_SPECIFIC_LINKS[type] ?? []) {
    if (field in data) data[field] = [];
  }
  return data;
}

/** "Duplicate" beside Edit: opens the New Source/New Citation editor
 * already filled in from this record (issue #188 -- e.g. the next register
 * book from the same archive, where only the title's dates and the call
 * number differ). Nothing is written until Save, and Save is one ordinary
 * create, so Cancel leaves no trace and the new record can be undone from
 * History like any other. After saving, goes to the new record. */
export function DuplicateButton({
  view, detail, draftStack,
}: {
  view: ViewConfig;
  detail: ObjectDetail;
  draftStack: UseDraftStack;
}) {
  const [loading, setLoading] = useState(false);
  const type = view.key as DraftType;
  if (!DUPLICABLE.includes(type) || !hasPermissions("AddObject")) return null;

  async function duplicate() {
    setLoading(true);
    try {
      // The plain record, not `detail`: the panel's copy may carry the
      // server's extended/profile additions, which a create would reject.
      const plain = await fetchPlainObject(await getToken(), view, detail.handle);
      draftStack.openDraft(type, undefined, {
        data: duplicateData(type, plain),
        afterSave: {
          run: async (handle) => { window.location.hash = formatHash({ viewKey: type, handle }); },
          failureTitle: t("Saved the copy, but couldn't open it."),
        },
      });
    } catch (e) {
      notifications.show({ color: "red", title: t("Couldn't duplicate it"), message: e instanceof Error ? e.message : String(e) });
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button
      variant="default"
      size="xs"
      loading={loading}
      onClick={() => void duplicate()}
      aria-label={t("Duplicate {record}").replace("{record}", thisOne(view.key))}
    >
      {t("Duplicate")}
    </Button>
  );
}
