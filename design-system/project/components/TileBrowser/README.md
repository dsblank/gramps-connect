# TileBrowser

Browsing things that sit inside other things, the way a file manager
does: a tree of containers on the left, and the open container's
contents as a grid of tiles on the right. It's used for Media folders and
the Places tree (places inside places).

- **Left:** a tree. Each row has a chevron to expand it, an icon, the
  name and a muted count. An icon is only worth its space when it tells
  rows apart. The Places tree lists every place: single places first
  with a pin (at most 200 per level before a "N more places…" row that
  opens the folder in the grid), then folders (places with places inside
  them) with a folder icon. Pins go first so that what follows an
  expanded folder's contents is always another folder, never a pin that
  could be taken for one of them. The grid uses the same order. The
  Media tree lists only folders. When every
  row is the same kind of thing, leave the icon out.
- **The divider** between the tree and the tiles can be dragged, like the
  app's other dividers: an 8px grab strip around the 1px line, blue while
  dragging. Double-clicking it goes back to the default 240px. Each list
  remembers its own width in this browser. The tiles always keep room for
  two columns. The open container is
  tinted with the light accent and set in semibold.
- **Above the grid:** breadcrumbs from the top to the open container.
  Each one is a link back to that level, and the last is plain semibold
  text. The view's own buttons sit at the right ("New folder",
  "Move to folder…").
- **Tiles:** a picture area over a name (`text-sm`, semibold) and one
  muted line (`text-xs`), for example "12 files" or "County · 14 places".
  Anything that holds other things is a yellow folder tile, which opens
  with one click: a Media folder, or a place with places inside it. Other
  tiles show their thumbnail, or a map (see *MapPicture*), over a plain
  icon (a file, a pin) that stays visible until the picture loads.
- **A container that is also a record** (a place with places inside it)
  is never one tile doing both jobs. It's a folder where it sits, and
  inside the folder it comes first as its own tile, marked "This place",
  ahead of what it holds. Opening the folder selects that tile. Tiles are at least 150px wide and
  176px tall.
- **Selected tiles** get a 2px accent ring. Shift and Ctrl/Cmd extend the
  selection, as in a list. Clicking a tile selects it, and its details
  open beside the grid as for a list row. A plain click opens a folder,
  but where folders are records too (places), Ctrl/Cmd- or Shift-click
  selects them, so two can be picked for a merge. In the tree, a
  Ctrl/Cmd-clicked row joins the selection and gets the same ring.
- **Drag and drop:** a tile being dragged fades to 45%. Where it would
  land gets a dashed accent outline on a light accent tint.
  Targets are container tiles, tree rows (a closed one opens after a
  moment's hover) and breadcrumbs, and, for places, a single place's tile
  too, since any place can hold others (that's how it becomes a folder).
  A target accepts on dragenter as well as dragover, so a quick drop
  isn't lost; somewhere a drop can't go (into
  itself, or where it already is) isn't highlighted. Places also take
  Ctrl/Cmd-drag, which adds the target as another enclosing place
  instead of moving. Every drop is one change with an UndoNotice.
- **Actions** (`TileBrowserActions`), at the right of the breadcrumb row:
  a default-style "New …" button ("New folder", "New place here") and a
  "Move … to…" button ("Move to folder…", "Move 3 places to…") that is
  greyed out until something is selected and filled once it is. Both are
  the small (`xs`) size. They do what dragging does, for people who
  don't drag, and are left out for people who can't change the tree.
- **Notes** about what's shown (search results, still loading) go in one
  muted `text-xs` line above the grid. They aren't put in a dialog.
- **Searching** keeps the hierarchy: the matches, inside the containers
  they're in, with the tree opened down to them. A container that
  doesn't match itself has its name dimmed (`dimmed` text).

The code is `app/src/components/browse/TileBrowser.tsx`: TileBrowser,
TreeRow, Tile, TileThumb and TileBrowserActions. The grid only builds the rows in view, so a
container with thousands of tiles scrolls smoothly.
