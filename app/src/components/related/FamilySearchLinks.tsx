// Where the External Search window links to the person's own FamilySearch
// profile, when an attribute says which it is (store/familySearch.ts).
import { useEffect, useState } from "react";
import { Anchor, Group, Stack, Text } from "@mantine/core";
import { getToken } from "../../auth/auth";
import { logActivity } from "../../store/activityLog";
import { profileIdOf, profileUrl, type ProfilePage } from "../../store/familySearch";
import type { ObjectDetail } from "../../store/objectDetail";
import { fetchPlainObject } from "../../store/objectsApi";
import { subscribeTreeChange } from "../../store/treeChangeBus";
import { PERSON_VIEW } from "../../store/views";
import { N_, t } from "../../i18n/i18n";

const PAGES: { page: ProfilePage; label: string }[] = [
  { page: "details", label: N_("Profile") },
  { page: "sources", label: N_("Sources") },
  { page: "tree", label: N_("Family Tree") },
];

/** The step in View > Visited's Activity tab, as for the search sites. */
export function logProfileOpened(id: string, url: string): void {
  logActivity({ kind: "external", site: "FamilySearch", terms: id, url });
}

/** The profile of the person in the window. The window keeps the record as
 * it was when it opened, so with `follow` this keeps up with later changes. */
function useProfileId(detail: ObjectDetail, follow: boolean): string | null {
  const [id, setId] = useState(() => profileIdOf(detail.attribute_list));
  const { handle } = detail;
  useEffect(() => {
    if (!follow) return;
    let latest = 0;
    const unsubscribe = subscribeTreeChange((change) => {
      if (change.handle !== handle) return;
      const mine = ++latest;
      void (async () => {
        try {
          const person = await fetchPlainObject(await getToken(), PERSON_VIEW, handle);
          if (mine === latest) setId(profileIdOf(person.attribute_list));
        } catch {
          // Deleted, or offline: keep what's shown.
        }
      })();
    });
    return () => {
      latest = -1;
      unsubscribe();
    };
  }, [handle, follow]);
  return id;
}

/** `follow` is false on the Evidence Board, whose person may have unsaved
 * changes the saved record doesn't show. */
export function FamilySearchLinks({ detail, follow }: { detail: ObjectDetail; follow: boolean }) {
  const id = useProfileId(detail, follow);
  if (!id) return null;
  return (
    <Stack gap={2}>
      <Text size="sm" fw={500}>{t("FamilySearch profile {id}").replace("{id}", id)}</Text>
      <Group gap="sm">
        {PAGES.map(({ page, label }) => {
          const url = profileUrl(id, page);
          return (
            <Anchor
              key={page}
              size="sm"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => logProfileOpened(id, url)}
              onAuxClick={(e) => { if (e.button === 1) logProfileOpened(id, url); }}
            >
              {t(label)} ↗
            </Anchor>
          );
        })}
      </Group>
    </Stack>
  );
}
