// The getting-started tour: everything it says and shows, played by ../play.html?tour=getting-started.
// Everything after "window.TOUR =" is plain JSON. See ../README.md for what each field means.
// To find coordinates, open ../play.html?tour=getting-started&edit and click on a screenshot.
window.TOUR = {
  "lang": "en-US",
  "title": "Getting started with Gramps Connect",
  "description": "A narrated, self-playing tour of your first ten minutes with the Gramps Connect desktop app: opening a tree you keep in Gramps, or starting a new one from nothing.",
  "icon": "../app/public/favicon-32.png",
  "kicker": "Getting started",
  "heading": "Your first ten minutes",
  "intro": "Press Play to hear the tour read aloud and follow along, or click any line below to jump to it.",
  "screen": [1456, 820],
  "img": "getting-started/img",
  "address": "127.0.0.1:5050/#/t/…",
  "typeAt": [727, 118],
  "labels": {
    "play": "Play",
    "pause": "Pause",
    "replay": "Replay",
    "previous": "Previous step",
    "next": "Next step",
    "readAloudOn": "Read aloud (on)",
    "readAloudOff": "Read aloud (off)",
    "voice": "Voice",
    "jumpTo": "Jump to {scene}",
    "stage": "Animated walkthrough of getting started with Gramps Connect",
    "allTours": "All tours"
  },
  "credits": {
    "paragraphs": [
      "Shown with the desktop app on a new computer. Path 1 uses Gramps' Example tree; path 2 starts from an empty tree."
    ],
    "links": [
      { "label": "The full tour", "href": "play.html?tour=overview" },
      { "label": "Gramps Connect home page", "href": "../" },
      {
        "label": "Installing and getting started ↗",
        "href": "https://github.com/dsblank/gramps-connect/wiki/Installing#getting-started"
      }
    ]
  },
  "scenes": [
    { "title": "Welcome", "address": "dsblank.github.io/gramps-connect", "steps": [
      { "card": {
          "logo": "../app/src/assets/icons/gramps-connect-logo.svg",
          "title": "Getting started",
          "subtitle": "Your first ten minutes with Gramps Connect."
        },
        "text": "Gramps Connect is designed to ask very little of you on your first day. This tour shows the first ten minutes with the desktop app, along two paths: opening a family tree you already keep in Gramps, or starting a new one from nothing." }
    ]},
    { "title": "An account", "address": "127.0.0.1:5050/", "steps": [
      { "img": "account", "cam": [728, 400, 1.6], "cur": [727, 339],
        "text": "The first time it opens, Gramps Connect asks you to make up a username and a password, and what name to show for you." },
      { "img": "account", "cam": [728, 400, 1.6], "cur": [727, 553], "click": true,
        "text": "Create account, and you're in." }
    ]},
    { "title": "Get started", "path": "/home", "steps": [
      { "img": "empty-home", "cam": [400, 200, 1.8], "cur": [128, 131],
        "text": "It opens on an empty family tree, called simply Family Tree. The Home page has just one card, asking how you'd like to begin." },
      { "img": "empty-home", "cam": [400, 230, 1.8], "cur": [190, 229],
        "text": "You can import a file from another program, such as a GEDCOM file, or a Gramps backup. But let's look at the other two choices." }
    ]},
    { "title": "Path 1: a tree from Gramps", "path": "/home", "steps": [
      { "img": "empty-home", "cam": [400, 200, 1.8], "cur": [190, 190], "click": true,
        "text": "If you already keep a tree in Gramps, choose Use my family tree from Gramps." },
      { "img": "gramps-dialog", "cam": [727, 200, 1.4], "cur": [512, 188], "click": true,
        "text": "Gramps Connect lists the trees Gramps knows about on this computer, with how many people are in each. Pick one." },
      { "img": "from-gramps", "cam": [727, 300, 1.4], "cur": [543, 379],
        "text": "It fills in the folder the tree lives in and the folder its photos are in, and checks that it can find the photos. Nothing is copied or converted; both programs use the same files." },
      { "img": "from-gramps", "cam": [727, 300, 1.4], "cur": [942, 410], "click": true,
        "text": "Use this tree opens it straight away." },
      { "img": "gramps-home", "cam": [728, 410, 1], "cur": [265, 163],
        "text": "Here's the Example tree: over two thousand people. The Home Person is the one you chose in Gramps, and your bookmarks are there too." },
      { "img": "gramps-home", "cam": [300, 200, 2], "cur": [265, 163], "click": true, "path": "/home",
        "text": "Click the Home Person to open their page." },
      { "img": "home-person", "cam": [728, 410, 1], "cur": [380, 461], "path": "/person",
        "text": "The People list scrolls to them, and their page shows their events, photos and family. If you know Gramps, this looks familiar on purpose: the same records and the same Gramps IDs." },
      { "img": "home-person", "cam": [1000, 198, 2.2], "cur": [881, 198], "click": true, "path": "/person",
        "text": "Graphs draws the family around them." },
      { "img": "gramps-chart", "cam": [750, 430, 1.1], "cur": [752, 430], "path": "/charts",
        "text": "Parents and grandparents to the right, children and grandchildren to the left. Drag to move around, and click anyone to go to them." },
      { "img": "search-all", "cam": [600, 300, 1.4], "cur": [400, 162], "path": "/search",
        "text": "And the Search all box, at the top of every page, looks through people, families, events, places, sources and notes at once." },
      { "img": "search-all", "cam": [728, 410, 1], "cur": [400, 288], "path": "/search",
        "text": "That's all of path 1, and you can go back to Gramps whenever you like. While Gramps has the tree open, Gramps Connect only shows it." }
    ]},
    { "title": "Path 2: from nothing", "path": "/home", "steps": [
      { "img": "empty-home", "cam": [400, 240, 1.8], "cur": [190, 268], "click": true,
        "text": "Starting from nothing? Choose Add the first person." },
      { "img": "new-person", "cam": [727, 190, 1.7], "cur": [727, 118],
        "text": "A short form opens: a given name, a surname and a gender. That's enough to start." },
      { "img": "new-person", "cam": [727, 190, 1.7], "cur": [727, 268], "click": true,
        "text": "Details opens the rest, starting with birth and death." },
      { "img": "date-help", "cam": [727, 400, 1.4], "cur": [675, 320],
        "text": "Type dates the way you'd say them: about 1985, before 1960, or between 1840 and 1850." },
      { "img": "date-help", "cam": [760, 480, 1.5], "cur": [897, 320], "click": true,
        "text": "Not sure what it understands? The i beside the box lists every form, with examples." },
      { "img": "first-person", "cam": [1000, 300, 1.5], "cur": [800, 98], "path": "/person",
        "text": "Save, and you're on that person's page. The first person you add also becomes the tree's Home Person." }
    ]},
    { "title": "Parents", "path": "/person", "steps": [
      { "img": "first-person", "cam": [1000, 330, 1.7], "cur": [800, 377], "click": true,
        "text": "With no parents yet, the Parents section offers Add a father and Add a mother." },
      { "img": "adding-father", "cam": [727, 160, 1.9], "cur": [727, 188],
        "text": "Each opens the same small window: find someone who's already in the tree," },
      { "img": "adding-father", "cam": [727, 160, 1.9], "cur": [648, 114], "click": true,
        "text": "or create someone new." },
      { "img": "parents", "cam": [1000, 390, 1.7], "cur": [910, 378],
        "text": "A new father starts out as male and a new mother as female, but the surname is left for you, since plenty of families don't share one. Here are Rose's parents." },
      { "img": "parents", "cam": [1000, 390, 1.7], "cur": [904, 378],
        "text": "The minus next to a parent takes them off Rose's page, after asking. Nobody is deleted." }
    ]},
    { "title": "Partners and children", "path": "/person", "steps": [
      { "img": "families-menu", "cam": [1000, 460, 1.7], "cur": [801, 430], "click": true,
        "text": "The plus next to Families offers the rest of the family: a partner, a child, or, the Gramps way, joining a family that's already in the tree." },
      { "img": "adding-child", "cam": [727, 180, 1.8], "cur": [727, 118],
        "text": "Adding a child asks which partner the child is with. The lists leave out people who couldn't be the answer, so Rose's parents and partner aren't offered as her children." },
      { "img": "adding-child", "cam": [727, 180, 1.8], "cur": [648, 168], "click": true,
        "text": "Create Person, a name, and save." },
      { "img": "child-added", "cam": [1000, 420, 1.5], "cur": [850, 452],
        "text": "Each family on the page names the partner and lists the children underneath. Every one of these is a single change, so History can undo it." },
      { "img": "scratch-chart", "cam": [750, 430, 1.2], "cur": [752, 430], "path": "/charts",
        "text": "Five people in, the chart already shows three generations." },
      { "img": "scratch-home", "cam": [728, 410, 1], "cur": [750, 380], "path": "/home",
        "text": "And the Home page fills in, with Rose as the Home Person and a Change Log of everything just added." }
    ]},
    { "title": "Where next", "address": "dsblank.github.io/gramps-connect", "steps": [
      { "card": {
          "logo": "../app/src/assets/icons/gramps-connect-logo.svg",
          "title": "Where next?",
          "subtitle": "Gramps Connect is free and open source.",
          "buttons": [
            {
              "label": "Download for your computer",
              "href": "https://github.com/dsblank/gramps-connect/releases/latest",
              "primary": true
            },
            { "label": "Take the full tour", "href": "play.html?tour=overview" },
            { "label": "Read the documentation", "href": "https://github.com/dsblank/gramps-connect/wiki" }
          ],
          "links": [
            { "label": "More tours", "href": "./" },
            { "label": "Gramps Connect home page", "href": "../" },
            { "label": "Discourse forum", "href": "https://gramps.discourse.group/c/gramps-connect/35" },
            { "label": "GitHub", "href": "https://github.com/dsblank/gramps-connect" }
          ]
        },
        "text": "That's getting started. Download Gramps Connect for your own computer, take the full tour to see what else it does, or read the documentation. The links are on the screen." }
    ]}
  ]
};
