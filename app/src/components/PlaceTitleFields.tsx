// A place's Name and Title fields, shared by ObjectEditDialog.tsx (the
// top-level Place editor) and PlaceEditDialog.tsx (the nested one).
//
// The stored title is what the Places list shows and what its search
// matches, so it's an editable field of its own. When the title the user
// has (typed, or the one the place came with) differs from what the active
// place format builds from the name plus the enclosing places
// (draftPlaceTitle), a two-option choice under the field shows both texts
// and picks between them. Picking is reversible -- the user's own title is
// remembered in `ownTitle`, so choosing the built one can be switched back.
// Typing a name rebuilds the title too, but only while the title is still
// "following" the name (placeTitleFollowsName) -- a hand-edited title is
// left alone. Changing the enclosing places in the editor does the same.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Radio, Stack, Text, TextInput } from "@mantine/core";
import {
  addFetchedPlace, clearFetchedPlaces, draftPlaceTitle, missingEnclosingPlaces, placeTitleFollowsName, useDisplayFormatVersion,
} from "../store/placeIndex";
import { getViewStore } from "../store/registry";
import { fetchPlainObject } from "../store/objectsApi";
import { PLACE_VIEW } from "../store/views";
import { getToken } from "../auth/auth";
import { t } from "../i18n/i18n";

interface PlaceTitleFieldsProps {
  data: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
  autoFocus?: boolean;
  /** Other places open in unsaved editors, by handle: an enclosing place
   * created or renamed from this editor is in the title before it's saved. */
  pending?: Map<string, Record<string, unknown>>;
}

/** `data` without the enclosing places that are new and have no name yet,
 * which a title would show as "?". */
function withoutUnnamed(data: Record<string, unknown>, pending: Map<string, Record<string, unknown>>): Record<string, unknown> {
  const refs = (data.placeref_list as { ref: string }[] | undefined) ?? [];
  const named = refs.filter(({ ref }) => {
    const place = pending.get(ref);
    return !place || Boolean((place.name as { value?: string } | undefined)?.value?.trim());
  });
  return named.length === refs.length ? data : { ...data, placeref_list: named };
}

const NO_PLACES = new Map<string, Record<string, unknown>>();

export function PlaceTitleFields({ data: draftData, onChange, autoFocus, pending: openPlaces = NO_PLACES }: PlaceTitleFieldsProps) {
  const data = withoutUnnamed(draftData, openPlaces);
  const pending = new Map([...openPlaces].map(([handle, place]) => [handle, withoutUnnamed(place, openPlaces)]));
  // Re-render as the Places cache loads, so the choice appears once the
  // enclosing places' names are known.
  // A fresh editor re-fetches any enclosing places it needs (they may have
  // been edited since). Before the first render's lookups, not in an effect.
  useState(clearFetchedPlaces);
  const placeStore = getViewStore("place");
  useSyncExternalStore(placeStore.subscribe, placeStore.getSnapshot);
  // ...and as enclosing places fetched below arrive.
  useDisplayFormatVersion();

  // Without a complete Places cache (a search in the Places table holds
  // just its matches), fetch the enclosing places the built title needs
  // one by one. Each arrival re-renders, and the next level up (if any)
  // shows up as missing in turn.
  const missing = missingEnclosingPlaces(data, pending).join(",");
  // A result that lands after `missing` has moved on is still recorded --
  // it's valid data, and dropping it could restart the chain.
  useEffect(() => {
    if (!missing) return;
    let cancelled = false;
    void (async () => {
      const token = await getToken();
      for (const handle of missing.split(",")) {
        if (cancelled) return;
        let place: Record<string, unknown> | null = null;
        try {
          place = await fetchPlainObject(token, PLACE_VIEW, handle);
        } catch {
          // A deleted or unreadable ancestor: built without it.
        }
        addFetchedPlace(handle, place);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [missing]);

  const name = (data.name ?? {}) as Record<string, unknown>;
  const nameValue = (name.value as string | undefined) ?? "";
  const title = (data.title as string | undefined) ?? "";
  const rebuilt = draftPlaceTitle(data, pending);
  // The user's own title: what the place came with, or what was last typed
  // into the Title field. Kept apart from `title` so picking the built
  // title can be undone by picking this one again.
  const [ownTitle, setOwnTitle] = useState(title);

  // The title as it was when it last matched the built one. While the title
  // is still that, a change to the enclosing places (or to one of them, in
  // its own open editor) rebuilds it once their names are known. Nothing
  // changes just from opening a place, and a name with commas is already a
  // whole title (placeHierarchy.ts's withRefs).
  const followed = useRef<string | null>(null);
  const parents = JSON.stringify(data.placeref_list ?? []);
  const [parentsAtOpen] = useState(parents);
  // Stays set: a new enclosing place cancelled again leaves the list as it
  // was at first, and its name still has to come out of the title.
  const parentsTouched = useRef(false);
  if (parents !== parentsAtOpen || pending.size > 0) parentsTouched.current = true;
  useEffect(() => {
    if (rebuilt === null) return; // enclosing places still loading
    if (title.trim() === rebuilt.trim()) {
      followed.current = title;
      return;
    }
    if (title !== followed.current) {
      followed.current = null;
      return;
    }
    if (!parentsTouched.current || nameValue.includes(",")) return;
    followed.current = rebuilt;
    setOwnTitle((own) => (own === title ? rebuilt : own));
    onChange({ title: rebuilt });
    // onChange is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, rebuilt, parents, nameValue]);

  // Whenever the two differ -- a blank own title included (the Places list
  // then falls back to the bare name), so a place saved without a title is
  // offered the built one too.
  const showChoice = rebuilt !== null && ownTitle.trim() !== rebuilt.trim();
  const choice = title.trim() === (rebuilt ?? "").trim() ? "built" : "own";

  return (
    <>
      <TextInput
        label={t("Name")}
        value={nameValue}
        autoFocus={autoFocus}
        onChange={(e) => {
          const v = e.currentTarget.value;
          const nextName = { _class: "PlaceName", ...name, value: v };
          const patch: Record<string, unknown> = { name: nextName };
          if (placeTitleFollowsName(data, pending)) {
            const nextTitle = draftPlaceTitle({ ...data, name: nextName }, pending);
            // Hierarchy not loaded yet: a title that was just the bare name
            // stays the bare name; a full one is left alone.
            if (nextTitle !== null) patch.title = nextTitle;
            else if (title.trim() === "" || title.trim() === nameValue.trim()) patch.title = v;
            if (typeof patch.title === "string") followed.current = patch.title;
          }
          // An own title that was itself only following the name follows
          // along, so no stale choice is offered; a hand-written one stays.
          if (typeof patch.title === "string" && placeTitleFollowsName({ ...data, title: ownTitle }, pending)) {
            setOwnTitle(patch.title);
          }
          onChange(patch);
        }}
      />
      <Stack gap={6}>
        <TextInput
          label={t("Title")}
          description={t("Shown in the Places list, and matched by its search")}
          value={title}
          onChange={(e) => {
            const v = e.currentTarget.value;
            setOwnTitle(v);
            onChange({ title: v });
          }}
        />
        {showChoice && (
          <Radio.Group
            value={choice}
            onChange={(v) => onChange({ title: v === "built" ? rebuilt : ownTitle })}
          >
            <Stack gap={4}>
              <Radio
                size="xs"
                value="own"
                label={
                  <Text size="xs" span>
                    <Text size="xs" c="dimmed" span>{t("Your title:")}</Text>{" "}
                    {ownTitle.trim() ? ownTitle : <Text size="xs" c="dimmed" fs="italic" span>{t("(none — the list shows the name)")}</Text>}
                  </Text>
                }
              />
              <Radio
                size="xs"
                value="built"
                label={
                  <Text size="xs" span>
                    <Text size="xs" c="dimmed" span>{t("From the name and enclosing places:")}</Text> {rebuilt}
                  </Text>
                }
              />
            </Stack>
          </Radio.Group>
        )}
      </Stack>
    </>
  );
}
