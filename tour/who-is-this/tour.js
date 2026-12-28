// The who-is-this tour: everything it says and shows, played by ../play.html?tour=who-is-this.
// Everything after "window.TOUR =" is plain JSON. See ../README.md for what each field means.
// To find coordinates, open ../play.html?tour=who-is-this&edit and click on a screenshot.
window.TOUR = {
  "lang": "en-US",
  "title": "Who is this?",
  "description": "A narrated, self-playing tour of identifying people in an old photo: eleven faces, no names and no date, worked out from one known face, everyone's age and the family tree.",
  "icon": "../app/public/favicon-32.png",
  "kicker": "Who is this?",
  "heading": "Eleven faces, one name",
  "intro": "Press Play to hear the tour read aloud and follow along, or click any line below to jump to it.",
  "screen": [
    1512,
    807
  ],
  "img": "who-is-this/img",
  "address": "gramps-connect.duckdns.org/#/t/…",
  "typeAt": [
    1260,
    215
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
    "stage": "Animated walkthrough of identifying the people in a photo in Gramps Connect",
    "allTours": "All tours"
  },
  "credits": {
    "paragraphs": [
      "Shown with a Royal Family test tree.",
      "The photo is by Caldesi and Montecchi, 1857, from Wikimedia Commons (public domain).",
      "The idea comes from Shoebox, by Enthropic Data."
    ],
    "links": [
      {
        "label": "Gramps Connect home page",
        "href": "../"
      },
      {
        "label": "The blog post",
        "href": "../blog/who-is-this.html"
      },
      {
        "label": "The photo ↗",
        "href": "https://commons.wikimedia.org/wiki/File:Queen_Victoria_Prince_Albert_and_their_nine_children.JPG"
      },
      {
        "label": "Shoebox ↗",
        "href": "https://github.com/Enthropic-Data-LLC/shoebox"
      }
    ]
  },
  "scenes": [
    {
      "title": "The case",
      "address": "dsblank.github.io/gramps-connect",
      "steps": [
        {
          "card": {
            "logo": "../app/src/assets/icons/gramps-connect-logo.svg",
            "title": "Who is this?",
            "subtitle": "Be your own photo detective."
          },
          "text": "Every family has one: a photo of people who clearly belong together, with nothing written on the back. Let's solve one."
        },
        {
          "img": "identify",
          "cam": [
            618,
            403,
            1.2
          ],
          "cur": [
            618,
            560
          ],
          "text": "Here are eleven people on a terrace. No names, and no date."
        },
        {
          "img": "identify",
          "cam": [
            754,
            340,
            2.2
          ],
          "cur": [
            754,
            372
          ],
          "text": "You may recognize the woman in the middle. Pretend hers is the only face you know. How far can we get?"
        }
      ]
    },
    {
      "title": "Start with the face you know",
      "path": "/media",
      "steps": [
        {
          "img": "photo-page",
          "cam": [
            1000,
            300,
            1.6
          ],
          "cur": [
            890,
            334
          ],
          "click": true,
          "text": "On the photo's page, click Identify people. It opens the photo full size."
        },
        {
          "img": "victoria",
          "cam": [
            754,
            330,
            2.2
          ],
          "cur": [
            790,
            357
          ],
          "text": "Then drag a box around a face. We start with the one we're sure of: the woman in the bonnet."
        },
        {
          "img": "victoria",
          "cam": [
            1090,
            280,
            1.8
          ],
          "cur": [
            1325,
            255
          ],
          "click": true,
          "text": "The panel asks: Who is this? We type her name, and pick Queen Victoria from the tree."
        },
        {
          "img": "likely",
          "cam": [
            950,
            330,
            1.35
          ],
          "cur": [
            469,
            174
          ],
          "text": "Next, we box the man standing near her. This time, before we type anything, the panel has suggestions."
        },
        {
          "img": "likely",
          "cam": [
            1200,
            400,
            1.6
          ],
          "cur": [
            1374,
            285
          ],
          "text": "One name in, and the suspects are her family. Each comes with a reason, such as Victoria's daughter, born 1840."
        },
        {
          "img": "likely",
          "cam": [
            1200,
            400,
            1.6
          ],
          "cur": [
            1374,
            514
          ],
          "text": "Family is the first clue, and the biggest. This tree has more than 4,600 people, but the suggestions come from the close family of whoever you've named, out to first cousins and in-laws."
        }
      ]
    },
    {
      "title": "Question your suspects",
      "path": "/media",
      "steps": [
        {
          "img": "seven-men",
          "cam": [
            950,
            330,
            1.35
          ],
          "cur": [
            1374,
            235
          ],
          "text": "Now for what we can see. We choose Male, and guess that he's about 40. Of all Victoria's close family, that leaves seven: the men who lived to be about 40."
        },
        {
          "img": "seven-men",
          "cam": [
            1200,
            420,
            1.7
          ],
          "cur": [
            1402,
            548
          ],
          "click": true,
          "text": "The seven span four generations, because we haven't said when this was. Victoria can settle that, so we keep him for later and go back to her."
        },
        {
          "img": "her-age",
          "cam": [
            1200,
            190,
            2.2
          ],
          "cur": [
            1340,
            330
          ],
          "text": "We guess her age, too: about 38."
        },
        {
          "img": "her-age",
          "cam": [
            1200,
            190,
            2.2
          ],
          "cur": [
            1312,
            120
          ],
          "text": "As soon as we do, a year appears near the top: the ages suggest about 1856. The tree knows when she was born, so her age says when."
        },
        {
          "img": "one-man",
          "cam": [
            950,
            330,
            1.35
          ],
          "cur": [
            1322,
            285
          ],
          "click": true,
          "text": "Now back to the man. In 1856, Victoria's sons were still boys, both uncles had died, and her grandson wasn't born yet. That leaves one man of about 40: her husband, Albert."
        }
      ]
    },
    {
      "title": "The case of the baby",
      "path": "/media",
      "steps": [
        {
          "img": "baby",
          "cam": [
            1080,
            400,
            1.5
          ],
          "cur": [
            674,
            430
          ],
          "text": "Next is the baby, about 1. With both parents named, their children are the obvious suspects. But is it Leopold, Arthur or Beatrice?"
        },
        {
          "img": "baby",
          "cam": [
            1200,
            450,
            1.8
          ],
          "cur": [
            1402,
            573
          ],
          "click": true,
          "text": "It isn't clear, and we don't have to decide. Name later keeps the box and the age, and lets us move on."
        },
        {
          "img": "wrong-turn",
          "cam": [
            1000,
            300,
            1.47
          ],
          "cur": [
            1312,
            120
          ],
          "text": "The small child standing beside the baby is about 4. And now the trail goes cold: the ages suggest about 1854."
        },
        {
          "img": "wrong-turn",
          "cam": [
            1200,
            360,
            1.8
          ],
          "cur": [
            1330,
            340
          ],
          "text": "The panel looks for the year when the family had someone to suit every face. In 1854, Leopold was the baby and Arthur was 4. It's a good theory, but it's wrong, and only more evidence will show it."
        }
      ]
    },
    {
      "title": "The faces give the year",
      "path": "/media",
      "steps": [
        {
          "img": "boys",
          "cam": [
            756,
            403,
            1
          ],
          "cur": [
            834,
            263
          ],
          "text": "So we box everyone else and guess their ages: the boys, about 7, 12 and 15, and then the four girls. Each new face makes some years harder to believe."
        },
        {
          "img": "all-faces",
          "cam": [
            1200,
            200,
            2.2
          ],
          "cur": [
            1312,
            120
          ],
          "text": "With all nine children boxed, the suggestion settles on 1857, the year that fits them best. Only the parents have names so far, but the photo has a date."
        },
        {
          "img": "dated",
          "cam": [
            1130,
            500,
            1.5
          ],
          "cur": [
            1314,
            775
          ],
          "text": "Use this date fills it in, and Save keeps it with the photo. The notice has an Undo, like every step here."
        }
      ]
    },
    {
      "title": "Everything falls into place",
      "path": "/media",
      "steps": [
        {
          "img": "baby-beatrice",
          "cam": [
            1080,
            330,
            1.6
          ],
          "cur": [
            1317,
            285
          ],
          "text": "With the family and the year both known, the names come quickly. Go back to the baby, and Beatrice, born in 1857, is first on the list."
        },
        {
          "img": "leopold",
          "cam": [
            1000,
            350,
            1.4
          ],
          "cur": [
            587,
            398
          ],
          "text": "The four-year-old is Leopold. Small boys wore dresses then, so we had left the gender as Unknown."
        },
        {
          "img": "two-sisters",
          "cam": [
            618,
            300,
            1.5
          ],
          "cur": [
            229,
            263
          ],
          "text": "The two eldest girls take a moment longer. The list puts Victoria, the eldest, first for both of them."
        },
        {
          "img": "alice",
          "cam": [
            1251,
            160,
            2.9
          ],
          "cur": [
            1281,
            285
          ],
          "text": "Name the taller one Victoria, and the other becomes her sister, Alice. Every name you add takes one suspect off the list for the rest."
        },
        {
          "img": "solved",
          "cam": [
            756,
            403,
            1
          ],
          "cur": [
            618,
            560
          ],
          "text": "Case closed: eleven faces, eleven names, and a year."
        },
        {
          "img": "solved",
          "cam": [
            675,
            430,
            2.2
          ],
          "cur": [
            674,
            430
          ],
          "text": "This photo is famous, so we can check. It was taken at Osborne House on the 26th of May, 1857. Beatrice was six weeks old, and all eleven names are right."
        },
        {
          "img": "solved",
          "cam": [
            756,
            403,
            1
          ],
          "cur": [
            618,
            560
          ],
          "text": "To be fair, we knew the answer, so our guesses were good ones. Yours will be rougher. Treat the suggestions as leads, not proof."
        }
      ]
    },
    {
      "title": "It stays in your tree",
      "path": "/media",
      "steps": [
        {
          "img": "people-list",
          "cam": [
            1100,
            560,
            1.6
          ],
          "cur": [
            853,
            595
          ],
          "click": true,
          "text": "What you work out isn't stuck to the picture. The photo's page now lists everyone in it, and each name leads to that person."
        },
        {
          "img": "alice-page",
          "cam": [
            960,
            590,
            2
          ],
          "cur": [
            798,
            590
          ],
          "text": "Alice had no portrait this morning. Now she has one: her own face, from the box we drew."
        },
        {
          "img": "victoria",
          "cam": [
            1130,
            290,
            1.8
          ],
          "cur": [
            1461,
            217
          ],
          "text": "It works the other way around, too. If someone isn't in your tree yet, New Person adds them on the spot. So you can start with the photos, and then connect the people as a family."
        },
        {
          "img": "solved",
          "cam": [
            618,
            403,
            1.2
          ],
          "cur": [
            618,
            560
          ],
          "text": "Gramps Connect never looked at the faces. It kept track of the family and did the arithmetic. The detective work was ours, and that's the fun part."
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
            "title": "Your turn",
            "subtitle": "Open a group photo and click Identify people.",
            "buttons": [
              {
                "label": "Read the blog post",
                "href": "../blog/who-is-this.html",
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
                "href": "../docs/stories-and-photos.html#identifying-people-in-a-photo"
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
          "text": "Now it's your turn. Find a group photo, start with the one face you know, and see how far you get. The links are on the screen."
        }
      ]
    }
  ]
};
