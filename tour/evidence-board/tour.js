// The evidence-board tour: everything it says and shows, played by ../play.html?tour=evidence-board.
// Everything after "window.TOUR =" is plain JSON. See ../README.md for what each field means.
// To find coordinates, open ../play.html?tour=evidence-board&edit and click on a screenshot.
window.TOUR = {
  "lang": "en-US",
  "title": "The Evidence Board",
  "description": "A narrated, self-playing tour of the Evidence Board: a detective's corkboard for working on one research question, with case files to keep each investigation together.",
  "icon": "../app/public/favicon-32.png",
  "kicker": "The Evidence Board",
  "heading": "One question, one corkboard",
  "intro": "Press Play to hear the tour read aloud and follow along, or click any line below to jump to it.",
  "screen": [1500, 950],
  "img": "evidence-board/img",
  "address": "gramps-connect.duckdns.org/#/t/…",
  "typeAt": [500, 92],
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
    "stage": "Animated walkthrough of the Evidence Board in Gramps Connect",
    "allTours": "All tours"
  },
  "credits": {
    "paragraphs": [
      "Shown with a Royal Family test tree, working on the case \"Where was the Queen Mother born?\"."
    ],
    "links": [
      { "label": "Gramps Connect home page", "href": "../" },
      { "label": "The Evidence Board blog post", "href": "../blog/gramps-connect-1-7.html" },
      { "label": "Evidence Board documentation ↗", "href": "https://github.com/dsblank/gramps-connect/wiki/Evidence-Board" }
    ]
  },
  "scenes": [
    { "title": "Welcome", "address": "dsblank.github.io/gramps-connect", "steps": [
      { "card": {
          "logo": "../app/src/assets/icons/gramps-connect-logo.svg",
          "title": "The Evidence Board",
          "subtitle": "A detective's corkboard for one research question."
        },
        "text": "The Evidence Board is a place to work on a single research question, the way you might on a real corkboard." },
      { "img": "board", "cam": [750, 475, 1], "cur": [730, 530], "path": "/board",
        "text": "You pin up the people and records involved, tie them together with yarn, keep your hunches on sticky notes, and save when the case holds up." },
      { "img": "board", "cam": [600, 110, 2.2], "cur": [498, 92], "path": "/board",
        "text": "This case comes from a Royal Family test tree. The tree says the Queen Mother was born in London, but nothing in it backs that up yet." }
    ]},
    { "title": "A case file for each question", "path": "/casefile", "steps": [
      { "img": "case-files", "cam": [1250, 200, 2], "cur": [1183, 87], "click": true,
        "text": "Every board belongs to a case file. Open Case Files from the navigation rail, click New case file, and give it a name and the question it's trying to answer." },
      { "img": "board", "cam": [1250, 110, 2.4], "cur": [1203, 92], "path": "/board",
        "text": "A new board offers two ways to begin: Find someone in the tree pins records you already have, and Got a lead? starts from a photo or a document instead." },
      { "img": "board", "cam": [750, 475, 1], "cur": [978, 485], "path": "/board",
        "text": "The case file keeps the board: which records are pinned, where they sit, and the sticky notes. The records themselves stay in your tree, so a case never goes stale." },
      { "img": "board", "cam": [750, 475, 1], "cur": [1240, 280], "path": "/board",
        "text": "When you open it again, every record loads as it is now, and a yellow bar says what changed or was deleted since the case was last saved." }
    ]},
    { "title": "Cards, yarn and sticky notes", "path": "/board", "steps": [
      { "img": "board", "cam": [740, 520, 1.5], "cur": [503, 268],
        "text": "Each kind of record is its own kind of paper: an index card for a person, a map for a place, a photo print for a photo, a typed sheet for a source." },
      { "img": "board", "cam": [730, 400, 1.6], "cur": [620, 242],
        "text": "The yarn shows how the records are connected in your tree, and its colour says how: red for family, blue for when and where, green for evidence, grey for photos and notes." },
      { "img": "board", "cam": [560, 650, 2.4], "cur": [525, 674],
        "text": "The board also points out what's missing. An event that nothing in the tree supports gets a red UNPROVEN stamp." },
      { "img": "board", "cam": [980, 500, 2.6], "cur": [1020, 537],
        "text": "And a photo with no date gets a pencilled date question mark." },
      { "img": "board", "cam": [1300, 680, 2.2], "cur": [1270, 672],
        "text": "Both are listed under Open questions in the sidebar, so they're easy to find." },
      { "img": "card", "cam": [900, 540, 1.4], "cur": [495, 640], "click": true,
        "text": "Selecting a card shows its main facts in the sidebar, where you can also change them." },
      { "img": "board", "cam": [260, 690, 2.6], "cur": [248, 640],
        "text": "Sticky notes hold hunches you want to keep in sight. They're saved with the case file for anyone who opens it, but they never go into the tree." }
    ]},
    { "title": "Tie things together", "path": "/board", "steps": [
      { "img": "card", "cam": [720, 650, 1.8], "cur": [958, 618],
        "text": "To connect two records, drag from one card's pin to another card and say what the connection is." },
      { "img": "tie-yarn", "cam": [640, 720, 2], "cur": [615, 788], "click": true,
        "text": "Here, dragging from the citation to the Birth card offers: it's evidence for Birth of Elizabeth Angela Marguerite." },
      { "img": "tie-yarn", "cam": [750, 475, 1], "cur": [300, 860],
        "text": "Drop the yarn on an empty part of the board instead to make a new record already tied to the first." },
      { "img": "board", "cam": [750, 475, 1], "cur": [730, 530],
        "text": "You can also edit a name, a date or a place right on its card, identify people in a photo, and add new people, events and places." },
      { "img": "board", "cam": [750, 475, 1], "cur": [978, 485],
        "text": "How is … related to … finds the path between two people, and Pin the people in between lays out the whole chain." }
    ]},
    { "title": "Nothing changes until you save", "path": "/board", "steps": [
      { "img": "loose-ends", "cam": [700, 620, 2], "cur": [640, 640],
        "text": "Everything you do on the board waits as a loose end until you save. The new yarn is dashed until then, and the Birth card has already lost its UNPROVEN stamp." },
      { "img": "loose-ends", "cam": [1300, 560, 2.4], "cur": [1374, 535],
        "text": "The Case notes sidebar lists the loose ends in order. Show finds one on the board, Remove takes it out, and Control Z takes out the last one." },
      { "img": "loose-ends", "cam": [750, 475, 1], "cur": [266, 132],
        "text": "A small tree mark on a button tells you it will change the tree when you save. Buttons without it, like Pin or moving a card, only change the board." },
      { "img": "save", "cam": [750, 415, 1.8], "cur": [466, 370],
        "text": "Save shows every loose end with a tick box, so you can leave out the ones you're not sure of yet." },
      { "img": "save", "cam": [750, 415, 1.8], "cur": [975, 497], "click": true,
        "text": "The ticked ones go into the tree together, as one change in its History, so one Undo takes all of it back." },
      { "img": "save", "cam": [750, 415, 1.8], "cur": [880, 430],
        "text": "If someone else changed one of those records since you opened the board, nothing is saved and the board tells you, instead of writing over their work." },
      { "img": "board", "cam": [750, 475, 1], "cur": [730, 530],
        "text": "You don't need Editor rights to work on a board. Anyone who can view the tree can open a case and arrange it; only saving to the tree needs Editor rights." }
    ]},
    { "title": "Got a lead?", "path": "/board", "steps": [
      { "img": "got-a-lead", "cam": [1250, 330, 2], "cur": [1314, 314],
        "text": "Got a lead? turns one document or photo into records that cite it, by asking a few plain questions." },
      { "img": "got-a-lead", "cam": [1250, 330, 2], "cur": [1314, 225],
        "text": "What is it, where did you get it, who's in it, what was the occasion, and what part did each person play?" },
      { "img": "got-a-lead", "cam": [1100, 475, 1.3], "cur": [1300, 525],
        "text": "Every answer goes onto the board as you go, so you can stop at any point and finish by hand. You don't need to know how Gramps stores sources and citations to use it." }
    ]},
    { "title": "See a case without opening it", "path": "/casefile", "steps": [
      { "img": "case-files", "cam": [750, 475, 1], "cur": [410, 203], "click": true,
        "text": "Select a case in the Case Files list, and its details show its name, question and notes." },
      { "img": "case-files", "cam": [1050, 330, 1.8], "cur": [983, 362],
        "text": "Below that are the records pinned on it, grouped by type, and its sticky notes. Records changed since the case was saved are marked, and deleted ones are crossed out." },
      { "img": "case-files", "cam": [1050, 700, 1.8], "cur": [876, 577],
        "text": "Click any record to see its details in the pane below." }
    ]},
    { "title": "Where next", "address": "dsblank.github.io/gramps-connect", "steps": [
      { "card": {
          "logo": "../app/src/assets/icons/gramps-connect-logo.svg",
          "title": "Where next?",
          "subtitle": "Open Case Files from the navigation rail to start your own.",
          "buttons": [
            {
              "label": "Read about the Evidence Board",
              "href": "https://github.com/dsblank/gramps-connect/wiki/Evidence-Board",
              "primary": true
            },
            { "label": "Download Gramps Connect", "href": "https://github.com/dsblank/gramps-connect/wiki/Installing" }
          ],
          "links": [
            { "label": "More tours", "href": "./" },
            { "label": "Gramps Connect home page", "href": "../" },
            { "label": "Discourse forum", "href": "https://gramps.discourse.group/c/gramps-connect/35" },
            { "label": "GitHub", "href": "https://github.com/dsblank/gramps-connect" }
          ]
        },
        "text": "That's the Evidence Board. Open Case Files from the navigation rail to start a case of your own, or read the documentation for more. The links are on the screen." }
    ]}
  ]
};
