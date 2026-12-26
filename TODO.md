# TODO

Open items only. When something here is done, delete it; git history and
the wiki are the record of what shipped.

## CI / build gating

- No ESLint/Prettier config exists anywhere in the repo — either add one
  (and lint in CI) or explicitly decide linting is out of scope; don't
  silently skip it.
- Decide whether `deploy/Dockerfile` should also build in CI (would have
  caught several bugs found the first time `deploy/` was built). The build
  itself is fast (it layers `app/`'s frontend onto the official
  `dmstraub/gramps-webapi` image), but pulling that multi-GB base image on
  every push may be worth scoping to changes under `deploy/` or `app/`.

## Gramplet Store

- **Tests for every Store Gramplet.** Each entry should come with tests the
  Store build (or CI) runs, so a change to the app or to a Gramplet that
  breaks one is caught before it's published. Not designed yet.
- **`network` field.** A Store entry should say which other sites it
  contacts, shown before installing. No entry needs it yet.
- **README translations that have gone stale.** A Gramplet's name and
  description translate through its manifest's `translations`, and its
  README through `README.<lang>.md`, but `sync-wiki-translations.py` can't
  yet report a README translation that's older than its English README.

- **GTK dialogs in desktop Gramplets.** Stand-ins for `Gtk.Popover`,
  `Gtk.Dialog`, `Box`, `Label`, `Button` and `ScrolledWindow` that turn
  what desktop code builds into an `@st.dialog` block, with `clicked`
  callbacks matched across reruns like `st.button`, and `EditPerson`
  opening the app's editor. CFT's own `show_person()` would also need its
  `DrawingArea` mouse events.

## Architecture / product

- **Presence layer** (who's viewing/editing what) — deliberately ephemeral,
  in-memory/Redis, kept separate from the durable transaction-history sync
  path. Today's `activeUsers.ts` only infers who recently *edited* from
  `historyPoll.ts`; it can't see who's only reading, since gramps-web-api
  has no session/heartbeat/presence concept at all.
- **Merge/conflict UX** for genuinely concurrent edits to the same object —
  open design question. A conflicting save is blocked, so nothing is
  overwritten, but the edit has to be redone; there's no side-by-side view
  or merge. Low priority: two people editing the same record at once is
  rare.
- **Generations graph (`FamilyGraphView.tsx`) descendant-subtree placement**:
  `DescendantChildrenBox`'s expanded-children row is centered via plain CSS
  (`Stack align="center"`) relative to the *whole* children box's width, not
  anchored to whichever specific child triggered it. When only one child
  (of several) has been expanded and that child sits off-center in a wide
  row, its subtree renders under the row's overall midpoint instead of
  under that child — the connector line still points correctly, but
  visibly stretches a long diagonal to bridge the gap. Fixing this properly
  means switching that subtree row from CSS flow centering to measured
  absolute positioning (the same `getBoundingClientRect`-based technique
  the connector lines already use, setting each subtree's own `left` from
  its trigger's measured center) — needs a `position: relative` container,
  a measure-then-reposition pass, and explicit height reservation since
  absolutely-positioned children don't contribute to their parent's layout
  height. The ancestor side (`SiblingGroupWithAncestry`) doesn't have this
  bug.

## Performance

- **Use SharedPostgreSQL 0.1.25 or later everywhere** (Docker image,
  droplet, dev fixtures). It reads many objects of a tree in one query
  (`_get_raw_data_many`), which gramps-web-api's `FamilyLinkGraph` and
  batched reads depend on. Older versions read one object per query:
  "related to" over the 100k tree didn't finish in 5 minutes, against
  3.3 s with 0.1.25. The `:5003`/`:5102` dev fixtures still have an older
  copy in their `gramps-home/gramps/gramps60/plugins/`.

- **Notes list is slow on large PostgreSQL trees** (about 2 minutes to load
  305k notes through the API). Notes is the only main list with a
  `baseFilter`: it hides topic, topic-message and story notes by
  `type.string`, which lives only in each note's JSON. A filter has to run
  before a page's `LIMIT`, and the list's order (`gramps_id ASC NULLS
  FIRST, handle`) can't use SharedPostgreSQL's `(treeid, gramps_id)` index,
  whose ascending order puts NULLs last. So every 1,000-row page re-parses
  the JSON of every note ahead of the cursor: about 320 ms per page near
  the start, against 9 ms with the index declared `NULLS FIRST` (measured
  on a PostgreSQL 16 copy of the 100k tree). Fix belongs in the
  SharedPostgreSQL addon (gramps-project/addons-source): declare its text
  indexes `NULLS FIRST` (GOQL always sorts NULLs first, to match SQLite)
  and rebuild them when an existing database is opened. Also helps any
  list while a search or filter is active, and a little for the plain big
  lists (Events first page 70 to 26 ms). Don't filter those notes
  client-side instead: server counts and rank queries would then include
  rows the list doesn't show. The desktop (SQLite) Notes list is also slow
  (about 95 s); probably the same thing, since GOQL sorts text with
  `COLLATE NOCASE` and the plain `gramps_id` index can't serve it, but
  that plan hasn't been checked.

## Editing gaps

- **Person / Family** — LDS ordinances are fully read-only: no edit, add or
  detach.
- **Map overlays and alternate place names** — an image overlay's date
  gating reads only its Place's *primary* name date (`visualData.ts`,
  `storyHydration.ts`), not dated alternate names (`alt_names`).
- **Reorder all tags at once** — a tag's Edit dialog can drag only that
  one tag in the Order priority list (`TagOrderField.tsx`). Putting many
  tags in order means one dialog per tag. A reorder mode on the Tags list
  (drag any row, save once as one "Reorder tags" transaction via
  `store/tagOrder.ts`), like Gramps' Organize Tags, would cover that.
  Wait until someone asks for it.

## gramps-web-api 3.26 follow-ups

What 3.26.0 makes possible that gramps-connect doesn't use yet, roughly
most useful first:

- **Save conflict check via ETag** — a plain `GET /api/{type}/{handle}` now
  returns the same `hash_object` ETag that PUT checks `If-Match` against
  (#1173). `draftStack.ts`'s `saveAll()` instead re-fetches every edited
  record and diffs it before saving (an extra request per record, and a
  window between check and write). Keep the ETag from when the editor
  opened, send `If-Match`, and turn a 412 into the existing "changed
  elsewhere" message.
- **Admin user tools** (`UserManagementPanel.tsx`) — `PUT /users/<name>/`
  now takes `password` for a user of lower role than the caller (#1157);
  the panel only offers "Send password reset email". And
  `POST /users/<name>/merge/` with `{"source": ...}` merges two accounts
  (site admins, fresh token; #1148).
- **Merge Tags in one transaction** — `mergeApi.ts`'s `mergeTags()` PATCHes
  every record that has the losing tag, one by one and not atomically.
  `/objects/edit-by-handle/` (`bulkEdit.ts`) can do `add_tag` winner +
  `remove_tag` loser per record type, one transaction per type.
- **Filter errors that point at the problem** — a bad GOQL expression or
  rule is now a 422 with the error keyed by where it is in the request,
  e.g. `{"query": {"rules": {"rules": {"0": {"values": ...}}}}}` (#1180),
  and `/query/` errors name the field (`where_expr`, `select.1`; #1164).
  The filter editor could highlight that rule/expression instead of a
  general error.
- **`env` in `/query/`** — `{"where_expr": "handle in Env.BOOKMARKS",
  "env": {...}}` (#1164) would let Bookmarks/Visited filter on the server
  instead of matching handles in the browser.
- **"Encloses…" / "Enclosed by…" place rules, any depth** — GOQL can only
  walk up one level per join (`enclosed_by.enclosed_by.title ==
  'Illinois'`), slower with each level, and can't go down at all (no
  reverse relationship; `backlinks` tests only `_class`). The browser
  already has every place's `placeref_list` in the Places cache
  (`placeIndex.ts`), so it can work out the whole set either way (the
  chain above X, or everything below it) and send it as `handle in
  Env.PLACES` with `env`. Each handle is a bound parameter (no splicing or
  escaping, unlike `contextPresets.ts`'s `handleListExpr()`), and the SQL
  is a plain `IN` on the primary key. Two built-in Place rules that ask
  for a place with a place picker (a new param type; names are
  ambiguous), so nobody has to build a custom filter. Follow
  `placeref_list`, not `enclosed_by` (first parent only, so a county that
  moved between states is missed).
  Same set gives Event `place.handle in Env.PLACES` and, through events,
  Person ("born anywhere in Illinois"). Limits: GOQL emits one `?` per
  value (SQLite 32,766 / Postgres 65,535), so a huge set ("Enclosed by
  USA") needs a clear message; wait for a complete Places cache, like
  Bookmarked waits for bookmarks; servers before 3.26 need a fallback or
  "unavailable". Bookmarked/Home person could move to `Env` the same way.
- **Register link on the login page** — `GET /api/register/config/`
  (no auth) says whether sign-up is open (#1175); `LoginForm.tsx` has no
  Register link at all.
- **Report the undo conflict false alarm upstream** — not our bug, and
  gramps-connect doesn't call undo, but we know the cause:
  `/transactions/history/<id>/undo` compares a record changed twice in one
  transaction (e.g. Merge Places) with the transaction's *first* change to
  it, not its last, so it reports a conflict that isn't there. Hit 7 times
  restoring Blank Family on 2026-11-18 (e.g. the undo of merge 2401 into
  P0337). The merge Undo notice (`store/mergeUndo.ts`) works round it by
  collapsing each record's changes before sending the undo through
  `/api/transactions/`.
- **Drop the `order_by` fallback** — every supported server takes string
  `order_by` now; `serverCapabilities.ts`'s `supportsOrderByStrings()` /
  `withOrderByFallback()` (c7ab940, 11 call sites) can go.
- **Relationship chart export** — the tree and fan charts export to
  PNG/JPEG/SVG/PDF; the Relationship chart (window, Graphs view,
  Gramplets) can't, since it's HTML cards over SVG lines, not one SVG.
- **Two selected people, Shift+click order** — the relationship sentence
  describes the second selected from the first; with a Shift+click range,
  "first" is just the earlier row in the list.

## Undo and reasons for changes

The server undoes only whole transactions; a record's History entry is that
record's share of one. Plan: undo whole changes in context, plus a
per-record revert where that's safe, plus an optional reason on each save.
Test only on the :5102 bench tree, undoing only ids created there.

- **Change page** — one transaction (`GET /transactions/history/<id>`):
  what it was, who and when, its records grouped Added / Updated /
  Deleted, each expanding to the existing diff (`historyDiff.ts`); deleted
  records shown as they were; large changes paged with counts by type.
  Reached from a footer in `HistoryButton.tsx`'s What changed dialog
  ("Part of 'Merge Places' · 3 records changed together") and from a
  **Records | Changes** toggle on View > Change Log (`ChangedView.tsx`; list
  history with `page=`, never the whole listing). A change already undone
  shows "Undone by change #N".
- **Undo whole change** on the Change page — the check and the undo
  itself are done (`store/historyUndo.ts`, `UndoChangeModal.tsx`, reached
  from each row of a record's History): records changed since are named
  and block it, an undone add that later records point at is refused, and
  each record's changes are collapsed first. Past 500 records it already
  runs as a background task; still to do: show its progress, and ask for
  the password above 500 records as bulk delete does.
- **Revert this record** in What changed — an ordinary save in the app, so
  it shows in History and can itself be reverted. Applies the inverse of
  that entry's diff only (lists item by item: "remove tag Calendar", not
  "set tags back"), so later edits to other fields stay. Through the normal
  save conflict check. Cases:
  - only this record in the transaction → no warning;
  - part of a bigger change, own fields only → warning naming the change
    and saying the other records keep it, with a link to the Change page;
  - those fields changed again later → warn who/when will be overwritten;
  - would reference a record that no longer exists (e.g. a place removed
    by the same merge) → blocked, offer undoing the whole change;
  - record was added → revert is a delete, warn which records from the
    change refer to it; record was deleted → re-create, warn that records
    which pointed to it won't again.
- **Deleted records in the Change Log** — View > Trash (`TrashView.tsx`,
  `store/trash.ts`) lists and restores them; View > Change Log and the Home
  card read the search index, so a deleted record still just disappears
  there. `LatestChangeColumns.tsx`'s red "Deleted" badge is unreachable
  until the Changes tab above exists.
- **Trash: places inside a deleted place** — a delete first moves them up
  to its parent in a transaction of its own (`placeReconnect.ts`), so
  restoring the place later leaves them there (the Undo notice does put
  them back). Doing both in one transaction would fix it.
- **Trash: ask the server for deletes only** — gramps-web-api's tree-wide
  history has no `change_type` filter (an object's own history does), so
  the page reads every change, 100 at a time, to find the deletes.
- **Undo an import** — the server's file importers run as one batch
  transaction, which records no changes, so an imported file never shows in
  History and can't be undone (any format; "Places only", #347, included).
  Needs gramps-web-api to record imports; desktop can't undo them either.
- **Reason for change** — optional message stored in the transaction
  description, like a commit message: a field above Save in every editor
  and in the bulk Tag/Privacy/Delete, Merge and Undo dialogs, with recent
  reasons offered; per-tree setting Off / Optional / Required; stored as
  "Edit Person: <reason>"; shown in History, What changed, the Change page
  and the Changes list, and searchable there. Blocked on the server: plain
  `PUT`/`POST`/`DELETE` and edit-by-handle have fixed descriptions; only
  `/api/transactions/` and undo take `?message=`. Routing saves through
  `/api/transactions/` is not the fix — it needs Add+Edit+Delete (no
  Contributors) and skips `update_object()`'s family/person back-reference
  updates and Gramps ID check. Proposed upstream on 2026-11-18 (gramps-web-api
  Discussions: optional `message` on the write endpoints); until then only
  Gramplet writes and undo can carry a reason.
- **Wiki** — `Data-Model-and-Editing.md` says fixed places "can be undone
  from its **History**" (Wikidata place fixes), which isn't true yet; fix
  it, and replace "No undo yet" when this ships.

## Multiple trees

Routes carry the tree (`#/t/<treeId>/`, `hash.ts`), and the desktop app
runs in multi-tree mode like every deployment. Still open:

- **Tree switcher for ordinary users** — one browser holding a sign-in per
  tree (`{treeId: {username, refreshToken}}`) and switching the active one
  by minting an access token from the stored refresh token, per the
  multi-tree client plan (one account per tree; gramps-web-api ties each
  token to one tree). Then `ForeignTreeDialog.tsx` can switch straight to
  the link's tree when a sign-in for it is stored, instead of signing out.
- **Foreign-link dialog for site admins** — a site admin can already move
  their own account to another tree (Manage Family Trees → Select Family
  Tree, `ManageTreesDialog.tsx`). `ForeignTreeDialog.tsx` should offer that
  ("Switch to that tree") for an admin, keeping the link so it opens after
  the reload, rather than only "Sign in to that tree".
- **Sign-in page doesn't name the link's tree** — opening a `#/t/<id>/...`
  link while signed out shows the plain sign-in form; the tree only comes
  up (as the foreign-link dialog) after signing in to the wrong one.
- **Verify the desktop multi-tree migration on real builds** —
  `launcher.migrate_to_multi_tree()` was tested from source against a
  scratch install made with the previous launcher, not with a built
  executable or a real existing install, and not on Windows/macOS (media
  move via `shutil.move`; the `tree-id` marker file).

## GOQL

- **Edit a rule kept inside another** — a relationship rule can start from
  another (`rule:` tokens in a "people" value, `data/rulePeople.ts`), shown
  in the Filters dialog as one chip ("Ancestors of bookmarked people").
  The chip can be removed but not edited: changing the inner rule's
  generations or options means rebuilding the chain from **Filter by
  relatives ▾**. Clicking the chip could open the inner rule's own fields.

- **Whole lists one link away** — a comprehension can't go through a
  collection reached across a relationship: `any(e.type.value ==
  EventType.CENSUS for e in father.events)` and `len([n for n in
  father.notes])` are rejected ("can't reach a collection through a
  relationship hop yet"). A list stored on the linked record works
  (`father.attribute_list`), and so does one entry (`father.families[0]`),
  so this is the collection subquery correlated to a hop's row instead of
  the main one, the way `CollectionPick` already takes its owner's alias.
  Would let the Families list filter or count by a parent's events, notes
  or citations. The Columns dialog's refresh tracking (`expressionDependencies`)
  and Tab completion need to follow it too.
- **Events list: Main Participants and Age at the event** — columns users
  asked for, now expressible in GOQL (GOQL `event_refs`/`referrer`, on
  GOQL main since #31). Whose event it is:
  `event_refs['Primary'].referrer.primary_name`; age at the event:
  `(date.sortval - event_refs['Primary'].referrer.birth.date.sortval) // 365`.
  Gramps' own Main Participants is "a Primary person, else a family with
  the Family role"; this GOQL matched it on every event of two real
  trees: `[r.referrer.handle for r in event_refs if (r.role.value ==
  EventRoleType.PRIMARY and r.referrer.gender != None) or (r.role.value ==
  EventRoleType.FAMILY and r.referrer.complete != None)][0]` (GOQL's
  ROADMAP has the follow-up to spell that with `_class`). Still to decide
  here: how to show a family (Gramps shows "Father and Mother"; GOQL
  gives the record, so the column formats the parents' names), and with
  several Primary people Gramps adds ", ..." while GOQL picks one. Needs
  a server whose GOQL has `event_refs`; an older one answers the column
  with an error. Wiki: the Events list's columns.
- **Anniversaries "Only living" on the server** — Home's Anniversaries card
  filters "Only living" in the browser, from each event's participants
  (`upcomingAnniversaries.ts`), because GOQL couldn't ask about an event's
  people. It can now (`event_refs` with `referrer`, and
  `backlinks['Person']`, on GOQL main since #31/#33), e.g. a birth whose
  person has no death: `any(r for r in event_refs['Primary'] if
  r.referrer.gender != None and r.referrer.death.handle == None)`, a
  marriage whose spouses both live: `any(r for r in event_refs['Family'] if
  r.referrer.father.death.handle == None and r.referrer.mother.death.handle
  == None)`, plus the Living-age rule as a cutoff passed in
  (`r.referrer.birth.date.sortval > Env.BORN_AFTER`, since GOQL arithmetic
  doesn't take `Date('today')` yet -- GOQL ROADMAP). Moving
  it would make the card's counts exact (today "there may be more").

## Citations

- **WikiTree Sourcer import** — turn a citation captured with WikiTree
  Sourcer (64 site modules; its `CitationBuilder.getCitationObject()`
  returns the parts as well as the text) into Gramps records, using the
  attribute names the starter templates read (Citations wiki page, "Where
  each part goes"): sourceTitle → Source title (match an existing one by
  title), website → Repository, sourceReference → Citation Volume/Page,
  record link → URL, run date → Accessed, the record's summary → Item, the
  data string → a Note, and the Source set to the "Online record" starter.
  Suggest, then review: an editor accepts it as one transaction (the
  createObjects batch pattern), so History can undo it. How Sourcer's
  output reaches the app (paste, or a browser hand-off) belongs to the
  wider Sourcer bridge. To check first: whether Sourcer gives the
  "original" and a short "item" on every site or only some.
- **Suggest, then review for citation wording** — Write manually and Auto
  format need EditObject, so Contributors and family members can't offer
  a website's citation or a better format. They should be able to
  propose either for an editor to accept, edit or reject.
- **Starter templates in other languages** — the five starters
  (`STARTER_TEMPLATES`, citationTemplateSyntax.ts) are English text,
  including words like "accessed", "citing", "microfilm",
  "photographed", unlike Legacy/Enhanced, which use Gramps' translated
  separators. A per-language set, or translatable words inside templates.
- **Make a template from the Auto format dialog** — "Make one in
  Preferences" opens Preferences at Citations. For Owners it could open
  the template editor directly, starting from the selected card's format
  and previewing the record the dialog was opened on (still saved with
  Preferences).
- **Translated wiki sidebars** — the new Citations page isn't in the
  `_Nav.*.md` sidebars yet (`scripts/sync-wiki-translations.py report`
  lists them as stale).
- **Gramps GOQL addon: attribute_list['X']** — GOQL 0.5.18's shorthand and
  its Tab completion (quoted index) need porting to the addon, alongside
  its open completion PR (addons-source #1073).

## Feature ideas / backlog

Roughly by value, most first:

- **One-file complete backup** — Make Backup… today makes a `.gramps`
  file plus optional media `.zip` and browser-settings `.json`; the
  tree's Preferences (`/api/trees/-/config`: display formats, citation
  templates) are in no download at all. A single archive holding the
  tree, its media and its config, which Restore from Backup also reads,
  would make a backup one step and one file.
- **DNA support** — `/people/<handle>/dna/matches` (which since 3.26
  returns each match's relationship `distance`, #1182), `/ydna`,
  `/parsers/dna-match` on the API side; `gramps-web` has a match list,
  Y-DNA/lineage view, and chromosome browser (`GrampsjsViewDnaMatches`,
  `GrampsjsViewYDna`, `ChromosomeBrowser.js`). A large, mostly
  self-contained feature area, not a small add.
- **Photo face-detection / OCR** — `/media/<handle>/face_detection` and
  `/media/<handle>/ocr` are real server-side capabilities with no UI at
  all; would be a differentiating feature for the Media view.
- **Stale-search-index nudge** — `search.sifts.semantic_index_stale` is
  available but `ReindexDialog.tsx` only checks the boolean
  `server.semantic_search` flag to decide whether to show a reindex
  checkbox; nothing uses the staleness flag to suggest reindexing.
  (Check first: gramps-web-api discussion #1045 proposes removing semantic
  search.)
- **Research Tasks** — `gramps-web` has a to-do-list feature built as a
  specialized Source subtype with task notes (`GrampsjsViewTask(s)`/
  `NewTask`). No equivalent here.
- **Evidence Board: two people on one case** — today it's taking turns:
  each browser keeps its unsaved board, and Save sends the case-file Note
  with its loaded `old`, so a second Save is refused rather than
  overwriting. But on reopen the saved layout replaces the second
  person's whole unsaved layout (`layoutReplaced`, caseLoad.ts); only
  their loose ends carry over. In order of effort:
  - Merge layouts on reopen instead of replacing: keep the saved cards
    and add this browser's own pins, unpins, moves and sticky notes on
    top (a three-way merge against the save the draft was made from).
  - Notice someone else's save while the board is open: poll the
    case-file Note's change time and show "Saved by someone else —
    reload?" before Save fails, not after.
  - Live co-editing (see each other's cards move). gramps-web-api has no
    push channel, so it would be built on polling; a large change.
- **Service worker for app-shell caching**: `app/` registers none, so
  every tab load/reload depends on the network being up at that instant —
  a laptop resuming from sleep mid-load can hit `ERR_NETWORK_CHANGED` on
  the hashed `index-*.js`/`index-*.css` bundle and render a permanently
  blank page (no JS ever ran, so nothing can catch or recover from it; a
  manual reload fixes it once the network's back). `vite-plugin-pwa`/
  Workbox is the standard fix, and is low-effort for basic offline
  app-shell caching; the real ongoing cost is cache invalidation on deploy
  (get it wrong and users silently get stuck on a stale JS bundle until
  they close every tab).
- **What's Next gramplet for the whole tree**: a port of Gramps' What's
  Next gramplet to the Gramplet Store (Python, using `filter()`/
  `get_object()`). It would walk out from the Home person generation by
  generation and list what to research next, the way the original does.
  The Evidence Board's "What's next?" (`whatsMissing()` in
  `store/board/view.ts`) covers only a case's pinned records, including
  unsaved board changes, and stays in TypeScript. The two share only a
  short checklist, so keep two small copies rather than coupling them.
- Allow more types of addons: tools, reports.
- Ability to generate PDF forms (add PDF importer).
- Move under gramps-project — would this enable translations?
- **Map overlay → source image back-reference**: an overlay file embeds
  the source image's handle as an app-internal `media-handle:<handle>` fake
  URL (`packages/story/src/mapEdit/mapFile.ts`'s `MEDIA_HANDLE_PREFIX`,
  read back by `app/src/store/kmlMedia.ts`) — one-directional and invisible
  at the Gramps level. It won't show up in a backlink/"referenced by"
  query, and desktop Gramps' remove-unused-objects tool won't know the two
  are related; if the image is later detached from whatever else
  references it (e.g. a Source), the overlay silently breaks with no
  warning. Cheap fix: `MapItemEditorDialog.tsx`'s `handleSave` also
  attaches the source image itself to the Place's `media_list` (alongside
  the overlay file) when saving an image overlay.
- **Unify `SearchOrCreate` with `RecordPicker`'s own "Create X / or / Select
  existing X" layout**: `RefPickerField.tsx`'s `SearchOrCreate` (Event's
  Place field, Citation's Source field, Family's Father/Mother slots) has
  its own older two-button gate ("Select existing…" / "+ New X") before
  opening a `RecordPicker`, so "Select existing…" shows a redundant second
  "(+) Create X" inside the picker. Collapsing it onto the unified layout
  would make every empty reference field in a busy edit form show a full
  search box + results instead of one compact button — worth doing, but as
  its own considered change.
- **Story translations: more languages** — the story player, its
  editors and the Story Editor page (`packages/story`: `player/strings.ts`,
  `editor/translations/`, `site/editorStrings.ts`) have only English,
  German, Spanish, French and Dutch, while the app has ~45. In another app
  language the story editor, map editor tools and Present fall back to
  `t()`, which has almost none of their words, so they're English. Add:
  - **Chinese, Simplified and Traditional** first. Needs a script-aware
    lookup: `editorLanguage`/`stringsFor` key on the base code only, so
    `zh_CN`, `zh-Hans`, `zh-SG` -> Simplified and `zh_TW`, `zh_HK`,
    `zh-Hant`, `zh-MO` -> Traditional.
  - Then Italian, Portuguese (`pt_BR`/`pt_PT` can share one table),
    Russian, Japanese, Polish, Swedish.
  - Each language needs the player's, editor's, map editor's and page's
    tables, plus the app-only words in `app/src/components/story/storyStrings.ts`
    (`APP_WORDS`). Translations are machine-drafted: get a native speaker
    to check them.

- **Translations between releases.** The app's static translations
  (`app/public/lang/`, including `gramps/`) only reach people with a
  release; the Gramplet Store's names and descriptions don't wait, since the
  Store is published separately. Releases are frequent, so this waits. If it
  starts to hurt: serve `lang/` from GitHub Pages, fetch it at runtime with
  the bundled copy as the fallback, and refresh it from Weblate on a
  schedule (`scripts/bootstrap-translations.py`, two requests of the 100 a
  day an anonymous client gets).
