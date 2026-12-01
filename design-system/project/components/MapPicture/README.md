# MapPicture

A small still map of where a place is, with a pin on the spot. It shows
on a place's side panel, on Evidence Board place cards, and on place
tiles in the Places tree. Use it wherever a place needs a quick "where is
this" and doesn't need a map you can pan.

- **Zoomed to suit the place's type**, not one fixed zoom: a country
  shows the whole country, a county the county, and a town, farm or
  building its streets (`placeZoom()` in `app/src/store/placeZoom.ts`). A
  place with no type, or a custom one, is shown at a town's scale.
- **The pin** is a red teardrop (`#c0392b`, the same red as the pins on
  the app's live maps) with a white outline and a white dot. Its tip
  marks the spot, at the centre of the picture. When the picture is
  cropped to fit, it stays centred, so the pin stays on the spot.
- **The map credit** ("© OpenStreetMap") sits in a corner of the picture.
  When many pictures share a grid, it appears once for the grid instead
  ("Maps © OpenStreetMap" beside the breadcrumbs).
- **Clicking** a picture by itself (a side panel) opens the place in
  Maps. On a tile, the tile's own click applies.
- **No coordinates, no picture.** Show the place's icon or nothing. Never
  show a map of somewhere else, and never show an empty frame.
- **A pin map** shows the places inside a place: above an open place's
  tiles in the Places hierarchy, and instead of the single pin in the
  side panel of a place with places inside it. It's wider (480 x 220),
  fitted to the places that have coordinates but zoomed in no further
  than the broadest of them allows (`app/src/store/pinMap.ts`), with a
  smaller pin for each (smaller still past 40). The enclosing place's own
  spot is a blue ring (`#1c7ed6` on a white halo) rather than a pin, and
  isn't part of the fit. The pins only show; clicking the picture opens
  the place in Maps. A muted line under it says what's missing ("5 of 7
  places are on the map; 2 have no coordinates."), names places far
  from all the others (often a sign typed wrong), and past 300 places
  the pins are left out.
- Pictures follow light and dark mode. Each is drawn once per session.
  The one someone is looking at by itself is drawn before tiles waiting
  in a grid, and tiles scrolled out of view aren't drawn.

Code: `app/src/components/MapPicture.tsx` (MapPicture,
`usePlaceMapPicture`, `usePinMapPicture`), `PinMapPicture.tsx`, and
`placeMapSnapshot.ts`, which draws each picture with one hidden map and
copies it out.
