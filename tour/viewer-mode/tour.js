// The viewer-mode tour: everything it says and shows, played by ../play.html?tour=viewer-mode.
// Everything after "window.TOUR =" is plain JSON. See ../README.md for what each field means.
// To find coordinates, open ../play.html?tour=viewer-mode&edit and click on a screenshot.
window.TOUR = {
  "lang": "en-US",
  "title": "Viewer mode and Researcher mode",
  "description": "A narrated, self-playing tour of Viewer mode and Researcher mode: one family tree, a screen for each kind of reader, and lists that show faces on cards in place of rows and columns.",
  "icon": "../app/public/favicon-32.png",
  "kicker": "Viewer mode and Researcher mode",
  "heading": "One tree, two modes",
  "intro": "Press Play to hear the tour read aloud and follow along, or click any line below to jump to it.",
  "screen": [
    1512,
    820
  ],
  "img": "viewer-mode/img",
  "address": "gramps-connect.duckdns.org/#/t/…",
  "typeAt": [
    116,
    122
  ],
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
    "stage": "Animated walkthrough of Viewer mode and Researcher mode in Gramps Connect",
    "allTours": "All tours"
  },
  "credits": {
    "paragraphs": [
      "Shown with a Royal Family test tree.",
      "With thanks to Mark Millican, bryndin and Engelbert Hanzal, whose posts on the Gramps forum prompted this."
    ],
    "links": [
      {
        "label": "Gramps Connect home page",
        "href": "../"
      },
      {
        "label": "The blog post",
        "href": "../blog/viewer-mode.html"
      }
    ]
  },
  "scenes": [
    {
      "title": "How it was",
      "address": "dsblank.github.io/gramps-connect",
      "steps": [
        {
          "img": "gramps",
          "cam": [
            756,
            410,
            1
          ],
          "cur": [
            230,
            386
          ],
          "address": "Gramps on the desktop",
          "text": "This is Gramps, the desktop program many genealogists have used for years."
        },
        {
          "img": "r-people",
          "cam": [
            756,
            410,
            1
          ],
          "cur": [
            300,
            300
          ],
          "address": "gramps-connect.duckdns.org/#/t/…/person",
          "text": "And this is Gramps Connect. We mirrored some of the original Gramps on purpose, so that people moving over would feel at home."
        },
        {
          "img": "r-people",
          "cam": [
            380,
            330,
            1.7
          ],
          "cur": [
            290,
            184
          ],
          "address": "gramps-connect.duckdns.org/#/t/…/person",
          "text": "It's a good screen for research. But what's familiar comes with baggage."
        }
      ]
    },
    {
      "title": "Why change",
      "path": "/person",
      "steps": [
        {
          "img": "r-people",
          "cam": [
            380,
            330,
            1.7
          ],
          "cur": [
            180,
            456
          ],
          "text": "On the Gramps forum, one person said the design of Gramps was from the 90s. Ours had rows, columns and headers to click, like a database."
        },
        {
          "img": "r-people",
          "cam": [
            756,
            410,
            1
          ],
          "cur": [
            43,
            330
          ],
          "text": "Another wrote about the relatives who are simply curious about their ancestors. They may not know where to start."
        },
        {
          "img": "r-people",
          "cam": [
            756,
            410,
            1
          ],
          "cur": [
            756,
            430
          ],
          "text": "We had one screen for two kinds of people. So now there are two modes."
        }
      ]
    },
    {
      "title": "Switching",
      "path": "/person",
      "steps": [
        {
          "img": "menu",
          "cam": [
            1280,
            200,
            1.8
          ],
          "cur": [
            1484,
            28
          ],
          "click": true,
          "text": "Open the menu under your initials. The tick shows the mode you're in."
        },
        {
          "img": "menu",
          "cam": [
            1280,
            200,
            1.8
          ],
          "cur": [
            1386,
            144
          ],
          "click": true,
          "text": "Choose Viewer mode."
        },
        {
          "img": "v-people",
          "cam": [
            756,
            410,
            1
          ],
          "cur": [
            300,
            420
          ],
          "text": "It's the same tree, with much less on the screen."
        },
        {
          "img": "v-people",
          "cam": [
            300,
            400,
            1.4
          ],
          "cur": [
            43,
            280
          ],
          "text": "The sidebar has the few places a visitor would go, with their names written under them."
        }
      ]
    },
    {
      "title": "Cards",
      "path": "/person",
      "steps": [
        {
          "img": "v-people",
          "cam": [
            340,
            400,
            1.6
          ],
          "cur": [
            190,
            230
          ],
          "text": "And the rows and columns are gone. Each person has a card, with a name and dates."
        },
        {
          "img": "v-search",
          "cam": [
            340,
            130,
            1.8
          ],
          "cur": [
            330,
            140
          ],
          "type": "Hanover",
          "text": "There's one plain search box. Let's look for Hanover."
        },
        {
          "img": "v-ask",
          "cam": [
            340,
            420,
            1.6
          ],
          "cur": [
            262,
            300
          ],
          "text": "Now the cards have faces, which are much easier to pick out than rows."
        },
        {
          "img": "v-ask",
          "cam": [
            300,
            430,
            2
          ],
          "cur": [
            142,
            438
          ],
          "text": "No photo of George the First? Then the card shows a simple figure."
        },
        {
          "img": "v-families",
          "cam": [
            340,
            330,
            1.6
          ],
          "cur": [
            577,
            223
          ],
          "path": "/family",
          "text": "Families have cards as well, showing both partners. Here are Victoria and Albert."
        },
        {
          "img": "v-stories",
          "cam": [
            340,
            260,
            1.6
          ],
          "cur": [
            582,
            209
          ],
          "path": "/story",
          "text": "And a story's card shows its first picture."
        }
      ]
    },
    {
      "title": "How you're related",
      "path": "/person",
      "steps": [
        {
          "img": "v-ask",
          "cam": [
            1040,
            260,
            1.6
          ],
          "cur": [
            851,
            267
          ],
          "click": true,
          "text": "On a person's page, click Which person is you? and choose yourself from the tree. We'll be Elizabeth the Second."
        },
        {
          "img": "v-victoria",
          "cam": [
            1060,
            330,
            1.4
          ],
          "cur": [
            1096,
            273
          ],
          "text": "From then on, each person's page opens with how they're related to you. Queen Victoria is Elizabeth's second great grandmother."
        },
        {
          "img": "v-victoria",
          "cam": [
            960,
            520,
            1.6
          ],
          "cur": [
            893,
            640
          ],
          "text": "The chart below shows each generation in between."
        },
        {
          "img": "v-more",
          "cam": [
            1040,
            560,
            1.5
          ],
          "cur": [
            812,
            727
          ],
          "text": "The page keeps to the main parts. Show more, at the bottom, brings back the rest. Nothing is locked away."
        }
      ]
    },
    {
      "title": "Quicker to open",
      "path": "/person",
      "steps": [
        {
          "img": "v-people",
          "cam": [
            340,
            600,
            1.7
          ],
          "cur": [
            528,
            755
          ],
          "text": "Cards come 24 to a page. In Viewer mode, People and Families ask the server only for the pages you look at."
        },
        {
          "img": "v-people",
          "cam": [
            756,
            410,
            1
          ],
          "cur": [
            528,
            755
          ],
          "text": "On a test tree of a hundred thousand people, a first visit went from 102 requests to one. That's a big help to a small home server."
        }
      ]
    },
    {
      "title": "Cards for researchers",
      "path": "/person",
      "steps": [
        {
          "img": "menu",
          "cam": [
            1280,
            200,
            1.8
          ],
          "cur": [
            1386,
            100
          ],
          "click": true,
          "text": "Researcher mode still has your table, columns and filters. But you may like the cards, too. Open Preferences."
        },
        {
          "img": "preferences",
          "cam": [
            756,
            270,
            1.5
          ],
          "cur": [
            671,
            320
          ],
          "click": true,
          "text": "Under Appearance, set Lists to Cards."
        },
        {
          "img": "r-cards",
          "cam": [
            756,
            410,
            1
          ],
          "cur": [
            192,
            614
          ],
          "text": "Now you have the faces, and all the research tools around them."
        },
        {
          "img": "r-events",
          "cam": [
            380,
            380,
            1.6
          ],
          "cur": [
            407,
            230
          ],
          "path": "/event",
          "text": "Other lists get cards as well. Each event's card names the person it's about."
        }
      ]
    },
    {
      "title": "Who starts where",
      "path": "/person",
      "steps": [
        {
          "img": "v-victoria",
          "cam": [
            756,
            410,
            1
          ],
          "cur": [
            43,
            190
          ],
          "text": "Guests and Members, who can look but not edit, start in Viewer mode. Everyone else starts in Researcher mode."
        },
        {
          "img": "menu",
          "cam": [
            1280,
            200,
            1.8
          ],
          "cur": [
            1386,
            144
          ],
          "text": "Anyone can switch at any time, and the choice is remembered. It changes only what's on the screen, not what you're allowed to do."
        }
      ]
    },
    {
      "title": "Where next",
      "address": "dsblank.github.io/gramps-connect",
      "steps": [
        {
          "card": {
            "logo": "../app/src/assets/icons/gramps-connect-logo.svg",
            "title": "Take a look around",
            "subtitle": "Open the menu under your initials and choose Viewer mode.",
            "buttons": [
              {
                "label": "Read the blog post",
                "href": "../blog/viewer-mode.html",
                "primary": true
              },
              {
                "label": "Download Gramps Connect",
                "href": "https://github.com/dsblank/gramps-connect/releases/latest"
              }
            ],
            "links": [
              {
                "label": "More tours",
                "href": "./"
              },
              {
                "label": "Documentation",
                "href": "../docs/administration-and-settings.html#viewer-mode-and-researcher-mode"
              },
              {
                "label": "Discourse forum",
                "href": "https://gramps.discourse.group/c/gramps-connect/35"
              },
              {
                "label": "GitHub",
                "href": "https://github.com/dsblank/gramps-connect"
              }
            ]
          },
          "text": "That's the tour. Send your relatives a link to your tree, and tell us how they get on. The links are on the screen."
        }
      ]
    }
  ],
  "thumbnail": "v-victoria"
};
