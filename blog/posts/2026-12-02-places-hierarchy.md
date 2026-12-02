---
title: Places inside places
summary: Gramps Connect can now show your tree's places the way they nest, country inside state inside county inside town, with a map of each place's places, and lets you tidy them by dragging.
author: Doug Blank
---

Places in a family tree nest. A farm is in a township, the township in a
county, the county in a state, and the state in a country. Gramps has
always kept this: each place can say which places it's inside, and
Gramps builds titles like *Frankfort, Clinton County, Indiana, USA* from
it. But in a long list sorted by name, that shape is hard to see, and
harder to fix when an import has left half your towns at the top level.

Now the Places list can also be shown as a hierarchy, the same way Media
can be shown as folders. The list with columns is still there, one click
away.

![The Places list shown as a hierarchy: on the left a tree with Denmark, Copenhagen inside it, and England; in the middle England is open, with a map of southern England pinning its places above tiles for them; on the right, England's side panel with the same map](img/places-hierarchy.jpg)
*England open in the Royal Family test tree: a map of the places inside it, and the places themselves.*

## Places as folders

Switch with the buttons at the top right of the Places list: **Show as
hierarchy**, or **Show as a list**. A place that has other places inside
it is shown as a folder; a place with nothing inside it is shown with a
pin. Open a folder and the place itself comes first, marked *This
place*, followed by the places inside it, each with a small map of where
it is.

The tree on the left lists every place, a level at a time. Click a
folder to open it, or a single place to see it among the places next to it. The
breadcrumbs above the tiles lead back up.

Gramps' places don't always form a neat tree, and the hierarchy doesn't
pretend they do:

- **A place inside more than one place** (a town in one county until
  1850 and in another after) is listed under each one, with the dates of
  that link under its name.
- **A loop**, a place stored inside a place that's inside it, is shown at
  the top level and marked, so it can be found and fixed.
- **A tree with no hierarchy yet**, common after an import, gets a note
  saying so, and how to build one: add the place each one is in, or look
  it up on Wikidata.

## A map of the places inside a place

When the open place has places inside it with coordinates, a map above
the tiles shows a pin for each one, and the place's own spot as a blue
ring. It answers the question a list can't: where are these in relation
to each other? The same map appears in the place's side panel, in the
list too.

A line under the map says what's missing or odd: how many of the places
have no coordinates yet, and any place far from all the others. That
last one is usually a coordinate typed with the wrong sign, which puts a
town in Indiana somewhere in China.

## Searching

A search keeps the hierarchy: the places that match are shown inside the
places they're in, and the tree opens down to them. Places that don't
match, but hold ones that do, are dimmed.

![A search for Palace: the matching palaces shown inside Denmark, Copenhagen, England and London, which are dimmed because they don't match themselves](img/places-search.jpg)
*Searching for "Palace": Denmark, Copenhagen, England and London are dimmed, there only to show where the palaces are.*

## Tidying up

To move places, select them and drag them onto another place: a folder
tile, a place in the tree on the left, or one in the breadcrumbs. Drop
them on **Places** to make them top-level places. Hold Ctrl (Cmd on a
Mac) as you drop to keep them where they are and add the new place as
another place they're in. **Move to place…** does the same without
dragging, and **New place here** adds a place already inside the open
one.

![Fifteen selected places in London and the Move 15 places to dialog, with London typed in its search and the matching places listed](img/places-move.jpg)
*Move to place… finds the place to move the selection into.*

Titles that were built from the hierarchy are rebuilt as places move,
for the moved places and for the places below them. A title you typed
yourself is left alone. A place can't be moved inside itself.

Every move is saved as one change, however many places it involved, with
**Undo** right after it.

![London open after the move, with a map of where its places are, and a notice at the bottom right saying Moved 15 places into London, with an Undo link](img/places-undo.jpg)
*The places now inside London, and the notice with Undo. One London place's coordinates put it near Manchester, which stretches the map: a mistake worth fixing.*

## Merging duplicates

Imports often leave the same place twice. Ctrl-click (Cmd-click on a
Mac) two places, folders included, and choose **Merge**. When their
names differ, the merge now asks whether to keep the other name as an
alternate name. It starts unticked when the names are the same apart
from capitals and punctuation (*indiana*, *, , Indiana*), so a stray
spelling doesn't stay forever.

![The Merge dialog for London and London, Middlesex, England, with London chosen and a ticked box: Keep "London, Middlesex, England" as an alternate name](img/places-merge.jpg)
*Two Londons to merge, and the choice about the other name.*

After the merge, the place you kept is selected, and a notice offers
**Undo**, which puts both places back as they were. Merges of every
kind, people, events, sources and tags included, now come with Undo.

## Try it

- [Download Gramps Connect](https://github.com/dsblank/gramps-connect/releases/latest)
  for Windows, macOS or Linux.
- The [Data Model and Editing](https://github.com/dsblank/gramps-connect/wiki/Data-Model-and-Editing)
  page in the documentation covers the hierarchy and moving places, and
  [Maps](https://github.com/dsblank/gramps-connect/wiki/Maps) covers the
  map of the places inside a place.
- Questions and ideas are welcome on
  [GitHub](https://github.com/dsblank/gramps-connect/issues) or the
  [Gramps Discourse forum](https://gramps.discourse.group/c/gramps-connect/35).
