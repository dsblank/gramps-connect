# The Gramps Connect tours

Narrated, self-playing walkthroughs of Gramps Connect, published with the
rest of the repo on GitHub Pages at
<https://dsblank.github.io/gramps-connect/tour/>. Any push to `main`
republishes them.

| File | What it is |
| --- | --- |
| `index.html` | The tours' home page: lists every tour, like the blog's front page lists posts. |
| `play.html` | The player (camera, pointer, highlighter, read-aloud). `play.html?tour=<name>` plays `<name>/tour.js`. It holds no text of its own, apart from the `?edit` tool bar for authors, and links back to the home page above the narration. |
| `<name>/index.html` | The address to share for one tour. Holds the title, summary and picture shown when the link is posted on social media (those sites don't run scripts, so they can't read `tour.js`), and sends people on to the player, which puts this address back in the address bar. |
| `<name>/tour.js` | Everything one tour says and shows: titles, narration, cards, links, button labels. This is the file to edit. |
| `<name>/img/*.jpg` | That tour's screenshots, one per frame, all the same size. |

| Tour | Address | What it shows |
| --- | --- | --- |
| `overview/` | <https://dsblank.github.io/gramps-connect/tour/overview/> | What Gramps Connect can do, with the US Presidents example tree. Screenshots are 1519 × 784. |
| `getting-started/` | <https://dsblank.github.io/gramps-connect/tour/getting-started/> | The first ten minutes with the desktop app, on a new computer: opening a tree kept in Gramps, and starting from nothing. Screenshots are 1456 × 820. |
| `evidence-board/` | <https://dsblank.github.io/gramps-connect/tour/evidence-board/> | The Evidence Board: case files, cards and yarn, loose ends and Save, Got a lead?. Screenshots are 1500 × 950, from the blog's Evidence Board post; the yarn menu, Save dialog and Got a lead? frames are that post's close-ups pasted back onto a full screenshot. |
| `who-is-this/` | <https://dsblank.github.io/gramps-connect/tour/who-is-this/> | Identifying the people in an old photo from one known face and everyone's age. Screenshots are 1512 × 807, of a photo from Wikimedia Commons in the Royal Family test tree. |
| `viewer-mode/` | <https://dsblank.github.io/gramps-connect/tour/viewer-mode/> | Viewer mode and Researcher mode, and lists as cards. Screenshots are 1512 × 820, of the Royal Family test tree. |

Links and the `icon` and `logo` paths in a tour are relative to `tour/`,
where the player is, not to the tour's own folder; so `./` is the tours'
home page and `play.html?tour=<name>` another tour. Older addresses
(`tour/?tour=<name>`, `tour/?edit`) still work: the home page sends them
on to the player.

## Adding a tour

1. Make a folder `<name>/` (lower-case letters, digits and dashes) with a
   `tour.js` and an `img/` folder, and set the tour's `img` to
   `"<name>/img"`. Copying an existing tour's `tour.js` is the easiest start.
2. Add `<name>` to the `TOURS` list near the end of `index.html`. The home
   page reads each tour's `title`, `description`, number of scenes and first
   screenshot from its `tour.js`, so there is nothing else to write there.
3. Copy another tour's `index.html` into the folder and change its title,
   description, addresses and picture (`og:image`). Keep the title and
   description the same as in `tour.js`.
4. End the tour on a card with a **More tours** link to `./`, like the
   others.

## The tour.js format

`tour.js` is one JSON object assigned to `window.TOUR`. (It is a script
rather than a `.json` file so the tour still works when `index.html` is
opened straight from disk, where browsers block loading JSON.) Everything
after `window.TOUR =` is plain JSON.

| Field | Meaning |
| --- | --- |
| `lang` | Language of the tour, e.g. `en-US`: the page's language and the read-aloud voice's. |
| `title`, `description`, `icon` | The browser tab's title, the page's description and its icon. |
| `kicker`, `heading`, `intro` | The small label, the heading and the paragraph at the top of the narration column. |
| `screen` | `[width, height]` of every screenshot, in pixels. |
| `img` | Folder of the screenshots, relative to `tour/`. Default `img`. |
| `thumbnail` | Screenshot shown for the tour on the home page, without `.jpg`. Default: the first one in the tour. |
| `address` | Shown in the window's address bar, followed by each scene's `path`. |
| `typeAt` | Default `[x, y]` for typed text (see `type` below). |
| `labels` | The player's button labels and screen-reader text. `{scene}` in `jumpTo` is replaced with a scene's title; `allTours` is the link back to the home page. |
| `credits` | Below the narration: `paragraphs` (plain text) and `links`. |
| `scenes` | The scenes, in order; see below. |

Each scene has a `title` (shown in the narration column and under the
progress bar), a `path` added to `address` (or an `address` of its own,
which replaces it) and its `steps`. Each step has:

| Field | Meaning |
| --- | --- |
| `text` | The narration: shown on the right, highlighted and read aloud. |
| `img` | Screenshot in `img/`, without `.jpg`. |
| `cam` | `[x, y, zoom]`: where the camera centres, in screenshot pixels; zoom 1 shows it all. |
| `cur` | `[x, y]`: where the pointer moves to. |
| `click` | `true` shows a click ripple when the pointer arrives. |
| `type`, `typeAt` | Text typed into a box at `typeAt` `[x, y]` (default: the tour's `typeAt`). |
| `path`, `address` | Override the scene's `path` or `address` for this step, e.g. when a scene shows several parts of the app. |
| `card` | Shows a card instead of a screenshot, with no `img`, `cam` or `cur`: `logo`, `title`, `subtitle`, `buttons` (`label`, `href`, `primary`) and `links` (`label`, `href`). |

Links starting with `http` open in a new tab; others, like `../`, open in
place. All text is plain text, not HTML.

## Changing the words

Edit the `text` of a step in the tour's `tour.js`. The highlighter, the read-aloud
voice, the timing and the progress bar all follow the text, so nothing else
needs to change. Adding, removing or reordering steps and scenes works the
same way. Read aloud, the overview runs about 9 minutes; keep its `heading`
in step if it grows a lot.

## The opening and closing cards

In the overview, the first scene, **Welcome**, introduces Gramps Connect on a title card
before any screenshots. The last scene, **Where next**, ends on a card
with the same links as the [home page](../index.html): download, hosting,
the documentation, the forum and GitHub, plus **More tours**. Keep those links
in step with the home page's.

## Changing where the camera and pointer go

Positions are in screenshot pixels, which are hard to guess, so the player
has an edit mode for finding them:

1. Serve the repo locally, for example `python3 -m http.server` from the
   repo root, and open `http://localhost:8000/tour/play.html?tour=<name>&edit`. (Opening the file
   directly also works, but copying to the clipboard may not.)
2. Go to the step you want with the arrows or by clicking its line.
3. Click on the screenshot to pick a point, then **Pointer here**,
   **Camera here** or **Typing here**. **Zoom −/+** and **Click** adjust the
   rest. Each change plays straight away so you can see it.
4. **Copy tour.js** copies the whole file with your changes; paste it over
   `tour/<name>/tour.js`. **Copy step** copies just the current step.

Edit mode never saves anything itself, so reloading the page discards
changes that weren't copied.

## Adding a screenshot

Take it from the app in a browser window whose page area is 1519 × 784, so
it lines up with the others when the frames crossfade. (A screenshot of a
1920 × 991 page area scaled down by 1.264 comes out at exactly that size;
Claude in Chrome's screenshots of a maximized 1080p window do this.) Move the mouse
pointer off the page first; the player draws its own. Save it in the
tour's `img/` folder and use its name, without `.jpg`, as the step's `img`.
(Each tour has its own screenshot size; the getting-started tour's come from
the desktop app at 1456 × 820.)

The overview uses the US Presidents example tree. Photos shown in it come from
Wikimedia Commons; keep the `credits` in its `tour.js` in step with any you
add.
