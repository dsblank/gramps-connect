import { Group } from "@mantine/core";
import { formatHash, isSubjectKey, VISUAL_KEYS, type VisualKey } from "../../hash";
import type { ObjectDetail } from "../../store/objectDetail";
import type { ViewConfig } from "../../store/views";
import { ViewButton } from "./ViewButton";
import { ExternalSearchButton } from "./ExternalSearchButton";

import { N_, t } from "../../i18n/i18n";
/** What each button promises for the type it's shown on. The wording is
 * deliberately different per type: for a person or a family the visual
 * narrows to their records, for an event or a place it puts that record in
 * context -- which is what the visuals themselves do by default (see each
 * view's mode seeding). Saying "Show on map" everywhere would promise a
 * filter that two of the four types don't get.
 *
 * A type's entry may omit a key (event/place omit `tree` below) -- Tree has
 * no "put this record in context" meaning for a single event or place, only
 * for a person/family it can root a chart on, so it's the presence of a
 * hint, not a separate applicability list, that decides whether a visual's
 * button shows on a given type (see the render loop's `hints[visual]`
 * filter). */
const HINTS: Record<string, Partial<Record<VisualKey, string>>> = {
  person: {
    map: N_("Map the places this person's events happened"),
    timeline: N_("Put this person's events on the timeline"),
    tree: N_("See this person's ancestors and descendants as a tree"),
  },
  family: {
    map: N_("Map the places this couple's events happened"),
    timeline: N_("Put this couple's events on the timeline"),
    tree: N_("See both parents with their children, brothers and sisters"),
  },
  event: {
    map: N_("Find where this event happened on the map"),
    timeline: N_("Find this event on the timeline"),
  },
  place: {
    map: N_("Find this place on the map"),
    timeline: N_("Put everything that happened here on the timeline"),
    tree: N_("See what this place was part of, and what it contained, over time"),
  },
};

// `search` has no HINTS entry on any type (see above) so its button never
// actually renders -- this is only here to keep the Record exhaustive.
const LABELS: Record<VisualKey, string> = { map: N_("Map"), timeline: N_("Timeline"), tree: N_("Graphs"), search: N_("Search all"), changed: N_("Change Log"), visited: N_("Visited"), bookmarks: N_("Bookmarks"), trash: N_("Trash"), unconnected: N_("Needs connecting") };

/** Map/Timeline/Tree buttons on their own row directly beneath a
 * RelatedPanel's title, for the four types a visual can be scoped to
 * (hash.ts's SUBJECT_KEYS) -- Graphs on person, family and place, via
 * its HINTS entry (event has no hint for it, so the render loop skips it);
 * a place's Graphs is the Places in time chart.
 *
 * Below the title rather than in the header's action slot because these
 * aren't actions on the record -- they don't change it, they're more ways
 * of looking at it, and they're the only ones this panel offers. The header
 * slot is for Edit/Delete/Message, which do act on it.
 *
 * Each is a plain link to the visual's own route carrying this record as
 * its subject -- there's no state to hand over, because the scope lives in
 * the URL: Map/Timeline re-derive their handles from the local caches when
 * they get there (store/visualScope.ts), Tree re-derives a root person the
 * same local way (store/treeData.ts's resolveTreeRoot) and then fetches the
 * tree itself over the network. Anchors rather than buttons so middle-click,
 * copy-link and Back all behave the way the rest of this app's navigation
 * does.
 *
 * Shown unconditionally on the types they apply to, including where the
 * record turns out to have nothing to plot (Map/Timeline) or no resolvable
 * root (Tree, on a parentless family). Predicting that would mean resolving
 * the scope here, in every panel, for a button most users won't press --
 * and the visual already says so clearly when it happens ("nothing to plot
 * for this record"), which is a better place to learn it than a button that
 * silently isn't there. */
export function VisualButtons({ view, detail }: { view: ViewConfig; detail: ObjectDetail }) {
  if (!isSubjectKey(view.key)) return null;
  const hints = HINTS[view.key];
  return (
    <Group gap="xs" wrap="wrap">
      {VISUAL_KEYS.filter((visual) => hints[visual]).map((visual) => (
        <ViewButton
          key={visual}
          label={t(LABELS[visual])}
          hint={t(hints[visual]!)}
          href={formatHash({ viewKey: visual, subject: { type: view.key, handle: detail.handle } })}
        />
      ))}
      {/* Not a visual (it opens a dialog of links to other websites, not a
          route in this app), but the same "look this person up" kind of
          offer, so it shares the row -- see ExternalSearchButton.tsx. */}
      {view.key === "person" && <ExternalSearchButton detail={detail} />}
    </Group>
  );
}
