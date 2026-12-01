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
- Pictures follow light and dark mode. Each is drawn once per session.
  The one someone is looking at by itself is drawn before tiles waiting
  in a grid, and tiles scrolled out of view aren't drawn.

Code: `app/src/components/MapPicture.tsx` (MapPicture,
`usePlaceMapPicture`) and `placeMapSnapshot.ts`, which draws each picture
with one hidden map and copies it out.
